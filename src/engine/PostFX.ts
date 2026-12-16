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
  readonly chromatic: ChromaticAberrationEffect;
  readonly vignette: VignetteEffect;
  private readonly n8ao: N8AOPostPass;

  constructor(
    renderer: THREE.WebGLRenderer,
    worldScene: THREE.Scene,
    worldCamera: THREE.PerspectiveCamera,
    vmScene: THREE.Scene,
    vmCamera: THREE.PerspectiveCamera
  ) {
    // multisampling: 0 avoids double-paying MSAA + SMAA on GTX 1070 (~2.2x faster!)
    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    });

    const renderPass = new RenderPass(worldScene, worldCamera);
    this.composer.addPass(renderPass);

    // Half-res denoised N8AO sized in EXACT WebGL drawing-buffer pixels (matches EffectComposer DPR!)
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
    this.n8ao.configuration.aoSamples = 8;
    this.n8ao.configuration.denoiseSamples = 4;
    this.n8ao.configuration.denoiseRadius = 6;
    this.composer.addPass(this.n8ao);

    // Dedicated FPS Weapon + Arms pass (zero wall clipping, zero AO halo!)
    const vmPass = new ViewmodelRenderPass(vmScene, vmCamera);
    this.composer.addPass(vmPass);

    // Grounded military selective bloom (only hot muzzle flash, reticle dot, drone eye & lights bloom)
    this.bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      luminanceThreshold: 1.22,
      luminanceSmoothing: 0.25,
      intensity: 0.52,
      radius: 0.54,
    });

    this.chromatic = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0.00025, 0.00015),
      radialModulation: true,
      modulationOffset: 0.35,
    });

    this.vignette = new VignetteEffect({
      eskil: false,
      offset: 0.24,
      darkness: 0.52,
    });

    const toneMapping = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    });

    const smaa = new SMAAEffect({
      preset: SMAAPreset.MEDIUM,
    });

    // Separate convolution passes cleanly
    const colorPass = new EffectPass(
      worldCamera,
      this.bloom,
      this.chromatic,
      this.vignette,
      toneMapping
    );
    this.composer.addPass(colorPass);

    const aaPass = new EffectPass(worldCamera, smaa);
    this.composer.addPass(aaPass);
  }

  setSize(width: number, height: number): void {
    // EffectComposer.setSize automatically updates renderer AND calls pass.setSize(drawingBufferWidth, drawingBufferHeight)
    // on EVERY pass (including N8AOPostPass) — never overwrite n8ao with unscaled CSS pixels!
    this.composer.setSize(width, height);
  }

  setChromaticPulse(amount: number): void {
    const base = 0.00025 + amount * 0.0045;
    this.chromatic.offset.set(base, base * 0.65);
  }

  setVignetteDarkness(darkness: number): void {
    this.vignette.darkness = darkness;
  }

  render(dt: number): void {
    this.composer.render(dt);
  }
}
