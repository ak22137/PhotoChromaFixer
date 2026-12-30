import { clamp, encodeByte, linearBytes, luminance, mix } from "./color.ts";
import type { Frame } from "./lighting.ts";
import { neutralGrade, type Grade } from "./settings.ts";

export function isNeutral(grade: Grade) {
  return (Object.keys(neutralGrade) as (keyof Grade)[]).every(key => grade[key] === neutralGrade[key]);
}

export function gradeUniforms(g: Grade) {
  const angle = g.hue * Math.PI / 180;
  return new Float32Array([
    2 ** g.exposure, 1 + g.contrast / 100, g.saturation / 100, 1 / g.gamma,
    2 ** (g.temperature / 110), 2 ** (g.tint / 130), 2 ** (-g.temperature / 110), g.vibrance / 100,
    Math.cos(angle), Math.sin(angle), 0, 0,
  ]);
}

export function gradeCpu(frame: Frame, grade: Grade): Frame {
  if (isNeutral(grade)) return frame;
  const [exp, contrast, saturation, gamma, red, green, blue, vibrance, cos, sin] = gradeUniforms(grade);
  const data = new Uint8ClampedArray(frame.data.length);
  const tone = (x: number) => Math.max(0, (x * exp - 0.18) * contrast + 0.18) ** gamma;
  for (let i = 0; i < data.length; i += 4) {
    const r = tone(linearBytes[frame.data[i]] * red);
    const g = tone(linearBytes[frame.data[i + 1]] * green);
    const b = tone(linearBytes[frame.data[i + 2]] * blue);
    const y = luminance(r, g, b);
    const cb = (b - y) / 1.8556, cr = (r - y) / 1.5748;
    const u = cb * cos - cr * sin, v = cb * sin + cr * cos;
    const rr = y + v * 1.5748, bb = y + u * 1.8556;
    const gg = (y - 0.2126 * rr - 0.0722 * bb) / 0.7152;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const sat = Math.max(0, 1 + saturation + vibrance * (1 - clamp(chroma)));
    data[i] = encodeByte(mix(y, rr, sat));
    data[i + 1] = encodeByte(mix(y, gg, sat));
    data[i + 2] = encodeByte(mix(y, bb, sat));
    data[i + 3] = frame.data[i + 3];
  }
  return { ...frame, data };
}
