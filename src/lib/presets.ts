import type {
  FilterPreset,
  MediaAdjustments,
  MediaTransform,
  TextOverlaySettings,
} from '../types';

export const DEFAULT_ADJUSTMENTS: MediaAdjustments = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  exposure: 0,
  warmth: 0,
  hueRotate: 0,
  blur: 0,
  grayscale: 0,
  sepia: 0,
  vignette: 0,
  grain: 0,
};

export const DEFAULT_TRANSFORM: MediaTransform = {
  aspectRatio: 'original',
  rotate: 0,
  flipX: false,
  flipY: false,
};

export const DEFAULT_TEXT_OVERLAY: TextOverlaySettings = {
  enabled: false,
  text: '',
  position: 'bottom',
  color: '#FFFFFF',
  size: 42,
  backgroundBar: true,
};

export const FILTER_PRESETS: FilterPreset[] = [
  {
    id: 'natural',
    name: 'Natural',
    adjustments: { ...DEFAULT_ADJUSTMENTS },
  },
  {
    id: 'golden-hour',
    name: 'Golden Hour',
    adjustments: {
      brightness: 106,
      contrast: 112,
      saturation: 122,
      exposure: 8,
      warmth: 24,
      vignette: 22,
      sepia: 12,
    },
  },
  {
    id: 'matte-film',
    name: 'Matte Film',
    adjustments: {
      brightness: 104,
      contrast: 90,
      saturation: 84,
      exposure: 6,
      warmth: 10,
      vignette: 26,
      grain: 20,
      sepia: 10,
    },
  },
  {
    id: 'moody-noir',
    name: 'Moody Noir',
    adjustments: {
      brightness: 96,
      contrast: 134,
      saturation: 0,
      grayscale: 100,
      exposure: -4,
      vignette: 38,
      grain: 18,
    },
  },
  {
    id: 'vivid-pop',
    name: 'Vivid Pop',
    adjustments: {
      brightness: 105,
      contrast: 118,
      saturation: 142,
      exposure: 5,
      warmth: 4,
      vignette: 10,
    },
  },
  {
    id: 'arctic-cool',
    name: 'Arctic Cool',
    adjustments: {
      brightness: 104,
      contrast: 110,
      saturation: 92,
      exposure: 4,
      warmth: -24,
      hueRotate: -8,
      vignette: 18,
    },
  },
  {
    id: 'retro-warm',
    name: 'Retro 70s',
    adjustments: {
      brightness: 102,
      contrast: 108,
      saturation: 105,
      warmth: 28,
      sepia: 32,
      vignette: 30,
      grain: 24,
    },
  },
  {
    id: 'crisp-portrait',
    name: 'Clean Portrait',
    adjustments: {
      brightness: 107,
      contrast: 106,
      saturation: 104,
      exposure: 7,
      warmth: 8,
      vignette: 12,
    },
  },
];

export const SAMPLE_PHOTOS = [
  {
    id: 'coastal-sunset',
    name: 'Coastal Sunset',
    url: '/src/assets/images/sample_coastal_sunset_1798203744709.jpg',
    meta: 'Landscape · 4:3',
  },
  {
    id: 'urban-portrait',
    name: 'Urban Portrait',
    url: '/src/assets/images/sample_urban_portrait_1798203744200.jpg',
    meta: 'Portrait · 3:4',
  },
  {
    id: 'studio-sneaker',
    name: 'Studio Sneaker',
    url: '/src/assets/images/sample_studio_sneaker_1798203745573.jpg',
    meta: 'Product · 1:1',
  },
];
