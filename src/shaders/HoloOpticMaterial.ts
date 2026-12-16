import * as THREE from 'three';

/**
 * Authentic Call of Duty: Black Ops 4 / EOTech Reflex Sight Shader.
 * - Crystal-clear anti-reflective glass (zero milky grey haze!)
 * - Curved arch silhouette clipping matching the razor-thin Coyote/ELO hood
 * - Optical-infinity parallax projection so the razor-sharp 1-MOA red dot stays locked on target
 */
export function createHoloOpticMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uPower: { value: 1.0 },
      uTime: { value: 0.0 },
      uReticleColor: { value: new THREE.Color(1.0, 0.14, 0.10) }, // Crisp military EOTech laser crimson-red
      uAdsFactor: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vLocalView;

      void main() {
        vUv = uv;
        vec4 camLocal = inverse(modelMatrix) * vec4(cameraPosition, 1.0);
        vLocalView = normalize(position - camLocal.xyz);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPower;
      uniform float uTime;
      uniform vec3 uReticleColor;
      uniform float uAdsFactor;

      varying vec2 vUv;
      varying vec3 vLocalView;

      void main() {
        vec2 c = vUv * 2.0 - 1.0;

        // Curved arch window mask matching OpticCurvedArch cleanly (bottom flat, top curved arch!)
        float archDist = length(vec2(c.x * 0.96, max(0.0, c.y + 0.18) * 0.92));
        float archMask = smoothstep(1.02, 0.94, archDist) * smoothstep(-1.0, -0.90, c.y);
        if (archMask < 0.005) discard;

        // Ultra-subtle optical sapphire AR coating (nearly invisible crystal-clear glass!)
        float rimSheen = smoothstep(0.72, 1.0, archDist) * 0.10;
        vec3 glassCol = vec3(0.04, 0.14, 0.18);
        float glassAlpha = 0.022 + rimSheen;

        // Optical infinity parallax shift
        vec2 viewShift = vec2(vLocalView.x, vLocalView.y) / max(0.3, abs(vLocalView.z));
        vec2 p = c + viewShift * 0.85;
        p.x *= 1.55; // Aspect ratio match (0.037 wide x 0.023 tall)

        float r = length(p);
        float ang = atan(p.y, p.x);

        // 1. Surgical 1-MOA red dot core (razor crisp, zero mud!)
        float dotCore = smoothstep(0.038, 0.016, r);
        float dotMicroGlow = smoothstep(0.085, 0.020, r) * 0.28;

        // 2. Authentic EOTech / BO4 razor-thin outer circle (hairline 65-MOA ring)
        float ring = smoothstep(0.015, 0.005, abs(r - 0.30));
        // Subtle 4 micro gaps near cardinal tick marks
        float ringClean = ring * (0.45 + 0.55 * step(0.14, abs(sin(ang * 2.0))));

        // 3. Four surgical cardinal ticks (N/S/E/W) right on the ring
        float tickH = smoothstep(0.012, 0.004, abs(p.y)) * step(0.24, abs(p.x)) * step(abs(p.x), 0.37);
        float tickV = smoothstep(0.012, 0.004, abs(p.x)) * step(0.24, abs(p.y)) * step(abs(p.y), 0.37);
        float ticks = max(tickH, tickV);

        float flicker = 0.985 + 0.015 * sin(uTime * 55.0);
        float power = clamp(uPower, 0.0, 1.0) * flicker * archMask;
        float adsBoost = mix(0.85, 1.35, uAdsFactor);

        // Hot white-red core on the center dot so ACES Filmic renders a crisp glowing laser point
        float reticleMask = clamp(dotCore + ringClean * 0.72 + ticks * 0.78 + dotMicroGlow, 0.0, 1.0);
        vec3 laserCol =
          uReticleColor * (dotCore * 2.8 + dotMicroGlow * 0.9 + ringClean * 1.15 + ticks * 1.25) * adsBoost +
          vec3(1.0, 0.82, 0.72) * (dotCore * 1.1) * adsBoost;

        vec3 finalCol = mix(glassCol, laserCol, clamp(reticleMask * power * 1.4, 0.0, 1.0));
        float finalAlpha = clamp((glassAlpha + reticleMask * power * 0.95) * archMask, 0.0, 0.98);

        gl_FragColor = vec4(finalCol, finalAlpha);
      }
    `,
  });
}
