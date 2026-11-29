# Trace AI Studio (`tracey-mctraceface`)

An interactive sketch-to-artwork studio built on **Cloudflare Workers**, **Workers Static Assets**, **Hono**, and **Google Gemini** (`@google/genai`). Draw freehand or trace over a reference image on a pressure-sensitive HTML canvas, apply one of 8 artist style presets plus custom prompt guidance, iteratively refine generated outputs, and compare before/after results directly in the browser.

**Live:** [https://tracey-mctraceface.kinlan-test.workers.dev](https://tracey-mctraceface.kinlan-test.workers.dev)

## Features

- **Sketch-to-Artwork & Iterative Refinement:** Transforms canvas sketches into full artworks using Google Gemini (`gemini-nano-banana-2.1` default, with selectable `gemini-2.5-flash-image`, custom model IDs, and live Gemini model discovery via `GET /api/models?live=1`).
- **8 Built-in Artist Style Presets:** Auto / Creative, Oil Painting, Studio Photo, 3D Clay, Ink Illustration, Watercolor, Pixel Art, and Blueprint — combinable with up to 500 characters of custom prompt guidance.
- **Responsive Drawing Studio:**
  - Split-pane Sketch Pad and AI Output viewer (stacks cleanly on mobile) at selectable `512`, `768`, or `1024` px canvas resolutions.
  - Pressure-sensitive pointer drawing (`Pen` & `Eraser`) with coalesced pointer events and Bezier smoothing.
  - 40-step Undo/Redo stack (`Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`).
  - Reference tracing layer (file upload or drag-and-drop) with adjustable opacity slider.
  - **Re-trace Output** and **Carry over AI** iterative refinement workflows, plus interactive **Before/After** split comparison and **Trace Overlay** inspection.
  - Client-side artwork gallery persisted in browser **IndexedDB** (with `localStorage` fallback).
- **BYOK-First, CSRF-Safe Authentication:**
  - Users supply their own Gemini API key in Settings; it is stored locally in browser storage and sent strictly via the `X-Gemini-Api-Key` HTTPS header (never in cookies).
  - Optional server-side `GEMINI_API_KEY` remains dormant unless `ACCESS_TOKEN` is also configured and matched using constant-time SHA-256 + `timingSafeEqual` over `X-Access-Token` or `Authorization: Bearer`.
- **Modern Accessible UI:** `light-dark()` + `color-scheme: light dark` with manual System/Light/Dark override, native `<dialog closedby="any">` modals, semantic landmarks, `aria-live="polite"` status announcements, and `:focus-visible` outlines.

## Architecture & Cloudflare Bindings

Vite bundles the zero-framework TypeScript frontend for Cloudflare Workers Static Assets, while `run_worker_first: ["/api/*"]` routes API requests directly to the Hono Worker.

| Resource | Binding | Configuration | Purpose |
| --- | --- | --- | --- |
| **Static Assets** | `ASSETS` | `run_worker_first: ["/api/*"]` | Serves Vite-built studio frontend from the Cloudflare edge |
| **Observability** | — | `observability.logs` | Structured JSON generation latency, model, and error telemetry |

### Project Structure

```text
├── index.html                  # Studio UI shell
├── src/
│   ├── client/                 # Canvas engine, API client, dialogs, IndexedDB gallery, CSS
│   ├── shared/catalog.ts       # Model catalog, 8 style presets & payload validation limits
│   └── worker/
│       ├── index.ts            # Hono Worker API entrypoint
│       ├── auth.ts             # BYOK header & timing-safe ACCESS_TOKEN authentication
│       └── gemini.ts           # @google/genai sketch generation & live model discovery
└── test/worker.test.ts         # Vitest Worker API & auth tests
```

## API Reference

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{ status, timestamp, defaultModel, serverKeyConfigured, serverAccessEnabled }` |
| `GET` | `/api/models` | Public (`?live=1` requires auth) | Returns curated image models & 8 style presets; `?live=1` queries live Gemini image models |
| `POST` | `/api/generate` | `X-Gemini-Api-Key` or `ACCESS_TOKEN` | Generates artwork from a base64 canvas sketch (and optional previous AI image) and returns raw image bytes with `X-Model-Used` and `X-Auth-Mode` headers |

### Examples

```bash
# Inspect health and default model
curl https://tracey-mctraceface.kinlan-test.workers.dev/api/health

# Fetch curated models and style presets
curl https://tracey-mctraceface.kinlan-test.workers.dev/api/models

# Discover live image models using BYOK header
curl "https://tracey-mctraceface.kinlan-test.workers.dev/api/models?live=1" \
  -H "X-Gemini-Api-Key: $GEMINI_API_KEY"
```

## Configuration

### Worker Secrets (Optional)

By default the studio runs in **BYOK (Bring Your Own Key)** mode with zero secrets required. To optionally enable gated server-side generation, set **both** secrets via Wrangler:

| Secret | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Optional | Server-side Gemini API key (unused unless `ACCESS_TOKEN` is also configured) |
| `ACCESS_TOKEN` | Optional | Shared token required in `X-Access-Token` or `Authorization: Bearer` to unlock server-side `GEMINI_API_KEY` |

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put ACCESS_TOKEN
```

## Local Development, Testing & Deployment

```bash
npm install

# Start Vite + Cloudflare Workers local dev server
npm run dev

# Verification
npm run typecheck    # Strict TypeScript checks (worker + client tsconfigs)
npm test             # Run Vitest unit & route tests
npm run cf-typegen   # Regenerate Worker types
```

### Deployment

```bash
npm run build        # Build static assets + Worker bundle
npm run deploy       # Build and deploy to Cloudflare Workers
```
