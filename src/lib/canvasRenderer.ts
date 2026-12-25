import type {
  AspectRatioOption,
  DrawStroke,
  MediaAdjustments,
  MediaTransform,
  TextOverlaySettings,
} from '../types';

export function buildFilterString(adj: MediaAdjustments): string {
  const effectiveBrightness = Math.max(0.2, (adj.brightness + adj.exposure * 0.7) / 100);
  const effectiveContrast = Math.max(0.2, adj.contrast / 100);
  const effectiveSaturate = Math.max(0, adj.saturation / 100);
  const sepiaFromWarmth = adj.warmth > 0 ? Math.min(0.45, adj.warmth / 140) : 0;
  const totalSepia = Math.min(1, adj.sepia / 100 + sepiaFromWarmth);
  const warmthHue = adj.warmth > 0 ? -adj.warmth * 0.14 : adj.warmth * 0.18;
  const totalHue = adj.hueRotate + warmthHue;

  return [
    `brightness(${effectiveBrightness.toFixed(3)})`,
    `contrast(${effectiveContrast.toFixed(3)})`,
    `saturate(${effectiveSaturate.toFixed(3)})`,
    `hue-rotate(${totalHue.toFixed(1)}deg)`,
    `grayscale(${(adj.grayscale / 100).toFixed(2)})`,
    `sepia(${totalSepia.toFixed(2)})`,
    adj.blur > 0 ? `blur(${adj.blur.toFixed(1)}px)` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function getTargetAspectValue(
  ratio: AspectRatioOption,
  sourceWidth: number,
  sourceHeight: number
): number {
  switch (ratio) {
    case '1:1':
      return 1;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '4:3':
      return 4 / 3;
    case '4:5':
      return 4 / 5;
    case 'original':
    default:
      return sourceHeight > 0 ? sourceWidth / sourceHeight : 16 / 9;
  }
}

export function computeOutputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  transform: MediaTransform,
  maxSide = 1920
): { width: number; height: number; cropX: number; cropY: number; cropW: number; cropH: number } {
  const isRotated = transform.rotate === 90 || transform.rotate === 270;
  const orientedW = isRotated ? sourceHeight : sourceWidth;
  const orientedH = isRotated ? sourceWidth : sourceHeight;
  const srcRatio = orientedH > 0 ? orientedW / orientedH : 1;
  const targetRatio = getTargetAspectValue(transform.aspectRatio, orientedW, orientedH);

  let cropW = orientedW;
  let cropH = orientedH;
  if (transform.aspectRatio !== 'original') {
    if (srcRatio > targetRatio) {
      cropW = orientedH * targetRatio;
    } else {
      cropH = orientedW / targetRatio;
    }
  }

  const cropX = (orientedW - cropW) / 2;
  const cropY = (orientedH - cropH) / 2;

  const scale = Math.min(1, maxSide / Math.max(cropW, cropH, 1));
  const width = Math.max(2, Math.round((cropW * scale) / 2) * 2);
  const height = Math.max(2, Math.round((cropH * scale) / 2) * 2);

  return { width, height, cropX, cropY, cropW, cropH };
}

export function renderMediaToCanvas(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  options: {
    adjustments: MediaAdjustments;
    transform: MediaTransform;
    textOverlay?: TextOverlaySettings;
    strokes?: DrawStroke[];
  }
) {
  const { adjustments, transform, textOverlay, strokes } = options;

  ctx.save();
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  ctx.fillStyle = '#0B0D10';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  // Draw source centered with transform + crop-cover matching target aspect ratio
  const isRotated = transform.rotate === 90 || transform.rotate === 270;
  const orientedW = isRotated ? sourceHeight : sourceWidth;
  const orientedH = isRotated ? sourceWidth : sourceHeight;

  const scale = Math.max(canvasWidth / orientedW, canvasHeight / orientedH);
  const drawW = sourceWidth * scale;
  const drawH = sourceHeight * scale;

  ctx.save();
  ctx.translate(canvasWidth / 2, canvasHeight / 2);
  ctx.rotate((transform.rotate * Math.PI) / 180);
  ctx.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
  ctx.filter = buildFilterString(adjustments);
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  // Warmth / coolness subtle color tint pass
  if (Math.abs(adjustments.warmth) > 2) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    const alpha = Math.min(0.32, Math.abs(adjustments.warmth) / 160);
    ctx.fillStyle =
      adjustments.warmth > 0
        ? `rgba(255, 168, 86, ${alpha.toFixed(3)})`
        : `rgba(88, 166, 255, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    ctx.restore();
  }

  // Vignette pass
  if (adjustments.vignette > 0) {
    const outerRadius = Math.hypot(canvasWidth, canvasHeight) * 0.56;
    const grad = ctx.createRadialGradient(
      canvasWidth / 2,
      canvasHeight / 2,
      outerRadius * 0.36,
      canvasWidth / 2,
      canvasHeight / 2,
      outerRadius
    );
    const strength = Math.min(0.85, (adjustments.vignette / 100) * 0.85);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${strength.toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  }

  // Subtle film grain pass
  if (adjustments.grain > 0) {
    const count = Math.min(6000, Math.round((canvasWidth * canvasHeight) / 480));
    const intensity = adjustments.grain / 100;
    ctx.save();
    for (let i = 0; i < count; i++) {
      // Deterministic pseudo-random per index so photos don't flicker harshly during sliders
      const seed = (i * 9301 + 49297) % 233280;
      const rx = ((seed * 17) % 1000) / 1000;
      const ry = ((seed * 31) % 1000) / 1000;
      const bright = i % 2 === 0;
      ctx.fillStyle = bright
        ? `rgba(255,255,255,${(intensity * 0.16).toFixed(3)})`
        : `rgba(0,0,0,${(intensity * 0.22).toFixed(3)})`;
      ctx.fillRect(rx * canvasWidth, ry * canvasHeight, 1.5, 1.5);
    }
    ctx.restore();
  }

  // Freehand brush strokes (Photo Studio)
  if (strokes && strokes.length > 0) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const baseUnit = Math.min(canvasWidth, canvasHeight) / 600;
    for (const stroke of strokes) {
      if (stroke.points.length < 2) continue;
      ctx.beginPath();
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = Math.max(1.5, stroke.size * baseUnit);
      ctx.moveTo(stroke.points[0].x * canvasWidth, stroke.points[0].y * canvasHeight);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i].x * canvasWidth, stroke.points[i].y * canvasHeight);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Text / Caption overlay
  if (textOverlay?.enabled && textOverlay.text.trim()) {
    const fontScale = Math.max(0.5, Math.min(canvasWidth, canvasHeight) / 720);
    const fontSize = Math.round(textOverlay.size * fontScale);
    ctx.save();
    ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const maxTextWidth = canvasWidth * 0.86;
    const words = textOverlay.text.trim().split(/\s+/);
    const lines: string[] = [];
    let currentLine = '';

    for (const word of words) {
      const test = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(test).width > maxTextWidth && currentLine) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = test;
      }
    }
    if (currentLine) lines.push(currentLine);

    const lineHeight = fontSize * 1.24;
    const blockHeight = lines.length * lineHeight;
    let centerY = canvasHeight / 2;
    if (textOverlay.position === 'top') centerY = Math.max(blockHeight / 2 + fontSize * 0.6, canvasHeight * 0.13);
    if (textOverlay.position === 'bottom') centerY = Math.min(canvasHeight - blockHeight / 2 - fontSize * 0.6, canvasHeight * 0.86);

    if (textOverlay.backgroundBar) {
      let maxMeasured = 0;
      for (const l of lines) maxMeasured = Math.max(maxMeasured, ctx.measureText(l).width);
      const padX = fontSize * 0.52;
      const padY = fontSize * 0.28;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
      ctx.beginPath();
      const bx = canvasWidth / 2 - maxMeasured / 2 - padX;
      const by = centerY - blockHeight / 2 - padY;
      const bw = maxMeasured + padX * 2;
      const bh = blockHeight + padY * 2;
      const r = Math.min(12, fontSize * 0.28);
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(bx, by, bw, bh, r);
      } else {
        ctx.rect(bx, by, bw, bh);
      }
      ctx.fill();
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
      ctx.shadowBlur = fontSize * 0.28;
      ctx.shadowOffsetY = 2;
    }

    ctx.fillStyle = textOverlay.color || '#FFFFFF';
    lines.forEach((line, idx) => {
      const y = centerY - blockHeight / 2 + lineHeight * (idx + 0.5);
      ctx.fillText(line, canvasWidth / 2, y);
    });
    ctx.restore();
  }

  ctx.restore();
}

export async function compressImageToBase64(
  srcUrl: string,
  maxSide = 1024,
  quality = 0.82
): Promise<{ data: string; mimeType: string; width: number; height: number }> {
  const img = await loadImage(srcUrl);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(img, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return {
    data: dataUrl.split(',')[1] ?? '',
    mimeType: 'image/jpeg',
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image.'));
    img.src = url;
  });
}

export function captureVideoFrameBase64(
  video: HTMLVideoElement,
  maxSide = 768
): { data: string; mimeType: string; previewUrl: string } {
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 360;
  const scale = Math.min(1, maxSide / Math.max(vw, vh, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vw * scale));
  canvas.height = Math.max(1, Math.round(vh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  return {
    data: dataUrl.split(',')[1] ?? '',
    mimeType: 'image/jpeg',
    previewUrl: dataUrl,
  };
}

export async function extractVideoFilmstrip(
  fileUrl: string,
  count = 8
): Promise<string[]> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.src = fileUrl;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    const thumbs: string[] = [];
    let resolved = false;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      video.removeAttribute('src');
      video.load();
      resolve(thumbs);
    };

    const timeout = setTimeout(finish, 6000);

    video.onloadedmetadata = async () => {
      const duration = video.duration || 0;
      if (!duration || !Number.isFinite(duration)) {
        clearTimeout(timeout);
        finish();
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 72;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        clearTimeout(timeout);
        finish();
        return;
      }

      const seekTo = (t: number) =>
        new Promise<void>((res) => {
          const onSeeked = () => {
            video.removeEventListener('seeked', onSeeked);
            res();
          };
          video.addEventListener('seeked', onSeeked);
          video.currentTime = Math.min(duration - 0.05, Math.max(0, t));
        });

      for (let i = 0; i < count; i++) {
        try {
          await seekTo((duration * (i + 0.5)) / count);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          thumbs.push(canvas.toDataURL('image/jpeg', 0.55));
        } catch {
          break;
        }
      }
      clearTimeout(timeout);
      finish();
    };

    video.onerror = () => {
      clearTimeout(timeout);
      finish();
    };
  });
}

export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
