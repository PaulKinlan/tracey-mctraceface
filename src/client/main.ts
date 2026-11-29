import {
  DEFAULT_IMAGE_MODEL,
  IMAGE_MODELS,
  STYLE_PRESETS,
  getStylePreset,
  type ModelOption,
} from "../shared/catalog";
import { fetchHealth, fetchModels, generateArtwork } from "./api";
import { SketchCanvasController, type DrawingTool } from "./canvas";
import { enableDialogLightDismiss } from "./dialogs";
import {
  blobToDataUrl,
  clearCredentials,
  clearGalleryItems,
  deleteGalleryItem,
  isApiKeyRemembered,
  listGalleryItems,
  loadCredentials,
  loadPreferences,
  purgeLegacyApiKeyCookie,
  saveCredentials,
  saveGalleryItem,
  savePreferences,
  type GalleryItem,
  type UserPreferences,
} from "./storage";

const PALETTE_SWATCHES = [
  { color: "#111827", label: "Ink Black" },
  { color: "#475569", label: "Slate" },
  { color: "#dc2626", label: "Crimson" },
  { color: "#ea580c", label: "Amber" },
  { color: "#16a34a", label: "Emerald" },
  { color: "#2563eb", label: "Cobalt" },
  { color: "#7c3aed", label: "Violet" },
  { color: "#ffffff", label: "Chalk White" },
];

type ViewMode = "ai" | "compare" | "overlay";

const DEFAULT_PREFS: UserPreferences = {
  theme: "system",
  model: DEFAULT_IMAGE_MODEL,
  customModel: "",
  styleId: "auto",
  brushSize: 4,
  brushColor: "#111827",
  pressureEnabled: true,
  autoGenerate: true,
  canvasSize: 1024,
};

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

class TraceStudioApp {
  private prefs: UserPreferences;
  private canvasCtrl: SketchCanvasController;
  private models: ModelOption[] = [...IMAGE_MODELS];

  private serverAccessEnabled = false;

  private viewMode: ViewMode = "ai";
  private currentAbort: AbortController | null = null;
  private autoGenTimer: number | null = null;
  private requestSeq = 0;

  private currentOutputUrl: string | null = null;
  private currentOutputDataUrl: string | null = null;
  private refObjectUrl: string | null = null;

  // DOM references
  private readonly authStatusPill = byId<HTMLDivElement>("authStatusPill");
  private readonly authStatusText = byId<HTMLSpanElement>("authStatusText");
  private readonly themeSelect = byId<HTMLSelectElement>("themeSelect");
  private readonly statusBanner = byId<HTMLDivElement>("statusBanner");
  private readonly statusSpinner = byId<HTMLSpanElement>("statusSpinner");
  private readonly statusBannerText = byId<HTMLSpanElement>("statusBannerText");

  private readonly toolPenBtn = byId<HTMLButtonElement>("toolPenBtn");
  private readonly toolEraserBtn = byId<HTMLButtonElement>("toolEraserBtn");
  private readonly undoBtn = byId<HTMLButtonElement>("undoBtn");
  private readonly redoBtn = byId<HTMLButtonElement>("redoBtn");
  private readonly historyCount = byId<HTMLSpanElement>("historyCount");
  private readonly colorSwatches = byId<HTMLDivElement>("colorSwatches");
  private readonly brushColorPicker = byId<HTMLInputElement>("brushColorPicker");
  private readonly brushSizeInput = byId<HTMLInputElement>("brushSizeInput");
  private readonly brushSizeValue = byId<HTMLElement>("brushSizeValue");
  private readonly brushPreviewDot = byId<HTMLSpanElement>("brushPreviewDot");
  private readonly pressureToggle = byId<HTMLInputElement>("pressureToggle");
  private readonly canvasSizeSelect = byId<HTMLSelectElement>("canvasSizeSelect");

  private readonly refImageInput = byId<HTMLInputElement>("refImageInput");
  private readonly refOpacityInput = byId<HTMLInputElement>("refOpacityInput");
  private readonly clearRefBtn = byId<HTMLButtonElement>("clearRefBtn");
  private readonly refBgImage = byId<HTMLImageElement>("refBgImage");
  private readonly clearCanvasBtn = byId<HTMLButtonElement>("clearCanvasBtn");

