import { gradeCpu, gradeUniforms, isNeutral } from "./grade.ts";
import type { Frame } from "./lighting.ts";
import type { Backend, BackendChoice, Grade } from "./settings.ts";

const wgsl = `
struct Params { tone: vec4f, balance: vec4f, rotation: vec4f }
@group(0) @binding(0) var<storage, read> source: array<u32>;
@group(0) @binding(1) var<storage, read_write> dest: array<u32>;
@group(0) @binding(2) var<uniform> p: Params;
fn linear(v: vec3f) -> vec3f {
  return select(pow((v + 0.055) / 1.055, vec3f(2.4)), v / 12.92, v <= vec3f(0.04045));
}
fn srgb(v: vec3f) -> vec3f {
  let c = clamp(v, vec3f(0), vec3f(1));
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}
@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = at.x + at.y * groups.x * 128u;
  if (i >= arrayLength(&source)) { return; }
  let pixel = unpack4x8unorm(source[i]);
  let c = pow(max(vec3f(0), (linear(pixel.rgb) * p.balance.rgb * p.tone.x - 0.18) * p.tone.y + 0.18), vec3f(p.tone.w));
  let y = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let cb = (c.b - y) / 1.8556;
  let cr = (c.r - y) / 1.5748;
  let rb = vec2f(y) + vec2f((cb * p.rotation.y + cr * p.rotation.x) * 1.5748, (cb * p.rotation.x - cr * p.rotation.y) * 1.8556);
  let rotated = vec3f(rb.x, (y - 0.2126 * rb.x - 0.0722 * rb.y) / 0.7152, rb.y);
  let chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  let sat = max(0.0, 1.0 + p.tone.z + p.balance.w * (1.0 - clamp(chroma, 0.0, 1.0)));
  dest[i] = pack4x8unorm(vec4f(srgb(mix(vec3f(y), rotated, sat)), pixel.a));
}`;

const vertex = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0, 1);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D source;
uniform vec4 tone, balance, rotation;
out vec4 result;
void main() {
  vec4 pixel = texelFetch(source, ivec2(gl_FragCoord.xy), 0);
  vec3 rgb = pixel.rgb;
  vec3 lin = mix(pow((rgb + 0.055) / 1.055, vec3(2.4)), rgb / 12.92, lessThanEqual(rgb, vec3(0.04045)));
  vec3 c = pow(max(vec3(0), (lin * balance.rgb * tone.x - 0.18) * tone.y + 0.18), vec3(tone.w));
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float cb = (c.b - y) / 1.8556, cr = (c.r - y) / 1.5748;
  vec2 rb = vec2(y) + vec2((cb * rotation.y + cr * rotation.x) * 1.5748, (cb * rotation.x - cr * rotation.y) * 1.8556);
  vec3 rotated = vec3(rb.x, (y - 0.2126 * rb.x - 0.0722 * rb.y) / 0.7152, rb.y);
  float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float sat = max(0.0, 1.0 + tone.z + balance.w * (1.0 - clamp(chroma, 0.0, 1.0)));
  vec3 v = clamp(mix(vec3(y), rotated, sat), 0.0, 1.0);
  result = vec4(mix(1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, v * 12.92, lessThanEqual(v, vec3(0.0031308))), pixel.a);
}`;

type Run = (frame: Frame, values: Float32Array<ArrayBuffer>) => Promise<Frame> | Frame;

async function createWebGPU(): Promise<Run> {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error("WebGPU adapter unavailable");
  const device = await adapter.requestDevice();
  let lost = false;
  void device.lost.then(() => { lost = true; });
  const module = device.createShaderModule({ code: wgsl });
  const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "main" } });
  return async (frame, values) => {
    if (lost) throw Error("WebGPU device lost");
    const size = frame.data.byteLength;
    if (size > device.limits.maxStorageBufferBindingSize) throw Error("Image exceeds WebGPU storage limits");
    const input = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const uniforms = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    try {
      device.queue.writeBuffer(input, 0, frame.data);
      device.queue.writeBuffer(uniforms, 0, values);
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries:
        [input, output, uniforms].map((buffer, binding) => ({ binding, resource: { buffer } })) });
      const command = device.createCommandEncoder();
      const pass = command.beginComputePass();
      const count = Math.ceil(size / (4 * 128));
      const columns = Math.min(count, device.limits.maxComputeWorkgroupsPerDimension);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(columns, Math.ceil(count / columns));
      pass.end();
      command.copyBufferToBuffer(output, 0, read, 0, size);
      device.queue.submit([command.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      return { ...frame, data: new Uint8ClampedArray(read.getMappedRange().slice(0)) };
    } finally {
      for (const buffer of [input, output, read, uniforms]) buffer.destroy();
    }
  };
}

function createWebGL(): Run {
  const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
  if (!gl) throw Error("WebGL 2 unavailable");
  const program = gl.createProgram();
  function attach(type: number, source: string) {
    const shader = gl!.createShader(type)!;
    gl!.shaderSource(shader, source);
    gl!.compileShader(shader);
    if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) throw Error(gl!.getShaderInfoLog(shader) || "Shader failed");
    gl!.attachShader(program, shader);
    gl!.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, vertex);
  attach(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) || "Shader link failed");
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  return (frame, values) => {
    const { width: w, height: h } = frame;
    if (gl.isContextLost() || w > limit || h > limit) throw Error("WebGL 2 unavailable for this image");
    const input = gl.createTexture();
    const output = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.bindTexture(gl.TEXTURE_2D, output);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error("WebGL framebuffer unavailable");
      gl.bindTexture(gl.TEXTURE_2D, input);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, frame.data);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DITHER);
      gl.useProgram(program);
      for (const [index, name] of ["tone", "balance", "rotation"].entries()) {
        gl.uniform4fv(gl.getUniformLocation(program, name), values.subarray(index * 4, index * 4 + 4));
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const data = new Uint8ClampedArray(frame.data.length);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
      if (gl.getError() !== gl.NO_ERROR) throw Error("WebGL operation failed");
      return { ...frame, data };
    } finally {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(input);
      gl.deleteTexture(output);
    }
  };
}

export class Acceleration {
  private readonly engines = new Map<Backend, Promise<Run>>();

  private get(name: Backend) {
    if (!this.engines.has(name)) {
      if (name === "WebGPU") this.engines.set(name, createWebGPU());
      if (name === "WebGL 2") this.engines.set(name, Promise.resolve().then(createWebGL));
    }
    return this.engines.get(name);
  }

  async available(): Promise<Backend[]> {
    const result = await Promise.all((["WebGPU", "WebGL 2"] as const).map(async name => {
      try { await this.get(name); return name; } catch { return null; }
    }));
    return [...result.filter(name => name !== null), "JavaScript"];
  }

  async grade(frame: Frame, grade: Grade, choice: BackendChoice): Promise<{ frame: Frame; backend: Backend | "Bypassed" }> {
    if (isNeutral(grade)) return { frame, backend: "Bypassed" };
    const order: Backend[] = choice === "Auto" ? ["WebGPU", "WebGL 2", "JavaScript"] : [choice, "JavaScript"];
    for (const backend of order) {
      if (backend === "JavaScript") break;
      try {
        const run = await this.get(backend);
        if (run) return { frame: await run(frame, gradeUniforms(grade)), backend };
      } catch {
        // The CPU reference remains available on device loss or unsupported image sizes.
      }
    }
    return { frame: gradeCpu(frame, grade), backend: "JavaScript" };
  }
}
