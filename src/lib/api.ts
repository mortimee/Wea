const SERVER_URL_STORAGE_KEY = 'lops_ai_server_url_v1';

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getSavedServerUrl(): string {
  try {
    const saved = localStorage.getItem(SERVER_URL_STORAGE_KEY) || '';
    const valid = normalizeServerUrl(saved);
    if (valid) return valid;
  } catch {
    // ignore storage errors
  }
  const envUrl =
    typeof import.meta.env?.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL
      : '';
  return normalizeServerUrl(envUrl);
}

export function setSavedServerUrl(raw: string): string {
  const valid = normalizeServerUrl(raw);
  try {
    if (valid) {
      localStorage.setItem(SERVER_URL_STORAGE_KEY, valid);
    } else {
      localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return valid;
}

export function getApiUrl(path: string): string {
  const base = getSavedServerUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function isStandaloneMobileApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  if (typeof win.Capacitor?.isNativePlatform === 'function') {
    return win.Capacitor.isNativePlatform();
  }
  const host = window.location.hostname;
  const protocol = window.location.protocol;
  return protocol === 'capacitor:' || (host === 'localhost' && window.location.port === '');
}
