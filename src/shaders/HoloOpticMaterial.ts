import * as THREE from 'three';

export function createHoloOpticMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uPower: { value: 1.0 },
      uTime: { value: 0.0 },
      uReticleColor: { value: new THREE.Color(0x00f0ff) },
      uCenterColor: { value: new THREE.Color(0xff3855) },
      uAdsFactor: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vLocalPos;
      varying vec3 vLocalView;

      void main() {
        vUv = uv;
        vLocalPos = position;
        vec4 camLocal = inverse(modelMatrix) * vec4(cameraPosition, 1.0);
        vLocalView = normalize(position - camLocal.xyz);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPower;
      uniform float uTime;
      uniform vec3 uReticleColor;
      uniform vec3 uCenterColor;
      uniform float uAdsFactor;

      varying vec2 vUv;
      varying vec3 vLocalPos;
      varying vec3 vLocalView;

      void main() {
        vec2 centeredUv = vUv * 2.0 - 1.0;
        float edgeMask = smoothstep(1.0, 0.84, max(abs(centeredUv.x), abs(centeredUv.y)));
        float glassTint = 0.14 + 0.08 * (1.0 - edgeMask);
        vec3 glassCol = vec3(0.03, 0.16, 0.22);

        float parallaxScale = 0.95;
        vec2 viewShift = vec2(vLocalView.x, vLocalView.y) / max(0.25, abs(vLocalView.z));
        vec2 p = centeredUv + viewShift * parallaxScale;
        p.x *= 1.25;

        float r = length(p);
        float ang = atan(p.y, p.x);

        float dotCore = smoothstep(0.075, 0.028, r);
        float dotHalo = smoothstep(0.18, 0.04, r) * 0.45;

        float ringDist = abs(r - 0.34);
        float ring = smoothstep(0.032, 0.010, ringDist);
        float gapMask = step(0.24, abs(sin(ang * 2.0)));
        ring *= gapMask;

        float hTick = smoothstep(0.022, 0.008, abs(p.y)) * step(0.16, abs(p.x)) * step(abs(p.x), 0.27);
        float vTick = smoothstep(0.022, 0.008, abs(p.x)) * step(0.16, abs(p.y)) * step(abs(p.y), 0.27);
        float ticks = max(hTick, vTick) * 0.85;

        float flicker = 0.96 + 0.04 * sin(uTime * 42.0);
        float power = clamp(uPower, 0.0, 1.0) * flicker * edgeMask;

        float adsBoost = mix(1.0, 1.45, uAdsFactor);
        vec3 reticleGlow =
          uReticleColor * (ring * 1.45 + ticks * 1.25) * adsBoost +
          uCenterColor * (dotCore * 3.4 + dotHalo * 1.1) * adsBoost;

        float sheen = pow(max(0.0, 1.0 - abs(centeredUv.x + centeredUv.y * 0.65)), 5.0) * 0.08;
        vec3 col = glassCol + sheen + reticleGlow * power;
        float alpha = clamp(glassTint + (dotCore + ring + ticks + dotHalo * 0.5) * power, 0.0, 0.98);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}