  private readonly styleSelect = byId<HTMLSelectElement>("styleSelect");
  private readonly modelSelect = byId<HTMLSelectElement>("modelSelect");
  private readonly customModelInput = byId<HTMLInputElement>("customModelInput");
  private readonly refreshModelsBtn = byId<HTMLButtonElement>("refreshModelsBtn");
  private readonly promptInput = byId<HTMLInputElement>("promptInput");
  private readonly autoGenerateToggle = byId<HTMLInputElement>("autoGenerateToggle");
  private readonly carryoverToggle = byId<HTMLInputElement>("carryoverToggle");
  private readonly generateBtn = byId<HTMLButtonElement>("generateBtn");

  private readonly sketchStage = byId<HTMLDivElement>("sketchStage");
  private readonly sketchCanvas = byId<HTMLCanvasElement>("sketchCanvas");
  private readonly generationOverlay = byId<HTMLDivElement>("generationOverlay");
  private readonly pointerMeta = byId<HTMLSpanElement>("pointerMeta");
  private readonly canvasDimsLabel = byId<HTMLSpanElement>("canvasDimsLabel");

  private readonly outputPlaceholder = byId<HTMLDivElement>("outputPlaceholder");
  private readonly placeholderModelName = byId<HTMLElement>("placeholderModelName");
  private readonly outputViewer = byId<HTMLDivElement>("outputViewer");
  private readonly aiOutputImage = byId<HTMLImageElement>("aiOutputImage");
  private readonly compareSketchImage = byId<HTMLImageElement>("compareSketchImage");
  private readonly compareDivider = byId<HTMLDivElement>("compareDivider");
  private readonly compareSliderRow = byId<HTMLDivElement>("compareSliderRow");
  private readonly compareRange = byId<HTMLInputElement>("compareRange");
  private readonly comparePercent = byId<HTMLSpanElement>("comparePercent");
  private readonly outputMeta = byId<HTMLSpanElement>("outputMeta");
  private readonly retraceBtn = byId<HTMLButtonElement>("retraceBtn");
  private readonly downloadBtn = byId<HTMLButtonElement>("downloadBtn");

  private readonly galleryGrid = byId<HTMLDivElement>("galleryGrid");
  private readonly galleryEmpty = byId<HTMLParagraphElement>("galleryEmpty");
  private readonly clearHistoryBtn = byId<HTMLButtonElement>("clearHistoryBtn");

  // Dialogs
  private readonly apiKeyDialog = byId<HTMLDialogElement>("apiKeyDialog");
  private readonly apiKeyForm = byId<HTMLFormElement>("apiKeyForm");
  private readonly apiKeyInput = byId<HTMLInputElement>("apiKeyInput");
  private readonly accessTokenInput = byId<HTMLInputElement>("accessTokenInput");
  private readonly rememberKeyCheckbox = byId<HTMLInputElement>("rememberKeyCheckbox");
  private readonly toggleKeyVisibilityBtn = byId<HTMLButtonElement>("toggleKeyVisibilityBtn");
  private readonly existingKeyBanner = byId<HTMLDivElement>("existingKeyBanner");
  private readonly removeKeyBtn = byId<HTMLButtonElement>("removeKeyBtn");
  private readonly serverKeyNotice = byId<HTMLParagraphElement>("serverKeyNotice");
  private readonly apiKeyError = byId<HTMLParagraphElement>("apiKeyError");
  private readonly helpDialog = byId<HTMLDialogElement>("helpDialog");

  constructor() {
    purgeLegacyApiKeyCookie();
    this.prefs = loadPreferences(DEFAULT_PREFS);

    this.sketchCanvas.width = this.prefs.canvasSize;
    this.sketchCanvas.height = this.prefs.canvasSize;

    this.canvasCtrl = new SketchCanvasController(this.sketchCanvas, {
      onStrokeComplete: () => this.scheduleAutoGenerate(),
      onHistoryChange: ({ canUndo, canRedo, stepCount }) => {
        this.undoBtn.disabled = !canUndo;
        this.redoBtn.disabled = !canRedo;
        this.historyCount.textContent = `${stepCount} ${stepCount === 1 ? "step" : "steps"}`;
      },
      onEmptyChange: (isEmpty) => {
        this.clearCanvasBtn.disabled = isEmpty;
        this.generateBtn.disabled = isEmpty;
      },
      onPointerMeta: ({ pointerType, pressure }) => {
        const pct = Math.round(pressure * 100);
        this.pointerMeta.textContent = `Input: ${pointerType} · pressure ${pct}%`;
      },
    });

    this.init();
  }

