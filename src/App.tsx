import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  Aperture, ArrowDownToLine, ArrowLeftRight, ArrowRight, BoxSelect, Brush, Check, ChevronDown,
  CircleHelp, CloudMoon, Cpu, Eraser, Eye, FlipHorizontal2, FolderOpen, Hand, History,
  Image as ImageIcon, Layers3, Maximize, Minus, Moon, Plus, Redo2, ScanLine, ShieldCheck,
  SlidersHorizontal, Sun, Sunset, Undo2, Workflow, X,
} from "lucide-react";
import { cleanSettings, initialSettings, neutralGrade, presets, type Backend, type BackendChoice,
  type Grade, type Lighting, type MaskKind, type Settings, type Stroke } from "./core/settings.ts";
import type { Frame } from "./core/lighting.ts";
import { restore, save, type Project } from "./storage";
import type { Request } from "./worker";

type Mode = "Lighting" | "Color grade" | "Masks" | "Algorithm explorer";
type View = "Split" | "Original" | "Processed";
type Entry = { label: string; settings: Settings };
type DocumentImage = { name: string; width: number; height: number; frame: Frame };
type RenderResult = { frame: Frame; mask: Frame | null; bins: Float32Array[]; backend: string; ms: number; mean: number };
type Panel = "Pipeline" | "History";
const demoName = "Lago di Braies.jpg";
const lightSliders: { key: keyof Lighting; name: string; min?: number; max?: number; step?: number; unit?: string }[] = [
  { key: "exposure", name: "Exposure", min: -5, max: 1, step: 0.05, unit: " EV" },
  { key: "ambient", name: "Ambient illumination" },
  { key: "moon", name: "Moonlight intensity" },
  { key: "sky", name: "Sky darkness" },
  { key: "temperature", name: "Color temperature", min: -100 },
  { key: "haze", name: "Atmospheric haze" },
  { key: "lights", name: "Artificial lighting" },
  { key: "shadows", name: "Shadow recovery" },
  { key: "bloom", name: "Bloom" },
];
const gradeSliders: { key: keyof Grade; name: string; min: number; max: number; step?: number; unit?: string }[] = [
  { key: "exposure", name: "Exposure", min: -4, max: 4, step: 0.05, unit: " EV" },
  { key: "contrast", name: "Contrast", min: -100, max: 100 },
  { key: "gamma", name: "Gamma", min: 0.3, max: 3, step: 0.01, unit: "" },
  { key: "temperature", name: "Temperature", min: -100, max: 100 },
  { key: "tint", name: "Tint", min: -100, max: 100 },
  { key: "hue", name: "Hue rotation", min: -180, max: 180, unit: "°" },
  { key: "saturation", name: "Saturation", min: -100, max: 100 },
  { key: "vibrance", name: "Vibrance", min: -100, max: 100 },
];

function download(blob: Blob, name: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function CanvasImage({ frame, className }: { frame?: Frame | null; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (!frame || !ref.current) return;
    ref.current.width = frame.width;
    ref.current.height = frame.height;
    ref.current.getContext("2d")?.putImageData(new ImageData(frame.data, frame.width, frame.height), 0, 0);
  }, [frame]);
  return <canvas ref={ref} className={className} hidden={!frame} />;
}

