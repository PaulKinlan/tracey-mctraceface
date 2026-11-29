export interface ModelOption {
  id: string;
  label: string;
  badge: string;
  description: string;
  source?: "curated" | "live";
}

export interface StylePreset {
  id: string;
  label: string;
  description: string;
  instruction: string;
}

export const DEFAULT_IMAGE_MODEL = "gemini-nano-banana-2.1";

export const IMAGE_MODELS: readonly ModelOption[] = [
  {
    id: "gemini-nano-banana-2.1",
    label: "Gemini Nano Banana 2.1",
    badge: "Latest",
    description: "Default Nov 2026 fast high-detail sketch-to-image & editing model",
    source: "curated",
  },
  {
    id: "gemini-2.5-flash-image",
    label: "Gemini 2.5 Flash Image",
    badge: "GA",
    description: "General availability Flash image generation fallback",
    source: "curated",
  },
  {
    id: "gemini-2.5-flash-image-preview",
    label: "Gemini 2.5 Flash Image Preview",
    badge: "Legacy",
    description: "Original Val Town model kept for comparison",
    source: "curated",
  },
] as const;

export const STYLE_PRESETS: readonly StylePreset[] = [
  {
    id: "auto",
    label: "Auto / Creative",
    description: "Balanced, vibrant, richly detailed illustration",
    instruction:
      "Transform the sketch into a rich, cohesive, vibrant artwork while preserving the exact composition, scale, and line structure.",
  },
  {
    id: "oil-painting",
    label: "Oil Painting",
    description: "Expressive impasto brushwork on linen canvas",
    instruction:
      "Render as a rich oil painting on textured linen canvas with expressive brushstrokes, impasto highlights, and luminous gallery lighting.",
  },
  {
    id: "studio-photo",
    label: "Studio Photo",
    description: "Photorealistic materials & softbox depth",
    instruction:
      "Render as a crisp photorealistic studio photograph with realistic materials, soft directional lighting, natural shadows, and subtle depth of field.",
  },
  {
    id: "3d-clay",
    label: "3D Clay",
    description: "Handcrafted tactile claymation miniature",
    instruction:
      "Render as a handcrafted 3D clay sculpture with tactile matte surfaces, soft studio diorama lighting, and playful depth.",
  },
  {
    id: "ink-illustration",
    label: "Ink Illustration",
    description: "Editorial pen linework & crosshatching",
    instruction:
      "Render as a refined editorial ink illustration with crisp dip-pen contours, expressive crosshatching, and restrained tonal washes.",
  },
  {
    id: "watercolor",
    label: "Watercolor",
    description: "Translucent washes on cold-press paper",
    instruction:
      "Render as a luminous watercolor painting on textured cold-press cotton paper with translucent washes, pigment blooms, and delicate ink edges.",
  },
  {
    id: "pixel-art",
    label: "Pixel Art",
    description: "Crisp 16-bit retro pixel grid & dithering",
    instruction:
      "Render as crisp 16-bit pixel art with clean pixel clusters, deliberate retro palette, and classic shading without blurry anti-aliasing.",
  },
  {
    id: "blueprint",
    label: "Blueprint",
    description: "Precision cyanotype architectural drafting",
    instruction:
      "Render as a precision technical architectural blueprint on deep Prussian blue cyanotype paper with crisp white drafting lines, grid ticks, and schematic shading.",
  },
] as const;

export const ALLOWED_CANVAS_SIZES = [512, 768, 1024] as const;
export type CanvasSize = (typeof ALLOWED_CANVAS_SIZES)[number];

export const MAX_IMAGE_DATA_LENGTH = 8 * 1024 * 1024;
export const MAX_PROMPT_LENGTH = 500;
export const MAX_MODEL_ID_LENGTH = 120;

export function getStylePreset(styleId: string | undefined): StylePreset {
  return (
    STYLE_PRESETS.find((preset) => preset.id === styleId) ?? STYLE_PRESETS[0]
  );
}