  private async init(): Promise<void> {
    this.applyTheme(this.prefs.theme);
    this.themeSelect.value = this.prefs.theme;

    this.renderSwatches();
    this.renderStyles();
    this.renderModels();
    this.syncControlsFromPrefs();
    this.bindEvents();

    enableDialogLightDismiss(this.apiKeyDialog);
    enableDialogLightDismiss(this.helpDialog);

    await Promise.all([this.refreshServerStatus(), this.refreshGallery()]);
    this.updateAuthBadge();
  }

  private applyTheme(theme: UserPreferences["theme"]): void {
    if (theme === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = theme;
    }
  }

  private renderSwatches(): void {
    this.colorSwatches.innerHTML = "";
    for (const swatch of PALETTE_SWATCHES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch-btn";
      btn.style.backgroundColor = swatch.color;
      btn.title = swatch.label;
      btn.setAttribute("aria-label", `Brush color: ${swatch.label}`);
      btn.dataset.color = swatch.color;
      btn.addEventListener("click", () => {
        this.setBrushColor(swatch.color);
        this.setTool("pen");
      });
      this.colorSwatches.appendChild(btn);
    }
  }

  private renderStyles(): void {
    this.styleSelect.innerHTML = "";
    for (const preset of STYLE_PRESETS) {
      const opt = document.createElement("option");
      opt.value = preset.id;
      opt.textContent = `${preset.label} — ${preset.description}`;
      this.styleSelect.appendChild(opt);
    }
  }

  private renderModels(): void {
    const currentSelection = this.modelSelect.value || this.prefs.model;
    this.modelSelect.innerHTML = "";

    for (const model of this.models) {
      const opt = document.createElement("option");
      opt.value = model.id;
      opt.textContent = `${model.label} [${model.badge}]`;
      this.modelSelect.appendChild(opt);
    }

    const customOpt = document.createElement("option");
    customOpt.value = "__custom__";
    customOpt.textContent = "Custom model ID…";
    this.modelSelect.appendChild(customOpt);

    const hasMatch = this.models.some((m) => m.id === currentSelection);
    if (hasMatch) {
      this.modelSelect.value = currentSelection;
      this.customModelInput.hidden = true;
    } else if (this.prefs.customModel) {
      this.modelSelect.value = "__custom__";
      this.customModelInput.value = this.prefs.customModel;
      this.customModelInput.hidden = false;
    } else {
      this.modelSelect.value = DEFAULT_IMAGE_MODEL;
      this.customModelInput.hidden = true;
    }

    this.placeholderModelName.textContent = this.getActiveModelId();
  }

  private syncControlsFromPrefs(): void {
    this.styleSelect.value = getStylePreset(this.prefs.styleId).id;
    this.brushSizeInput.value = String(this.prefs.brushSize);
    this.setBrushSize(this.prefs.brushSize);
    this.setBrushColor(this.prefs.brushColor);
    this.pressureToggle.checked = this.prefs.pressureEnabled;
    this.canvasCtrl.setPressureEnabled(this.prefs.pressureEnabled);
    this.autoGenerateToggle.checked = this.prefs.autoGenerate;
    this.canvasSizeSelect.value = String(this.prefs.canvasSize);
    this.canvasDimsLabel.textContent = `${this.prefs.canvasSize} × ${this.prefs.canvasSize} px`;
  }

