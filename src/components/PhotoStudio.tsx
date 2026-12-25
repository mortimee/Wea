import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Columns2,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  PenTool,
  Redo2,
  RotateCcw,
  RotateCw,
  Send,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type {
  AspectRatioOption,
  DrawStroke,
  EditPlan,
  LibraryItem,
  MediaAdjustments,
  MediaTransform,
  TextOverlaySettings,
  TextPositionOption,
} from '../types';
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_TEXT_OVERLAY,
  DEFAULT_TRANSFORM,
  FILTER_PRESETS,
  SAMPLE_PHOTOS,
} from '../lib/presets';
import {
  buildFilterString,
  compressImageToBase64,
  computeOutputDimensions,
  loadImage,
  renderMediaToCanvas,
} from '../lib/canvasRenderer';
import { getApiUrl } from '../lib/api';

interface PhotoStudioProps {
  initialPhoto: { url: string; name: string; plan?: EditPlan } | null;
  onSaveToLibrary: (item: LibraryItem) => void;
}

interface EditorSnapshot {
  adjustments: MediaAdjustments;
  transform: MediaTransform;
  textOverlay: TextOverlaySettings;
  strokes: DrawStroke[];
  presetName: string;
}

const ASPECT_OPTIONS: AspectRatioOption[] = ['original', '1:1', '16:9', '9:16', '4:3', '4:5'];
const COLOR_SWATCHES = ['#FFFFFF', '#111827', '#FACC15', '#38BDF8', '#FB7185', '#34D399'];

const ADJUST_CONTROLS: Array<{
  key: keyof MediaAdjustments;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  neutral: number;
}> = [
  { key: 'brightness', label: 'Brightness', min: 40, max: 180, unit: '%', neutral: 100 },
  { key: 'contrast', label: 'Contrast', min: 40, max: 200, unit: '%', neutral: 100 },
  { key: 'saturation', label: 'Saturation', min: 0, max: 220, unit: '%', neutral: 100 },
  { key: 'exposure', label: 'Exposure', min: -50, max: 50, neutral: 0 },
  { key: 'warmth', label: 'Warmth', min: -50, max: 50, neutral: 0 },
  { key: 'hueRotate', label: 'Hue', min: -180, max: 180, unit: '°', neutral: 0 },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100, unit: '%', neutral: 0 },
  { key: 'grain', label: 'Film Grain', min: 0, max: 60, neutral: 0 },
  { key: 'grayscale', label: 'Black & White', min: 0, max: 100, unit: '%', neutral: 0 },
  { key: 'sepia', label: 'Sepia', min: 0, max: 100, unit: '%', neutral: 0 },
  { key: 'blur', label: 'Soft Blur', min: 0, max: 12, step: 0.5, unit: 'px', neutral: 0 },
];

