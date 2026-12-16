import * as THREE from 'three';

/**
 * Additive Fresnel-softened volumetric light shaft shader for killhouse overhead floodlights.
 * Gives dramatic Black Ops 4 smoky god-rays without harsh polygon edges!
 */
export function createVolumetricBeamMaterial(colorHex = 0x7cd8ff, opacity = 0.16): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uTime: { value: 0.0 },
      uIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vec3 V = normalize(vViewPos);
        // Soft edge falloff so cone silhouette disappears organically
        float fresnel = pow(abs(dot(normalize(vNormalView), V)), 1.9);
        // Top-to-bottom attenuation (vUv.y = 1 near ceiling fixture, 0 at floor)
        float verticalFade = smoothstep(0.0, 0.58, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        // Subtle drifting smoke wisp modulation inside the beam
        float smoke = 0.82 + 0.18 * sin(vUv.x * 18.0 + uTime * 0.45) * cos(vUv.y * 9.0 - uTime * 0.35);
        float a = fresnel * verticalFade * smoke * uOpacity * uIntensity;
        gl_FragColor = vec4(uColor * (1.25 * uIntensity), a);
      }
    `,
  });
}
