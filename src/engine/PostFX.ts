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
    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 4,
    });

    const renderPass = new RenderPass(worldScene, worldCamera);
    this.composer.addPass(renderPass);

    this.n8ao = new N8AOPostPass(
      worldScene,
      worldCamera,
      window.innerWidth,
      window.innerHeight
    );
    this.n8ao.configuration.aoRadius = 1.6;
    this.n8ao.configuration.distanceFalloff = 0.85;
    this.n8ao.configuration.intensity = 2.4;
    this.n8ao.configuration.halfRes = false;
    this.n8ao.configuration.denoiseSamples = 6;
    this.n8ao.configuration.denoiseRadius = 8;
    this.composer.addPass(this.n8ao);

    const vmPass = new ViewmodelRenderPass(vmScene, vmCamera);
    this.composer.addPass(vmPass);

    this.bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      luminanceThreshold: 1.08,
      luminanceSmoothing: 0.28,
      intensity: 0.72,
      radius: 0.62,
    });

    this.chromatic = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0.00035, 0.0002),
      radialModulation: true,
      modulationOffset: 0.35,
    });

    this.vignette = new VignetteEffect({
      eskil: false,
      offset: 0.24,
      darkness: 0.48,
    });

    const toneMapping = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    });

    const smaa = new SMAAEffect({
      preset: SMAAPreset.HIGH,
    });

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
    this.composer.setSize(width, height);
    this.n8ao.setSize(width, height);
  }

  setChromaticPulse(amount: number): void {
    const base = 0.00032 + amount * 0.0045;
    this.chromatic.offset.set(base, base * 0.65);
  }

  setVignetteDarkness(darkness: number): void {
    this.vignette.darkness = darkness;
  }

  render(dt: number): void {
    this.composer.render(dt);
  }
}
