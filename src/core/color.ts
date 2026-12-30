export const clamp = (x: number, low = 0, high = 1) => Math.max(low, Math.min(high, x));
export const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export const toLinear = (x: number) => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
export const toSrgb = (x: number) => x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return [0, 0, max];
  const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return [((sector * 60) + 360) % 360, delta / max, max];
}

export const linearBytes = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const srgbBytes = Float32Array.from({ length: 8193 }, (_, i) => 255 * toSrgb(i / 8192));
export function encodeByte(x: number) {
  const index = clamp(x) * 8192;
  const lower = Math.floor(index);
  return mix(srgbBytes[lower], srgbBytes[Math.min(8192, lower + 1)], index - lower);
}

export function histogram(rgba: Uint8ClampedArray, bins = 64) {
  const channels = Array.from({ length: 4 }, () => new Float32Array(bins));
  for (let i = 0; i < rgba.length; i += 4) {
    const weight = rgba[i + 3] / 255;
    for (let c = 0; c < 3; c++) channels[c][rgba[i + c] * bins >> 8] += weight;
    const y = luminance(rgba[i], rgba[i + 1], rgba[i + 2]);
    channels[3][Math.floor(y * bins / 256)] += weight;
  }
  return channels;
}
