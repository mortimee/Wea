import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

const MODEL_ID = 'gemini-helium';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const ALLOWED_ASPECT_RATIOS = new Set([
  'original',
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '4:5',
]);

const ALLOWED_POSITIONS = new Set(['top', 'center', 'bottom']);

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeBase64(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.includes(',') ? raw.split(',').pop() ?? '' : raw;
  if (!cleaned || cleaned.length > 14_000_000) return null;
  return cleaned;
}

function sanitizeMime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.toLowerCase().trim();
  return ALLOWED_IMAGE_MIMES.has(lower) ? lower : null;
}

function extractApiError(err: unknown): { status: number; message: string } {
  const e = err as { status?: number; message?: string; error?: { code?: number; message?: string } };
  const status = Number(e?.status || e?.error?.code) || 500;
  const msg = e?.error?.message || e?.message || 'Unable to reach lops Ai right now.';

  if (status === 400 && /API_KEY_INVALID/i.test(msg)) {
    return { status: 400, message: 'API key is invalid. Please check your key in Settings > Secrets.' };
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(msg)) {
    return { status: 403, message: 'Permission denied. Please verify your API key in Settings > Secrets.' };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    return { status: 429, message: 'Rate limit reached. Please wait a moment and try again.' };
  }
  return { status: status >= 400 && status < 600 ? status : 500, message: msg };
}

function safeHexColor(val: unknown, fallback: string): string {
  if (typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
    return val.trim();
  }
  return fallback;
}

interface IncomingAttachment {
  kind?: string;
  mimeType?: string;
  data?: string;
  name?: string;
}

interface IncomingMessage {
  role?: string;
  text?: string;
  attachments?: IncomingAttachment[];
}

const app = express();
app.use(express.json({ limit: '25mb' }));

// Allow Capacitor Android/iOS WebView origins to reach /api/* routes.
const MOBILE_ALLOWED_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
]);

app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && MOBILE_ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, name: 'lops Ai' });
});

