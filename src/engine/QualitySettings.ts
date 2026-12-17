import * as THREE from 'three';

export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export type AoQuality = 'off' | 'fast' | 'high';
export type ShadowQuality = 'off' | 'medium' | 'high' | 'ultra';
export type AaQuality = 'off' | 'low' | 'medium';

export interface GraphicsSettings {
  preset: QualityPreset;
  renderScale: number; // 0.75 | 0.85 | 1.0 | 1.25
  ao: AoQuality;
  shadows: ShadowQuality;
  bloom: boolean;
  aa: AaQuality;
  lowLatencySync: boolean;
  droneEyeLights: number; // 0 | 2 | 4
  anisotropy: number; // 2 | 4 | 8
}

const STORAGE_KEY = 'call_of_neon_graphics_v1';

export const QUALITY_PRESETS: Record<Exclude<QualityPreset, 'custom'>, GraphicsSettings> = {
  low: {
    preset: 'low',
    renderScale: 0.75,
    ao: 'off',
    shadows: 'off',
    bloom: false,
    aa: 'off',
    lowLatencySync: true,
    droneEyeLights: 0,
    anisotropy: 2,
  },
  medium: {
    preset: 'medium',
    renderScale: 1.0,
    ao: 'off',
    shadows: 'medium',
    bloom: true,
    aa: 'low',
    lowLatencySync: true,
    droneEyeLights: 0,
    anisotropy: 4,
  },
  high: {
    preset: 'high',
    renderScale: 1.0,
    ao: 'fast',
    shadows: 'high',
    bloom: true,
    aa: 'medium',
    lowLatencySync: true,
    droneEyeLights: 2,
    anisotropy: 8,
  },
  ultra: {
    preset: 'ultra',
    renderScale: 1.25,
    ao: 'high',
    shadows: 'ultra',
    bloom: true,
    aa: 'medium',
    lowLatencySync: true,
    droneEyeLights: 2,
    anisotropy: 8,
  },
};

export function detectRecommendedPreset(renderer: THREE.WebGLRenderer): Exclude<QualityPreset, 'custom'> {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
    const r = raw.toLowerCase();

    // Software rasterizers or low-end integrated GPUs
    if (r.includes('swiftshader') || r.includes('llvmpipe') || r.includes('microsoft basic')) {
      return 'low';
    }
    // High-end discrete desktop GPUs
    if (
      /rtx\s*[2-9]\d{3}|gtx\s*(1070|1080|1660|1650\s*super)|rx\s*[6-9]\d{3}|radeon\s*rx\s*(5700|6|7|9)/.test(r) &&
      !r.includes('laptop') &&
      !r.includes('mobile') &&
      !r.includes('max-q')
    ) {
      return 'high';
    }
    // Typical laptop iGPU / mid-range laptop dGPU -> Medium gives locked 60+ FPS with low input lag
    if (
      r.includes('intel') ||
      r.includes('uhd') ||
      r.includes('iris') ||
      r.includes('laptop') ||
      r.includes('mobile') ||
      r.includes('max-q') ||
      r.includes('mx') ||
      r.includes('vega') ||
      r.includes('radeon(tm) graphics') ||
      r.includes('apple') ||
      r.includes('mali') ||
      r.includes('adreno')
    ) {
      return 'medium';
    }
  } catch {
    // ignore WebGL debug info errors
  }
  return 'high';
}

export function loadInitialSettings(renderer: THREE.WebGLRenderer): {
  settings: GraphicsSettings;
  autoPreset: Exclude<QualityPreset, 'custom'>;
} {
  const autoPreset = detectRecommendedPreset(renderer);
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<GraphicsSettings>;
      if (parsed && typeof parsed === 'object') {
        const base =
          parsed.preset && parsed.preset !== 'custom' && parsed.preset in QUALITY_PRESETS
            ? QUALITY_PRESETS[parsed.preset]
            : QUALITY_PRESETS[autoPreset];
        return {
          autoPreset,
          settings: {
            ...base,
            ...parsed,
            renderScale: THREE.MathUtils.clamp(Number(parsed.renderScale ?? base.renderScale), 0.65, 1.5),
            droneEyeLights: THREE.MathUtils.clamp(Number(parsed.droneEyeLights ?? base.droneEyeLights), 0, 4),
            anisotropy: THREE.MathUtils.clamp(Number(parsed.anisotropy ?? base.anisotropy), 1, 8),
          },
        };
      }
    }
  } catch {
    // localStorage unavailable or corrupted
  }
  return { autoPreset, settings: { ...QUALITY_PRESETS[autoPreset] } };
}

export function saveSettings(settings: GraphicsSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function computeEffectivePixelRatio(renderScale: number): number {
  const nativeDpr = Math.min(window.devicePixelRatio || 1, 2.0);
  // Render scale 1.0 caps DPR at 1.0 for crisp native 1080p performance without silent 4x Retina/150% fill-rate penalties;
  // 1.25 allows up to 1.25x supersampling; 0.75/0.85 subsamples cleanly for laptops!
  if (renderScale <= 1.0) {
    return Math.max(0.65, Math.min(nativeDpr, 1.0) * renderScale);
  }
  return Math.min(Math.max(nativeDpr, 1.0), renderScale);
}
