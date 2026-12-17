import * as THREE from 'three';

export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export type ShadowQuality = 'off' | 'medium' | 'high' | 'ultra';
export type AaQuality = 'off' | 'low' | 'medium';

export interface GraphicsSettings {
  preset: QualityPreset;
  renderScale: number; // 0.75 | 0.85 | 1.0 | 1.25
  shadows: ShadowQuality;
  bloom: boolean;
  aa: AaQuality;
  volumetrics: boolean;
  lowLatencySync: boolean;
  droneEyeLights: number; // 0 | 2
  anisotropy: number; // 2 | 4 | 8
  mouseSensitivity: number; // 0.25 .. 3.0 (1.0 = new reduced default)
}

const STORAGE_KEY = 'call_of_neon_graphics_v2';

export const QUALITY_PRESETS: Record<Exclude<QualityPreset, 'custom'>, GraphicsSettings> = {
  low: {
    preset: 'low',
    renderScale: 0.75,
    shadows: 'off',
    bloom: false,
    aa: 'off',
    volumetrics: false,
    lowLatencySync: true,
    droneEyeLights: 0,
    anisotropy: 2,
    mouseSensitivity: 1.0,
  },
  medium: {
    preset: 'medium',
    renderScale: 1.0,
    shadows: 'medium',
    bloom: true,
    aa: 'low',
    volumetrics: true,
    lowLatencySync: true,
    droneEyeLights: 0,
    anisotropy: 4,
    mouseSensitivity: 1.0,
  },
  high: {
    preset: 'high',
    renderScale: 1.0,
    shadows: 'high',
    bloom: true,
    aa: 'medium',
    volumetrics: true,
    lowLatencySync: true,
    droneEyeLights: 2,
    anisotropy: 8,
    mouseSensitivity: 1.0,
  },
  ultra: {
    preset: 'ultra',
    renderScale: 1.25,
    shadows: 'ultra',
    bloom: true,
    aa: 'medium',
    volumetrics: true,
    lowLatencySync: true,
    droneEyeLights: 2,
    anisotropy: 8,
    mouseSensitivity: 1.0,
  },
};

export function detectRecommendedPreset(renderer: THREE.WebGLRenderer): Exclude<QualityPreset, 'custom'> {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
    const r = raw.toLowerCase();

    if (r.includes('swiftshader') || r.includes('llvmpipe') || r.includes('microsoft basic')) {
      return 'low';
    }
    // Strong desktop discrete GPUs easily crush Ultra now that grainy N8AO is removed!
    if (
      /rtx\s*[2-9]\d{3}|gtx\s*(1070|1080|1660|1650\s*super)|rx\s*[6-9]\d{3}|radeon\s*rx\s*(5700|6|7|9)/.test(r) &&
      !r.includes('laptop') &&
      !r.includes('mobile') &&
      !r.includes('max-q')
    ) {
      return 'ultra';
    }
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
            droneEyeLights: THREE.MathUtils.clamp(Number(parsed.droneEyeLights ?? base.droneEyeLights), 0, 2),
            anisotropy: THREE.MathUtils.clamp(Number(parsed.anisotropy ?? base.anisotropy), 1, 8),
            mouseSensitivity: THREE.MathUtils.clamp(Number(parsed.mouseSensitivity ?? 1.0), 0.25, 3.0),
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
  if (renderScale <= 1.0) {
    return Math.max(0.65, Math.min(nativeDpr, 1.0) * renderScale);
  }
  return Math.min(Math.max(nativeDpr, 1.0), renderScale);
}
