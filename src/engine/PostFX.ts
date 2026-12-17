import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  EffectComposer,
  EffectPass,
  Pass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import type { GraphicsSettings } from './QualitySettings';

class ViewmodelRenderPass extends Pass {
  private readonly vmScene: THREE.Scene;
  private readonly vmCamera: THREE.PerspectiveCamera;

  constructor(vmScene: THREE.Scene, vmCamera: THREE.PerspectiveCamera) {
    super('ViewmodelRenderPass');
    this.vmScene = vmScene;
    this.vmCamera = vmCamera;
    this.needsSwap = false;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget
  ): void {
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
    renderer.clearDepth();
    renderer.render(this.vmScene, this.vmCamera);
    renderer.autoClear = prevAutoClear;
  }
}

export class PostFXPipeline {
  readonly composer: EffectComposer;
  readonly bloom: BloomEffect;
  readonly chromaticBloom: ChromaticAberrationEffect;
  readonly chromaticFast: ChromaticAberrationEffect;
  readonly vignetteBloom: VignetteEffect;
  readonly vignetteFast: VignetteEffect;

  private readonly n8ao: N8AOPostPass;
  private readonly bloomColorPass: EffectPass;
  private readonly fastColorPass: EffectPass;
  private readonly smaaLowPass: EffectPass;
  private readonly smaaMedPass: EffectPass;
  private readonly renderer: THREE.WebGLRenderer;

