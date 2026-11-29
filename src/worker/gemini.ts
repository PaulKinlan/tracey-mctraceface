import { GoogleGenAI, Modality, type Content, type Part } from "@google/genai";
import {
  DEFAULT_IMAGE_MODEL,
  IMAGE_MODELS,
  MAX_IMAGE_DATA_LENGTH,
  MAX_MODEL_ID_LENGTH,
  MAX_PROMPT_LENGTH,
  getStylePreset,
  type ModelOption,
} from "../shared/catalog";

export interface RawGenerateBody {
  imageData?: unknown;
  previousImageData?: unknown;
  style?: unknown;
  prompt?: unknown;
  model?: unknown;
}

export interface ParsedImageData {
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  base64Data: string;
}

export interface ValidatedGenerateRequest {
  sketch: ParsedImageData;
  previousImage: ParsedImageData | null;
  styleId: string;
  userPrompt: string;
  model: string;
}

export interface GeneratedImageResult {
  bytes: Uint8Array;
  mimeType: string;
  model: string;
}

export class ValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

const DATA_URI_REGEX = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
const MODEL_ID_REGEX = /^[a-zA-Z0-9._:/-]+$/;

/**
 * Parse and validate a base64 image data URI.
 */
export function parseImageDataUri(
  value: unknown,
  fieldName: string,
): ParsedImageData {
  if (typeof value !== "string" || value.length === 0) {
    throw new ValidationError(`Missing or invalid ${fieldName}`);
  }
  if (value.length > MAX_IMAGE_DATA_LENGTH) {
    throw new ValidationError(
      `${fieldName} exceeds maximum allowed payload size`,
    );
  }
  const match = DATA_URI_REGEX.exec(value);
  if (!match) {
    throw new ValidationError(
      `Invalid ${fieldName} format; expected base64 png, jpeg, or webp data URI`,
    );
  }
  return {
    mimeType: match[1] as ParsedImageData["mimeType"],
    base64Data: match[2],
  };
}

/**
 * Validate and normalize the /api/generate JSON payload.
 */
export function validateGenerateRequest(raw: unknown): ValidatedGenerateRequest {
  if (!raw || typeof raw !== "object") {
    throw new ValidationError("Request body must be a JSON object");
  }
  const body = raw as RawGenerateBody;

  const sketch = parseImageDataUri(body.imageData, "imageData");

  let previousImage: ParsedImageData | null = null;
  if (body.previousImageData !== undefined && body.previousImageData !== null && body.previousImageData !== "") {
    previousImage = parseImageDataUri(body.previousImageData, "previousImageData");
  }

  let styleId = "auto";
  if (typeof body.style === "string" && body.style.trim().length > 0) {
    styleId = getStylePreset(body.style.trim()).id;
  }

  let userPrompt = "";
  if (body.prompt !== undefined && body.prompt !== null) {
    if (typeof body.prompt !== "string") {
      throw new ValidationError("prompt must be a string");
    }
    userPrompt = body.prompt.trim().slice(0, MAX_PROMPT_LENGTH);
  }

  let model = DEFAULT_IMAGE_MODEL;
  if (body.model !== undefined && body.model !== null && body.model !== "") {
    if (typeof body.model !== "string") {
      throw new ValidationError("model must be a string");
    }
    const candidate = body.model.trim();
    if (
      candidate.length > MAX_MODEL_ID_LENGTH ||
      !MODEL_ID_REGEX.test(candidate)
    ) {
      throw new ValidationError("Invalid Gemini model identifier");
    }
    model = candidate;
  }

  return {
    sketch,
    previousImage,
    styleId,
    userPrompt,
    model,
  };
}

/**
 * Build the generation prompt combining sketch preservation, style preset, and user direction.
 */
