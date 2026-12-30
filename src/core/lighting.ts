import { clamp, encodeByte, linearBytes, luminance, mix, rgbToHsv, smooth } from "./color.ts";
import type { Lighting, MaskKind, Stroke } from "./settings.ts";

export type Frame = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
export type Analysis = { width: number; height: number; mean: number; luma: Float32Array; local: Float32Array; sky: Float32Array; lights: Float32Array };

export function blur(input: Float32Array, w: number, h: number, radius: number) {
  const temp = new Float32Array(input.length);
  const output = new Float32Array(input.length);
  const diameter = 2 * radius + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -radius; x <= radius; x++) sum += input[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      temp[y * w + x] = sum / diameter;
      sum += input[y * w + Math.min(w - 1, x + radius + 1)] - input[y * w + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += temp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      output[y * w + x] = sum / diameter;
      sum += temp[Math.min(h - 1, y + radius + 1) * w + x] - temp[Math.max(0, y - radius) * w + x];
    }
  }
  return output;
}

function morphology(input: Float32Array, w: number, h: number, dilate: boolean) {
  const output = new Float32Array(input.length);
  const select = dilate ? Math.max : Math.min;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      output[i] = select(input[i], input[y * w + Math.max(0, x - 1)],
        input[y * w + Math.min(w - 1, x + 1)], input[Math.max(0, y - 1) * w + x],
        input[Math.min(h - 1, y + 1) * w + x]);
    }
  }
  return output;
}

export function analyze(frame: Frame): Analysis {
  const width = Math.min(frame.width, 512);
  const height = Math.max(1, Math.round(frame.height * width / frame.width));
  const limit = Math.min(1, 512 / height);
  const w = Math.max(1, Math.round(width * limit));
  const h = Math.max(1, Math.round(height * limit));
  const size = w * h;
  const luma = new Float32Array(size);
  const sky = new Float32Array(size);
  const lights = new Float32Array(size);
  let mean = 0;
  let weight = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = (Math.floor(y * frame.height / h) * frame.width + Math.floor(x * frame.width / w)) * 4;
      const [r, g, b, a] = frame.data.subarray(p, p + 4);
      const [hue, sat, value] = rgbToHsv(r / 255, g / 255, b / 255);
      luma[i] = luminance(linearBytes[r], linearBytes[g], linearBytes[b]);
      mean += luma[i] * a;
      weight += a;
      const blue = hue > 175 && hue < 260 && sat > 0.12;
      const cloud = sat < 0.25 && value > 0.56;
      sky[i] = a > 127 && y / h < 0.65 && value > 0.35 && (blue || cloud) ? 1 : 0;
      lights[i] = a / 255 * smooth(0.52, 0.91, value) * smooth(0.09, 0.38, sat) *
        (hue > 12 && hue < 66 ? 1 : 0);
    }
  }
  const candidates = morphology(morphology(sky, w, h, true), w, h, false);
  sky.fill(0);
  const queue = new Uint32Array(size);
  let head = 0;
  let tail = 0;
  function visit(i: number, previous: number) {
    if (candidates[i] && !sky[i] && Math.abs(luma[i] - luma[previous]) < 0.24) {
      sky[i] = 1;
      queue[tail++] = i;
    }
  }
  for (let i = 0; i < w; i++) visit(i, i);
  for (let y = 0; y < Math.ceil(h * 0.32); y++) {
    visit(y * w, y * w);
    visit(y * w + w - 1, y * w + w - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    if (i % w) visit(i - 1, i);
    if (i % w < w - 1) visit(i + 1, i);
    if (i >= w) visit(i - w, i);
    if (i < size - w) visit(i + w, i);
  }
  const skyMask = blur(sky, w, h, Math.max(1, Math.round(w / 180)));
  const local = blur(luma, w, h, Math.max(1, Math.round(w / 32)));
  for (let i = 0; i < size; i++) lights[i] *= (1 - skyMask[i]) * smooth(0.035, 0.29, luma[i] - local[i]);
  return { width: w, height: h, mean: mean / Math.max(1, weight), luma, local, sky: skyMask, lights };
}