  private bindEvents(): void {
    this.themeSelect.addEventListener("change", () => {
      const val = this.themeSelect.value as UserPreferences["theme"];
      this.prefs.theme = val;
      this.applyTheme(val);
      savePreferences(this.prefs);
    });

    this.toolPenBtn.addEventListener("click", () => this.setTool("pen"));
    this.toolEraserBtn.addEventListener("click", () => this.setTool("eraser"));
    this.undoBtn.addEventListener("click", () => this.canvasCtrl.undo());
    this.redoBtn.addEventListener("click", () => this.canvasCtrl.redo());

    this.brushColorPicker.addEventListener("input", () => {
      this.setBrushColor(this.brushColorPicker.value);
      this.setTool("pen");
    });

    this.brushSizeInput.addEventListener("input", () => {
      this.setBrushSize(Number(this.brushSizeInput.value));
    });

    this.pressureToggle.addEventListener("change", () => {
      this.prefs.pressureEnabled = this.pressureToggle.checked;
      this.canvasCtrl.setPressureEnabled(this.prefs.pressureEnabled);
      savePreferences(this.prefs);
    });

    this.canvasSizeSelect.addEventListener("change", () => {
      const size = Number(this.canvasSizeSelect.value);
      this.prefs.canvasSize = size;
      savePreferences(this.prefs);
      this.canvasCtrl.resize(size);
      this.canvasDimsLabel.textContent = `${size} × ${size} px`;
    });

    this.refImageInput.addEventListener("change", () => {
      const file = this.refImageInput.files?.[0];
      if (file) {
        this.loadReferenceFile(file);
      }
      this.refImageInput.value = "";
    });

    this.refOpacityInput.addEventListener("input", () => {
      this.refBgImage.style.opacity = String(Number(this.refOpacityInput.value) / 100);
    });

    this.clearRefBtn.addEventListener("click", () => this.clearReferenceImage());

    // Drag & drop image onto sketch stage
    this.sketchStage.addEventListener("dragover", (e) => {
      e.preventDefault();
      this.sketchStage.classList.add("drag-over");
    });
    this.sketchStage.addEventListener("dragleave", () => {
      this.sketchStage.classList.remove("drag-over");
    });
    this.sketchStage.addEventListener("drop", (e) => {
      e.preventDefault();
      this.sketchStage.classList.remove("drag-over");
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith("image/")) {
        this.loadReferenceFile(file);
      }
    });

    this.clearCanvasBtn.addEventListener("click", () => this.clearAll());

    this.styleSelect.addEventListener("change", () => {
      this.prefs.styleId = this.styleSelect.value;
      savePreferences(this.prefs);
    });

    this.modelSelect.addEventListener("change", () => {
      const val = this.modelSelect.value;
      if (val === "__custom__") {
        this.customModelInput.hidden = false;
        this.customModelInput.focus();
      } else {
        this.customModelInput.hidden = true;
        this.prefs.model = val;
        savePreferences(this.prefs);
      }
      this.placeholderModelName.textContent = this.getActiveModelId();
    });

    this.customModelInput.addEventListener("input", () => {
      this.prefs.customModel = this.customModelInput.value.trim();
      savePreferences(this.prefs);
      this.placeholderModelName.textContent = this.getActiveModelId();
    });

    this.refreshModelsBtn.addEventListener("click", () => this.refreshLiveModels());

    this.autoGenerateToggle.addEventListener("change", () => {
      this.prefs.autoGenerate = this.autoGenerateToggle.checked;
      savePreferences(this.prefs);
    });

    this.generateBtn.addEventListener("click", () => this.triggerGenerate(true));

