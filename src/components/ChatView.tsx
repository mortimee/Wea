import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Film,
  Image as ImageIcon,
  Paperclip,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import type { ChatAttachment, ChatMessage, EditPlan } from '../types';
import { MarkdownMessage } from './MarkdownMessage';
import { compressImageToBase64, formatTimecode } from '../lib/canvasRenderer';
import { SAMPLE_PHOTOS } from '../lib/presets';

interface ChatViewProps {
  messages: ChatMessage[];
  isStreaming: boolean;
  onSendMessage: (text: string, attachments: ChatAttachment[]) => void;
  onStopStreaming: () => void;
  onOpenPhotoInStudio: (url: string, name: string, plan?: EditPlan) => void;
  onOpenVideoInStudio: (url: string, name: string, plan?: EditPlan) => void;
  onGenerateEditPlanForMessage: (msgId: string, prompt: string, attachment: ChatAttachment) => Promise<void>;
  generatingPlanMsgId: string | null;
  onOpenServerSettings: () => void;
}

const STARTER_PROMPTS = [
  {
    title: 'Color grade a sunset photo',
    subtitle: 'Open a sample landscape and apply a warm cinematic look',
    action: 'sample-photo',
    prompt: 'Give this coastal sunset photo a warm cinematic golden hour look with subtle vignette and crisp contrast.',
  },
  {
    title: 'Plan a 15-second reel edit',
    subtitle: 'Structure cuts, pacing, hooks, and caption timing',
    action: 'chat',
    prompt: 'Write a punchy 15-second vertical video edit plan for a travel highlight reel, including shot pacing, transitions, and on-screen caption text.',
  },
  {
    title: 'Brainstorm YouTube titles',
    subtitle: 'Generate high-clarity titles and thumbnail concepts',
    action: 'chat',
    prompt: 'Give me 6 clean, curiosity-driven video title ideas and thumbnail composition tips for a tutorial on editing photos on a phone.',
  },
  {
    title: 'Retouch checklist for portraits',
    subtitle: 'Balanced lighting, skin tone, and framing guidance',
    action: 'chat',
    prompt: 'Give me a practical step-by-step color grading checklist for natural outdoor portraits without over-saturating skin tones.',
  },
];

async function extractVideoPreview(file: File): Promise<{
  objectUrl: string;
  previewBase64: string;
  duration: number;
  width: number;
  height: number;
}> {
  const objectUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.src = objectUrl;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    const timer = setTimeout(() => {
      reject(new Error('Could not read video preview.'));
    }, 8000);

    video.onloadeddata = () => {
      clearTimeout(timer);
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 360;
      const scale = Math.min(1, 720 / Math.max(vw, vh, 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vw * scale));
      canvas.height = Math.max(1, Math.round(vh * scale));
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      resolve({
        objectUrl,
        previewBase64: dataUrl.split(',')[1] ?? '',
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        width: vw,
        height: vh,
      });
    };

    video.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Unsupported video format.'));
    };
  });
}

