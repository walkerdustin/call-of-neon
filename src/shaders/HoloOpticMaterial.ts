import * as THREE from 'three';

/**
 * Authentic Black Ops 4 / EOTech XPS2-1 Holographic Sight Shader.
 * Applied directly to Sketchfab EOTech's `red_dot_low_Red_dot_0` internal optical pane:
 *  - Crystal-clear optical glass (near-zero milky haze!)
 *  - Authentic BO4 subtle glowing red inner frame trim (like 4k_05_ads_holosight.png)
 *  - Optical-infinity parallax 1-MOA red dot + razor-thin 65-MOA EOTech segmented circle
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
      uReticleColor: { value: new THREE.Color(1.0, 0.12, 0.08) },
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

        // Actual EOTech red_dot_low_Red_dot_0 UV extents: U in [0.013..0.986], V in [0.165..0.835]
        // (UV space is already 1:1 uniform square-scaled with the 3.65cm x 2.52cm physical glass!)
        vec2 normEdge = vec2(abs(c.x) / 0.96, abs(c.y) / 0.66);
        float edgeDist = max(normEdge.x, normEdge.y);

        // Subtle anti-reflective sapphire glass coating (crystal clear!)
        vec3 glassCol = vec3(0.03, 0.08, 0.11);
        float glassAlpha = 0.02 + smoothstep(0.84, 1.0, edgeDist) * 0.07;

        // Optical infinity parallax shift (strictly 1:1 isotropic so 65-MOA ring stays a PERFECT circle!)
        vec2 viewShift = vec2(vLocalView.x, vLocalView.y) / max(0.35, abs(vLocalView.z));
        vec2 p = c + clamp(viewShift, -0.28, 0.28) * 0.42;

        float r = length(p);
        float ang = atan(p.y, p.x);

        // 1. Razor-sharp 1-MOA red dot core
        float dotCore = smoothstep(0.028, 0.011, r);
        float dotGlow = smoothstep(0.072, 0.015, r) * 0.30;

        // 2. Authentic EOTech 65-MOA hairline holographic circle (mathematically circular!)
        float ring = smoothstep(0.015, 0.005, abs(r - 0.25));
        float ringSeg = ring * (0.58 + 0.42 * step(0.12, abs(sin(ang * 2.0))));

        // 3. Four crisp cardinal reticle ticks (N/S/E/W)
        float tickH = smoothstep(0.012, 0.004, abs(p.y)) * step(0.19, abs(p.x)) * step(abs(p.x), 0.32);
        float tickV = smoothstep(0.012, 0.004, abs(p.x)) * step(0.19, abs(p.y)) * step(abs(p.y), 0.32);
        float ticks = max(tickH, tickV);

        // Subtle BO4 crimson perimeter indicator tightly hugging the glass frame border (matches 4k_05_ads_holosight!)
        float borderGlow = smoothstep(0.90, 0.97, edgeDist) * smoothstep(1.02, 0.97, edgeDist) * 0.58;

        float flicker = 0.985 + 0.015 * sin(uTime * 55.0);
        float power = clamp(uPower, 0.0, 1.0) * flicker;
        float adsBoost = mix(0.9, 1.48, uAdsFactor);

        float reticleMask = clamp(dotCore + ringSeg * 0.78 + ticks * 0.82 + dotGlow + borderGlow * 0.6, 0.0, 1.0);
        vec3 laserCol =
          uReticleColor * (dotCore * 3.1 + dotGlow * 0.95 + ringSeg * 1.2 + ticks * 1.3 + borderGlow * 1.55) * adsBoost +
          vec3(1.0, 0.85, 0.72) * (dotCore * 1.35) * adsBoost;

        vec3 finalCol = mix(glassCol, laserCol, clamp(reticleMask * power * 1.5, 0.0, 1.0));
        float finalAlpha = clamp(glassAlpha + reticleMask * power * 0.96, 0.0, 0.98);

        gl_FragColor = vec4(finalCol, finalAlpha);
      }
    `,
  });
}
