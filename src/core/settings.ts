export type Backend = "WebGPU" | "WebGL 2" | "JavaScript";
export type BackendChoice = Backend | "Auto";
export type MaskKind = "sky" | "lights";
export type Stroke = { kind: MaskKind; value: 0 | 1; radius: number; points: [number, number][] };
export type Lighting = {
  exposure: number; ambient: number; moon: number; sky: number;
  haze: number; temperature: number; lights: number; shadows: number; bloom: number;
};
export type Grade = { exposure: number; contrast: number; saturation: number; temperature: number; tint: number; gamma: number; hue: number; vibrance: number };
export type Settings = { lighting: Lighting | null; grade: Grade; strokes: Stroke[] };

export const neutralGrade: Grade = {
  exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, gamma: 1, hue: 0, vibrance: 0,
};

const preset = (exposure: number, ambient: number, moon: number, sky: number, haze: number,
  temperature: number, lights: number, shadows: number, bloom: number): Lighting =>
  ({ exposure, ambient, moon, sky, haze, temperature, lights, shadows, bloom });

export const presets = {
  "Blue Hour": preset(-1.55, 27, 36, 44, 16, -32, 42, 36, 20),
  "Midnight": preset(-3.2, 8, 23, 72, 8, -46, 60, 19, 27),
  "Moonlight": preset(-2.3, 14, 66, 55, 12, -23, 16, 42, 18),
  "Twilight": preset(-1.15, 40, 24, 34, 22, -13, 43, 35, 22),
  "Golden Hour": preset(-0.25, 65, 0, 9, 23, 42, 10, 52, 20),
  "Cloudy Evening": preset(-1.25, 38, 8, 33, 43, -14, 20, 55, 9),
  "Cyberpunk Night": preset(-2.3, 20, 43, 59, 30, -56, 88, 46, 63),
  "Rainy Night": preset(-2.15, 22, 31, 57, 49, -24, 70, 55, 44),
  "Cinematic Darkness": preset(-2.5, 12, 35, 54, 13, -22, 27, 22, 17),
  "Horror Atmosphere": preset(-2.8, 10, 16, 62, 57, -10, 15, 15, 34),
  "Desert Sunset": preset(-0.6, 56, 0, 16, 43, 59, 17, 45, 24),
};

export const initialSettings: Settings = { lighting: presets["Blue Hour"], grade: neutralGrade, strokes: [] };
export const cleanSettings: Settings = { lighting: null, grade: neutralGrade, strokes: [] };