export function ChatView({
  messages,
  isStreaming,
  onSendMessage,
  onStopStreaming,
  onOpenPhotoInStudio,
  onOpenVideoInStudio,
  onGenerateEditPlanForMessage,
  generatingPlanMsgId,
  onOpenServerSettings,
}: ChatViewProps) {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isStreaming]);

  useEffect(() => {
    if (!textareaRef.current) return;
    textareaRef.current.style.height = 'auto';
    textareaRef.current.style.height = `${Math.min(180, textareaRef.current.scrollHeight)}px`;
  }, [input]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setAttachError(null);
    const next: ChatAttachment[] = [];

    for (const file of Array.from(fileList).slice(0, 3)) {
      if (file.type.startsWith('image/')) {
        try {
          const objectUrl = URL.createObjectURL(file);
          const compressed = await compressImageToBase64(objectUrl, 1024, 0.82);
          URL.revokeObjectURL(objectUrl);
          next.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind: 'image',
            name: file.name,
            mimeType: 'image/jpeg',
            previewUrl: `data:image/jpeg;base64,${compressed.data}`,
            base64Data: compressed.data,
            width: compressed.width,
            height: compressed.height,
          });
        } catch {
          setAttachError(`Could not load "${file.name}". Try a PNG, JPEG, or WebP image.`);
        }
      } else if (file.type.startsWith('video/')) {
        try {
          const info = await extractVideoPreview(file);
          next.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind: 'video',
            name: file.name,
            mimeType: file.type,
            previewUrl: info.objectUrl,
            base64Data: info.previewBase64,
            duration: info.duration,
            width: info.width,
            height: info.height,
          });
        } catch {
          setAttachError(`Could not load video "${file.name}". Try MP4 or WebM.`);
        }
      } else {
        setAttachError('Please attach an image (PNG, JPG, WebP) or video (MP4, WebM, MOV).');
      }
    }

    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next].slice(0, 3));
    }
  };

  const handleSubmit = () => {
    if (isStreaming) return;
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;
    onSendMessage(trimmed, attachments);
    setInput('');
    setAttachments([]);
    setAttachError(null);
  };

  const handleStarter = (item: (typeof STARTER_PROMPTS)[number]) => {
    if (item.action === 'sample-photo') {
      const sample = SAMPLE_PHOTOS[0];
      onOpenPhotoInStudio(sample.url, sample.name);
      return;
    }
    onSendMessage(item.prompt, []);
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  return (
    <div
      className="relative flex h-full flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-blue-500 bg-blue-500/10 backdrop-blur-[2px]">
          <div className="text-center">
            <p className="text-base font-semibold text-blue-600 dark:text-blue-400">
              Drop photo or video to attach
            </p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              PNG, JPG, WebP, MP4, WebM supported
            </p>
          </div>
        </div>
      )}

      {/* Scrollable conversation area */}
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        {messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center pb-8">
            <div className="text-center">
              <h1
                className="text-3xl font-bold tracking-tight text-slate-950 dark:text-white sm:text-4xl"
                style={{ textWrap: 'balance' }}
              >
                What are we creating today?
              </h1>
              <p className="mx-auto mt-3 max-w-xl text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
                Chat naturally, attach photos or video clips for feedback, or jump straight into
                real-time grading, cropping, trimming, and export.
              </p>
            </div>

            <div className="mt-8 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => handleStarter(item)}
                  className="group rounded-xl border border-slate-200 bg-white p-4 text-left transition-all duration-150 hover:border-slate-300 hover:bg-slate-50 dark:border-white/10 dark:bg-[#13161B] dark:hover:border-white/20 dark:hover:bg-[#1A1E24]"
                >
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {item.subtitle}
                  </p>
                </button>
              ))}
            </div>

            {/* Sample photos quick strip */}
            <div className="mt-8 w-full">
              <div className="mb-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Quick-open in Photo Studio</span>
                <span className="hidden sm:inline">3 sample photos</span>
              </div>
              <div className="grid grid-cols-3 gap-3">
                {SAMPLE_PHOTOS.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => onOpenPhotoInStudio(photo.url, photo.name)}
                    className="group relative aspect-[4/3] overflow-hidden rounded-lg border border-slate-200 bg-slate-100 text-left dark:border-white/10 dark:bg-[#13161B]"
                  >
                    <img
                      src={photo.url}
                      alt={photo.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2.5 pb-2 pt-6">
                      <p className="truncate text-xs font-medium text-white">{photo.name}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6 pb-6">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-bold text-white">
                      L
                    </div>
                  )}

                  <div className={`min-w-0 max-w-[85%] ${isUser ? 'items-end' : 'items-start'} flex flex-col gap-2`}>
                    {/* Attached media cards */}
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {msg.attachments.map((att) => (
                          <div
                            key={att.id}
                            className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-white/10 dark:bg-[#13161B]"
                          >
                            {att.kind === 'image' ? (
                              <img
                                src={att.previewUrl}
                                alt={att.name}
                                referrerPolicy="no-referrer"
                                className="max-h-56 max-w-[260px] object-cover"
                              />
                            ) : (
                              <div className="relative w-[260px] bg-black">
                                {att.previewUrl.startsWith('blob:') ? (
                                  <video
                                    src={att.previewUrl}
                                    controls
                                    playsInline
                                    className="max-h-48 w-full object-contain"
                                  />
                                ) : (
                                  <img
                                    src={att.previewUrl}
                                    alt={att.name}
                                    referrerPolicy="no-referrer"
                                    className="h-36 w-full object-cover opacity-90"
                                  />
                                )}
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs">
                              <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                                {att.name}
                                {att.duration ? ` · ${formatTimecode(att.duration)}` : ''}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    att.kind === 'image'
                                      ? onOpenPhotoInStudio(att.previewUrl, att.name)
                                      : onOpenVideoInStudio(att.previewUrl, att.name)
                                  }
                                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-800 transition-colors hover:bg-slate-200 dark:bg-white/10 dark:text-slate-100 dark:hover:bg-white/20"
                                >
                                  <SlidersHorizontal className="h-3 w-3" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={generatingPlanMsgId === msg.id}
                                  onClick={() =>
                                    onGenerateEditPlanForMessage(
                                      msg.id,
                                      msg.text || 'Enhance lighting, contrast, and color balance',
                                      att
                                    )
                                  }
                                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
                                >
                                  <Wand2 className="h-3 w-3" />
                                  {generatingPlanMsgId === msg.id ? 'Creating…' : 'Auto-edit'}
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Message body */}
                    {isUser ? (
                      msg.text ? (
                        <div className="rounded-2xl bg-slate-900 px-4 py-2.5 text-[15px] leading-relaxed text-white dark:bg-[#1E242C] dark:text-slate-100">
                          <p className="whitespace-pre-wrap">{msg.text}</p>
                        </div>
                      ) : null
                    ) : (
                      <div
                        className={`w-full ${
                          msg.error
                            ? 'rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300'
                            : ''
                        }`}
                      >
                        {msg.error ? (
                          <div className="space-y-2.5">
                            <p>{msg.text}</p>
                            {/server/i.test(msg.text) && (
                              <button
                                type="button"
                                onClick={onOpenServerSettings}
                                className="inline-flex items-center rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-700"
                              >
                                Connect Server URL
                              </button>
                            )}
                          </div>
                        ) : msg.text ? (
                          <MarkdownMessage text={msg.text} />
                        ) : isStreaming ? (
                          <div className="flex items-center gap-1.5 py-2 text-sm text-slate-500 dark:text-slate-400">
                            <span>Thinking</span>
                            <span className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.2s]" />
                            <span className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.1s]" />
                            <span className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" />
                          </div>
                        ) : (
                          <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                            <p>No reply received from the lops Ai server. Check your connection or server URL and try again.</p>
                            <button
                              type="button"
                              onClick={onOpenServerSettings}
                              className="inline-flex items-center rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                            >
                              Connect Server URL
                            </button>
                          </div>
                        )}

                        {/* Interactive Edit Plan Card */}
                        {msg.editPlan && msg.targetMedia && (
                          <div className="mt-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#13161B]">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-slate-950 dark:text-white">
                                  {msg.editPlan.presetName}
                                </p>
                                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                                  {msg.editPlan.summary}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  msg.targetMedia!.kind === 'image'
                                    ? onOpenPhotoInStudio(msg.targetMedia!.url, msg.targetMedia!.name, msg.editPlan)
                                    : onOpenVideoInStudio(msg.targetMedia!.url, msg.targetMedia!.name, msg.editPlan)
                                }
                                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700"
                              >
                                Apply in Studio
                              </button>
                            </div>
                            <div className="font-mono-tabular mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200 pt-2.5 text-[11px] text-slate-500 dark:border-white/10 dark:text-slate-400">
                              <span>Brightness {msg.editPlan.adjustments.brightness}%</span>
                              <span>Contrast {msg.editPlan.adjustments.contrast}%</span>
                              <span>Saturation {msg.editPlan.adjustments.saturation}%</span>
                              <span>Warmth {msg.editPlan.adjustments.warmth}</span>
                              <span>Crop {msg.editPlan.transform.aspectRatio}</span>
                              {msg.targetMedia.kind === 'video' && (
                                <span>
                                  Trim {formatTimecode(msg.editPlan.video.trimStart)}–{formatTimecode(msg.editPlan.video.trimEnd)}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Bottom Composer */}
      <div className="border-t border-slate-200/80 bg-[#F7F8FA]/95 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur dark:border-white/8 dark:bg-[#0B0D10]/95 sm:px-6">
        <div className="mx-auto max-w-3xl">
          {attachError && (
            <div className="mb-2 flex items-center justify-between rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
              <span>{attachError}</span>
              <button type="button" onClick={() => setAttachError(null)} className="ml-2">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="relative flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-1.5 pr-7 dark:border-white/10 dark:bg-[#13161B]"
                >
                  {att.kind === 'image' ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="h-10 w-10 rounded object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded bg-slate-900 text-white">
                      <Film className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 max-w-[140px]">
                    <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                      {att.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {att.kind === 'video' && att.duration
                        ? formatTimecode(att.duration)
                        : 'Photo'}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${att.name}`}
                    onClick={() => handleRemoveAttachment(att.id)}
                    className="absolute right-1.5 top-1.5 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm transition-colors focus-within:border-blue-500/60 dark:border-white/10 dark:bg-[#13161B] dark:focus-within:border-blue-500/60">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              className="hidden"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach photo or video"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <Paperclip className="h-5 w-5" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder="Message lops Ai or drop a photo or video to edit…"
              className="max-h-44 min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-slate-500"
            />

            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                title="Stop response"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition-colors hover:bg-slate-700 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!input.trim() && attachments.length === 0}
                title="Send message"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white transition-colors hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-white/10 dark:disabled:text-slate-600"
              >
                <ArrowUp className="h-5 w-5" />
              </button>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-500">
            <span className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-300"
              >
                <ImageIcon className="h-3 w-3" />
                Attach photo
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-300"
              >
                <Film className="h-3 w-3" />
                Attach video
              </button>
            </span>
            <span className="hidden sm:inline">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenPhotoInStudio(SAMPLE_PHOTOS[0].url, SAMPLE_PHOTOS[0].name)}
                  className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-300"
                >
                  <RotateCcw className="h-3 w-3" />
                  Try sample photo
                </button>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
