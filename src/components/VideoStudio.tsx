import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Send,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AspectRatioOption,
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
} from '../lib/presets';
import {
  captureVideoFrameBase64,
  computeOutputDimensions,
  extractVideoFilmstrip,
  formatTimecode,
  renderMediaToCanvas,
} from '../lib/canvasRenderer';
import { getApiUrl } from '../lib/api';

interface VideoStudioProps {
  initialVideo: { url: string; name: string; plan?: EditPlan } | null;
  onSaveToLibrary: (item: LibraryItem) => void;
}

const ASPECT_OPTIONS: AspectRatioOption[] = ['original', '16:9', '9:16', '1:1', '4:5', '4:3'];
const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const COLOR_SWATCHES = ['#FFFFFF', '#111827', '#FACC15', '#38BDF8', '#FB7185', '#34D399'];

const GRADE_CONTROLS: Array<{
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
];

export function VideoStudio({ initialVideo, onSaveToLibrary }: VideoStudioProps) {
  const [videoUrl, setVideoUrl] = useState<string | null>(initialVideo?.url ?? null);
  const [videoName, setVideoName] = useState<string>(initialVideo?.name ?? 'Untitled clip');
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [filmstrip, setFilmstrip] = useState<string[]>([]);
  const [videoError, setVideoError] = useState<string | null>(null);

  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [muted, setMuted] = useState<boolean>(false);
  const [loopTrim, setLoopTrim] = useState<boolean>(true);

  const [adjustments, setAdjustments] = useState<MediaAdjustments>({ ...DEFAULT_ADJUSTMENTS });
  const [transform, setTransform] = useState<MediaTransform>({ ...DEFAULT_TRANSFORM });
  const [textOverlay, setTextOverlay] = useState<TextOverlaySettings>({ ...DEFAULT_TEXT_OVERLAY });
  const [presetName, setPresetName] = useState<string>('Natural');
  const [activeTab, setActiveTab] = useState<'presets' | 'grade' | 'frame'>('presets');

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const rafRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const exportCancelledRef = useRef(false);

  const settingsRef = useRef({
    adjustments,
    transform,
    textOverlay,
    trimStart,
    trimEnd,
    loopTrim,
    playbackRate,
    isExporting,
  });

  useEffect(() => {
    settingsRef.current = {
      adjustments,
      transform,
      textOverlay,
      trimStart,
      trimEnd,
      loopTrim,
      playbackRate,
      isExporting,
    };
  }, [adjustments, transform, textOverlay, trimStart, trimEnd, loopTrim, playbackRate, isExporting]);

  // Sync incoming video from chat
  useEffect(() => {
    if (!initialVideo) return;
    setVideoUrl(initialVideo.url);
    setVideoName(initialVideo.name);
    setVideoError(null);
    setExportMessage(null);
    if (initialVideo.plan) {
      setAdjustments({ ...initialVideo.plan.adjustments });
      setTransform({ ...initialVideo.plan.transform });
      setTextOverlay({ ...initialVideo.plan.textOverlay, backgroundBar: true });
      setPresetName(initialVideo.plan.presetName);
      setPlaybackRate(initialVideo.plan.video.playbackRate || 1);
      setMuted(Boolean(initialVideo.plan.video.muted));
      setAiStatus({
        type: 'ok',
        text: `${initialVideo.plan.presetName} — ${initialVideo.plan.summary}`,
      });
    }
  }, [initialVideo]);

  const drawCurrentFrame = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) return;
    const s = settingsRef.current;
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const dims = computeOutputDimensions(vw, vh, s.transform, s.isExporting ? 1280 : 960);
    if (canvas.width !== dims.width || canvas.height !== dims.height) {
      canvas.width = dims.width;
      canvas.height = dims.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderMediaToCanvas(ctx, video, vw, vh, dims.width, dims.height, {
      adjustments: s.adjustments,
      transform: s.transform,
      textOverlay: s.textOverlay,
    });
  }, []);

  // Re-draw when settings change while paused
  useEffect(() => {
    drawCurrentFrame();
  }, [adjustments, transform, textOverlay, drawCurrentFrame]);

  // Animation loop for smooth video canvas playback
  useEffect(() => {
    const loop = () => {
      const video = videoRef.current;
      if (video && !video.paused && !video.ended) {
        drawCurrentFrame();
        const t = video.currentTime;
        setCurrentTime(t);
        const s = settingsRef.current;
        if (s.trimEnd > s.trimStart && t >= s.trimEnd && !s.isExporting) {
          if (s.loopTrim) {
            video.currentTime = s.trimStart;
          } else {
            video.pause();
            setIsPlaying(false);
          }
        }
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [drawCurrentFrame]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  // Extract filmstrip thumbnails when video URL changes
  useEffect(() => {
    if (!videoUrl) {
      setFilmstrip([]);
      return;
    }
    let active = true;
    extractVideoFilmstrip(videoUrl, 8).then((thumbs) => {
      if (active) setFilmstrip(thumbs);
    });
    return () => {
      active = false;
    };
  }, [videoUrl]);

  const handleUpload = (file: File | undefined) => {
    if (!file || !file.type.startsWith('video/')) {
      if (file) setVideoError('Please select a valid video file (MP4, WebM, or MOV).');
      return;
    }
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setVideoName(file.name.replace(/\.[^.]+$/, ''));
    setVideoError(null);
    setExportMessage(null);
    setAiStatus(null);
    setAdjustments({ ...DEFAULT_ADJUSTMENTS });
    setTransform({ ...DEFAULT_TRANSFORM });
    setTextOverlay({ ...DEFAULT_TEXT_OVERLAY });
    setPresetName('Natural');
    setPlaybackRate(1);
    setMuted(false);
    setIsPlaying(false);
  };

  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    setDuration(dur);
    if (initialVideo?.plan && initialVideo.plan.video.trimEnd > initialVideo.plan.video.trimStart) {
      setTrimStart(Math.max(0, Math.min(dur, initialVideo.plan.video.trimStart)));
      setTrimEnd(Math.max(0.5, Math.min(dur, initialVideo.plan.video.trimEnd)));
    } else {
      setTrimStart(0);
      setTrimEnd(dur);
    }
    v.currentTime = 0;
    setCurrentTime(0);
  };

  const togglePlay = async () => {
    const v = videoRef.current;
    if (!v || !videoUrl) return;
    if (v.paused) {
      if (v.currentTime < trimStart || v.currentTime >= trimEnd - 0.05) {
        v.currentTime = trimStart;
      }
      v.playbackRate = playbackRate;
      try {
        await v.play();
        setIsPlaying(true);
      } catch {
        setVideoError('Browser could not start playback for this video format.');
      }
    } else {
      v.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = Math.max(0, Math.min(duration, t));
    v.currentTime = clamped;
    setCurrentTime(clamped);
    setTimeout(drawCurrentFrame, 30);
  };

  const handleReset = () => {
    setAdjustments({ ...DEFAULT_ADJUSTMENTS });
    setTransform({ ...DEFAULT_TRANSFORM });
    setTextOverlay({ ...DEFAULT_TEXT_OVERLAY });
    setPresetName('Natural');
    setTrimStart(0);
    setTrimEnd(duration);
    setPlaybackRate(1);
    setMuted(false);
    setAiStatus(null);
  };

  const handleSnapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas || !videoUrl) return;
    drawCurrentFrame();
    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `${videoName.replace(/[^a-z0-9-_]+/gi, '_')}_frame.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    onSaveToLibrary({
      id: `snap-${Date.now()}`,
      kind: 'photo',
      name: `${videoName} frame`,
      dataUrl: canvas.toDataURL('image/jpeg', 0.85),
      presetName,
      createdAt: Date.now(),
      width: canvas.width,
      height: canvas.height,
    });
    setExportMessage('Frame snapshot saved and downloaded.');
  };

  const handleAskAiEdit = async () => {
    const prompt = aiPrompt.trim();
    const v = videoRef.current;
    if (!prompt || !v || aiLoading) return;
    setAiLoading(true);
    setAiStatus(null);

    try {
      const frame = captureVideoFrameBase64(v, 720);
      const res = await fetch(getApiUrl('/api/edit-plan'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          mediaType: 'video',
          videoDuration: duration || 10,
          image: { data: frame.data, mimeType: frame.mimeType },
        }),
      });
      const data = (await res.json()) as { plan?: EditPlan; error?: string };
      if (!res.ok || !data.plan) {
        throw new Error(data.error || 'Could not generate video edit.');
      }

      const plan = data.plan;
      setAdjustments({ ...plan.adjustments });
      setTransform({ ...plan.transform });
      setTextOverlay({ ...plan.textOverlay, backgroundBar: plan.textOverlay.enabled });
      setPresetName(plan.presetName);
      setPlaybackRate(plan.video.playbackRate || 1);
      setMuted(Boolean(plan.video.muted));
      if (duration > 0) {
        const s = Math.max(0, Math.min(duration - 0.5, plan.video.trimStart));
        const e = Math.max(s + 0.5, Math.min(duration, plan.video.trimEnd));
        setTrimStart(s);
        setTrimEnd(e);
      }
      setAiStatus({ type: 'ok', text: `${plan.presetName} — ${plan.summary}` });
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

  const handleExportVideo = async () => {
    const v = videoRef.current;
    const canvas = canvasRef.current;
    if (!v || !canvas || !videoUrl || isExporting) return;

    if (typeof MediaRecorder === 'undefined') {
      setExportMessage('Video recording export is not supported in this browser. Try Chrome, Edge, or Firefox.');
      return;
    }

    exportCancelledRef.current = false;
    setIsExporting(true);
    setExportProgress(0);
    setExportMessage('Preparing video export…');

    const prevTime = v.currentTime;
    const prevMuted = v.muted;
    const start = Math.max(0, trimStart);
    const end = trimEnd > start ? trimEnd : duration;
    const span = Math.max(0.1, end - start);

    v.pause();
    setIsPlaying(false);
    v.currentTime = start;
    v.playbackRate = playbackRate;
    v.muted = muted;

    await new Promise<void>((resolve) => {
      const done = () => {
        v.removeEventListener('seeked', done);
        resolve();
      };
      v.addEventListener('seeked', done);
      setTimeout(done, 400);
    });

    drawCurrentFrame();

    const canvasStream = canvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    // Attach audio track from video element if unmuted and supported
    if (!muted) {
      const videoWithCapture = v as HTMLVideoElement & {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      };
      const mediaStream =
        typeof videoWithCapture.captureStream === 'function'
          ? videoWithCapture.captureStream()
          : typeof videoWithCapture.mozCaptureStream === 'function'
          ? videoWithCapture.mozCaptureStream()
          : null;
      if (mediaStream) {
        mediaStream.getAudioTracks().forEach((t) => tracks.push(t));
      }
    }

    const combinedStream = new MediaStream(tracks);
    const preferredTypes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm',
    ];
    const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(
      combinedStream,
      mimeType ? { mimeType, videoBitsPerSecond: 4_000_000 } : undefined
    );
    recorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const finished = new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
      };
    });

    recorder.start(100);
    setExportMessage('Rendering video in real time…');

    try {
      await v.play();
    } catch {
      recorder.stop();
      setIsExporting(false);
      setExportMessage('Could not start video playback for export.');
      return;
    }

    await new Promise<void>((resolve) => {
      const check = () => {
        if (exportCancelledRef.current || v.ended || v.currentTime >= end - 0.04) {
          resolve();
          return;
        }
        drawCurrentFrame();
        const pct = Math.min(99, Math.round(((v.currentTime - start) / span) * 100));
        setExportProgress(pct);
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });

    v.pause();
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }

    const blob = await finished;
    v.currentTime = prevTime;
    v.muted = prevMuted;
    setIsExporting(false);
    setExportProgress(100);

    if (exportCancelledRef.current) {
      setExportMessage('Export cancelled.');
      return;
    }

    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = `${videoName.replace(/[^a-z0-9-_]+/gi, '_')}_lops_ai.webm`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 4000);

    setExportMessage(`Export complete (${(blob.size / (1024 * 1024)).toFixed(1)} MB WebM).`);
  };

  const trimStartPct = duration > 0 ? (trimStart / duration) * 100 : 0;
  const trimEndPct = duration > 0 ? (trimEnd / duration) * 100 : 100;
  const playheadPct = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div className="flex h-full flex-col overflow-hidden lg:flex-row">
      {/* Hidden backing video element driving Canvas renderer */}
      <video
        ref={videoRef}
        src={videoUrl ?? undefined}
        playsInline
        preload="auto"
        onLoadedMetadata={handleLoadedMetadata}
        onLoadedData={drawCurrentFrame}
        onEnded={() => setIsPlaying(false)}
        onError={() => setVideoError('Could not decode this video. Try MP4 (H.264) or WebM.')}
        className="hidden"
      />

      {/* Main Stage */}
      <div className="flex min-h-0 flex-1 flex-col bg-[#EEF0F4] dark:bg-[#080A0D]">
        {/* Stage Header Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-white/8 dark:bg-[#111419]">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                handleUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-white/10 dark:bg-[#1A1E24] dark:text-slate-100 dark:hover:bg-[#222730]"
            >
              <Upload className="h-3.5 w-3.5" />
              Open Video
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={!videoUrl}
              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-white/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSnapshot}
              disabled={!videoUrl || isExporting}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <Camera className="h-3.5 w-3.5" />
              Snapshot
            </button>
            {isExporting ? (
              <button
                type="button"
                onClick={() => {
                  exportCancelledRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
              >
                Cancel ({exportProgress}%)
              </button>
            ) : (
              <button
                type="button"
                onClick={handleExportVideo}
                disabled={!videoUrl}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Export WebM
              </button>
            )}
          </div>
        </div>

        {/* Canvas Stage */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 sm:p-6">
          {!videoUrl ? (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleUpload(e.dataTransfer.files?.[0]);
              }}
              className="flex max-w-md flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-white px-8 py-10 text-center dark:border-white/15 dark:bg-[#13161B]"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400">
                <Film className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-slate-950 dark:text-white">
                Open a video to start editing
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                Trim clips, adjust color grading, change aspect ratio, add captions, control speed,
                and export WebM directly in your browser.
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700"
              >
                <Upload className="h-4 w-4" />
                Choose Video File
              </button>
              <p className="mt-3 text-xs text-slate-400">Supports MP4, WebM, and MOV</p>
            </div>
          ) : videoError ? (
            <p className="text-sm text-red-600 dark:text-red-400">{videoError}</p>
          ) : (
            <div className="relative overflow-hidden rounded-lg bg-black shadow-xl ring-1 ring-black/15 dark:ring-white/10">
              <canvas
                ref={canvasRef}
                onClick={togglePlay}
                className="block max-h-[42vh] max-w-full cursor-pointer object-contain lg:max-h-[54vh]"
              />
            </div>
          )}
        </div>

        {/* Transport & Timeline Scrubber */}
        {videoUrl && (
          <div className="border-t border-slate-200 bg-white px-4 py-3 dark:border-white/8 dark:bg-[#111419]">
            {/* Playback controls row */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={isExporting}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white hover:bg-slate-700 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
                </button>
                <span className="font-mono-tabular text-xs text-slate-700 dark:text-slate-300">
                  {formatTimecode(currentTime)} / {formatTimecode(duration)}
                </span>
                <span className="font-mono-tabular hidden text-xs text-slate-400 sm:inline">
                  Trim {formatTimecode(trimStart)}–{formatTimecode(trimEnd)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                  title={muted ? 'Unmute' : 'Mute'}
                >
                  {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
                <select
                  aria-label="Playback speed"
                  value={playbackRate}
                  onChange={(e) => setPlaybackRate(Number(e.target.value))}
                  className="font-mono-tabular rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800 dark:border-white/10 dark:bg-[#1A1E24] dark:text-slate-100"
                >
                  {SPEED_OPTIONS.map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}x
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setLoopTrim((l) => !l)}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium ${
                    loopTrim
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10'
                  }`}
                >
                  Loop Trim
                </button>
              </div>
            </div>

            {/* Filmstrip Trim Track */}
            <div className="relative h-14 w-full select-none overflow-hidden rounded-lg bg-slate-900">
              <div className="grid h-full w-full grid-cols-8">
                {filmstrip.length > 0
                  ? filmstrip.map((thumb, idx) => (
                      <img
                        key={idx}
                        src={thumb}
                        alt=""
                        className="h-full w-full object-cover opacity-85"
                      />
                    ))
                  : Array.from({ length: 8 }).map((_, idx) => (
                      <div key={idx} className="h-full border-r border-white/5 bg-slate-800/60" />
                    ))}
              </div>

              {/* Dimmed outside-trim masks */}
              <div
                className="pointer-events-none absolute inset-y-0 left-0 bg-black/65"
                style={{ width: `${trimStartPct}%` }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 bg-black/65"
                style={{ width: `${Math.max(0, 100 - trimEndPct)}%` }}
              />

              {/* Active trim selection frame */}
              <div
                className="pointer-events-none absolute inset-y-0 border-2 border-blue-500"
                style={{ left: `${trimStartPct}%`, right: `${Math.max(0, 100 - trimEndPct)}%` }}
              />

              {/* Playhead */}
              <div
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
                style={{ left: `${playheadPct}%` }}
              />

              {/* Click-to-seek layer */}
              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.05}
                value={currentTime}
                aria-label="Seek video timeline"
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>

            {/* Precise Trim Sliders */}
            <div className="mt-2.5 grid grid-cols-2 gap-4">
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Trim Start</span>
                  <span className="font-mono-tabular">{formatTimecode(trimStart)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, duration - 0.5)}
                  step={0.1}
                  value={trimStart}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setTrimStart(Math.min(val, trimEnd - 0.5));
                    handleSeek(val);
                  }}
                  className="studio-slider w-full"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Trim End</span>
                  <span className="font-mono-tabular">{formatTimecode(trimEnd)}</span>
                </div>
                <input
                  type="range"
                  min={Math.min(duration, 0.5)}
                  max={duration || 1}
                  step={0.1}
                  value={trimEnd}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setTrimEnd(Math.max(val, trimStart + 0.5));
                  }}
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Export / AI Status + Prompt Bar */}
            {exportMessage && (
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{exportMessage}</p>
            )}
            {aiStatus && (
              <p
                className={`mt-1.5 text-xs ${
                  aiStatus.type === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-blue-600 dark:text-blue-400'
                }`}
              >
                {aiStatus.text}
              </p>
            )}

            <div className="mt-3 flex items-center gap-2">
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAskAiEdit();
                }}
                placeholder="Ask lops Ai to edit video… e.g. 'Crop 9:16 for Reels, cool cinematic grade, 1.25x speed'"
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/10 dark:bg-[#1A1E24] dark:text-white dark:placeholder:text-slate-500"
              />
              <button
                type="button"
                disabled={aiLoading || !aiPrompt.trim()}
                onClick={handleAskAiEdit}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-3.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {aiLoading ? 'Applying…' : 'Apply AI Edit'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right Inspector */}
      <aside className="flex max-h-[38vh] w-full shrink-0 flex-col border-t border-slate-200 bg-white dark:border-white/8 dark:bg-[#111419] lg:max-h-none lg:w-80 lg:border-l lg:border-t-0">
        <div className="grid grid-cols-3 border-b border-slate-200 p-1.5 dark:border-white/8">
          {(
            [
              { id: 'presets', label: 'Presets' },
              { id: 'grade', label: 'Grade' },
              { id: 'frame', label: 'Frame & Text' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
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
            <div className="grid grid-cols-2 gap-2">
              {FILTER_PRESETS.map((preset) => {
                const active = presetName === preset.name;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setAdjustments({ ...DEFAULT_ADJUSTMENTS, ...preset.adjustments });
                      setPresetName(preset.name);
                    }}
                    className={`rounded-lg border px-3 py-3 text-left text-xs font-medium transition-colors ${
                      active
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 text-slate-800 hover:bg-slate-50 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>
          )}

          {activeTab === 'grade' && (
            <div className="space-y-4">
              {GRADE_CONTROLS.map((ctrl) => (
                <div key={ctrl.key}>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label
                      htmlFor={`vadj-${ctrl.key}`}
                      className="font-medium text-slate-700 dark:text-slate-300"
                    >
                      {ctrl.label}
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setAdjustments((prev) => ({ ...prev, [ctrl.key]: ctrl.neutral }))
                      }
                      className="font-mono-tabular text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                    >
                      {adjustments[ctrl.key]}
                      {ctrl.unit ?? ''}
                    </button>
                  </div>
                  <input
                    id={`vadj-${ctrl.key}`}
                    type="range"
                    min={ctrl.min}
                    max={ctrl.max}
                    step={ctrl.step ?? 1}
                    value={adjustments[ctrl.key]}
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

          {activeTab === 'frame' && (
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
                      onClick={() => setTransform((prev) => ({ ...prev, aspectRatio: ratio }))}
                      className={`rounded-md border py-2 text-xs font-medium ${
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
                    onClick={() =>
                      setTransform((prev) => ({
                        ...prev,
                        rotate: ((prev.rotate + 90) % 360) as 0 | 90 | 180 | 270,
                      }))
                    }
                    className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    Rotate
                  </button>
                  <button
                    type="button"
                    onClick={() => setTransform((prev) => ({ ...prev, flipX: !prev.flipX }))}
                    className={`inline-flex items-center justify-center gap-1 rounded-md border py-2 text-xs font-medium ${
                      transform.flipX
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 text-slate-700 dark:border-white/10 dark:text-slate-300'
                    }`}
                  >
                    <FlipHorizontal2 className="h-3.5 w-3.5" />
                    Flip H
                  </button>
                  <button
                    type="button"
                    onClick={() => setTransform((prev) => ({ ...prev, flipY: !prev.flipY }))}
                    className={`inline-flex items-center justify-center gap-1 rounded-md border py-2 text-xs font-medium ${
                      transform.flipY
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 text-slate-700 dark:border-white/10 dark:text-slate-300'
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
                    Video Caption
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setTextOverlay((prev) => ({ ...prev, enabled: !prev.enabled }))
                    }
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
                      onChange={(e) =>
                        setTextOverlay((prev) => ({ ...prev, text: e.target.value }))
                      }
                      placeholder="Caption burned into exported video…"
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
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