function Histogram({ bins }: { bins?: Float32Array[] }) {
  const [selected, setSelected] = useState("RGB");
  const channelNames = ["R", "G", "B", "L"];
  const colors = ["#fc6589", "#50dbaf", "#7794fc", "#bcb2f7"];
  const peak = bins ? Math.max(1, ...bins.flatMap(channel => [...channel])) : 1;
  return <section className="histogram-section">
    <div className="section-title"><h2>Histogram</h2><div className="hist-options" aria-label="Histogram channels">
      {["RGB", ...channelNames].map(name => <button key={name} aria-pressed={selected === name} onClick={() => setSelected(name)}>{name}</button>)}
    </div></div>
    <svg className="histogram" viewBox="0 0 252 92" preserveAspectRatio="none" role="img" aria-label="Processed image histogram">
      {[0, 63, 126, 189, 252].map(x => <path key={x} d={`M${x} 0V92`} stroke="#272a36" />)}
      {[23, 46, 69].map(y => <path key={y} d={`M0 ${y}H252`} stroke="#272a36" />)}
      {bins?.map((channel, index) => {
        if (selected === "RGB" ? index === 3 : selected !== channelNames[index]) return null;
        const points = Array.from(channel, (value, i) => `${i * 252 / (channel.length - 1)},${91 - Math.sqrt(value / peak) * 85}`).join(" ");
        return <polygon key={index} points={`0,92 ${points} 252,92`} fill={colors[index]} fillOpacity={0.22} stroke={colors[index]} strokeWidth={1} />;
      })}
    </svg>
    <div className="hist-scale"><span>0</span><span>128</span><span>255</span></div>
  </section>;
}

function Slider({ name, value, min = 0, max = 100, step = 1, unit = "%", onChange, onCommit }: {
  name: string; value: number; min?: number; max?: number; step?: number; unit?: string;
  onChange: (value: number) => void; onCommit?: () => void;
}) {
  return <label className="slider">
    <span><span>{name}</span><output>{Number(value.toFixed(2))}{unit}</output></span>
    <input aria-label={name} type="range" min={min} max={max} step={step} value={value}
      style={{ background: `linear-gradient(to right, var(--accent) 0 ${(value - min) / (max - min) * 100}%, #303244 0)` }}
      onChange={event => onChange(+event.target.value)} onPointerUp={onCommit} onBlur={onCommit}
      onKeyUp={event => { if (event.key.startsWith("Arrow") || ["Home", "End", "PageUp", "PageDown"].includes(event.key)) onCommit?.(); }} />
  </label>;
}

function IconButton({ label, children, onClick, disabled, active }: {
  label: string; children: ReactNode; onClick: () => void; disabled?: boolean; active?: boolean;
}) {
  return <button type="button" className={`icon-button ${active ? "active" : ""}`} aria-label={label} title={label}
    disabled={disabled} onClick={onClick}>{children}</button>;
}