  constructor(
    renderer: THREE.WebGLRenderer,
    worldScene: THREE.Scene,
    worldCamera: THREE.PerspectiveCamera,
    vmScene: THREE.Scene,
    vmCamera: THREE.PerspectiveCamera
  ) {
    this.renderer = renderer;

    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    });
    // Manage renderToScreen explicitly so toggling passes at runtime NEVER yields a black screen!
    this.composer.autoRenderToScreen = false;

    const renderPass = new RenderPass(worldScene, worldCamera);
    this.composer.addPass(renderPass);

    const drawingSize = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.n8ao = new N8AOPostPass(
      worldScene,
      worldCamera,
      drawingSize.x,
      drawingSize.y
    );
    this.n8ao.configuration.aoRadius = 1.8;
    this.n8ao.configuration.distanceFalloff = 0.85;
    this.n8ao.configuration.intensity = 2.6;
    this.n8ao.configuration.halfRes = true;
    this.n8ao.configuration.aoSamples = 6;
    this.n8ao.configuration.denoiseSamples = 3;
    this.n8ao.configuration.denoiseRadius = 6;
    this.composer.addPass(this.n8ao);

    const vmPass = new ViewmodelRenderPass(vmScene, vmCamera);
    this.composer.addPass(vmPass);

    // Pre-built Bloom + Color pass (Medium / High / Ultra)
    this.bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      luminanceThreshold: 1.22,
      luminanceSmoothing: 0.25,
      intensity: 0.52,
      radius: 0.54,
    });
    this.chromaticBloom = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0.00025, 0.00015),
      radialModulation: true,
      modulationOffset: 0.35,
    });
    this.vignetteBloom = new VignetteEffect({
      eskil: false,
      offset: 0.24,
      darkness: 0.52,
    });
    const toneMappingBloom = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    });
    this.bloomColorPass = new EffectPass(
      worldCamera,
      this.bloom,
      this.chromaticBloom,
      this.vignetteBloom,
      toneMappingBloom
    );
    this.composer.addPass(this.bloomColorPass);

    // Pre-built Fast Color pass (NO Bloom mipmap passes -> huge fill-rate savings on Low / Bloom OFF!)
    this.chromaticFast = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0.00025, 0.00015),
      radialModulation: true,
      modulationOffset: 0.35,
    });
    this.vignetteFast = new VignetteEffect({
      eskil: false,
      offset: 0.24,
      darkness: 0.52,
    });
    const toneMappingFast = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    });
    this.fastColorPass = new EffectPass(
      worldCamera,
      this.chromaticFast,
      this.vignetteFast,
      toneMappingFast
    );
    this.fastColorPass.enabled = false;
    this.composer.addPass(this.fastColorPass);

    // Pre-built SMAA Low & Medium passes (toggled cleanly at runtime with ZERO shader stutter!)
    this.smaaLowPass = new EffectPass(
      worldCamera,
      new SMAAEffect({ preset: SMAAPreset.LOW })
    );
    this.smaaLowPass.enabled = false;
    this.composer.addPass(this.smaaLowPass);

    this.smaaMedPass = new EffectPass(
      worldCamera,
      new SMAAEffect({ preset: SMAAPreset.MEDIUM })
    );
    this.composer.addPass(this.smaaMedPass);

    this.syncRenderToScreen();
  }

  private syncRenderToScreen(): void {
    let lastEnabled: Pass | null = null;
    for (const p of this.composer.passes) {
      p.renderToScreen = false;
      if (p.enabled) lastEnabled = p;
    }
    if (lastEnabled) {
      lastEnabled.renderToScreen = true;
    }
  }

  applyQuality(settings: GraphicsSettings): void {
    // 1. N8AO Ambient Occlusion
    if (settings.ao === 'off') {
      this.n8ao.enabled = false;
    } else if (settings.ao === 'fast') {
      this.n8ao.enabled = true;
      this.n8ao.configuration.halfRes = true;
      this.n8ao.configuration.aoSamples = 6;
      this.n8ao.configuration.denoiseSamples = 3;
      this.n8ao.configuration.denoiseRadius = 5;
    } else {
      this.n8ao.enabled = true;
      this.n8ao.configuration.halfRes = true;
      this.n8ao.configuration.aoSamples = 8;
      this.n8ao.configuration.denoiseSamples = 4;
      this.n8ao.configuration.denoiseRadius = 6;
    }

    // 2. Bloom vs Fast Color Pass
    this.bloomColorPass.enabled = settings.bloom;
    this.fastColorPass.enabled = !settings.bloom;

    // 3. Anti-Aliasing (SMAA Off / Low / Medium)
    this.smaaLowPass.enabled = settings.aa === 'low';
    this.smaaMedPass.enabled = settings.aa === 'medium';

    this.syncRenderToScreen();
  }

  /**
   * Renders one warmup frame through every pass variant during startup loading
   * so toggling quality presets mid-game NEVER stalls the GPU with shader compilation!
   */
  warmupAllPasses(activeSettings: GraphicsSettings): void {
    // Variant A: N8AO + Bloom + SMAA Medium
    this.n8ao.enabled = true;
    this.bloomColorPass.enabled = true;
    this.fastColorPass.enabled = false;
    this.smaaLowPass.enabled = false;
    this.smaaMedPass.enabled = true;
    this.syncRenderToScreen();
    this.composer.render(0.016);

    // Variant B: Fast Color (No Bloom) + SMAA Low
    this.n8ao.enabled = false;
    this.bloomColorPass.enabled = false;
    this.fastColorPass.enabled = true;
    this.smaaLowPass.enabled = true;
    this.smaaMedPass.enabled = false;
    this.syncRenderToScreen();
    this.composer.render(0.016);

    // Restore user's active quality settings
    this.applyQuality(activeSettings);
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height);
  }

  setChromaticPulse(amount: number): void {
    const base = 0.00025 + amount * 0.0045;
    this.chromaticBloom.offset.set(base, base * 0.65);
    this.chromaticFast.offset.set(base, base * 0.65);
  }

  setVignetteDarkness(darkness: number): void {
    this.vignetteBloom.darkness = darkness;
    this.vignetteFast.darkness = darkness;
  }

  render(dt: number, flushGpu = false): void {
    this.composer.render(dt);
    if (flushGpu) {
      this.renderer.getContext().flush();
    }
  }
}
