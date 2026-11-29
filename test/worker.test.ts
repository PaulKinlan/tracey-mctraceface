import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_IMAGE_MODEL,
  MAX_PROMPT_LENGTH,
} from "../src/shared/catalog";
import {
  resolveGeminiAuth,
  timingSafeEqualStrings,
  validateGeminiApiKey,
} from "../src/worker/auth";
import {
  ValidationError,
  buildGeminiContents,
  buildGeminiPrompt,
  validateGenerateRequest,
} from "../src/worker/gemini";
import { createApp, type WorkerEnv } from "../src/worker/index";

const SAMPLE_PNG_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function makeEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: {
      fetch: async () => new Response("static asset", { status: 200 }),
    } as unknown as Fetcher,
    ...overrides,
  };
}

describe("Auth & CSRF hardening", () => {
  it("validates Gemini API key format", () => {
    expect(validateGeminiApiKey("AIzaSyDummyKeyValue12345")).toBe(true);
    expect(validateGeminiApiKey("short")).toBe(false);
    expect(validateGeminiApiKey("AIzaSyWith Space12345")).toBe(false);
    expect(validateGeminiApiKey("  AIzaSyPaddedKey12345  ")).toBe(false);
    expect(validateGeminiApiKey(null)).toBe(false);
  });

  it("compares tokens in constant time regardless of length", async () => {
    expect(await timingSafeEqualStrings("secret-abc", "secret-abc")).toBe(true);
    expect(await timingSafeEqualStrings("secret-abc", "secret-abd")).toBe(false);
    expect(await timingSafeEqualStrings("short", "much-longer-token")).toBe(false);
  });

  it("accepts X-Gemini-Api-Key header and ignores cookies", async () => {
    const cookieOnlyHeaders = new Headers({
      Cookie: "gemini_api_key=AIzaSyCookieShouldBeIgnored1234",
    });
    const cookieRes = await resolveGeminiAuth(cookieOnlyHeaders, {
      GEMINI_API_KEY: "AIzaSyServerSecretKey1234",
    });
    expect(cookieRes.ok).toBe(false);

    const headerAuth = new Headers({
      "X-Gemini-Api-Key": "AIzaSyValidByokHeaderKey1234",
    });
    const headerRes = await resolveGeminiAuth(headerAuth, {});
    expect(headerRes).toEqual({
      ok: true,
      apiKey: "AIzaSyValidByokHeaderKey1234",
      authMode: "byok",
    });
  });

  it("gates server GEMINI_API_KEY behind ACCESS_TOKEN", async () => {
    const envWithServerKeyOnly = {
      GEMINI_API_KEY: "AIzaSyServerSecretKey1234",
    };

    const resNoToken = await resolveGeminiAuth(
      new Headers(),
      envWithServerKeyOnly,
    );
    expect(resNoToken.ok).toBe(false);

    const resAttemptWithoutServerToken = await resolveGeminiAuth(
      new Headers({ "X-Access-Token": "some-token" }),
      envWithServerKeyOnly,
    );
    expect(resAttemptWithoutServerToken.ok).toBe(false);

    const envWithBoth = {
      GEMINI_API_KEY: "AIzaSyServerSecretKey1234",
      ACCESS_TOKEN: "top-secret-access-token",
    };

    const resWrongToken = await resolveGeminiAuth(
      new Headers({ Authorization: "Bearer wrong-token" }),
      envWithBoth,
    );
    expect(resWrongToken.ok).toBe(false);

    const resRightToken = await resolveGeminiAuth(
      new Headers({ Authorization: "Bearer top-secret-access-token" }),
      envWithBoth,
    );
    expect(resRightToken).toEqual({
      ok: true,
      apiKey: "AIzaSyServerSecretKey1234",
      authMode: "server-token",
    });
  });
});

describe("Request validation & Gemini payload builder", () => {
  it("defaults model to gemini-nano-banana-2.1 and validates imageData", () => {
    const validated = validateGenerateRequest({
      imageData: SAMPLE_PNG_URI,
      style: "watercolor",
      prompt: "  sunny meadow  ",
    });

    expect(validated.model).toBe(DEFAULT_IMAGE_MODEL);
    expect(validated.styleId).toBe("watercolor");
    expect(validated.userPrompt).toBe("sunny meadow");
    expect(validated.previousImage).toBeNull();
    expect(validated.sketch.mimeType).toBe("image/png");
  });

  it("rejects invalid imageData and unsafe model names", () => {
    expect(() => validateGenerateRequest({})).toThrow(ValidationError);
    expect(() =>
      validateGenerateRequest({ imageData: "https://example.com/foo.png" }),
    ).toThrow(ValidationError);
    expect(() =>
      validateGenerateRequest({
        imageData: SAMPLE_PNG_URI,
        model: "bad model/../../id",
      }),
    ).toThrow(ValidationError);
  });

  it("truncates overly long prompts and builds multimodal contents", () => {
    const longPrompt = "a".repeat(MAX_PROMPT_LENGTH + 50);
    const validated = validateGenerateRequest({
      imageData: SAMPLE_PNG_URI,
      previousImageData: SAMPLE_PNG_URI,
      style: "blueprint",
      prompt: longPrompt,
      model: "gemini-2.5-flash-image",
    });

    expect(validated.userPrompt).toHaveLength(MAX_PROMPT_LENGTH);
    const promptText = buildGeminiPrompt(
      validated.styleId,
      validated.userPrompt,
      true,
    );
    expect(promptText).toContain("Blueprint");
    expect(promptText).toContain("Image 2");

    const contents = buildGeminiContents(validated);
    expect(contents).toHaveLength(1);
    expect(contents[0].parts).toHaveLength(3);
  });
});