export default function App() {
  const [image, setImage] = useState<DocumentImage>();
  const [result, setResult] = useState<RenderResult>();
  const [settings, setSettings] = useState<Settings>(initialSettings);
  const [history, setHistory] = useState<Entry[]>([{ label: "Blue Hour", settings: initialSettings }]);
  const [cursor, setCursor] = useState(0);
  const [mode, setMode] = useState<Mode>("Lighting");
  const [view, setView] = useState<View>("Split");
  const [panel, setPanel] = useState<Panel>("Pipeline");
  const [divider, setDivider] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState([0, 0]);
  const [panning, setPanning] = useState(false);
  const [maskKind, setMaskKind] = useState<MaskKind>("sky");
  const [brush, setBrush] = useState<0 | 1>(1);
  const [brushSize, setBrushSize] = useState(6);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [showMask, setShowMask] = useState(true);
  const [backend, setBackend] = useState<BackendChoice>("Auto");
  const [backends, setBackends] = useState<Backend[]>(["JavaScript"]);
  const [busy, setBusy] = useState(true);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [format, setFormat] = useState("image/png");
  const [quality, setQuality] = useState(92);
  const [scale, setScale] = useState(1);
  const [dragging, setDragging] = useState(false);
  const [fit, setFit] = useState({ width: 0, height: 0 });
  const [storageFailed, setStorageFailed] = useState(false);
  const worker = useRef<Worker | null>(null);
  const project = useRef<Project | null>(null);
  const pendingProject = useRef<Project | null>(null);
  const opening = useRef(false);
  const generation = useRef(0);
  const openedGeneration = useRef(0);
  const serial = useRef(0);
  const latest = useRef<Request & { type: "render" } | null>(null);
  const inflight = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const stroke = useRef<Stroke | null>(null);
  const panStart = useRef<{ x: number; y: number; pan: number[] } | null>(null);
  const current = useRef(settings);
  current.current = settings;

  function sendQueued() {
    if (inflight.current || !latest.current) return;
    inflight.current = true;
    worker.current?.postMessage(latest.current);
    latest.current = null;
  }

  const openSource = useCallback((source: Blob, name: string, settings: Settings) => {
    if (!worker.current) return;
    if (source.size > 100_000_000) { setNotice("Choose a file smaller than 100 MB."); return; }
    if (opening.current) return;
    opening.current = true;
    pendingProject.current = { source, name, settings };
    latest.current = null;
    setBusy(true);
    setLoading(true);
    setNotice("");
    worker.current.postMessage({ type: "open", source, generation: ++generation.current } satisfies Request);
  }, []);

  const openDemo = useCallback(async () => {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}lago-di-braies.jpg`);
      if (!response.ok) throw Error();
      openSource(await response.blob(), demoName, initialSettings);
    } catch { setNotice("The sample photo could not be loaded."); setBusy(false); setLoading(false); }
  }, [openSource]);

  useEffect(() => {
    const instance = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.current = instance;
    instance.onmessage = event => {
      const data = event.data;
      if (data.type === "backends") { setBackends(data.backends); return; }
      if (data.type === "rendered" || (data.type === "error" && data.request === "render")) {
        inflight.current = false;
        if (data.generation === generation.current && !latest.current) {
          if (data.type === "rendered") setResult(data);
          else setNotice(data.message);
          setBusy(false);
        }
        sendQueued();
        return;
      }
      if (data.type === "exported") {
        setExporting(false);
        if (data.generation !== generation.current) return;
        const extension = data.blob.type.split("/")[1];
        download(data.blob, `${project.current?.name.replace(/\.[^.]+$/, "") || "spectral"}-edited.${extension}`);
        setExportOpen(false);
        return;
      }
      if (data.generation !== generation.current) return;
      if (data.type === "opened" && pendingProject.current) {
        opening.current = false;
        const next = pendingProject.current;
        project.current = next;
        openedGeneration.current = data.generation;
        setImage({ name: next.name, width: data.width, height: data.height, frame: data.frame });
        setSettings(next.settings);
        setHistory([{ label: next.settings === cleanSettings ? "Image imported" : "Project opened", settings: next.settings }]);
        setCursor(0);
        setResult(undefined);
        setZoom(1);
        setPan([0, 0]);
        setLoading(false);
      }
      if (data.type === "error") {
        setNotice(data.request === "open" && data.message === "The source image could not be decoded."
          ? "This file could not be decoded. Try a supported image format." : data.message);
        if (data.request === "open") {
          opening.current = false;
          generation.current = openedGeneration.current;
          setLoading(false);
          setBusy(false);
        }
        if (data.request === "export") setExporting(false);
      }
    };
    instance.onerror = () => { opening.current = false; setNotice("The image processing worker could not start."); setBusy(false); setLoading(false); setExporting(false); };
    void restore().catch(() => undefined).then(saved => {
      if (worker.current !== instance || generation.current > 0) return;
      if (saved) openSource(saved.source, saved.name, saved.settings);
      else void openDemo();
    });
    return () => { instance.terminate(); worker.current = null; };
  }, [openDemo, openSource]);

  useEffect(() => {
    if (!image || loading) return;
    const timeout = setTimeout(() => {
      setBusy(true);
      latest.current = { type: "render", generation: openedGeneration.current, id: ++serial.current,
        settings: draft ? { ...settings, strokes: [...settings.strokes, draft] } : settings, backend,
        mask: mode === "Masks" && showMask ? maskKind : null };
      sendQueued();
    }, draft ? 12 : 0);
    return () => clearTimeout(timeout);
  }, [image, loading, settings, backend, mode, maskKind, showMask, draft]);

  useEffect(() => {
    if (!image || !project.current) return;
    const snapshot = { ...project.current, settings };
    const timeout = setTimeout(() => { void save(snapshot).then(() => setStorageFailed(false)).catch(() => setStorageFailed(true)); }, 380);
    return () => clearTimeout(timeout);
  }, [image, settings]);

  useEffect(() => {
    if (exportOpen && !dialog.current?.open) dialog.current?.showModal();
    if (!exportOpen && dialog.current?.open) dialog.current.close();
  }, [exportOpen]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setFit({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const commit = useCallback((label: string, next = current.current) => {
    if (JSON.stringify(history[cursor]?.settings) === JSON.stringify(next)) return;
    setSettings(next);
    setHistory([...history.slice(0, cursor + 1), { label, settings: next }]);
    setCursor(cursor + 1);
  }, [cursor, history]);

  const jump = useCallback((index: number) => {
    if (!history[index]) return;
    setCursor(index);
    setSettings(history[index].settings);
  }, [history]);

  const changeZoom = useCallback((amount: number) => setZoom(value => Math.min(4, Math.max(0.25, value + amount))), []);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea, dialog")) return;
      if (event.ctrlKey || event.metaKey) {
        if (event.key.toLowerCase() === "o") { event.preventDefault(); fileInput.current?.click(); }
        if (event.key.toLowerCase() === "z") { event.preventDefault(); jump(cursor + (event.shiftKey ? 1 : -1)); }
        if (event.key.toLowerCase() === "y") { event.preventDefault(); jump(cursor + 1); }
        return;
      }
      if (event.key.toLowerCase() === "c") setView(value => value === "Split" ? "Processed" : "Split");
      if (event.key === "+" || event.key === "=") changeZoom(0.25);
      if (event.key === "-") changeZoom(-0.25);
      if (event.key === "0") { setZoom(1); setPan([0, 0]); }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [cursor, jump, changeZoom]);

  function pick(file?: File) {
    if (file) openSource(file, file.name, cleanSettings);
  }

  function changeMode(next: Mode) {
    setMode(next);
    if (next === "Masks") { setView("Processed"); setPanning(false); }
  }

  function point(event: ReactPointerEvent): [number, number] {
    const rect = preview.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))];
  }

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !image || (event.target as HTMLElement).closest("button, input")) return;
    if (mode === "Masks" && !panning) {
      if (!preview.current?.contains(event.target as Node)) return;
      stroke.current = { kind: maskKind, value: brush, radius: brushSize / 100, points: [point(event)] };
      setDraft(stroke.current);
    } else if (panning) panStart.current = { x: event.clientX, y: event.clientY, pan };
    else return;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (stroke.current) {
      stroke.current = { ...stroke.current, points: [...stroke.current.points, point(event)] };
      setDraft(stroke.current);
    }
    if (panStart.current) {
      const start = panStart.current;
      setPan([start.pan[0] + event.clientX - start.x, start.pan[1] + event.clientY - start.y]);
    }
  }

  function pointerEnd() {
    if (stroke.current) commit(`Paint ${stroke.current.kind} mask`, { ...settings, strokes: [...settings.strokes, stroke.current] });
    stroke.current = null;
    panStart.current = null;
    setDraft(null);
  }

  function exportImage() {
    if (!image || loading || exporting) return;
    setExporting(true);
    setNotice("");
    worker.current?.postMessage({ type: "export", generation: openedGeneration.current, id: ++serial.current,
      settings, backend, mime: format, quality: quality / 100, scale } satisfies Request);
  }

  const selectedPreset = (Object.keys(presets) as (keyof typeof presets)[])
    .find(name => JSON.stringify(presets[name]) === JSON.stringify(settings.lighting));
  const ratio = image ? image.width / image.height : 1.6;
  const fitWidth = Math.max(1, Math.min(fit.width, fit.height * ratio));
  const canvasWidth = fitWidth * zoom;
  const canvasHeight = canvasWidth / ratio;
  const actualZoom = image ? Math.round(canvasWidth / image.width * 100) : 0;
  const gradeActive = JSON.stringify(settings.grade) !== JSON.stringify(neutralGrade);

  return <div className="app-shell">
    <header className="app-header">
      <div className="brand"><div className="brand-icon"><Aperture size={22} /></div><span>Spectral<span className="brand-secondary"> Imaging Lab</span></span></div>
      <div className="header-actions">
        <IconButton label="Undo (Ctrl/⌘+Z)" disabled={cursor === 0} onClick={() => jump(cursor - 1)}><Undo2 size={17} /></IconButton>
        <IconButton label="Redo (Ctrl/⌘+Shift+Z)" disabled={cursor >= history.length - 1} onClick={() => jump(cursor + 1)}><Redo2 size={17} /></IconButton>
        <span className="action-separator" />
        <button className="button" onClick={() => fileInput.current?.click()}><FolderOpen size={16} /> <span>Open image</span></button>
        <button className="button primary" disabled={!image || loading} onClick={() => setExportOpen(true)}><ArrowDownToLine size={16} /> <span>Export</span></button>
      </div>
      <input ref={fileInput} hidden type="file" accept="image/*,.avif,.webp" onChange={event => { pick(event.target.files?.[0]); event.target.value = ""; }} />
    </header>

    <div className="workspace">
      <aside className="sidebar">
        <div className="sidebar-group">
          <h2>WORKSPACE</h2>
          {([
            ["Lighting", CloudMoon], ["Color grade", SlidersHorizontal], ["Masks", Layers3], ["Algorithm explorer", ScanLine],
          ] as const).map(([name, Icon]) => <button key={name} className={`nav-item ${mode === name ? "active" : ""}`}
            aria-label={name} title={name} aria-pressed={mode === name} onClick={() => changeMode(name)}><Icon size={17} /><span>{name}</span>{mode === name && <i />}</button>)}
        </div>
        <div className="sidebar-group source-group">
          <h2>SOURCE IMAGE</h2>
          {image && <div className="source-card">
            <div className="source-thumbnail"><CanvasImage frame={image.frame} /></div>
            <div><strong title={image.name}>{image.name}</strong><span>{image.width} × {image.height}</span></div>
          </div>}
          <button className="nav-item sample-button" onClick={() => void openDemo()}><ImageIcon size={16} /> Load sample image</button>
        </div>
        <div className="sidebar-footer"><ShieldCheck size={16} /><div><strong>Local processing</strong><span>{storageFailed ? "Autosave unavailable" : "Images stay on this device"}</span></div></div>
      </aside>

      <main className="editor">
        <div className="editor-bar">
          <div className="editor-heading"><h1>{mode === "Lighting" ? "Lighting transformation" : mode}</h1><span>{mode === "Lighting" ? "Day-to-night relighting" : mode === "Color grade" ? "Linear-light color adjustments" : mode === "Masks" ? "Refine detected regions" : "Inspect the active pipeline"}</span></div>
          <div className="segmented compare" aria-label="Preview mode">
            {(["Split", "Original", "Processed"] as const).map(name => <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>
              {name === "Split" && <FlipHorizontal2 size={14} />}{name}
            </button>)}
          </div>
        </div>
        <div className={`stage-wrap ${dragging ? "drop-active" : ""}`}
          onDragOver={event => { event.preventDefault(); setDragging(true); }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
          onDrop={event => { event.preventDefault(); setDragging(false); pick(event.dataTransfer.files[0]); }}>
          <div className={`stage ${panning ? "pan-tool" : mode === "Masks" ? "paint-tool" : ""}`}
            ref={stage} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd}
            onPointerCancel={() => { stroke.current = null; panStart.current = null; setDraft(null); }}>
            {image ? <div className="preview" ref={preview} style={{ width: canvasWidth, height: canvasHeight, transform: `translate(${pan[0]}px, ${pan[1]}px)` }}>
              <CanvasImage frame={view === "Original" ? image.frame : result?.frame || image.frame} className="base-image" />
              {view === "Split" && <div className="original-overlay" style={{ clipPath: `inset(0 ${100 - divider}% 0 0)` }}><CanvasImage frame={image.frame} /></div>}
              {view !== "Original" && mode === "Masks" && showMask && <CanvasImage frame={result?.mask} className="mask-overlay" />}
              {view !== "Processed" && <span className="image-label before">ORIGINAL</span>}
              {view !== "Original" && <span className="image-label after"><i /> PROCESSED</span>}
              {view === "Split" && <><div className="split-line" style={{ left: `${divider}%` }}><span><ArrowLeftRight size={17} /></span></div>
                <input className="split-input" type="range" min="0" max="100" value={divider} aria-label="Before and after divider"
                  onChange={event => setDivider(+event.target.value)} tabIndex={0} disabled={panning} /></>}
            </div> : <div className="empty-state"><ImageIcon size={36} /><h2>{loading ? "Opening image…" : "Open an image to begin"}</h2>
              {!loading && <button className="button" onClick={() => fileInput.current?.click()}><FolderOpen size={16} /> Open image</button>}</div>}
          </div>
          {dragging && <div className="drop-overlay">Drop an image to open it</div>}
          {notice && <div className="notice" role="alert">{notice}<IconButton label="Dismiss message" onClick={() => setNotice("")}><X size={16} /></IconButton></div>}
        </div>
        <div className="canvas-bar">
          <div className="canvas-group">
            <IconButton label="Pan tool" active={panning} onClick={() => setPanning(!panning)}><Hand size={16} /></IconButton>
            <IconButton label="Fit image (0)" onClick={() => { setZoom(1); setPan([0, 0]); }}><BoxSelect size={17} /></IconButton>
          </div>
          <span className="canvas-hint">{view === "Split" ? "Drag to compare" : mode === "Masks" ? "Paint over the image to refine the mask" : ""}</span>
          <div className="canvas-group">
            <IconButton label="Zoom out" onClick={() => changeZoom(-0.25)}><Minus size={15} /></IconButton>
            <button className="zoom-value" title="Fit image" onClick={() => { setZoom(1); setPan([0, 0]); }}>{image ? `${actualZoom}%` : "—"}</button>
            <IconButton label="Zoom in" onClick={() => changeZoom(0.25)}><Plus size={15} /></IconButton>
            <span className="action-separator" />
            <IconButton label="Toggle full-screen preview" onClick={() => {
              const container = stage.current?.parentElement;
              void (document.fullscreenElement ? document.exitFullscreen() : container?.requestFullscreen())?.catch(() => setNotice("Fullscreen preview is unavailable."));
            }}><Maximize size={15} /></IconButton>
          </div>
        </div>

        <section className="pipeline-panel">
          <div className="panel-tabs">
            <div className="tabs" role="group" aria-label="Timeline panel">
              <button aria-pressed={panel === "Pipeline"} onClick={() => setPanel("Pipeline")}><Workflow size={16} /> Pipeline</button>
              <button aria-pressed={panel === "History"} onClick={() => setPanel("History")}><History size={16} /> History</button>
            </div>
            <span className="pipeline-caption">{panel === "Pipeline" ? "Non-destructive processing" : `${history.length} versions`}</span>
          </div>
          {panel === "Pipeline" ? <div className="pipeline-track">
            <button className="node" onClick={() => fileInput.current?.click()}><span className="node-icon input-node"><ImageIcon size={17} /></span><span><strong>Image input</strong><small>Original source</small></span></button>
            <ArrowRight className="connector" size={17} />
            <button className={`node ${mode === "Lighting" ? "selected" : ""}`} onClick={() => changeMode("Lighting")}><span className="node-icon light-node"><Moon size={17} /></span><span><strong>Relighting</strong><small>{settings.lighting ? selectedPreset || "Custom lighting" : "Bypassed"}</small></span></button>
            <ArrowRight className="connector" size={17} />
            <button className={`node ${mode === "Color grade" ? "selected" : ""}`} onClick={() => changeMode("Color grade")}><span className="node-icon grade-node"><SlidersHorizontal size={17} /></span><span><strong>Color grade</strong><small>{gradeActive ? "Custom adjustments" : "Neutral"}</small></span></button>
            <ArrowRight className="connector" size={17} />
            <button className="node" disabled={!image} onClick={() => setExportOpen(true)}><span className="node-icon output-node"><ArrowDownToLine size={17} /></span><span><strong>Output</strong><small>Image export</small></span></button>
          </div> : <div className="history-list">{history.map((entry, index) => <button key={index} aria-current={cursor === index} onClick={() => jump(index)}>
            {cursor === index ? <Check size={14} /> : <History size={14} />} {entry.label}
          </button>)}</div>}
        </section>
      </main>

      <aside className="inspector">
        <Histogram bins={result?.bins} />
        {mode === "Lighting" && <>
          <section className="inspector-section preset-section">
            <div className="section-title"><h2>Lighting preset</h2><button className="text-button" onClick={() => commit("Disable relighting", { ...settings, lighting: null })}>Reset</button></div>
            <div className="preset-grid">
              {([["Midnight", Moon], ["Blue Hour", CloudMoon], ["Twilight", Sunset], ["Golden Hour", Sun]] as const).map(([name, Icon]) =>
                <button key={name} aria-pressed={selectedPreset === name} onClick={() => commit(name, { ...settings, lighting: presets[name] })}><Icon size={15} />{name}</button>)}
            </div>
            <div className="select-wrap"><select aria-label="All lighting presets" value={selectedPreset || ""} onChange={event => {
              const name = event.target.value as keyof typeof presets;
              if (name in presets) commit(name, { ...settings, lighting: presets[name] });
            }}><option value="" disabled>{settings.lighting ? "Custom lighting" : "Relighting disabled"}</option>
              {Object.keys(presets).map(name => <option key={name}>{name}</option>)}
            </select><ChevronDown size={14} /></div>
          </section>
          <section className="inspector-section adjustment-section">
            <div className="section-title"><h2>Lighting adjustments</h2><SlidersHorizontal size={15} /></div>
            {lightSliders.map(({ key, name, ...props }) => <Slider key={key} name={name} {...props}
              value={(settings.lighting || presets["Blue Hour"])[key]}
              onChange={value => setSettings({ ...settings, lighting: { ...(settings.lighting || presets["Blue Hour"]), [key]: value } })}
              onCommit={() => commit(name)} />)}
          </section>
        </>}
        {mode === "Color grade" && <section className="inspector-section adjustment-section">
          <div className="section-title"><h2>Color adjustments</h2><button className="text-button" onClick={() => commit("Reset color grade", { ...settings, grade: neutralGrade })}>Reset</button></div>
          {gradeSliders.map(({ key, name, ...props }) => <Slider key={key} name={name} {...props} value={settings.grade[key]}
            onChange={value => setSettings({ ...settings, grade: { ...settings.grade, [key]: value } })} onCommit={() => commit(name)} />)}
        </section>}
        {mode === "Masks" && <section className="inspector-section">
          <div className="section-title"><h2>Region masks</h2><IconButton label="Toggle mask overlay" active={showMask} onClick={() => setShowMask(!showMask)}><Eye size={16} /></IconButton></div>
          <div className="segmented mask-options">
            <button aria-pressed={maskKind === "sky"} onClick={() => setMaskKind("sky")}>Sky</button>
            <button aria-pressed={maskKind === "lights"} onClick={() => setMaskKind("lights")}>Artificial lights</button>
          </div>
          <div className="segmented mask-options">
            <button aria-pressed={brush === 1} onClick={() => { setBrush(1); setPanning(false); }}><Brush size={14} /> Add</button>
            <button aria-pressed={brush === 0} onClick={() => { setBrush(0); setPanning(false); }}><Eraser size={14} /> Subtract</button>
          </div>
          <Slider name="Brush size" min={1} max={24} value={brushSize} onChange={setBrushSize} />
          <button className="button mask-reset" onClick={() => commit(`Reset ${maskKind} mask`, { ...settings, strokes: settings.strokes.filter(item => item.kind !== maskKind) })}>Reset mask corrections</button>
          <p className="help-text">Use the brush to correct the detected region. Lighting adjustments use these masks when a relighting preset is active.</p>
        </section>}
        {mode === "Algorithm explorer" && <section className="inspector-section explorer">
          <div className="section-title"><h2>Relighting stages</h2><CircleHelp size={16} /></div>
          <details open><summary>Scene luminance</summary><p>Convert sRGB to linear light, then estimate luminance.</p><code>Y = 0.2126R + 0.7152G + 0.0722B</code><p>Scene mean {result ? result.mean.toFixed(4) : "—"}</p></details>
          <details><summary>Sky segmentation</summary><p>HSV, upper-frame priors and luminance edges constrain the border-connected mask. A morphological close fills small gaps.</p><button className="text-button" onClick={() => { setMaskKind("sky"); changeMode("Masks"); }}>View sky mask</button></details>
          <details><summary>Exposure and tone</summary><p>Scene-adaptive exposure scales linear luminance. A highlight shoulder and local luminance ratio preserve contrast.</p><code>Y′ = Y · 2ᴱ / (1 + 0.48Y · 2ᴱ)</code></details>
          <details><summary>Scattering and bloom</summary><p>Position and sky coverage weight a colored haze approximation. Bloom diffuses the selected light mask. The lighting model is procedural.</p><button className="text-button" onClick={() => { setMaskKind("lights"); changeMode("Masks"); }}>View light mask</button></details>
          <details><summary>Complexity</summary><p>Analysis uses O(N) time and space for the reduced grid. Relighting and grading use O(P) time and space for P output pixels.</p></details>
        </section>}
      </aside>
    </div>

    <footer className="status-bar">
      <span className="status-ready"><i className={busy ? "working" : ""} />{loading ? "Opening image" : busy ? "Processing" : "Ready"}</span>
      <span className="status-divider" /><span>{image ? `${image.width} × ${image.height}` : "No image"}</span>
      <span className="status-divider" /><span>sRGB · 8-bit</span>
      <span className="status-spacer" />
      {result && <span title="Measured worker preview time">{result.ms.toFixed(1)} ms</span>}
      <span className="status-divider" />
      <label className="status-backend"><Cpu size={14} /><select aria-label="Color grading backend" value={backend}
        onChange={event => setBackend(event.target.value as BackendChoice)}>
        <option value="Auto">Backend: Auto</option>{backends.map(name => <option key={name} value={name}>{name}</option>)}
      </select><ChevronDown size={12} /></label>
      {result && result.backend !== "Bypassed" && <span className="active-backend">{result.backend}</span>}
    </footer>

    <dialog ref={dialog} onCancel={() => setExportOpen(false)} onClose={() => setExportOpen(false)} aria-labelledby="export-heading">
      <div className="section-title"><h2 id="export-heading">Export image</h2><IconButton label="Close export" onClick={() => setExportOpen(false)}><X size={18} /></IconButton></div>
      <label className="export-field">Format<select value={format} onChange={event => setFormat(event.target.value)}>
        <option value="image/png">PNG</option><option value="image/jpeg">JPEG</option><option value="image/webp">WebP</option><option value="image/avif">AVIF (browser support required)</option>
      </select></label>
      <label className="export-field">Resolution<select value={scale} onChange={event => setScale(+event.target.value)}>
        {[1, 0.75, 0.5, 0.25].map(value => <option key={value} value={value}>{value * 100}%{image && ` · ${Math.max(1, Math.round(image.width * value))} × ${Math.max(1, Math.round(image.height * value))}`}</option>)}
      </select></label>
      {format !== "image/png" && <Slider name="Quality" min={1} value={quality} onChange={setQuality} />}
      {notice && <p className="help-text" role="alert">{notice}</p>}
      <div className="export-actions"><button className="button" onClick={() => download(new Blob([JSON.stringify({ version: 1, settings }, null, 2)], { type: "application/json" }), "spectral-workflow.json")}>Workflow JSON</button>
        <button className="button primary" disabled={exporting || loading} onClick={exportImage}><ArrowDownToLine size={16} />{exporting ? "Encoding…" : "Download"}</button></div>
    </dialog>
  </div>;
}
