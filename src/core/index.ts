export { clamp, histogram, luminance, rgbToHsv, toLinear, toSrgb } from "./color.ts";
export { gradeCpu } from "./grade.ts";
export { analyze, maskFrame, relight, type Frame } from "./lighting.ts";
export { cleanSettings, initialSettings, neutralGrade, presets, type Settings } from "./settings.ts";

import { gradeCpu } from "./grade.ts";
import { analyze, relight, type Frame } from "./lighting.ts";
import type { Settings } from "./settings.ts";

export function processFrame(frame: Frame, settings: Settings): Frame {
  return gradeCpu(settings.lighting
    ? relight(frame, analyze(frame), settings.lighting, settings.strokes)
    : frame, settings.grade);
}