app.post('/api/chat', async (req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
    });
    return;
  }

  const body = req.body as { messages?: IncomingMessage[]; mode?: string };
  const rawMessages = Array.isArray(body?.messages) ? body.messages.slice(-16) : [];
  if (rawMessages.length === 0) {
    res.status(400).json({ error: 'Please include at least one message.' });
    return;
  }

  const mode = typeof body?.mode === 'string' ? body.mode : 'chat';

  const steps: Array<{
    type: 'user_input' | 'model_output';
    content: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    >;
  }> = [];

  for (let i = 0; i < rawMessages.length; i++) {
    const msg = rawMessages[i];
    const role = msg?.role === 'assistant' ? 'model_output' : 'user_input';
    const text = typeof msg?.text === 'string' ? msg.text.slice(0, 12_000) : '';
    const content: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [];

    // Include attached images for the latest 2 user turns so payloads remain compact.
    if (role === 'user_input' && i >= rawMessages.length - 3 && Array.isArray(msg?.attachments)) {
      for (const att of msg.attachments.slice(0, 3)) {
        const mime = sanitizeMime(att?.mimeType);
        const data = sanitizeBase64(att?.data);
        if (mime && data) {
          content.push({ type: 'image', mime_type: mime, data });
        }
      }
    }

    if (text.trim()) {
      content.push({ type: 'text', text });
    } else if (content.length > 0) {
      content.push({ type: 'text', text: 'Analyze this media and suggest ways to improve or edit it.' });
    }

    if (content.length > 0) {
      steps.push({ type: role, content });
    }
  }

  if (steps.length === 0) {
    res.status(400).json({ error: 'Message content cannot be empty.' });
    return;
  }

  const systemInstruction = [
    'You are lops Ai, a friendly, sharp, and creative conversational AI assistant with built-in Photo Studio and Video Studio editing tools.',
    'Answer general questions, brainstorm ideas, write captions/scripts, analyze uploaded photos and video frames, and help users edit their media.',
    'When a user attaches a photo or video frame and asks for visual improvements, describe concrete color grading, lighting, cropping, text overlay, trim, and pacing adjustments clearly.',
    'Keep formatting crisp with short paragraphs, clean bullet lists when helpful, and clear headings. Never mention internal model IDs or API mechanics.',
    `Active workspace mode: ${mode}.`,
  ].join(' ');

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  try {
    const stream = await ai.interactions.create({
      model: MODEL_ID,
      input: steps,
      system_instruction: systemInstruction,
      stream: true,
      store: false,
      generation_config: {
        thinking_level: 'low',
      },
    });

    for await (const event of stream) {
      if (clientClosed) break;
      if (
        event.event_type === 'step.delta' &&
        event.delta &&
        event.delta.type === 'text' &&
        event.delta.text
      ) {
        res.write(`data: ${JSON.stringify({ type: 'delta', text: event.delta.text })}\n\n`);
      }
    }

    if (!clientClosed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
    }
  } catch (err) {
    const { message } = extractApiError(err);
    if (!clientClosed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

app.post('/api/edit-plan', async (req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
    });
    return;
  }

  const body = req.body as {
    prompt?: string;
    mediaType?: string;
    image?: { data?: string; mimeType?: string };
    videoDuration?: number;
    currentSettings?: Record<string, unknown>;
  };

  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 2_000) : '';
  if (!prompt) {
    res.status(400).json({ error: 'Please describe the edit you want to apply.' });
    return;
  }

  const mediaType = body?.mediaType === 'video' ? 'video' : 'photo';
  const duration = clamp(body?.videoDuration, 0, 3600, 10);

  const inputParts: Array<
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'text'; text: string }
  > = [];

  if (body?.image?.data && body?.image?.mimeType) {
    const mime = sanitizeMime(body.image.mimeType);
    const data = sanitizeBase64(body.image.data);
    if (mime && data) {
      inputParts.push({ type: 'image', mime_type: mime, data });
    }
  }

  const userPrompt = [
    `Create a precise ${mediaType} editing preset for the user's request: "${prompt}".`,
    mediaType === 'video'
      ? `Video duration is ${duration.toFixed(1)} seconds. Choose trimStart and trimEnd within 0 to ${duration.toFixed(1)} seconds (trimEnd must be greater than trimStart).`
      : 'Optimize lighting, color balance, framing, and optional caption overlay.',
    'Value ranges:',
    '- brightness: 40 to 180 (100 = neutral)',
    '- contrast: 40 to 200 (100 = neutral)',
    '- saturation: 0 to 220 (100 = neutral)',
    '- exposure: -50 to 50 (0 = neutral)',
    '- warmth: -50 to 50 (0 = neutral, positive = warmer golden, negative = cooler blue)',
    '- hueRotate: -180 to 180 (0 = neutral)',
    '- blur: 0 to 12 (0 = crisp)',
    '- grayscale: 0 to 100 (0 = full color)',
    '- sepia: 0 to 100 (0 = none)',
    '- vignette: 0 to 100 (0 = none)',
    '- grain: 0 to 60 (0 = clean)',
    '- rotate: 0, 90, 180, or 270',
    '- aspectRatio: "original", "1:1", "16:9", "9:16", "4:3", or "4:5"',
    '- textOverlay.enabled: true only if the user asks for text, title, caption, or watermark',
    '- playbackRate: 0.5 to 2.0 (1.0 = normal speed)',
  ].join('\n');

  inputParts.push({ type: 'text', text: userPrompt });

  const schema = {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'Short 1-2 sentence explanation of the edits.' },
      presetName: { type: 'string', description: 'Concise 2-4 word look name.' },
      adjustments: {
        type: 'object',
        properties: {
          brightness: { type: 'number' },
          contrast: { type: 'number' },
          saturation: { type: 'number' },
          exposure: { type: 'number' },
          warmth: { type: 'number' },
          hueRotate: { type: 'number' },
          blur: { type: 'number' },
          grayscale: { type: 'number' },
          sepia: { type: 'number' },
          vignette: { type: 'number' },
          grain: { type: 'number' },
        },
        required: [
          'brightness',
          'contrast',
          'saturation',
          'exposure',
          'warmth',
          'hueRotate',
          'blur',
          'grayscale',
          'sepia',
          'vignette',
          'grain',
        ],
      },
      transform: {
        type: 'object',
        properties: {
          aspectRatio: { type: 'string' },
          rotate: { type: 'number' },
          flipX: { type: 'boolean' },
          flipY: { type: 'boolean' },
        },
        required: ['aspectRatio', 'rotate', 'flipX', 'flipY'],
      },
      textOverlay: {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          text: { type: 'string' },
          position: { type: 'string' },
          color: { type: 'string' },
          size: { type: 'number' },
        },
        required: ['enabled', 'text', 'position', 'color', 'size'],
      },
      video: {
        type: 'object',
        properties: {
          trimStart: { type: 'number' },
          trimEnd: { type: 'number' },
          playbackRate: { type: 'number' },
          muted: { type: 'boolean' },
        },
        required: ['trimStart', 'trimEnd', 'playbackRate', 'muted'],
      },
    },
    required: ['summary', 'presetName', 'adjustments', 'transform', 'textOverlay', 'video'],
  };

  try {
    const interaction = await ai.interactions.create({
      model: MODEL_ID,
      input: inputParts,
      system_instruction:
        'You are lops Ai, an expert photo colorist and video editor. Return strictly valid JSON matching the requested schema.',
      store: false,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText) as {
      summary?: string;
      presetName?: string;
      adjustments?: Record<string, unknown>;
      transform?: Record<string, unknown>;
      textOverlay?: Record<string, unknown>;
      video?: Record<string, unknown>;
    };

    const rawRotate = Number(parsed.transform?.rotate) || 0;
    const validRotate = [0, 90, 180, 270].includes(rawRotate) ? rawRotate : 0;
    const rawAspect = String(parsed.transform?.aspectRatio || 'original');
    const aspectRatio = ALLOWED_ASPECT_RATIOS.has(rawAspect) ? rawAspect : 'original';
    const rawPos = String(parsed.textOverlay?.position || 'bottom');
    const position = ALLOWED_POSITIONS.has(rawPos) ? rawPos : 'bottom';

    const maxTrimEnd = duration > 0 ? duration : 10;
    const trimStart = clamp(parsed.video?.trimStart, 0, Math.max(0, maxTrimEnd - 0.5), 0);
    const trimEnd = clamp(parsed.video?.trimEnd, trimStart + 0.5, maxTrimEnd, maxTrimEnd);

    const plan = {
      summary: typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 400)
        : 'Applied custom grading and framing adjustments.',
      presetName: typeof parsed.presetName === 'string' && parsed.presetName.trim()
        ? parsed.presetName.trim().slice(0, 48)
        : 'AI Custom Look',
      adjustments: {
        brightness: Math.round(clamp(parsed.adjustments?.brightness, 40, 180, 100)),
        contrast: Math.round(clamp(parsed.adjustments?.contrast, 40, 200, 100)),
        saturation: Math.round(clamp(parsed.adjustments?.saturation, 0, 220, 100)),
        exposure: Math.round(clamp(parsed.adjustments?.exposure, -50, 50, 0)),
        warmth: Math.round(clamp(parsed.adjustments?.warmth, -50, 50, 0)),
        hueRotate: Math.round(clamp(parsed.adjustments?.hueRotate, -180, 180, 0)),
        blur: Number(clamp(parsed.adjustments?.blur, 0, 12, 0).toFixed(1)),
        grayscale: Math.round(clamp(parsed.adjustments?.grayscale, 0, 100, 0)),
        sepia: Math.round(clamp(parsed.adjustments?.sepia, 0, 100, 0)),
        vignette: Math.round(clamp(parsed.adjustments?.vignette, 0, 100, 0)),
        grain: Math.round(clamp(parsed.adjustments?.grain, 0, 60, 0)),
      },
      transform: {
        aspectRatio,
        rotate: validRotate,
        flipX: Boolean(parsed.transform?.flipX),
        flipY: Boolean(parsed.transform?.flipY),
      },
      textOverlay: {
        enabled: Boolean(parsed.textOverlay?.enabled),
        text: typeof parsed.textOverlay?.text === 'string'
          ? parsed.textOverlay.text.trim().slice(0, 80)
          : '',
        position,
        color: safeHexColor(parsed.textOverlay?.color, '#FFFFFF'),
        size: Math.round(clamp(parsed.textOverlay?.size, 18, 96, 42)),
      },
      video: {
        trimStart: Number(trimStart.toFixed(1)),
        trimEnd: Number(trimEnd.toFixed(1)),
        playbackRate: Number(clamp(parsed.video?.playbackRate, 0.5, 2, 1).toFixed(2)),
        muted: Boolean(parsed.video?.muted),
      },
    };

    res.json({ plan });
  } catch (err) {
    const { status, message } = extractApiError(err);
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`lops Ai server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
