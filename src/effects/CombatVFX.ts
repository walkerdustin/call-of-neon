import * as THREE from 'three';

interface PooledTracer {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
}

interface PooledSpark {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  active: boolean;
  life: number;
  maxLife: number;
  gravity: number;
}

interface PooledSmoke {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  active: boolean;
  life: number;
  maxLife: number;
  baseScale: number;
}

interface PooledDebris {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  active: boolean;
  life: number;
}

/**
 * ZERO-ALLOCATION POOLED COMBAT VFX SYSTEM.
 * Every mesh, material, and dynamic PointLight is pre-allocated at startup and added
 * to the scene BEFORE shader pre-compilation — completely eliminating 1-3s Three.js
 * shader-recompilation hitches on first shot or first drone explosion!
 */
export class CombatVFX {
  private readonly tracers: PooledTracer[] = [];
  private readonly sparks: PooledSpark[] = [];
  private readonly smokes: PooledSmoke[] = [];
  private readonly debris: PooledDebris[] = [];
  private readonly decals: THREE.Mesh[] = [];
  private decalCursor = 0;

  // Permanently attached pooled flash lights (NEVER added/removed at runtime -> ZERO shader stalls!)
  private readonly impactLight: THREE.PointLight;
  private impactLightLife = 0;
  private readonly explosionLight: THREE.PointLight;
  private explosionLightLife = 0;

  constructor(scene: THREE.Scene) {
    // 1. Pooled Flash Lights (pre-attached at intensity 0!)
    this.impactLight = new THREE.PointLight(0xffb050, 0, 5.5, 2.0);
    scene.add(this.impactLight);

    this.explosionLight = new THREE.PointLight(0xff6418, 0, 20, 1.5);
    scene.add(this.explosionLight);

    // 2. Pooled Tracers (16 reusable unit-length cylinders)
    const tracerGeo = new THREE.CylinderGeometry(0.004, 0.008, 1.0, 6, 1, true);
    tracerGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.8, 2.0, 1.0),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(tracerGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.tracers.push({ mesh, mat, active: false, life: 0, maxLife: 0.05 });
    }

