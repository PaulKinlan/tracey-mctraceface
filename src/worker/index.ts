import { Hono } from "hono";
import {
  DEFAULT_IMAGE_MODEL,
  IMAGE_MODELS,
  STYLE_PRESETS,
} from "../shared/catalog";
import { resolveGeminiAuth, type AuthEnv } from "./auth";
import {
  ValidationError,
  fetchLiveImageModels,
  generateSketchArtwork,
  validateGenerateRequest,
  type GeneratedImageResult,
  type ValidatedGenerateRequest,
} from "./gemini";

export type WorkerEnv = Env & AuthEnv;

export interface AppDeps {
  generateFn?: (
    apiKey: string,
    req: ValidatedGenerateRequest,
  ) => Promise<GeneratedImageResult>;
  listModelsFn?: (apiKey: string) => Promise<typeof IMAGE_MODELS[number][]>;
}

/**
 * Create the Hono application for Trace AI Studio API routes.
 */
export function createApp(deps: AppDeps = {}) {
  const generateFn = deps.generateFn ?? generateSketchArtwork;
  const listModelsFn = deps.listModelsFn ?? fetchLiveImageModels;

  const app = new Hono<{ Bindings: WorkerEnv }>();

  app.get("/api/health", (c) => {
    const serverKeyConfigured = Boolean(c.env?.GEMINI_API_KEY);
    const serverAccessEnabled = Boolean(
      c.env?.GEMINI_API_KEY && c.env?.ACCESS_TOKEN,
    );

    return c.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      defaultModel: DEFAULT_IMAGE_MODEL,
      serverKeyConfigured,
      serverAccessEnabled,
    });
  });

  app.get("/api/models", async (c) => {
    const serverKeyConfigured = Boolean(c.env?.GEMINI_API_KEY);
    const serverAccessEnabled = Boolean(
      c.env?.GEMINI_API_KEY && c.env?.ACCESS_TOKEN,
    );
    const wantLive = c.req.query("live") === "1";

    if (!wantLive) {
      return c.json({
        defaultModel: DEFAULT_IMAGE_MODEL,
        serverKeyConfigured,
        serverAccessEnabled,
        models: IMAGE_MODELS,
        styles: STYLE_PRESETS,
      });
    }

    const auth = await resolveGeminiAuth(c.req.raw.headers, c.env ?? {});
    if (!auth.ok) {
      return c.json(
        { error: auth.error, message: auth.message },
        auth.status,
      );
    }

    try {
      const models = await listModelsFn(auth.apiKey);
      return c.json({
        defaultModel: DEFAULT_IMAGE_MODEL,
        serverKeyConfigured,
        serverAccessEnabled,
        authMode: auth.authMode,
        models,
        styles: STYLE_PRESETS,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(
        JSON.stringify({
          message: "live model discovery failed",
          error: message,
        }),
      );
      return c.json(
        {
          error: "Failed to list live models",
          message,
        },
        502,
      );
    }
  });

  app.post("/api/generate", async (c) => {
    const auth = await resolveGeminiAuth(c.req.raw.headers, c.env ?? {});
    if (!auth.ok) {
      return c.json(
        { error: auth.error, message: auth.message },
        auth.status,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: "Invalid JSON body", message: "Expected valid JSON payload." },
        400,
      );
    }

    let validated: ValidatedGenerateRequest;
    try {
      validated = validateGenerateRequest(rawBody);
    } catch (error) {
      if (error instanceof ValidationError) {
        return c.json(
          { error: error.message, message: error.message },
          400,
        );
      }
      throw error;
    }

    const startedAt = Date.now();
    try {
      const result = await generateFn(auth.apiKey, validated);
      console.log(
        JSON.stringify({
          message: "sketch generated",
          model: result.model,
          styleId: validated.styleId,
          hasPreviousImage: validated.previousImage !== null,
          authMode: auth.authMode,
          durationMs: Date.now() - startedAt,
          outputBytes: result.bytes.byteLength,
        }),
      );

      const body = result.bytes.slice().buffer;
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": result.mimeType,
          "Content-Length": result.bytes.byteLength.toString(),
          "X-Model-Used": result.model,
          "X-Auth-Mode": auth.authMode,
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      console.error(
        JSON.stringify({
          message: "sketch generation failed",
          model: validated.model,
          styleId: validated.styleId,
          authMode: auth.authMode,
          durationMs: Date.now() - startedAt,
          error: details,
        }),
      );
      return c.json(
        {
          error: "Failed to generate image",
          message: details,
        },
        502,
      );
    }
  });

  app.all("/api/*", (c) => {
    return c.json({ error: "API route not found" }, 404);
  });

  app.all("*", async (c) => {
    if (c.env?.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text("Not Found", 404);
  });

  return app;
}

const app = createApp();

export default {
  fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<WorkerEnv>;
