# Trace AI Studio (`tracey-mctraceface`)

Modernized Cloudflare Workers edition of **Tracey McTraceface (Trace AI)** — an interactive sketch-to-artwork studio powered by **Vite + TypeScript + Hono + Workers Static Assets** and **Google Gemini (`gemini-nano-banana-2.1`)**.

- **Staging URL:** `https://tracey-mctraceface.kinlan-test.workers.dev`

## Architecture

- **Frontend (`index.html`, `src/client/*`)**: Bundled by Vite and served directly at the edge via **Workers Static Assets** (zero external CDN scripts, zero `esm.town` / `val.run` dependencies).
- **API Worker (`src/worker/*`)**: Hono HTTP handler on `/api/*` (`run_worker_first: ["/api/*"]`) handling:
  - `GET /api/health` — runtime status, default model, and server-key capability flags
  - `GET /api/models` — curated image model & style catalog, plus `?live=1` live Gemini model discovery
  - `POST /api/generate` — sketch-to-image & iterative editing via `@google/genai`
- **Shared Catalog (`src/shared/catalog.ts`)**: Single source of truth for model IDs, style presets, and payload limits.

## Key Improvements Over Val Town Version

- **Model Upgrade**: Upgraded default from `gemini-2.5-flash-image-preview` to **`gemini-nano-banana-2.1`**, with model selector, live model discovery, and custom model ID input.
- **CSRF Security Fix**: Eliminated cookie-based BYOK transmission (`gemini_api_key` cookie is actively purged on load). Client sends BYOK keys over HTTPS via the `X-Gemini-Api-Key` header, stored in `localStorage` or `sessionStorage`.
- **Token-Gated Server Secret**: `env.GEMINI_API_KEY` is never exposed to unauthenticated internet traffic; it can only be used if `env.ACCESS_TOKEN` is also configured and matched via constant-time `crypto.subtle.timingSafeEqual` over `X-Access-Token` / `Authorization: Bearer`.
- **Studio Features**:
  - Split-pane Sketch Pad & AI Output viewer (stacked on mobile)
  - Pressure-sensitive pointer drawing (`Pen` & `Eraser`) with coalesced events and Bezier smoothing
  - 40-step Undo/Redo stack (`Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`)
  - 8 Artist Style Presets + custom prompt guidance
  - Reference tracing layer (file picker or drag-and-drop) with opacity slider
  - Iterative **Re-trace Output** & **Carry over AI** refinement
  - Interactive **Before / After** split comparison slider & **Trace Overlay** mode
  - Local artwork gallery persisted in browser **IndexedDB** (with `localStorage` fallback)
- **Accessibility & Theming**:
  - `light-dark()` + `color-scheme: light dark` with manual System/Light/Dark override
  - Native `<dialog closedby="any">` modals with Safari light-dismiss fallback
  - Semantic landmarks, explicit `<label for>`, `aria-live="polite"` status banner, `:focus-visible`, and keyboard shortcuts

## Commands

```bash
npm install          # Install dependencies
npm run dev          # Start Vite + Cloudflare Workers local dev server
npm run typecheck    # Run TypeScript strict type checking
npm test             # Run Vitest unit tests
npm run build        # Build client assets and Worker bundle
npm run deploy       # Build and deploy to Cloudflare Workers
```

## Secrets

Configure secrets via Wrangler (never in `wrangler.jsonc` or git):

- `GEMINI_API_KEY` — Optional server-side Gemini API key (dormant unless `ACCESS_TOKEN` is also set).
- `ACCESS_TOKEN` — Optional shared access token required in `X-Access-Token` or `Authorization: Bearer` to authorize server-side `GEMINI_API_KEY` usage.

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put ACCESS_TOKEN
```

## Cutover Checklist (`tracey-mctraceface.val.run`)

1. Confirm `https://tracey-mctraceface.kinlan-test.workers.dev` passes health, UI, and generation smoke tests.
2. Decide whether to keep BYOK-only (`ACCESS_TOKEN` unset) or enable gated demo access (`npx wrangler secret put ACCESS_TOKEN`).
3. Set up the redirect or custom domain cutover from `tracey-mctraceface.val.run` to the Cloudflare Worker URL (`set_val_redirect` on `paulkinlan/tracey-mctraceface` once ready).
4. Verify `https://tracey-mctraceface.val.run/` redirects cleanly and update `migration-tracker.html` / `tracker-data.json` via the main coordinator.