export function masks(analysis: Analysis, strokes: Stroke[]) {
  const { width: w, height: h } = analysis;
  const result = { sky: analysis.sky.slice(), lights: analysis.lights.slice() };
  for (const stroke of strokes) {
    const radius = Math.max(1, stroke.radius * Math.min(w, h));
    const target = result[stroke.kind];
    function stamp(cx: number, cy: number) {
      for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(h - 1, cy + radius); y++) {
        for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(w - 1, cx + radius); x++) {
          const strength = 1 - smooth(radius * 0.66, radius, Math.hypot(x - cx, y - cy));
          const i = y * w + x;
          target[i] = mix(target[i], stroke.value, strength);
        }
      }
    }
    for (const [index, [x, y]] of stroke.points.entries()) {
      const [px, py] = stroke.points[Math.max(0, index - 1)];
      const steps = Math.max(1, Math.ceil(Math.hypot((x - px) * w, (y - py) * h) / (radius / 2)));
      for (let i = 1; i <= steps; i++) stamp(mix(px, x, i / steps) * w, mix(py, y, i / steps) * h);
    }
  }
  return result;
}

export function maskFrame(analysis: Analysis, strokes: Stroke[], kind: MaskKind): Frame {
  const values = masks(analysis, strokes)[kind];
  const data = new Uint8ClampedArray(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    data[i * 4] = 157;
    data[i * 4 + 1] = kind === "sky" ? 116 : 221;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = values[i] * 145;
  }
  return { width: analysis.width, height: analysis.height, data };
}

export function relight(frame: Frame, analysis: Analysis, p: Lighting, strokes: Stroke[]): Frame {
  const { width: w, height: h } = analysis;
  const region = masks(analysis, strokes);
  const bloom = p.bloom ? blur(region.lights, w, h, Math.max(1, Math.round(w / 70))) : region.lights;
  const data = new Uint8ClampedArray(frame.data.length);
  const exposure = 2 ** (p.exposure - (analysis.mean - 0.22) * 0.85);
  const ambient = p.ambient / 100;
  const moon = p.moon / 100;
  const temperature = p.temperature / 100;
  const haze = p.haze / 100 * 0.17;
  for (let y = 0; y < frame.height; y++) {
    const fy = y * (h - 1) / Math.max(1, frame.height - 1);
    const row = Math.floor(fy) * w;
    const nextRow = Math.min(h - 1, Math.floor(fy) + 1) * w;
    const ty = fy % 1;
    for (let x = 0; x < frame.width; x++) {
      const i = (y * frame.width + x) * 4;
      const fx = x * (w - 1) / Math.max(1, frame.width - 1);
      const left = Math.floor(fx);
      const right = Math.min(w - 1, left + 1);
      const tx = fx - left;
      const sample = (values: Float32Array) => mix(mix(values[row + left], values[row + right], tx),
        mix(values[nextRow + left], values[nextRow + right], tx), ty);
      const r = linearBytes[frame.data[i]], g = linearBytes[frame.data[i + 1]], b = linearBytes[frame.data[i + 2]];
      const l = luminance(r, g, b);
      const sky = sample(region.sky);
      const base = l * exposure * (0.75 + ambient * 0.37) * (1 - sky * p.sky / 135);
      const detail = clamp(l / Math.max(0.018, sample(analysis.local)), 0, 2.5);
      const compressed = base / (1 + 0.48 * base);
      const shadow = p.shadows / 100 * (1 - smooth(0.015, 0.25, l)) * Math.sqrt(l) * 0.076;
      const tone = compressed ** (1.06 - ambient * 0.12) * (0.91 + detail * 0.09) + shadow;
      const scale = tone / Math.max(0.0001, l);
      const sat = 0.76 + ambient * 0.16 + sky * 0.04;
      const scatter = haze * (sky * 0.52 + (1 - sky) * (1 - y / frame.height) * 0.19);
      const lamp = (sample(region.lights) * 0.32 + sample(bloom) * p.bloom / 100 * 0.28) * p.lights / 100;
      const cool = moon * (0.018 + sky * 0.031) * smooth(0.012, 0.44, l);
      data[i] = encodeByte(mix(tone, r * scale, sat) * (1 + temperature * 0.60) + scatter * 0.24 + cool * 0.19 + lamp);
      data[i + 1] = encodeByte(mix(tone, g * scale, sat) * (1 + temperature * 0.12) + scatter * 0.44 + cool * 0.50 + lamp * 0.53);
      data[i + 2] = encodeByte(mix(tone, b * scale, sat) * (1 - temperature * 0.68) + scatter * 0.78 + cool + lamp * 0.22);
      data[i + 3] = frame.data[i + 3];
    }
  }
  return { ...frame, data };
}
