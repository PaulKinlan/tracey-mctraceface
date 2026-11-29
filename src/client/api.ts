import type { ModelOption, StylePreset } from "../shared/catalog";
import type { Credentials } from "./storage";

export interface HealthResponse {
  status: string;
  timestamp: string;
  defaultModel: string;
  serverKeyConfigured: boolean;
  serverAccessEnabled: boolean;
}

export interface ModelsResponse {
  defaultModel: string;
  serverKeyConfigured: boolean;
  serverAccessEnabled: boolean;
  models: ModelOption[];
  styles: StylePreset[];
}

export interface GeneratePayload {
  imageData: string;
  previousImageData?: string;
  style: string;
  prompt: string;
  model: string;
}

export interface GenerateResult {
  blob: Blob;
  modelUsed: string;
  authMode: string;
}

function buildAuthHeaders(creds: Credentials): Record<string, string> {
  const headers: Record<string, string> = {};
  if (creds.apiKey) {
    headers["X-Gemini-Api-Key"] = creds.apiKey;
  }
  if (creds.accessToken) {
    headers["X-Access-Token"] = creds.accessToken;
  }
  return headers;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  if (!res.ok) {
    throw new Error(`Health check failed (HTTP ${res.status})`);
  }
  return (await res.json()) as HealthResponse;
}

export async function fetchModels(
  creds: Credentials,
  live = false,
): Promise<ModelsResponse> {
  const url = live ? "/api/models?live=1" : "/api/models";
  const res = await fetch(url, {
    headers: buildAuthHeaders(creds),
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const err = (await res.json()) as { message?: string; error?: string };
      message = err.message || err.error || message;
    } catch {
      // ignore non-json
    }
    throw new Error(message);
  }
  return (await res.json()) as ModelsResponse;
}

export async function generateArtwork(
  payload: GeneratePayload,
  creds: Credentials,
  signal?: AbortSignal,
): Promise<GenerateResult> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeaders(creds),
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const err = (await res.json()) as { message?: string; error?: string };
      message = err.message || err.error || message;
    } catch {
      message = res.statusText || message;
    }
    const error = new Error(message) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }

  const blob = await res.blob();
  return {
    blob,
    modelUsed: res.headers.get("X-Model-Used") || payload.model,
    authMode: res.headers.get("X-Auth-Mode") || "byok",
  };
}