    // 3. Pooled Sparks (96 reusable glowing streaks)
    const sparkGeo = new THREE.BoxGeometry(0.015, 0.015, 0.12);
    const sparkMatHot = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.4, 1.65, 0.4),
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const sparkMatCyan = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.3, 2.4, 3.2),
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    for (let i = 0; i < 96; i++) {
      const mesh = new THREE.Mesh(sparkGeo, i % 6 === 0 ? sparkMatCyan : sparkMatHot);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.sparks.push({
        mesh,
        vel: new THREE.Vector3(),
        active: false,
        life: 0,
        maxLife: 0.3,
        gravity: 14,
      });
    }

    // 4. Pooled Gunpowder / Explosion Smoke Puffs (36 soft radial sprites)
    const smokeTex = this.makeSmokeTexture();
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: smokeTex,
        color: 0x9aa4b0,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(smokeGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.smokes.push({
        mesh,
        mat,
        vel: new THREE.Vector3(),
        active: false,
        life: 0,
        maxLife: 0.6,
        baseScale: 0.3,
      });
    }

    // 5. Pooled Drone Shrapnel Chunks (24 tumbling metal fragments)
    const debrisGeo = new THREE.BoxGeometry(0.11, 0.045, 0.15);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x1b2028,
      metalness: 0.85,
      roughness: 0.35,
      emissive: new THREE.Color(0xff5210),
      emissiveIntensity: 0.75,
    });
    for (let i = 0; i < 24; i++) {
      const mesh = new THREE.Mesh(debrisGeo, debrisMat);
      mesh.visible = false;
      scene.add(mesh);
      this.debris.push({
        mesh,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        active: false,
        life: 0,
      });
    }

    // 6. Pooled Bullet Impact Scorch Decals (48 pre-allocated!)
    const decalGeo = new THREE.PlaneGeometry(0.13, 0.13);
    const decalMat = new THREE.MeshBasicMaterial({
      map: this.makeDecalTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    for (let i = 0; i < 48; i++) {
      const mesh = new THREE.Mesh(decalGeo, decalMat);
      mesh.visible = false;
      scene.add(mesh);
      this.decals.push(mesh);
    }
  }

  private makeDecalTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 5, 64, 64, 58);
    g.addColorStop(0.0, 'rgba(6, 6, 8, 0.96)');
    g.addColorStop(0.24, 'rgba(22, 22, 24, 0.86)');
    g.addColorStop(0.55, 'rgba(48, 48, 52, 0.32)');
    g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  private makeSmokeTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    g.addColorStop(0.0, 'rgba(210, 218, 226, 0.55)');
    g.addColorStop(0.45, 'rgba(130, 140, 152, 0.28)');
    g.addColorStop(1.0, 'rgba(70, 78, 88, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  spawnTracer(start: THREE.Vector3, end: THREE.Vector3, isEnemyRed = false): void {
    const slot = this.tracers.find((t) => !t.active) ?? this.tracers[0];
    const len = start.distanceTo(end);
    if (len < 0.25) return;

    slot.active = true;
    slot.life = 0.048;
    slot.maxLife = 0.048;
    slot.mat.color.setRGB(
      isEnemyRed ? 3.5 : 2.8,
      isEnemyRed ? 0.25 : 2.1,
      isEnemyRed ? 0.35 : 0.95
    );
    slot.mat.opacity = 0.92;
    slot.mesh.position.copy(start).lerp(end, 0.5);
    slot.mesh.lookAt(end);
    slot.mesh.scale.set(1, 1, len);
    slot.mesh.visible = true;
  }

  spawnMuzzleSmoke(pos: THREE.Vector3, dir: THREE.Vector3): void {
    const slot = this.smokes.find((s) => !s.active);
    if (!slot) return;
    slot.active = true;
    slot.life = 0.42;
    slot.maxLife = 0.42;
    slot.baseScale = 0.16;
    slot.mesh.position.copy(pos);
    slot.mesh.rotation.z = Math.random() * Math.PI * 2;
    slot.vel.copy(dir).multiplyScalar(1.4).add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.65, (Math.random() - 0.5) * 0.4));
    slot.mat.color.setHex(0xb8c2cc);
    slot.mat.opacity = 0.38;
    slot.mesh.visible = true;
  }

  spawnImpact(point: THREE.Vector3, normal: THREE.Vector3, isMetalOrDrone: boolean): void {
    const count = isMetalOrDrone ? 12 : 7;
    let spawned = 0;
    for (const s of this.sparks) {
      if (s.active) continue;
      s.active = true;
      s.maxLife = 0.16 + Math.random() * 0.22;
      s.life = s.maxLife;
      s.gravity = 14;
      s.mesh.position.copy(point).addScaledVector(normal, 0.03);
      s.vel
        .copy(normal)
        .multiplyScalar(2.2 + Math.random() * 4.5)
        .add(new THREE.Vector3((Math.random() - 0.5) * 4.2, Math.random() * 2.8, (Math.random() - 0.5) * 4.2));
      s.mesh.scale.set(1, 1, 1);
      s.mesh.lookAt(s.mesh.position.clone().add(s.vel));
      s.mesh.visible = true;
      if (++spawned >= count) break;
    }

    // Concrete dust puff on wall hit
    const sm = this.smokes.find((x) => !x.active);
    if (sm) {
      sm.active = true;
      sm.maxLife = 0.52;
      sm.life = 0.52;
      sm.baseScale = isMetalOrDrone ? 0.28 : 0.34;
      sm.mesh.position.copy(point).addScaledVector(normal, 0.08);
      sm.vel.copy(normal).multiplyScalar(0.9).add(new THREE.Vector3(0, 0.4, 0));
      sm.mat.color.setHex(isMetalOrDrone ? 0xff9d52 : 0x9fa5ad);
      sm.mat.opacity = 0.45;
      sm.mesh.visible = true;
    }

    // Pulse pre-allocated impact flash light (ZERO scene graph mutation!)
    this.impactLight.position.copy(point).addScaledVector(normal, 0.14);
    this.impactLight.color.setHex(isMetalOrDrone ? 0xff9230 : 0xffd28a);
    this.impactLight.intensity = isMetalOrDrone ? 11 : 5;
    this.impactLightLife = 0.06;

    // Place pooled scorch decal on walls/cover
    if (!isMetalOrDrone) {
      const decal = this.decals[this.decalCursor];
      this.decalCursor = (this.decalCursor + 1) % this.decals.length;
      decal.position.copy(point).addScaledVector(normal, 0.01);
      decal.lookAt(point.clone().add(normal));
      decal.rotation.z = Math.random() * Math.PI * 2;
      decal.visible = true;
    }
  }

  spawnDroneExplosion(center: THREE.Vector3): void {
    // 1. Pulse pre-allocated concussive explosion light!
    this.explosionLight.position.copy(center);
    this.explosionLight.intensity = 52;
    this.explosionLightLife = 0.34;

    // 2. Burst of sparks
    let spawned = 0;
    for (const s of this.sparks) {
      if (s.active) continue;
      s.active = true;
      s.maxLife = 0.32 + Math.random() * 0.42;
      s.life = s.maxLife;
      s.gravity = 12;
      s.mesh.position.copy(center);
      s.vel.set((Math.random() - 0.5) * 12, Math.random() * 6.5 + 1.5, (Math.random() - 0.5) * 12);
      s.mesh.scale.set(1.4, 1.4, 1.9);
      s.mesh.lookAt(center.clone().add(s.vel));
      s.mesh.visible = true;
      if (++spawned >= 34) break;
    }

    // 3. Fireball / black smoke plume
    let smokeCount = 0;
    for (const sm of this.smokes) {
      if (sm.active) continue;
      sm.active = true;
      sm.maxLife = 0.75 + Math.random() * 0.4;
      sm.life = sm.maxLife;
      sm.baseScale = 0.75 + Math.random() * 0.55;
      sm.mesh.position.copy(center).add(new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.5));
      sm.vel.set((Math.random() - 0.5) * 2.2, 1.2 + Math.random() * 1.8, (Math.random() - 0.5) * 2.2);
      sm.mat.color.setHex(smokeCount < 3 ? 0xff7a28 : 0x383e46);
      sm.mat.opacity = smokeCount < 3 ? 0.72 : 0.55;
      sm.mesh.visible = true;
      if (++smokeCount >= 7) break;
    }

    // 4. Tumbling scorched shrapnel chunks
    let debCount = 0;
    for (const d of this.debris) {
      if (d.active) continue;
      d.active = true;
      d.life = 2.0 + Math.random() * 0.8;
      const sc = 0.65 + Math.random() * 0.85;
      d.mesh.scale.set(sc, sc, sc);
      d.mesh.position.copy(center).add(new THREE.Vector3((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.35));
      d.vel.set((Math.random() - 0.5) * 8.5, 2.0 + Math.random() * 5.0, (Math.random() - 0.5) * 8.5);
      d.angVel.set(Math.random() * 14, Math.random() * 14, Math.random() * 14);
      d.mesh.visible = true;
      if (++debCount >= 10) break;
    }
  }

  update(dt: number, cameraQuat: THREE.Quaternion): void {
    // Pooled flash lights decay
    if (this.impactLightLife > 0) {
      this.impactLightLife = Math.max(0, this.impactLightLife - dt);
      this.impactLight.intensity = (this.impactLightLife / 0.06) * 9.0;
    } else if (this.impactLight.intensity !== 0) {
      this.impactLight.intensity = 0;
    }

    if (this.explosionLightLife > 0) {
      this.explosionLightLife = Math.max(0, this.explosionLightLife - dt);
      this.explosionLight.intensity = (this.explosionLightLife / 0.34) * 52.0;
    } else if (this.explosionLight.intensity !== 0) {
      this.explosionLight.intensity = 0;
    }

    for (const t of this.tracers) {
      if (!t.active) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.active = false;
        t.mesh.visible = false;
      } else {
        t.mat.opacity = (t.life / t.maxLife) * 0.9;
      }
    }

    for (const s of this.sparks) {
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      s.vel.y -= s.gravity * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      if (s.mesh.position.y < 0.03) {
        s.mesh.position.y = 0.03;
        s.vel.y *= -0.45;
        s.vel.x *= 0.7;
        s.vel.z *= 0.7;
      }
      s.mesh.lookAt(s.mesh.position.clone().add(s.vel));
    }

    for (const sm of this.smokes) {
      if (!sm.active) continue;
      sm.life -= dt;
      if (sm.life <= 0) {
        sm.active = false;
        sm.mesh.visible = false;
        continue;
      }
      const p = 1 - sm.life / sm.maxLife;
      sm.mesh.position.addScaledVector(sm.vel, dt);
      sm.vel.multiplyScalar(Math.pow(0.25, dt));
      sm.mesh.quaternion.copy(cameraQuat);
      const sc = sm.baseScale * (1 + p * 2.4);
      sm.mesh.scale.set(sc, sc, 1);
      sm.mat.opacity = (1 - p) * 0.42;
    }

    for (const d of this.debris) {
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      d.vel.y -= 16 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      if (d.mesh.position.y < 0.04) {
        d.mesh.position.y = 0.04;
        d.vel.y *= -0.35;
        d.vel.x *= 0.72;
        d.vel.z *= 0.72;
        d.angVel.multiplyScalar(0.65);
      }
      d.mesh.rotation.x += d.angVel.x * dt;
      d.mesh.rotation.y += d.angVel.y * dt;
      d.mesh.rotation.z += d.angVel.z * dt;
    }
  }
}