    // View mode buttons
    document.querySelectorAll<HTMLButtonElement>("[data-view-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.viewMode as ViewMode;
        this.setViewMode(mode);
      });
    });

    this.compareRange.addEventListener("input", () => {
      const pct = `${this.compareRange.value}%`;
      this.outputViewer.style.setProperty("--compare-split", pct);
      this.comparePercent.textContent = pct;
    });

    this.retraceBtn.addEventListener("click", () => {
      if (!this.currentOutputDataUrl) return;
      this.setReferenceImageSrc(this.currentOutputDataUrl, false);
      this.canvasCtrl.clear();
      this.carryoverToggle.checked = true;
      this.setBanner("AI artwork loaded as tracing reference. Draw over it and generate!", "success");
    });

    this.downloadBtn.addEventListener("click", () => this.downloadCurrentOutput());

    this.clearHistoryBtn.addEventListener("click", async () => {
      await clearGalleryItems();
      await this.refreshGallery();
      this.setBanner("Local studio history cleared.", "success");
    });

    // Dialog controls
    byId<HTMLButtonElement>("openApiKeyBtn").addEventListener("click", () =>
      this.openApiKeyDialog(),
    );
    byId<HTMLButtonElement>("closeApiKeyDialogBtn").addEventListener("click", () =>
      this.apiKeyDialog.close(),
    );
    byId<HTMLButtonElement>("cancelApiKeyBtn").addEventListener("click", () =>
      this.apiKeyDialog.close(),
    );

    this.toggleKeyVisibilityBtn.addEventListener("click", () => {
      const isHidden = this.apiKeyInput.type === "password";
      this.apiKeyInput.type = isHidden ? "text" : "password";
      this.toggleKeyVisibilityBtn.textContent = isHidden ? "Hide" : "Show";
      this.toggleKeyVisibilityBtn.setAttribute("aria-pressed", String(isHidden));
    });

    this.removeKeyBtn.addEventListener("click", () => {
      clearCredentials();
      this.apiKeyInput.value = "";
      this.accessTokenInput.value = "";
      this.updateAuthBadge();
      this.apiKeyDialog.close();
      this.setBanner("Saved API credentials removed from browser.", "success");
    });

    this.apiKeyForm.addEventListener("submit", (e) => {
      e.preventDefault();
      this.handleSaveApiKey();
    });

    byId<HTMLButtonElement>("openHelpBtn").addEventListener("click", () => {
      this.helpDialog.showModal();
    });
    byId<HTMLButtonElement>("closeHelpDialogBtn").addEventListener("click", () =>
      this.helpDialog.close(),
    );
    byId<HTMLButtonElement>("doneHelpBtn").addEventListener("click", () =>
      this.helpDialog.close(),
    );

    // Global keyboard shortcuts
    document.addEventListener("keydown", (e) => this.handleGlobalKeyDown(e));
  }

  private handleGlobalKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    const isTypingField =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      if (isTypingField) return;
      e.preventDefault();
      if (e.shiftKey) {
        this.canvasCtrl.redo();
      } else {
        this.canvasCtrl.undo();
      }
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
      if (isTypingField) return;
      e.preventDefault();
      this.canvasCtrl.redo();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      this.triggerGenerate(true);
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      if (this.currentOutputUrl) {
        e.preventDefault();
        this.downloadCurrentOutput();
      }
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
      e.preventDefault();
      this.clearAll();
      return;
    }

    if (isTypingField || this.apiKeyDialog.open || this.helpDialog.open) {
      return;
    }

    switch (e.key) {
      case "b":
      case "B":
        this.setTool("pen");
        break;
      case "e":
      case "E":
        this.setTool("eraser");
        break;
      case "[":
        this.setBrushSize(Number(this.brushSizeInput.value) - 2);
        break;
      case "]":
        this.setBrushSize(Number(this.brushSizeInput.value) + 2);
        break;
      case "?":
        this.helpDialog.showModal();
        break;
    }
  }

  private setTool(tool: DrawingTool): void {
    this.canvasCtrl.setTool(tool);
    this.toolPenBtn.classList.toggle("active", tool === "pen");
    this.toolPenBtn.setAttribute("aria-pressed", String(tool === "pen"));
    this.toolEraserBtn.classList.toggle("active", tool === "eraser");
    this.toolEraserBtn.setAttribute("aria-pressed", String(tool === "eraser"));
  }

  private setBrushColor(color: string): void {
    this.prefs.brushColor = color;
    this.brushColorPicker.value = color;
    this.canvasCtrl.setBrushColor(color);
    this.brushPreviewDot.style.backgroundColor = color;
    this.colorSwatches
      .querySelectorAll<HTMLButtonElement>(".swatch-btn")
      .forEach((btn) => {
        btn.classList.toggle(
          "active",
          btn.dataset.color?.toLowerCase() === color.toLowerCase(),
        );
      });
    savePreferences(this.prefs);
  }

  private setBrushSize(size: number): void {
    const clamped = Math.max(1, Math.min(36, size));
    this.prefs.brushSize = clamped;
    this.brushSizeInput.value = String(clamped);
    this.brushSizeValue.textContent = `${clamped}px`;
    this.canvasCtrl.setBrushSize(clamped);
    const dotSize = Math.max(4, Math.min(24, clamped));
    this.brushPreviewDot.style.width = `${dotSize}px`;
    this.brushPreviewDot.style.height = `${dotSize}px`;
    savePreferences(this.prefs);
  }

  private loadReferenceFile(file: File): void {
    const url = URL.createObjectURL(file);
    this.setReferenceImageSrc(url, true);
    this.setBanner(`Loaded reference image: ${file.name}`, "success");
  }

  private setReferenceImageSrc(src: string, revokeOnClear: boolean): void {
    if (this.refObjectUrl) {
      URL.revokeObjectURL(this.refObjectUrl);
      this.refObjectUrl = null;
    }
    if (revokeOnClear) {
      this.refObjectUrl = src;
    }
    this.refBgImage.src = src;
    this.refBgImage.hidden = false;
    this.refBgImage.style.opacity = String(Number(this.refOpacityInput.value) / 100);
    this.refOpacityInput.disabled = false;
    this.clearRefBtn.hidden = false;
  }

  private clearReferenceImage(): void {
    if (this.refObjectUrl) {
      URL.revokeObjectURL(this.refObjectUrl);
      this.refObjectUrl = null;
    }
    this.refBgImage.removeAttribute("src");
    this.refBgImage.hidden = true;
    this.refOpacityInput.disabled = true;
    this.clearRefBtn.hidden = true;
  }

  private getActiveModelId(): string {
    if (this.modelSelect.value === "__custom__") {
      return this.customModelInput.value.trim() || DEFAULT_IMAGE_MODEL;
    }
    return this.modelSelect.value || DEFAULT_IMAGE_MODEL;
  }

  private async refreshServerStatus(): Promise<void> {
    try {
      const health = await fetchHealth();
      this.serverAccessEnabled = health.serverAccessEnabled;
      this.serverKeyNotice.textContent = health.serverAccessEnabled
        ? "This server has an optional token-gated Gemini key configured."
        : "Server-key fallback is disabled on this public deployment; use your own Gemini API key above.";
    } catch {
      // Non-fatal
    }
  }

  private async refreshLiveModels(): Promise<void> {
    const creds = loadCredentials();
    if (!creds.apiKey && !creds.accessToken) {
      this.openApiKeyDialog();
      return;
    }

    this.refreshModelsBtn.disabled = true;
    this.setBanner("Discovering live Gemini models…", "info", true);
    try {
      const data = await fetchModels(creds, true);
      this.models = data.models;
      this.renderModels();
      this.setBanner(`Loaded ${data.models.length} image models from Gemini API.`, "success");
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.setBanner(`Model discovery failed: ${msg}`, "error");
    } finally {
      this.refreshModelsBtn.disabled = false;
    }
  }

  private updateAuthBadge(): void {
    const creds = loadCredentials();
    this.authStatusPill.classList.remove("ready", "missing");
    if (creds.apiKey) {
      this.authStatusPill.classList.add("ready");
      this.authStatusText.textContent = "BYOK Key Ready";
    } else if (creds.accessToken && this.serverAccessEnabled) {
      this.authStatusPill.classList.add("ready");
      this.authStatusText.textContent = "Server Token Ready";
    } else {
      this.authStatusPill.classList.add("missing");
      this.authStatusText.textContent = "API Key Needed";
    }
  }

  private openApiKeyDialog(): void {
    const creds = loadCredentials();
    this.apiKeyError.hidden = true;
    this.apiKeyInput.value = "";
    this.accessTokenInput.value = "";
    this.rememberKeyCheckbox.checked = creds.apiKey ? isApiKeyRemembered() : true;
    this.existingKeyBanner.hidden = !creds.apiKey && !creds.accessToken;
    this.apiKeyDialog.showModal();
    this.apiKeyInput.focus();
  }

  private handleSaveApiKey(): void {
    const apiKey = this.apiKeyInput.value.trim();
    const accessToken = this.accessTokenInput.value.trim();
    const existing = loadCredentials();

    const nextApiKey = apiKey || existing.apiKey;
    const nextToken = accessToken || existing.accessToken;

    if (!nextApiKey && !nextToken) {
      this.apiKeyError.textContent = "Please enter a valid Gemini API key.";
      this.apiKeyError.hidden = false;
      return;
    }

    if (apiKey && (apiKey.length < 15 || /\s/.test(apiKey))) {
      this.apiKeyError.textContent =
        "Gemini API keys must be at least 15 characters with no spaces.";
      this.apiKeyError.hidden = false;
      return;
    }

    saveCredentials(
      {
        apiKey: nextApiKey,
        accessToken: nextToken,
      },
      this.rememberKeyCheckbox.checked,
    );

    this.updateAuthBadge();
    this.apiKeyDialog.close();
    this.setBanner("API credentials saved in browser.", "success");
  }

  private scheduleAutoGenerate(): void {
    if (!this.autoGenerateToggle.checked) return;
    if (this.autoGenTimer !== null) {
      window.clearTimeout(this.autoGenTimer);
    }
    this.autoGenTimer = window.setTimeout(() => {
      this.autoGenTimer = null;
      this.triggerGenerate(false);
    }, 900);
  }

  private async triggerGenerate(interactive: boolean): Promise<void> {
    if (this.canvasCtrl.isEmpty()) {
      if (interactive) {
        this.setBanner("Draw something on the sketch pad first.", "error");
      }
      return;
    }

    const creds = loadCredentials();
    if (!creds.apiKey && !creds.accessToken) {
      if (interactive) {
        this.openApiKeyDialog();
      } else {
        this.setBanner("Add your Gemini API key (🔑 API Key) to generate artwork.", "error");
      }
      return;
    }

    if (this.currentAbort) {
      this.currentAbort.abort();
    }
    this.currentAbort = new AbortController();
    const seq = ++this.requestSeq;

    const sketchDataUrl = this.canvasCtrl.exportSketchDataUrl();
    const model = this.getActiveModelId();
    const styleId = this.styleSelect.value;
    const prompt = this.promptInput.value.trim();

    this.setGeneratingUi(true, model);

    try {
      const result = await generateArtwork(
        {
          imageData: sketchDataUrl,
          previousImageData:
            this.carryoverToggle.checked && this.currentOutputDataUrl
              ? this.currentOutputDataUrl
              : undefined,
          style: styleId,
          prompt,
          model,
        },
        creds,
        this.currentAbort.signal,
      );

      if (seq !== this.requestSeq) return;

      const outputDataUrl = await blobToDataUrl(result.blob);
      const outputObjectUrl = URL.createObjectURL(result.blob);

      this.displayOutput(
        outputObjectUrl,
        outputDataUrl,
        sketchDataUrl,
        result.modelUsed,
        styleId,
      );

      const item: GalleryItem = {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        model: result.modelUsed,
        styleId,
        prompt,
        sketchDataUrl: this.canvasCtrl.exportThumbnailDataUrl(),
        outputDataUrl,
      };
      await saveGalleryItem(item);
      await this.refreshGallery();

      this.setBanner(
        `Generated ${getStylePreset(styleId).label} artwork with ${result.modelUsed}.`,
        "success",
      );
    } catch (error) {
      if (seq !== this.requestSeq) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      const err = error as Error & { status?: number };
      this.setBanner(`Generation failed: ${err.message}`, "error");
      if (err.status === 401 && interactive) {
        this.openApiKeyDialog();
      }
    } finally {
      if (seq === this.requestSeq) {
        this.setGeneratingUi(false, model);
      }
    }
  }

  private setGeneratingUi(active: boolean, model: string): void {
    this.sketchStage.classList.toggle("generating", active);
    this.generationOverlay.classList.toggle("active", active);
    if (active) {
      this.setBanner(`Generating with ${model}…`, "info", true);
    }
  }

  private displayOutput(
    objectUrl: string,
    dataUrl: string,
    sketchDataUrl: string,
    modelUsed: string,
    styleId: string,
  ): void {
    if (this.currentOutputUrl) {
      URL.revokeObjectURL(this.currentOutputUrl);
    }
    this.currentOutputUrl = objectUrl;
    this.currentOutputDataUrl = dataUrl;

    this.aiOutputImage.src = objectUrl;
    this.compareSketchImage.src = sketchDataUrl;

    this.outputPlaceholder.hidden = true;
    this.outputViewer.hidden = false;

    this.retraceBtn.disabled = false;
    this.downloadBtn.disabled = false;
    this.carryoverToggle.disabled = false;

    document
      .querySelectorAll<HTMLButtonElement>("[data-view-mode]")
      .forEach((btn) => {
        btn.disabled = false;
      });

    this.outputMeta.textContent = `${getStylePreset(styleId).label} · ${modelUsed}`;
    this.setViewMode(this.viewMode);
  }

  private setViewMode(mode: ViewMode): void {
    this.viewMode = mode;
    document
      .querySelectorAll<HTMLButtonElement>("[data-view-mode]")
      .forEach((btn) => {
        const active = btn.dataset.viewMode === mode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
      });

    this.outputViewer.classList.toggle("mode-compare", mode === "compare");
    this.outputViewer.classList.toggle("mode-overlay", mode === "overlay");

    const showSketchLayer = mode === "compare" || mode === "overlay";
    this.compareSketchImage.hidden = !showSketchLayer;
    this.compareDivider.hidden = mode !== "compare";
    this.compareSliderRow.hidden = mode !== "compare";
  }

  private clearAll(): void {
    if (this.autoGenTimer !== null) {
      window.clearTimeout(this.autoGenTimer);
      this.autoGenTimer = null;
    }
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
    this.requestSeq++;
    this.canvasCtrl.clear();
    this.setGeneratingUi(false, this.getActiveModelId());
    this.setBanner("Canvas cleared.", "info");
  }

  private async downloadCurrentOutput(): Promise<void> {
    if (!this.currentOutputUrl) return;
    await this.saveImageFromUrl(
      this.currentOutputUrl,
      `trace-ai-${Date.now()}.png`,
    );
  }

  private async ensurePngBlob(url: string): Promise<Blob> {
    const response = await fetch(url);
    const blob = await response.blob();
    if (blob.type === "image/png") {
      return blob;
    }

    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return blob;
      ctx.drawImage(bitmap, 0, 0);
      return await new Promise<Blob>((resolve) => {
        canvas.toBlob((pngBlob) => resolve(pngBlob ?? blob), "image/png");
      });
    } finally {
      bitmap.close();
    }
  }

  private async saveImageFromUrl(url: string, filename: string): Promise<void> {
    try {
      const blob = await this.ensurePngBlob(url);
      const picker = (window as Window & {
        showSaveFilePicker?: (opts: unknown) => Promise<{
          createWritable: () => Promise<{
            write: (data: Blob) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      }).showSaveFilePicker;

      if (picker) {
        const handle = await picker({
          suggestedName: filename,
          types: [
            {
              description: "PNG Image",
              accept: { "image/png": [".png"] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return;
      }

      const pngUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = pngUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(pngUrl);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      this.setBanner("Failed to download image.", "error");
    }
  }

  private async refreshGallery(): Promise<void> {
    const items = await listGalleryItems();
    this.galleryGrid.innerHTML = "";

    if (items.length === 0) {
      this.galleryGrid.appendChild(this.galleryEmpty);
      this.galleryEmpty.hidden = false;
      this.clearHistoryBtn.hidden = true;
      return;
    }

    this.clearHistoryBtn.hidden = false;
    for (const item of items) {
      const card = document.createElement("article");
      card.className = "gallery-card";

      const img = document.createElement("img");
      img.className = "gallery-thumb";
      img.src = item.outputDataUrl;
      img.alt = `${getStylePreset(item.styleId).label} artwork created ${new Date(item.createdAt).toLocaleString()}`;
      img.loading = "lazy";

      const meta = document.createElement("div");
      meta.className = "gallery-meta";
      const badge = document.createElement("span");
      badge.className = "gallery-badge";
      badge.textContent = getStylePreset(item.styleId).label;
      const date = document.createElement("span");
      date.textContent = new Date(item.createdAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      meta.append(badge, date);

      const actions = document.createElement("div");
      actions.className = "gallery-actions";

      const viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "btn btn-secondary btn-sm";
      viewBtn.textContent = "View";
      viewBtn.addEventListener("click", () => {
        this.displayOutput(
          item.outputDataUrl,
          item.outputDataUrl,
          item.sketchDataUrl,
          item.model,
          item.styleId,
        );
      });

      const traceBtn = document.createElement("button");
      traceBtn.type = "button";
      traceBtn.className = "btn btn-secondary btn-sm";
      traceBtn.textContent = "Trace";
      traceBtn.addEventListener("click", () => {
        this.setReferenceImageSrc(item.outputDataUrl, false);
        this.setBanner("Loaded gallery image as tracing reference.", "success");
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger btn-sm";
      delBtn.textContent = "Del";
      delBtn.setAttribute("aria-label", "Delete artwork from local history");
      delBtn.addEventListener("click", async () => {
        await deleteGalleryItem(item.id);
        await this.refreshGallery();
      });

      actions.append(viewBtn, traceBtn, delBtn);
      card.append(img, meta, actions);
      this.galleryGrid.appendChild(card);
    }
  }

  private setBanner(
    message: string,
    kind: "info" | "success" | "error",
    loading = false,
  ): void {
    this.statusBanner.hidden = false;
    this.statusBanner.classList.remove("error", "success");
    if (kind === "error") this.statusBanner.classList.add("error");
    if (kind === "success") this.statusBanner.classList.add("success");
    this.statusSpinner.hidden = !loading;
    this.statusBannerText.textContent = message;
  }
}

new TraceStudioApp();
