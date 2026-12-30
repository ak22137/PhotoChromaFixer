import { Acceleration } from "./core/gpu.ts";
import { histogram } from "./core/color.ts";
import { analyze, maskFrame, relight, type Frame } from "./core/lighting.ts";
import type { BackendChoice, MaskKind, Settings } from "./core/settings.ts";

export type Request =
  | { type: "open"; source: Blob; generation: number }
  | { type: "render"; generation: number; id: number; settings: Settings; backend: BackendChoice; mask: MaskKind | null }
  | { type: "export"; generation: number; id: number; settings: Settings; backend: BackendChoice; mime: string; quality: number; scale: number };

const acceleration = new Acceleration();
let preview: Frame | undefined;
let analysis: ReturnType<typeof analyze>;
let processed: { lighting: Settings["lighting"]; strokes: Settings["strokes"]; frame: Frame } | undefined;
let original: ImageBitmap | undefined;
let generation = -1;

function canvasFrame(bitmap: ImageBitmap, width: number, height: number): Frame {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

self.postMessage({ type: "backends", backends: ["JavaScript"] });
void acceleration.available().then(backends => self.postMessage({ type: "backends", backends }));

async function receive(message: Request) {
  if (message.type === "open") {
    const bitmap = await createImageBitmap(message.source).catch(() => {
      throw Error("This file could not be decoded. Try a supported image format.");
    });
    if (bitmap.width * bitmap.height > 50_000_000 || Math.max(bitmap.width, bitmap.height) > 16384) {
      bitmap.close();
      throw Error("Choose an image under 50 megapixels and 16,384 pixels per side.");
    }
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    let next: Frame;
    let nextAnalysis: ReturnType<typeof analyze>;
    try {
      next = canvasFrame(bitmap, Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
      nextAnalysis = analyze(next);
    } catch (error) {
      bitmap.close();
      throw error;
    }
    original?.close();
    original = bitmap;
    generation = message.generation;
    preview = next;
    analysis = nextAnalysis;
    processed = undefined;
    const data = preview.data.slice();
    self.postMessage({ type: "opened", generation, frame: { ...preview, data }, width: bitmap.width, height: bitmap.height }, [data.buffer]);
    return;
  }
  if (!original || !preview || generation !== message.generation) return;
  const start = performance.now();
  const { settings } = message;
  if (message.type === "export") {
    const width = Math.max(1, Math.round(original.width * message.scale));
    const height = Math.max(1, Math.round(original.height * message.scale));
    const frame = canvasFrame(original, width, height);
    const lit = settings.lighting ? relight(frame, analysis, settings.lighting, settings.strokes) : frame;
    const output = await acceleration.grade(lit, settings.grade, message.backend);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    const image = new ImageData(output.frame.data, width, height);
    ctx.putImageData(image, 0, 0);
    if (message.mime === "image/jpeg") {
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, width, height);
    }
    const blob = await canvas.convertToBlob({ type: message.mime, quality: message.quality });
    if (blob.type !== message.mime) throw Error("This browser does not encode the selected format.");
    self.postMessage({ type: "exported", id: message.id, generation, blob });
    return;
  }

  if (!processed || JSON.stringify(processed.lighting) !== JSON.stringify(settings.lighting) ||
    JSON.stringify(processed.strokes) !== JSON.stringify(settings.strokes)) {
    processed = {
      lighting: settings.lighting, strokes: settings.strokes,
      frame: settings.lighting ? relight(preview, analysis, settings.lighting, settings.strokes) : preview,
    };
  }
  const output = await acceleration.grade(processed.frame, settings.grade, message.backend);
  const data = output.frame.data === processed.frame.data ? output.frame.data.slice() : output.frame.data;
  const mask = message.mask ? maskFrame(analysis, settings.strokes, message.mask) : null;
  const bins = histogram(data);
  self.postMessage({ type: "rendered", id: message.id, generation, frame: { ...output.frame, data },
    mask, bins, backend: output.backend, ms: performance.now() - start, mean: analysis.mean },
    mask ? [data.buffer, mask.data.buffer] : [data.buffer]);
}

let work = Promise.resolve();
self.addEventListener("message", (event: MessageEvent<Request>) => {
  const message = event.data;
  work = work.then(() => receive(message)).catch(error => {
    self.postMessage({ type: "error", generation: message.generation, request: message.type,
      id: "id" in message ? message.id : undefined, message: error instanceof Error ? error.message : String(error) });
  });
});
