# Spectral Imaging Lab

Spectral Imaging Lab is a browser workspace for classical computational photography. Its first release combines procedural day-to-night relighting, linear-light color grading, editable sky and light masks, and live before-and-after comparison. It uses deterministic image processing and keeps image data on the device.

## Run locally

Use Node.js 22 or later.

```sh
npm ci
npm run dev
npm test
npm run build
npm run preview
```

Open a local image or start with the bundled sample. Choose a lighting preset, adjust the sliders, and drag the preview divider. The **Masks** workspace exposes the computed sky and artificial-light regions. Add to or subtract from each mask with the brush. **Color grade** applies independently after relighting.

Use **Export** to render from the original image at the selected resolution. PNG and supported WebP and AVIF encoders preserve transparency. JPEG export uses a white background. The dialog can also download the current settings and mask strokes as versioned JSON.

- Open an image with **Ctrl/⌘+O** or drop it onto the canvas.
- Use **Ctrl/⌘+Z**, **Ctrl/⌘+Shift+Z**, or the History panel to traverse edit versions.
- Press **C** to toggle split comparison, **+**/**−** to zoom, and **0** to fit. Enable the hand tool to pan.
- The backend selector controls the color-grade stage. The status bar shows the measured worker preview time and the grading backend used when grading is active.

The current source and settings are autosaved to IndexedDB. The production build installs a service worker that caches the app shell, worker and sample. Allow the worker to finish installing on the first visit before using the app offline.

## Deploy

On Vercel, select the Vite preset, run `npm run build`, and publish `dist`. Any HTTPS static host can serve the same directory. The editor uses relative asset URLs and can run under a dedicated path or as a standalone utility embedded by another app. WebGPU and the service worker require a secure context. Localhost qualifies for development.

## Architecture and API

```mermaid
flowchart LR
    A["React editor"] -->|"Local image blob and settings"| B["Image worker"]
    A <-->|"Source and settings"| C["IndexedDB"]
    B --> D["OffscreenCanvas decode"]
    D --> E["Classical scene and mask analysis"]
    E --> F["CPU relighting"]
    F --> G["Color grade"]
    G --> H["WebGPU, WebGL 2, or JavaScript"]
    H --> I["Canvas preview and histogram"]
    H --> J["Local image encoder"]
```

The reusable TypeScript entry point is [src/core/index.ts](src/core/index.ts). It accepts an RGBA byte array with its width and height and returns the processed frame without mutating input pixels. Analysis, mask visualization, grading, and histograms are also available as individual functions. Integrators can import this entry point from a TypeScript/Vite project.

```ts
import { cleanSettings, presets, processFrame } from "./src/core/index.ts";

const result = processFrame(
  { width: imageData.width, height: imageData.height, data: imageData.data },
  { ...cleanSettings, lighting: presets["Moonlight"] },
);
```

The worker retains a decoded source, analyzes a grid up to 512 pixels per side, and draws an editor preview up to 1,600 pixels per side. It caches the relit preview so grading changes reuse it. Exports re-render at the selected size using the source image and the analysis grid. Imports are limited to 100 MB, 50 megapixels and 16,384 pixels per side. Available browser memory and encoder limits can impose lower practical limits.

## Algorithms

- **Relighting** uses the piecewise sRGB transfer function, Rec. 709 luminance coefficients, scene-adaptive exposure, gamma, a highlight shoulder and a local luminance ratio. Shadow lift, selective saturation, channel scaling and approximate atmospheric scatter operate in linear light.
- **Sky segmentation** closes an HSV and position candidate mask, then walks four-connected components seeded at the upper image border and sides. Luminance discontinuities constrain connectivity. A separable box filter softens the result.
- **Artificial lights** come from locally bright warm pixels outside the sky or from brush edits. A diffused version of the mask supplies procedural bloom. Scene illumination and atmospheric depth are approximations.
- **Grading** applies temperature and tint gains, exposure, contrast around a linear 18% gray pivot, and gamma, then rotates chroma around Rec. 709 luminance. Saturation and vibrance scale the chroma difference before converting back to sRGB.
- **GPU shaders** in [src/core/gpu.ts](src/core/gpu.ts) share grading parameters with the CPU reference. WGSL processes 128 packed RGBA pixels per workgroup and reads back an output buffer. GLSL reads an RGBA8 texture into a framebuffer and preserves alpha. Pipelines are compiled once per worker. Per-job GPU resources are released after readback. Automatic grading retries WebGL 2 and then JavaScript if a backend fails. Relighting and mask analysis run on the CPU in this release.

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Local editor, image I/O, lighting, color grade, comparison and backend detection | Implemented |
| 2 | Retinex, enhancement, reference color transfer, dehazing, segmentation and background removal | Planned |
| 3 | Expanded GPU kernels, WebAssembly backend, editable processing graph, benchmarks and image-quality metrics | Planned |
| 4 | Seam carving, restoration and the frequency-domain laboratory | Planned |
| 5 | HDR fusion, panoramas, blending, batch export and expanded optimization | Planned |

### Bundled sample

*Boathouse on a mountain lake* by Luca Bravo, published under CC0 1.0. The bundled copy is resized and cropped. [Photo and license](https://commons.wikimedia.org/wiki/File:Boathouse_on_a_mountain_lake_(Unsplash).jpg)
