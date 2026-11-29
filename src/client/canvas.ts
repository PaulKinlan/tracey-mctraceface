export type DrawingTool = "pen" | "eraser";

export interface CanvasCallbacks {
  onStrokeComplete: () => void;
  onHistoryChange: (state: { canUndo: boolean; canRedo: boolean; stepCount: number }) => void;
  onEmptyChange: (isEmpty: boolean) => void;
  onPointerMeta?: (meta: { pointerType: string; pressure: number }) => void;
}

interface Point {
  x: number;
  y: number;
  pressure: number;
}

const MAX_UNDO_STEPS = 40;

export class SketchCanvasController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: CanvasCallbacks;

  private tool: DrawingTool = "pen";
  private brushColor = "#111827";
  private brushSize = 4;
  private pressureEnabled = true;

  private isDrawing = false;
  private lastPoint: Point | null = null;
  private midPoint: { x: number; y: number } | null = null;

  private undoStack: ImageData[] = [];
  private redoStack: ImageData[] = [];

  constructor(canvas: HTMLCanvasElement, callbacks: CanvasCallbacks) {
    this.canvas = canvas;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      throw new Error("2D canvas context unavailable");
    }
    this.ctx = context;
    this.callbacks = callbacks;

    this.configureContext();
    this.pushSnapshot();
    this.bindEvents();
  }

  private configureContext(): void {
    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";
  }

  private bindEvents(): void {
    this.canvas.addEventListener("pointerdown", this.handlePointerDown);
    this.canvas.addEventListener("pointermove", this.handlePointerMove);
    this.canvas.addEventListener("pointerup", this.handlePointerUp);
    this.canvas.addEventListener("pointercancel", this.handlePointerCancel);
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private getCanvasPoint(event: PointerEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / Math.max(rect.width, 1);
    const scaleY = this.canvas.height / Math.max(rect.height, 1);
    const rawPressure =
      event.pointerType === "pen" || (event.pointerType === "touch" && event.pressure > 0 && event.pressure !== 0.5)
        ? event.pressure
        : 0.5;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
      pressure: Math.max(0.15, Math.min(1, rawPressure || 0.5)),
    };
  }

  private computeStrokeWidth(pressure: number): number {
    if (!this.pressureEnabled) {
      return this.brushSize;
    }
    const factor = 0.45 + pressure * 1.1;
    const multiplier = this.tool === "eraser" ? 1.8 : 1;
    return Math.max(1, this.brushSize * factor * multiplier);
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.preventDefault();

    this.isDrawing = true;
    const pt = this.getCanvasPoint(event);
    this.lastPoint = pt;
    this.midPoint = { x: pt.x, y: pt.y };

    this.canvas.setPointerCapture(event.pointerId);
    this.callbacks.onPointerMeta?.({
      pointerType: event.pointerType,
      pressure: pt.pressure,
    });

    // Draw initial dot so single taps register cleanly
    this.ctx.save();
    this.ctx.globalCompositeOperation =
      this.tool === "eraser" ? "destination-out" : "source-over";
    this.ctx.fillStyle = this.brushColor;
    const radius = this.computeStrokeWidth(pt.pressure) / 2;
    this.ctx.beginPath();
    this.ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    this.ctx.fill();
    this.ctx.restore();
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (!this.isDrawing || !this.lastPoint || !this.midPoint) return;
    event.preventDefault();

    const events =
      typeof event.getCoalescedEvents === "function"
        ? event.getCoalescedEvents()
        : [event];
    const samples = events.length > 0 ? events : [event];

    this.ctx.save();
    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";
    this.ctx.globalCompositeOperation =
      this.tool === "eraser" ? "destination-out" : "source-over";
    this.ctx.strokeStyle = this.brushColor;

    for (const sample of samples) {
      const pt = this.getCanvasPoint(sample);
      const nextMid = {
        x: (this.lastPoint.x + pt.x) / 2,
        y: (this.lastPoint.y + pt.y) / 2,
      };

      this.ctx.lineWidth = this.computeStrokeWidth(pt.pressure);
      this.ctx.beginPath();
      this.ctx.moveTo(this.midPoint.x, this.midPoint.y);
      this.ctx.quadraticCurveTo(
        this.lastPoint.x,
        this.lastPoint.y,
        nextMid.x,
        nextMid.y,
      );
      this.ctx.stroke();

      this.lastPoint = pt;
      this.midPoint = nextMid;
    }

    this.ctx.restore();

    if (samples.length > 0) {
      const last = this.getCanvasPoint(samples[samples.length - 1]);
      this.callbacks.onPointerMeta?.({
        pointerType: event.pointerType,
        pressure: last.pressure,
      });
    }
  };

  private finishStroke(event: PointerEvent, triggerGenerate: boolean): void {
    if (!this.isDrawing) return;
    this.isDrawing = false;
    this.lastPoint = null;
    this.midPoint = null;

    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }

    this.pushSnapshot();
    this.callbacks.onEmptyChange(this.isEmpty());
    if (triggerGenerate) {
      this.callbacks.onStrokeComplete();
    }
  }

  private handlePointerUp = (event: PointerEvent): void => {
    this.finishStroke(event, true);
  };

  private handlePointerCancel = (event: PointerEvent): void => {
    this.finishStroke(event, false);
  };

  private pushSnapshot(): void {
    const snapshot = this.ctx.getImageData(
      0,
      0,
      this.canvas.width,
      this.canvas.height,
    );
    this.undoStack.push(snapshot);
    if (this.undoStack.length > MAX_UNDO_STEPS + 1) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.notifyHistory();
  }

  private notifyHistory(): void {
    this.callbacks.onHistoryChange({
      canUndo: this.undoStack.length > 1,
      canRedo: this.redoStack.length > 0,
      stepCount: Math.max(0, this.undoStack.length - 1),
    });
  }

  setTool(tool: DrawingTool): void {
    this.tool = tool;
  }

  setBrushColor(color: string): void {
    this.brushColor = color;
  }

  setBrushSize(size: number): void {
    this.brushSize = Math.max(1, Math.min(48, size));
  }

  setPressureEnabled(enabled: boolean): void {
    this.pressureEnabled = enabled;
  }

  getSize(): number {
    return this.canvas.width;
  }

  resize(nextSize: number): void {
    if (nextSize === this.canvas.width) return;

    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = this.canvas.width;
    tempCanvas.height = this.canvas.height;
    const tempCtx = tempCanvas.getContext("2d");
    if (tempCtx) {
      tempCtx.drawImage(this.canvas, 0, 0);
    }

    this.canvas.width = nextSize;
    this.canvas.height = nextSize;
    this.configureContext();
    this.ctx.clearRect(0, 0, nextSize, nextSize);
    this.ctx.drawImage(tempCanvas, 0, 0, nextSize, nextSize);

    this.undoStack = [];
    this.redoStack = [];
    this.pushSnapshot();
    this.callbacks.onEmptyChange(this.isEmpty());
  }

  undo(): boolean {
    if (this.undoStack.length <= 1) return false;
    const current = this.undoStack.pop();
    if (current) {
      this.redoStack.push(current);
    }
    const previous = this.undoStack[this.undoStack.length - 1];
    if (previous) {
      this.ctx.putImageData(previous, 0, 0);
    }
    this.notifyHistory();
    this.callbacks.onEmptyChange(this.isEmpty());
    return true;
  }

  redo(): boolean {
    if (this.redoStack.length === 0) return false;
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(next);
    this.ctx.putImageData(next, 0, 0);
    this.notifyHistory();
    this.callbacks.onEmptyChange(this.isEmpty());
    return true;
  }

  clear(): void {
    if (this.isEmpty()) return;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.pushSnapshot();
    this.callbacks.onEmptyChange(true);
  }

  isEmpty(): boolean {
    const data = this.ctx.getImageData(
      0,
      0,
      this.canvas.width,
      this.canvas.height,
    ).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0) return false;
    }
    return true;
  }

  /**
   * Export the sketch flattened onto a clean white background for Gemini.
   */
  exportSketchDataUrl(): string {
    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = this.canvas.width;
    tempCanvas.height = this.canvas.height;
    const tempCtx = tempCanvas.getContext("2d");
    if (!tempCtx) {
      return this.canvas.toDataURL("image/png");
    }
    tempCtx.fillStyle = "#ffffff";
    tempCtx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);
    tempCtx.drawImage(this.canvas, 0, 0);
    return tempCanvas.toDataURL("image/png");
  }

  /**
   * Create a smaller thumbnail data URL for local gallery storage.
   */
  exportThumbnailDataUrl(size = 256): string {
    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = size;
    tempCanvas.height = size;
    const tempCtx = tempCanvas.getContext("2d");
    if (!tempCtx) return this.exportSketchDataUrl();
    tempCtx.fillStyle = "#ffffff";
    tempCtx.fillRect(0, 0, size, size);
    tempCtx.drawImage(this.canvas, 0, 0, size, size);
    return tempCanvas.toDataURL("image/jpeg", 0.85);
  }
}