export function buildGeminiPrompt(
  styleId: string,
  userPrompt: string,
  hasPreviousImage: boolean,
): string {
  const preset = getStylePreset(styleId);
  const lines = [
    "Image 1 is the hand-drawn sketch provided by the user.",
    hasPreviousImage
      ? "Image 2 is the previously generated artwork to refine and evolve based on the updated sketch in Image 1."
      : "",
    "",
    "**Requirements**:",
    "1. Preserve the exact composition, structure, proportions, and scale of the sketch in Image 1.",
    `2. Visual style direction (${preset.label}): ${preset.instruction}`,
    userPrompt ? `3. Additional user direction: ${userPrompt}` : "",
    hasPreviousImage
      ? "4. Maintain visual continuity with Image 2 while cleanly incorporating all new or modified strokes from Image 1."
      : "4. Produce a finished, cohesive artwork with no stray UI borders or text artifacts unless explicitly drawn.",
  ];

  return lines.filter((line) => line !== "").join("\n");
}

/**
 * Build Gemini Content[] array with inline image parts and text instructions.
 */
export function buildGeminiContents(req: ValidatedGenerateRequest): Content[] {
  const parts: Part[] = [
    {
      inlineData: {
        data: req.sketch.base64Data,
        mimeType: req.sketch.mimeType,
      },
    },
  ];

  if (req.previousImage) {
    parts.push({
      inlineData: {
        data: req.previousImage.base64Data,
        mimeType: req.previousImage.mimeType,
      },
    });
  }

  parts.push({
    text: buildGeminiPrompt(
      req.styleId,
      req.userPrompt,
      req.previousImage !== null,
    ),
  });

  return [
    {
      role: "user",
      parts,
    },
  ];
}

/**
 * Decode a base64 string into bytes without relying on Node-only globals.
 */
export function decodeBase64ToBytes(base64Data: string): Uint8Array {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Call Gemini image generation via @google/genai and extract the generated image bytes.
 */
export async function generateSketchArtwork(
  apiKey: string,
  req: ValidatedGenerateRequest,
): Promise<GeneratedImageResult> {
  const ai = new GoogleGenAI({ apiKey });
  const contents = buildGeminiContents(req);

  const response = await ai.models.generateContent({
    model: req.model,
    contents,
    config: {
      responseModalities: [Modality.IMAGE],
    },
  });

  const candidate = response.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  const imagePart = parts.find(
    (part) => Boolean(part.inlineData?.data),
  );

  if (!imagePart?.inlineData?.data) {
    const textHint = parts
      .map((p) => p.text)
      .filter(Boolean)
      .join(" ")
      .slice(0, 200);
    throw new Error(
      textHint
        ? `Model returned no image data: ${textHint}`
        : "No image data returned from AI model",
    );
  }

  return {
    bytes: decodeBase64ToBytes(imagePart.inlineData.data),
    mimeType: imagePart.inlineData.mimeType || "image/png",
    model: req.model,
  };
}

interface GoogleModelsApiItem {
  name?: string;
  displayName?: string;
  description?: string;
  supportedGenerationMethods?: string[];
}

/**
 * Query Google Gemini's live models endpoint and merge any image-capable models with curated presets.
 */
export async function fetchLiveImageModels(
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<ModelOption[]> {
  const res = await fetchFn(
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
    {
      headers: {
        "x-goog-api-key": apiKey,
      },
    },
  );

  if (!res.ok) {
    throw new Error(`Failed to list live Gemini models (HTTP ${res.status})`);
  }

  const data = (await res.json()) as { models?: GoogleModelsApiItem[] };
  const curatedMap = new Map<string, ModelOption>(
    IMAGE_MODELS.map((m) => [m.id, m]),
  );

  const liveModels: ModelOption[] = [...IMAGE_MODELS];

  for (const item of data.models ?? []) {
    const rawName = item.name ?? "";
    const id = rawName.replace(/^models\//, "");
    if (!id || curatedMap.has(id)) continue;

    const lower = `${id} ${item.displayName ?? ""} ${item.description ?? ""}`.toLowerCase();
    const isImageModel =
      lower.includes("image") ||
      lower.includes("banana") ||
      lower.includes("imagen");

    if (!isImageModel) continue;

    liveModels.push({
      id,
      label: item.displayName || id,
      badge: "Live",
      description: item.description?.slice(0, 140) || "Discovered from Gemini API",
      source: "live",
    });
  }

  return liveModels;
}