export function PhotoStudio({ initialPhoto, onSaveToLibrary }: PhotoStudioProps) {
  const [sourceUrl, setSourceUrl] = useState<string>(initialPhoto?.url || SAMPLE_PHOTOS[0].url);
  const [sourceName, setSourceName] = useState<string>(initialPhoto?.name || SAMPLE_PHOTOS[0].name);
  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [adjustments, setAdjustments] = useState<MediaAdjustments>({ ...DEFAULT_ADJUSTMENTS });
  const [transform, setTransform] = useState<MediaTransform>({ ...DEFAULT_TRANSFORM });
  const [textOverlay, setTextOverlay] = useState<TextOverlaySettings>({ ...DEFAULT_TEXT_OVERLAY });
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [presetName, setPresetName] = useState<string>('Natural');

  const [history, setHistory] = useState<EditorSnapshot[]>([]);
  const [future, setFuture] = useState<EditorSnapshot[]>([]);

  const [activeTab, setActiveTab] = useState<'presets' | 'adjust' | 'crop' | 'draw'>('presets');
  const [compareMode, setCompareMode] = useState(false);
  const [comparePos, setComparePos] = useState(50);

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const [drawEnabled, setDrawEnabled] = useState(false);
  const [brushColor, setBrushColor] = useState('#FFFFFF');
  const [brushSize, setBrushSize] = useState(8);
  const isDrawingRef = useRef(false);

  const [exportFormat, setExportFormat] = useState<'image/png' | 'image/jpeg' | 'image/webp'>('image/jpeg');
  const [savedNotice, setSavedNotice] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const snapshot = useCallback(
    (): EditorSnapshot => ({
      adjustments: { ...adjustments },
      transform: { ...transform },
      textOverlay: { ...textOverlay },
      strokes: strokes.map((s) => ({ ...s, points: [...s.points] })),
      presetName,
    }),
    [adjustments, transform, textOverlay, strokes, presetName]
  );

  const pushHistory = useCallback(() => {
    setHistory((prev) => [...prev.slice(-24), snapshot()]);
    setFuture([]);
  }, [snapshot]);

  const applyEditPlan = useCallback((plan: EditPlan, recordHistory = true) => {
    if (recordHistory) {
      setHistory((prev) => [
        ...prev.slice(-24),
        {
          adjustments: { ...adjustments },
          transform: { ...transform },
          textOverlay: { ...textOverlay },
          strokes: [...strokes],
          presetName,
        },
      ]);
      setFuture([]);
    }
    setAdjustments({ ...plan.adjustments });
    setTransform({ ...plan.transform });
    setTextOverlay({
      ...plan.textOverlay,
      backgroundBar: plan.textOverlay.enabled,
    });
    setPresetName(plan.presetName);
    setAiStatus({ type: 'ok', text: `${plan.presetName} — ${plan.summary}` });
  }, [adjustments, transform, textOverlay, strokes, presetName]);

  // Sync incoming photo from chat / library
  useEffect(() => {
    if (!initialPhoto) return;
    setSourceUrl(initialPhoto.url);
    setSourceName(initialPhoto.name);
    setHistory([]);
    setFuture([]);
    setStrokes([]);
    if (initialPhoto.plan) {
      setAdjustments({ ...initialPhoto.plan.adjustments });
      setTransform({ ...initialPhoto.plan.transform });
      setTextOverlay({ ...initialPhoto.plan.textOverlay, backgroundBar: true });
      setPresetName(initialPhoto.plan.presetName);
      setAiStatus({
        type: 'ok',
        text: `${initialPhoto.plan.presetName} — ${initialPhoto.plan.summary}`,
      });
    } else {
      setAdjustments({ ...DEFAULT_ADJUSTMENTS });
      setTransform({ ...DEFAULT_TRANSFORM });
      setTextOverlay({ ...DEFAULT_TEXT_OVERLAY });
      setPresetName('Natural');
      setAiStatus(null);
    }
  }, [initialPhoto]);

  // Load image element
  useEffect(() => {
    let active = true;
    setLoadError(null);
    loadImage(sourceUrl)
      .then((img) => {
        if (active) setImageEl(img);
      })
      .catch(() => {
        if (active) setLoadError('Could not load this image. Please upload a PNG, JPEG, or WebP file.');
      });
    return () => {
      active = false;
    };
  }, [sourceUrl]);

  // Draw live preview canvas
  useEffect(() => {
    if (!imageEl || !canvasRef.current) return;
    const dims = computeOutputDimensions(
      imageEl.naturalWidth,
      imageEl.naturalHeight,
      transform,
      1280
    );
    const canvas = canvasRef.current;
    canvas.width = dims.width;
    canvas.height = dims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderMediaToCanvas(
      ctx,
      imageEl,
      imageEl.naturalWidth,
      imageEl.naturalHeight,
      dims.width,
      dims.height,
      { adjustments, transform, textOverlay, strokes }
    );

    if (originalCanvasRef.current) {
      const oCanvas = originalCanvasRef.current;
      oCanvas.width = dims.width;
      oCanvas.height = dims.height;
      const oCtx = oCanvas.getContext('2d');
      if (oCtx) {
        renderMediaToCanvas(
          oCtx,
          imageEl,
          imageEl.naturalWidth,
          imageEl.naturalHeight,
          dims.width,
          dims.height,
          { adjustments: DEFAULT_ADJUSTMENTS, transform }
        );
      }
    }
  }, [imageEl, adjustments, transform, textOverlay, strokes, compareMode]);

  const handleUpload = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSourceUrl(reader.result);
        setSourceName(file.name.replace(/\.[^.]+$/, ''));
        setAdjustments({ ...DEFAULT_ADJUSTMENTS });
        setTransform({ ...DEFAULT_TRANSFORM });
        setTextOverlay({ ...DEFAULT_TEXT_OVERLAY });
        setStrokes([]);
        setPresetName('Natural');
        setHistory([]);
        setFuture([]);
        setAiStatus(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setFuture((f) => [snapshot(), ...f.slice(0, 24)]);
    setHistory((h) => h.slice(0, -1));
    setAdjustments(prev.adjustments);
    setTransform(prev.transform);
    setTextOverlay(prev.textOverlay);
    setStrokes(prev.strokes);
    setPresetName(prev.presetName);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setHistory((h) => [...h.slice(-24), snapshot()]);
    setFuture((f) => f.slice(1));
    setAdjustments(next.adjustments);
    setTransform(next.transform);
    setTextOverlay(next.textOverlay);
    setStrokes(next.strokes);
    setPresetName(next.presetName);
  };

  const handleReset = () => {
    pushHistory();
    setAdjustments({ ...DEFAULT_ADJUSTMENTS });
    setTransform({ ...DEFAULT_TRANSFORM });
    setTextOverlay({ ...DEFAULT_TEXT_OVERLAY });
    setStrokes([]);
    setPresetName('Natural');
    setAiStatus(null);
  };

  const handleAskAiEdit = async () => {
    const prompt = aiPrompt.trim();
    if (!prompt || !imageEl || aiLoading) return;
    setAiLoading(true);
    setAiStatus(null);

    try {
      const compressed = await compressImageToBase64(sourceUrl, 768, 0.78);
      const res = await fetch(getApiUrl('/api/edit-plan'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          mediaType: 'photo',
          image: { data: compressed.data, mimeType: compressed.mimeType },
          currentSettings: adjustments,
        }),
      });
      const data = (await res.json()) as { plan?: EditPlan; error?: string };
      if (!res.ok || !data.plan) {
        throw new Error(data.error || 'Could not generate edit plan.');
      }
      applyEditPlan(data.plan);
      setAiPrompt('');
    } catch (err) {
      setAiStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Something went wrong while creating your edit.',
      });
    } finally {
      setAiLoading(false);
    }
  };

  const renderHighResDataUrl = (mime: string, quality = 0.92): string | null => {
    if (!imageEl) return null;
    const dims = computeOutputDimensions(
      imageEl.naturalWidth,
      imageEl.naturalHeight,
      transform,
      2048
    );
    const out = document.createElement('canvas');
    out.width = dims.width;
    out.height = dims.height;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    renderMediaToCanvas(
      ctx,
      imageEl,
      imageEl.naturalWidth,
      imageEl.naturalHeight,
      dims.width,
      dims.height,
      { adjustments, transform, textOverlay, strokes }
    );
    return out.toDataURL(mime, quality);
  };

  const handleDownload = () => {
    const dataUrl = renderHighResDataUrl(exportFormat, 0.94);
    if (!dataUrl) return;
    const ext = exportFormat === 'image/png' ? 'png' : exportFormat === 'image/webp' ? 'webp' : 'jpg';
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `${sourceName.replace(/[^a-z0-9-_]+/gi, '_')}_lops_ai.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleSave = () => {
    const dataUrl = renderHighResDataUrl('image/jpeg', 0.85);
    if (!dataUrl || !imageEl) return;
    const dims = computeOutputDimensions(
      imageEl.naturalWidth,
      imageEl.naturalHeight,
      transform,
      1280
    );
    onSaveToLibrary({
      id: `photo-${Date.now()}`,
      kind: 'photo',
      name: sourceName,
      dataUrl,
      presetName,
      createdAt: Date.now(),
      width: dims.width,
      height: dims.height,
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  // Pointer drawing handlers
  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawEnabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pushHistory();
    isDrawingRef.current = true;
    const pt = getNormalizedPoint(e);
    setStrokes((prev) => [...prev, { color: brushColor, size: brushSize, points: [pt] }]);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawEnabled || !isDrawingRef.current) return;
    const pt = getNormalizedPoint(e);
    setStrokes((prev) => {
      if (prev.length === 0) return prev;
      const updated = [...prev];
      const last = updated[updated.length - 1];
      updated[updated.length - 1] = { ...last, points: [...last.points, pt] };
      return updated;
    });
  };

  const handleCanvasPointerUp = () => {
    isDrawingRef.current = false;
  };

  return (
    <div className="flex h-full flex-col overflow-hidden lg:flex-row">
      {/* Left Canvas Stage */}
      <div className="flex min-h-0 flex-1 flex-col bg-[#EEF0F4] dark:bg-[#080A0D]">
        {/* Stage Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-white/8 dark:bg-[#111419]">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                handleUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-white/10 dark:bg-[#1A1E24] dark:text-slate-100 dark:hover:bg-[#222730]"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload
            </button>
            <button
              type="button"
              onClick={handleUndo}
              disabled={history.length === 0}
              title="Undo"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-white/10"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={future.length === 0}
              title="Redo"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-white/10"
            >
              <Redo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleReset}
              title="Reset adjustments"
              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCompareMode((c) => !c)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                compareMode
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              Compare
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              {savedNotice ? 'Saved' : 'Save'}
            </button>
            <select
              aria-label="Export format"
              value={exportFormat}
              onChange={(e) => setExportFormat(e.target.value as 'image/png' | 'image/jpeg' | 'image/webp')}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 focus:outline-none dark:border-white/10 dark:bg-[#1A1E24] dark:text-slate-200"
            >
              <option value="image/jpeg">JPG</option>
              <option value="image/png">PNG</option>
              <option value="image/webp">WebP</option>
            </select>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700"
            >
              <Download className="h-3.5 w-3.5" />
              Export
            </button>
          </div>
        </div>

        {/* Canvas Viewport */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 sm:p-6">
          {loadError ? (
            <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>
          ) : (
            <div className="relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-lg shadow-xl ring-1 ring-black/10 dark:ring-white/10">
              <canvas
                ref={canvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
                className={`block max-h-[55vh] max-w-full object-contain lg:max-h-[68vh] ${
                  drawEnabled ? 'cursor-crosshair touch-none' : ''
                }`}
              />

              {compareMode && (
                <>
                  <div
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                    style={{ clipPath: `inset(0 ${100 - comparePos}% 0 0)` }}
                  >
                    <canvas
                      ref={originalCanvasRef}
                      className="block h-full w-full object-contain"
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
                    style={{ left: `${comparePos}%` }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={comparePos}
                    aria-label="Compare before and after"
                    onChange={(e) => setComparePos(Number(e.target.value))}
                    className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
                  />
                  <div className="pointer-events-none absolute left-3 top-3 rounded bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white">
                    Before
                  </div>
                  <div className="pointer-events-none absolute right-3 top-3 rounded bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white">
                    After
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Bottom Sample Picker & AI Command Bar */}
        <div className="border-t border-slate-200 bg-white px-4 py-3 dark:border-white/8 dark:bg-[#111419]">
          <div className="mx-auto flex max-w-3xl flex-col gap-2.5">
            {aiStatus && (
              <p
                className={`text-xs ${
                  aiStatus.type === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {aiStatus.text}
              </p>
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAskAiEdit();
                }}
                placeholder="Ask lops Ai to edit… e.g. 'Warm moody film look, crop 16:9, add title SUMMER'"
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/10 dark:bg-[#1A1E24] dark:text-white dark:placeholder:text-slate-500"
              />
              <button
                type="button"
                disabled={aiLoading || !aiPrompt.trim()}
                onClick={handleAskAiEdit}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-4 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {aiLoading ? 'Applying…' : 'Apply AI Edit'}
              </button>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="shrink-0">Samples:</span>
              {SAMPLE_PHOTOS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setSourceUrl(s.url);
                    setSourceName(s.name);
                    setStrokes([]);
                    setAiStatus(null);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors ${
                    sourceUrl === s.url
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                      : 'hover:bg-slate-100 dark:hover:bg-white/10'
                  }`}
                >
                  <img src={s.url} alt="" className="h-4 w-4 rounded-sm object-cover" />
                  {s.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Right Inspector Sidebar */}
      <aside className="flex max-h-[42vh] w-full shrink-0 flex-col border-t border-slate-200 bg-white dark:border-white/8 dark:bg-[#111419] lg:max-h-none lg:w-80 lg:border-l lg:border-t-0">
        {/* Segmented Control Tabs */}
        <div className="grid grid-cols-4 border-b border-slate-200 p-1.5 dark:border-white/8">
          {(
            [
              { id: 'presets', label: 'Presets' },
              { id: 'adjust', label: 'Adjust' },
              { id: 'crop', label: 'Crop' },
              { id: 'draw', label: 'Draw' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setDrawEnabled(tab.id === 'draw');
              }}
              className={`whitespace-nowrap rounded-md py-2 text-xs font-medium transition-colors ${
                activeTab === tab.id
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {activeTab === 'presets' && (
            <div className="grid grid-cols-2 gap-2.5">
              {FILTER_PRESETS.map((preset) => {
                const merged: MediaAdjustments = { ...DEFAULT_ADJUSTMENTS, ...preset.adjustments };
                const active = presetName === preset.name;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      pushHistory();
                      setAdjustments(merged);
                      setPresetName(preset.name);
                    }}
                    className={`overflow-hidden rounded-lg border text-left transition-all ${
                      active
                        ? 'border-blue-500 ring-1 ring-blue-500'
                        : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/25'
                    }`}
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden bg-slate-900">
                      <img
                        src={sourceUrl}
                        alt={preset.name}
                        className="h-full w-full object-cover"
                        style={{ filter: buildFilterString(merged) }}
                      />
                    </div>
                    <p className="truncate px-2 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                      {preset.name}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {activeTab === 'adjust' && (
            <div className="space-y-4">
              {ADJUST_CONTROLS.map((ctrl) => (
                <div key={ctrl.key}>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label
                      htmlFor={`adj-${ctrl.key}`}
                      className="font-medium text-slate-700 dark:text-slate-300"
                    >
                      {ctrl.label}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        pushHistory();
                        setAdjustments((prev) => ({ ...prev, [ctrl.key]: ctrl.neutral }));
                      }}
                      className="font-mono-tabular text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                      title="Click to reset"
                    >
                      {adjustments[ctrl.key]}
                      {ctrl.unit ?? ''}
                    </button>
                  </div>
                  <input
                    id={`adj-${ctrl.key}`}
                    type="range"
                    min={ctrl.min}
                    max={ctrl.max}
                    step={ctrl.step ?? 1}
                    value={adjustments[ctrl.key]}
                    onPointerDown={pushHistory}
                    onChange={(e) =>
                      setAdjustments((prev) => ({
                        ...prev,
                        [ctrl.key]: Number(e.target.value),
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
              ))}
            </div>
          )}

          {activeTab === 'crop' && (
            <div className="space-y-5">
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Aspect Ratio
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {ASPECT_OPTIONS.map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => {
                        pushHistory();
                        setTransform((prev) => ({ ...prev, aspectRatio: ratio }));
                      }}
                      className={`whitespace-nowrap rounded-md border py-2 text-xs font-medium transition-colors ${
                        transform.aspectRatio === ratio
                          ? 'border-blue-500 bg-blue-600 text-white'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10'
                      }`}
                    >
                      {ratio === 'original' ? 'Original' : ratio}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Orientation
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      pushHistory();
                      setTransform((prev) => ({
                        ...prev,
                        rotate: ((prev.rotate + 90) % 360) as 0 | 90 | 180 | 270,
                      }));
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    Rotate
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      pushHistory();
                      setTransform((prev) => ({ ...prev, flipX: !prev.flipX }));
                    }}
                    className={`inline-flex items-center justify-center gap-1 rounded-md border py-2 text-xs font-medium ${
                      transform.flipX
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10'
                    }`}
                  >
                    <FlipHorizontal2 className="h-3.5 w-3.5" />
                    Flip H
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      pushHistory();
                      setTransform((prev) => ({ ...prev, flipY: !prev.flipY }));
                    }}
                    className={`inline-flex items-center justify-center gap-1 rounded-md border py-2 text-xs font-medium ${
                      transform.flipY
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10'
                    }`}
                  >
                    <FlipVertical2 className="h-3.5 w-3.5" />
                    Flip V
                  </button>
                </div>
              </div>

              <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-white/10">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Text Overlay
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      pushHistory();
                      setTextOverlay((prev) => ({ ...prev, enabled: !prev.enabled }));
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      textOverlay.enabled
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300'
                    }`}
                  >
                    {textOverlay.enabled ? 'On' : 'Off'}
                  </button>
                </div>

                {textOverlay.enabled && (
                  <>
                    <input
                      type="text"
                      value={textOverlay.text}
                      onChange={(e) => setTextOverlay((prev) => ({ ...prev, text: e.target.value }))}
                      placeholder="Caption or headline text…"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/10 dark:bg-[#1A1E24] dark:text-white"
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['top', 'center', 'bottom'] as TextPositionOption[]).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => setTextOverlay((prev) => ({ ...prev, position: pos }))}
                          className={`rounded-md border py-1.5 text-xs capitalize ${
                            textOverlay.position === pos
                              ? 'border-blue-500 bg-blue-600 text-white'
                              : 'border-slate-200 text-slate-700 dark:border-white/10 dark:text-slate-300'
                          }`}
                        >
                          {pos}
                        </button>
                      ))}
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-xs text-slate-600 dark:text-slate-400">
                        <span>Size</span>
                        <span className="font-mono-tabular">{textOverlay.size}px</span>
                      </div>
                      <input
                        type="range"
                        min={18}
                        max={96}
                        value={textOverlay.size}
                        onChange={(e) =>
                          setTextOverlay((prev) => ({ ...prev, size: Number(e.target.value) }))
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-600 dark:text-slate-400">Color</span>
                      <div className="flex gap-1.5">
                        {COLOR_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            aria-label={`Color ${hex}`}
                            onClick={() => setTextOverlay((prev) => ({ ...prev, color: hex }))}
                            className={`h-6 w-6 rounded-full border ${
                              textOverlay.color.toUpperCase() === hex
                                ? 'scale-110 border-blue-500 ring-2 ring-blue-500/40'
                                : 'border-slate-300 dark:border-white/20'
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>
                    <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                      <span>Backdrop bar</span>
                      <input
                        type="checkbox"
                        checked={Boolean(textOverlay.backgroundBar)}
                        onChange={(e) =>
                          setTextOverlay((prev) => ({ ...prev, backgroundBar: e.target.checked }))
                        }
                        className="h-4 w-4 accent-blue-600"
                      />
                    </label>
                  </>
                )}
              </div>
            </div>
          )}

          {activeTab === 'draw' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-lg bg-slate-100 p-3 text-xs text-slate-700 dark:bg-white/5 dark:text-slate-300">
                <PenTool className="h-4 w-4 shrink-0 text-blue-500" />
                <span>Drag directly on the photo to sketch or highlight details.</span>
              </div>

              <div>
                <p className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Brush color
                </p>
                <div className="flex gap-2">
                  {COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Brush ${hex}`}
                      onClick={() => setBrushColor(hex)}
                      className={`h-7 w-7 rounded-full border ${
                        brushColor === hex
                          ? 'scale-110 border-blue-500 ring-2 ring-blue-500/40'
                          : 'border-slate-300 dark:border-white/20'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Brush size</span>
                  <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                    {brushSize}px
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={40}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>

              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => {
                  pushHistory();
                  setStrokes([]);
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear strokes ({strokes.length})
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
