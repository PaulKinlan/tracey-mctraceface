import { timingSafeEqual } from "node:crypto";

export interface AuthEnv {
  GEMINI_API_KEY?: string;
  ACCESS_TOKEN?: string;
}

export type AuthResult =
  | { ok: true; apiKey: string; authMode: "byok" | "server-token" }
  | { ok: false; status: 401; error: string; message: string };

/**
 * Validate a Gemini API key string without accepting whitespace or control characters.
 */
export function validateGeminiApiKey(apiKey: unknown): apiKey is string {
  if (typeof apiKey !== "string") return false;
  if (apiKey.length < 15 || apiKey.length > 256) return false;
  if (apiKey.trim() !== apiKey) return false;
  return !/[\s\r\n\0]/.test(apiKey);
}

/**
 * Constant-time string comparison by hashing both inputs to fixed-length SHA-256 digests first.
 */
export async function timingSafeEqualStrings(
  provided: string,
  expected: string,
): Promise<boolean> {
  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  return timingSafeEqual(new Uint8Array(providedHash), new Uint8Array(expectedHash));
}

/**
 * Extract an optional bearer or X-Access-Token credential from request headers.
 */
export function extractAccessToken(headers: Headers): string | null {
  const explicit = headers.get("X-Access-Token");
  if (explicit && explicit.trim().length > 0) {
    return explicit.trim();
  }
  const auth = headers.get("Authorization");
  if (auth) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return null;
}

/**
 * Resolve Gemini credentials from the X-Gemini-Api-Key header (BYOK primary)
 * or an ACCESS_TOKEN-gated server fallback. Cookies are intentionally ignored
 * to eliminate CSRF exposure.
 */
export async function resolveGeminiAuth(
  headers: Headers,
  env: AuthEnv,
): Promise<AuthResult> {
  const byokHeader = headers.get("X-Gemini-Api-Key");
  if (byokHeader !== null && byokHeader !== "") {
    if (!validateGeminiApiKey(byokHeader)) {
      return {
        ok: false,
        status: 401,
        error: "Invalid API key format",
        message: "The X-Gemini-Api-Key header does not look like a valid Gemini API key.",
      };
    }
    return { ok: true, apiKey: byokHeader, authMode: "byok" };
  }

  const accessToken = extractAccessToken(headers);
  if (accessToken !== null) {
    if (
      env.ACCESS_TOKEN &&
      env.GEMINI_API_KEY &&
      (await timingSafeEqualStrings(accessToken, env.ACCESS_TOKEN))
    ) {
      return { ok: true, apiKey: env.GEMINI_API_KEY, authMode: "server-token" };
    }
    return {
      ok: false,
      status: 401,
      error: "Invalid access token",
      message: "The provided access token is not valid for server-key access.",
    };
  }

  return {
    ok: false,
    status: 401,
    error: "Valid API key required",
    message:
      "Please enter your Gemini API key in Settings. It is sent over HTTPS via X-Gemini-Api-Key.",
  };
}