describe("Worker HTTP routes", () => {
  it("returns health metadata without exposing secrets", async () => {
    const app = createApp();
    const res = await app.fetch(
      new Request("https://example.com/api/health"),
      makeEnv({ GEMINI_API_KEY: "AIzaSySecret1234567890" }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.defaultModel).toBe(DEFAULT_IMAGE_MODEL);
    expect(body.serverKeyConfigured).toBe(true);
    expect(body.serverAccessEnabled).toBe(false);
    expect(JSON.stringify(body)).not.toContain("AIzaSySecret");
  });

  it("returns curated models and gates live discovery behind auth", async () => {
    const listModelsFn = vi.fn(async () => [
      {
        id: "gemini-nano-banana-2.1",
        label: "Gemini Nano Banana 2.1",
        badge: "Latest",
        description: "Live verified",
      },
    ]);
    const app = createApp({ listModelsFn });

    const curatedRes = await app.fetch(
      new Request("https://example.com/api/models"),
      makeEnv(),
    );
    expect(curatedRes.status).toBe(200);
    const curatedBody = (await curatedRes.json()) as {
      defaultModel: string;
      models: { id: string }[];
      styles: { id: string }[];
    };
    expect(curatedBody.defaultModel).toBe(DEFAULT_IMAGE_MODEL);
    expect(curatedBody.models.some((m) => m.id === "gemini-nano-banana-2.1")).toBe(
      true,
    );
    expect(curatedBody.styles.length).toBeGreaterThanOrEqual(8);

    const unauthLiveRes = await app.fetch(
      new Request("https://example.com/api/models?live=1"),
      makeEnv(),
    );
    expect(unauthLiveRes.status).toBe(401);

    const authLiveRes = await app.fetch(
      new Request("https://example.com/api/models?live=1", {
        headers: { "X-Gemini-Api-Key": "AIzaSyValidByokHeaderKey1234" },
      }),
      makeEnv(),
    );
    expect(authLiveRes.status).toBe(200);
    expect(listModelsFn).toHaveBeenCalledTimes(1);
  });

  it("handles POST /api/generate validation, auth, and binary output", async () => {
    const fakeBytes = new Uint8Array([137, 80, 78, 71]);
    const generateFn = vi.fn(async () => ({
      bytes: fakeBytes,
      mimeType: "image/png",
      model: DEFAULT_IMAGE_MODEL,
    }));
    const app = createApp({ generateFn });

    const noAuthRes = await app.fetch(
      new Request("https://example.com/api/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: "gemini_api_key=AIzaSyCookieIgnored12345",
        },
        body: JSON.stringify({ imageData: SAMPLE_PNG_URI }),
      }),
      makeEnv({ GEMINI_API_KEY: "AIzaSyServerSecret12345" }),
    );
    expect(noAuthRes.status).toBe(401);
    expect(generateFn).not.toHaveBeenCalled();

    const badPayloadRes = await app.fetch(
      new Request("https://example.com/api/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Gemini-Api-Key": "AIzaSyValidByokHeaderKey1234",
        },
        body: JSON.stringify({ imageData: "not-a-data-uri" }),
      }),
      makeEnv(),
    );
    expect(badPayloadRes.status).toBe(400);

    const okRes = await app.fetch(
      new Request("https://example.com/api/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Gemini-Api-Key": "AIzaSyValidByokHeaderKey1234",
        },
        body: JSON.stringify({
          imageData: SAMPLE_PNG_URI,
          style: "oil-painting",
          prompt: "dramatic light",
        }),
      }),
      makeEnv(),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Content-Type")).toBe("image/png");
    expect(okRes.headers.get("X-Model-Used")).toBe(DEFAULT_IMAGE_MODEL);
    expect(okRes.headers.get("X-Auth-Mode")).toBe("byok");
    const returnedBytes = new Uint8Array(await okRes.arrayBuffer());
    expect(Array.from(returnedBytes)).toEqual([137, 80, 78, 71]);
    expect(generateFn).toHaveBeenCalledTimes(1);
  });
});
