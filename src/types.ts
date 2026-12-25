export type AppView = 'chat' | 'photo' | 'video' | 'library';

export type AspectRatioOption = 'original' | '1:1' | '16:9' | '9:16' | '4:3' | '4:5';
export type TextPositionOption = 'top' | 'center' | 'bottom';

export interface MediaAdjustments {
  brightness: number; // 40..180 (100 neutral)
  contrast: number;   // 40..200 (100 neutral)
  saturation: number; // 0..220 (100 neutral)
  exposure: number;   // -50..50 (0 neutral)
  warmth: number;     // -50..50 (0 neutral)
  hueRotate: number;  // -180..180 (0 neutral)
  blur: number;       // 0..12 (0 neutral)
  grayscale: number;  // 0..100 (0 neutral)
  sepia: number;      // 0..100 (0 neutral)
  vignette: number;   // 0..100 (0 neutral)
  grain: number;      // 0..60 (0 neutral)
}

export interface MediaTransform {
  aspectRatio: AspectRatioOption;
  rotate: 0 | 90 | 180 | 270;
  flipX: boolean;
  flipY: boolean;
}

export interface TextOverlaySettings {
  enabled: boolean;
  text: string;
  position: TextPositionOption;
  color: string;
  size: number;
  backgroundBar?: boolean;
}

export interface VideoEditSettings {
  trimStart: number;
  trimEnd: number;
  playbackRate: number;
  muted: boolean;
  volume: number;
  captionStart?: number;
  captionEnd?: number;
}

export interface EditPlan {
  summary: string;
  presetName: string;
  adjustments: MediaAdjustments;
  transform: MediaTransform;
  textOverlay: TextOverlaySettings;
  video: {
    trimStart: number;
    trimEnd: number;
    playbackRate: number;
    muted: boolean;
  };
}

export interface DrawStroke {
  color: string;
  size: number;
  points: Array<{ x: number; y: number }>; // normalized 0..1 inside rendered frame
}

export interface ChatAttachment {
  id: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  previewUrl: string; // data URL or object URL (object URLs not persisted across reloads)
  base64Data?: string; // compressed image frame sent to Gemini Helium
  duration?: number;
  width?: number;
  height?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  attachments?: ChatAttachment[];
  error?: boolean;
  editPlan?: EditPlan;
  targetMedia?: {
    kind: 'image' | 'video';
    name: string;
    url: string;
  };
}

export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface LibraryItem {
  id: string;
  kind: 'photo' | 'video';
  name: string;
  dataUrl: string;
  presetName: string;
  createdAt: number;
  width?: number;
  height?: number;
  duration?: number;
}

export interface FilterPreset {
  id: string;
  name: string;
  adjustments: Partial<MediaAdjustments>;
}
