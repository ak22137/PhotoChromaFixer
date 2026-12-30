import test from "node:test";
import assert from "node:assert/strict";
import { analyze, cleanSettings, gradeCpu, histogram, maskFrame, presets,
  processFrame, rgbToHsv, toLinear, toSrgb } from "../src/core/index.ts";
import { blur } from "../src/core/lighting.ts";
import { neutralGrade } from "../src/core/settings.ts";

const frame = (width, height, pixel) => ({
  width, height,
  data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => pixel(i % 4, Math.floor(i / 4), width)),
});

test("sRGB reference values and byte-range round trips", () => {
  assert.equal(toLinear(0), 0);
  assert.ok(Math.abs(toLinear(0.5) - 0.21404114) < 1e-7);
  for (let byte = 0; byte < 256; byte++) assert.ok(Math.abs(toSrgb(toLinear(byte / 255)) - byte / 255) < 1e-7);
  assert.deepEqual(rgbToHsv(1, 0, 1), [300, 1, 1]);
  assert.deepEqual(rgbToHsv(0.5, 0.5, 0.5), [0, 0, 0.5]);
});

test("neutral grade preserves transparent pixels and the input bytes", () => {
  const input = frame(3, 5, (channel, i) => (channel * 23 + i * 7) % 255);
  const snapshot = input.data.slice();
  assert.equal(processFrame(input, cleanSettings), input);
  const output = gradeCpu(input, { ...neutralGrade, exposure: 1, temperature: 20, hue: 30 });
  assert.notDeepEqual(output.data, snapshot);
  assert.deepEqual(input.data, snapshot);
  for (let i = 3; i < input.data.length; i += 4) assert.equal(input.data[i], output.data[i]);
});

test("one stop of exposure doubles linear-light energy", () => {
  const input = frame(1, 1, c => c === 3 ? 255 : 80);
  const result = gradeCpu(input, { ...neutralGrade, exposure: 1 });
  const expected = Math.round(toSrgb(toLinear(80 / 255) * 2) * 255);
  assert.deepEqual([...result.data], [expected, expected, expected, 255]);
});

test("box blur preserves constant fields with a radius larger than either axis", () => {
  assert.deepEqual([...blur(new Float32Array(6).fill(0.5), 2, 3, 12)], Array(6).fill(0.5));
});

test("sky segmentation selects blue upper regions and painting corrects the mask", () => {
  const input = frame(39, 31, (channel, i, width) =>
    (i < width * 14 ? [83, 151, 218, 255] : [36, 84, 42, 255])[channel]);
  const analysis = analyze(input);
  assert.ok(analysis.sky[20] > 0.9);
  assert.ok(analysis.sky.at(-20) < 0.1);
  const corrected = maskFrame(analysis, [{ kind: "sky", value: 0, radius: 0.22, points: [[0.5, 0.2]] }], "sky");
  assert.equal(corrected.data[(6 * input.width + 19) * 4 + 3], 0);
});

test("all presets process odd, single-pixel and transparent frames", () => {
  for (const size of [[1, 1], [9, 13], [1, 900]]) {
    const input = frame(...size, (channel, i) => (i % 2 ? [255, 255, 255, 150] : [0, 0, 0, 0])[channel]);
    for (const lighting of Object.values(presets)) {
      const output = processFrame(input, { ...cleanSettings, lighting });
      assert.equal(output.data.length, input.data.length);
      for (let i = 3; i < input.data.length; i += 4) assert.equal(output.data[i], input.data[i]);
    }
  }
});

test("transparent pixels contribute nothing to the histogram", () => {
  const channels = histogram(new Uint8ClampedArray([255, 255, 255, 0, 0, 0, 0, 255]), 64);
  for (const channel of channels) {
    assert.equal(channel[0], 1);
    assert.equal(channel[63], 0);
  }
});
