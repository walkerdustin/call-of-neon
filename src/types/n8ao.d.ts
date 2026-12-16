declare module 'n8ao' {
  import type * as THREE from 'three';
  import type { Pass } from 'postprocessing';

  export class N8AOPostPass extends Pass {
    configuration: {
      aoRadius: number;
      distanceFalloff: number;
      intensity: number;
      halfRes: boolean;
      denoiseSamples: number;
      denoiseRadius: number;
      [key: string]: unknown;
    };
    constructor(
      scene: THREE.Scene,
      camera: THREE.Camera,
      width?: number,
      height?: number
    );
    setSize(width: number, height: number): void;
  }
}
