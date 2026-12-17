import * as THREE from 'three';

interface PooledTracer {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
}

interface PooledSpark {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: THREE.Vector3;
  active: boolean;
  life: number;
  maxLife: number;
  gravity: number;
  isWhite: boolean;
}

interface PooledSmoke {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  active: boolean;
  life: number;
  maxLife: number;
  baseScale: number;
  peakOpacity: number;
  expandRate: number;
}

interface PooledFireball {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  active: boolean;
  life: number;
  maxLife: number;
  baseScale: number;
  spin: number;
}

interface PooledDebris {
  pos: THREE.Vector3;
  rot: THREE.Euler;
  scale: THREE.Vector3;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  active: boolean;
  life: number;
}

const MAX_SPARKS = 140;
const MAX_DEBRIS = 36;
const MAX_DECALS = 48;

/**
 * ZERO-ALLOCATION INSTANCED & POOLED COMBAT & BREACH VFX SYSTEM.
 * Uses InstancedMesh for sparks (2 draw calls for 140 sparks), debris (1 draw call for 36 chunks),
 * and bullet decals (1 draw call for 48 scorch marks) -> cuts breach & combat VFX draw calls by >100!
 */
export class CombatVFX {
  private readonly tracers: PooledTracer[] = [];
  private readonly sparks: PooledSpark[] = [];
  private readonly smokes: PooledSmoke[] = [];
  private readonly fireballs: PooledFireball[] = [];
  private readonly debris: PooledDebris[] = [];

  private readonly sparkHotInst: THREE.InstancedMesh;
  private readonly sparkWhiteInst: THREE.InstancedMesh;
  private readonly debrisInst: THREE.InstancedMesh;
  private readonly decalsInst: THREE.InstancedMesh;
  private decalCount = 0;
  private decalCursor = 0;

  private readonly shockwaveMesh: THREE.Mesh;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveLife = 0;
  private shockwaveMaxLife = 0.28;

  private readonly flashLight: THREE.PointLight;
  private flashLightLife = 0;
  private flashLightMaxLife = 0.34;
  private flashLightPeak = 52;
  private flashLightPriority = 0;

  private readonly textures: THREE.Texture[] = [];
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpDummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    // 1. Consolidated Dynamic Flash Light
    this.flashLight = new THREE.PointLight(0xff8028, 0, 26, 1.5);
    scene.add(this.flashLight);

    // 2. Concussive Expanding Shockwave Ring
    const shockTex = this.makeShockwaveTexture();
    this.textures.push(shockTex);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      map: shockTex,
      color: new THREE.Color(2.4, 1.5, 0.8),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shockwaveMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.shockwaveMat);
    this.shockwaveMesh.visible = false;
    this.shockwaveMesh.frustumCulled = false;
    scene.add(this.shockwaveMesh);

    // 3. Pooled Tracers (16)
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

    // 4. Instanced Sparks & Embers (140 sparks in ONLY 2 draw calls!)
    const sparkGeo = new THREE.BoxGeometry(0.016, 0.016, 0.14);
    const sparkMatHot = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.6, 1.75, 0.42),
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const sparkMatWhite = new THREE.MeshBasicMaterial({
      color: new THREE.Color(4.0, 3.2, 1.8),
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.sparkHotInst = new THREE.InstancedMesh(sparkGeo, sparkMatHot, MAX_SPARKS);
    this.sparkHotInst.count = 0;
    this.sparkHotInst.visible = false;
    this.sparkHotInst.frustumCulled = false;
    scene.add(this.sparkHotInst);

    this.sparkWhiteInst = new THREE.InstancedMesh(sparkGeo, sparkMatWhite, MAX_SPARKS);
    this.sparkWhiteInst.count = 0;
    this.sparkWhiteInst.visible = false;
    this.sparkWhiteInst.frustumCulled = false;
    scene.add(this.sparkWhiteInst);

    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        active: false,
        life: 0,
        maxLife: 0.3,
        gravity: 14,
        isWhite: i % 5 === 0,
      });
    }

    // 5. Pooled Turbulent Plasma Fireball Sprites (18)
    const fireTex = this.makeFireballTexture();
    this.textures.push(fireTex);
    const quadGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: fireTex,
        color: new THREE.Color(2.4, 1.25, 0.42),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.fireballs.push({
        mesh,
        mat,
        vel: new THREE.Vector3(),
        active: false,
        life: 0,
        maxLife: 0.4,
        baseScale: 1.0,
        spin: 0,
      });
    }

    // 6. Pooled Heavy Billowing Breach / Explosion Smoke Clouds (42)
    const smokeTex = this.makeHeavySmokeTexture();
    this.textures.push(smokeTex);
    for (let i = 0; i < 42; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: smokeTex,
        color: 0x7c828a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.smokes.push({
        mesh,
        mat,
        vel: new THREE.Vector3(),
        active: false,
        life: 0,
        maxLife: 0.8,
        baseScale: 0.4,
        peakOpacity: 0.5,
        expandRate: 2.0,
      });
    }

    // 7. Instanced Scorched Steel & Concrete Shrapnel Chunks (36 chunks in 1 draw call!)
    const debrisGeo = new THREE.BoxGeometry(0.14, 0.032, 0.09);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x2a2d33,
      metalness: 0.42,
      roughness: 0.84,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
    });
    this.debrisInst = new THREE.InstancedMesh(debrisGeo, debrisMat, MAX_DEBRIS);
    this.debrisInst.count = 0;
    this.debrisInst.visible = false;
    this.debrisInst.frustumCulled = false;
    scene.add(this.debrisInst);

    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debris.push({
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        scale: new THREE.Vector3(1, 1, 1),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        active: false,
        life: 0,
      });
    }

    // 8. Instanced Bullet Impact Scorch Decals (48 decals in 1 draw call!)
    const decalGeo = new THREE.PlaneGeometry(0.13, 0.13);
    const decalTex = this.makeDecalTexture();
    this.textures.push(decalTex);
    const decalMat = new THREE.MeshBasicMaterial({
      map: decalTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.decalsInst = new THREE.InstancedMesh(decalGeo, decalMat, MAX_DECALS);
    this.decalsInst.count = 0;
    this.decalsInst.visible = false;
    this.decalsInst.frustumCulled = false;
    scene.add(this.decalsInst);
  }

  getTextures(): THREE.Texture[] {
    return this.textures;
  }

  setWarmupVisible(active: boolean, center: THREE.Vector3): void {
    const setMesh = (mesh: THREE.Mesh, ox: number, oy: number, oz: number, scale = 0.5) => {
      mesh.visible = active;
      if (active) {
        mesh.position.set(center.x + ox, center.y + oy, center.z + oz);
        mesh.scale.setScalar(scale);
      }
    };

    setMesh(this.shockwaveMesh, 0, 0, 0, 0.6);
    this.shockwaveMat.opacity = active ? 0.5 : 0;

    setMesh(this.tracers[0].mesh, -0.4, 0, 0, 1.0);
    this.tracers[0].mat.opacity = active ? 0.8 : 0.9;

    setMesh(this.fireballs[0].mesh, 0.4, 0, 0, 0.6);
    this.fireballs[0].mat.opacity = active ? 0.5 : 0;

    setMesh(this.smokes[0].mesh, -0.3, -0.2, 0, 0.6);
    this.smokes[0].mat.opacity = active ? 0.4 : 0;

    if (active) {
      this.tmpMat4.makeTranslation(center.x - 0.2, center.y + 0.1, center.z);
      this.sparkHotInst.setMatrixAt(0, this.tmpMat4);
      this.sparkHotInst.count = 1;
      this.sparkHotInst.instanceMatrix.needsUpdate = true;
      this.sparkHotInst.visible = true;

      this.tmpMat4.makeTranslation(center.x + 0.2, center.y + 0.1, center.z);
      this.sparkWhiteInst.setMatrixAt(0, this.tmpMat4);
      this.sparkWhiteInst.count = 1;
      this.sparkWhiteInst.instanceMatrix.needsUpdate = true;
      this.sparkWhiteInst.visible = true;

      this.tmpMat4.makeTranslation(center.x + 0.3, center.y - 0.2, center.z);
      this.debrisInst.setMatrixAt(0, this.tmpMat4);
      this.debrisInst.count = 1;
      this.debrisInst.instanceMatrix.needsUpdate = true;
      this.debrisInst.visible = true;

      this.tmpMat4.makeTranslation(center.x, center.y - 0.3, center.z);
      this.decalsInst.setMatrixAt(0, this.tmpMat4);
      this.decalsInst.count = 1;
      this.decalsInst.instanceMatrix.needsUpdate = true;
      this.decalsInst.visible = true;

      this.flashLight.position.copy(center);
      this.flashLight.intensity = 10;
    } else {
      this.sparkHotInst.count = 0;
      this.sparkHotInst.visible = false;
      this.sparkWhiteInst.count = 0;
      this.sparkWhiteInst.visible = false;
      this.debrisInst.count = 0;
      this.debrisInst.visible = false;
      this.decalsInst.count = this.decalCount;
      this.decalsInst.visible = this.decalCount > 0;

      this.flashLight.intensity = 0;
      this.flashLightLife = 0;
      this.flashLightPriority = 0;
    }
  }

  private triggerFlash(
    pos: THREE.Vector3,
    colorHex: number,
    intensity: number,
    distance: number,
    duration: number,
    priority: number
  ): void {
    if (this.flashLightLife > 0 && priority < this.flashLightPriority) return;
    this.flashLight.position.copy(pos);
    this.flashLight.color.setHex(colorHex);
    this.flashLight.distance = distance;
    this.flashLight.intensity = intensity;
    this.flashLightPeak = intensity;
    this.flashLightMaxLife = duration;
    this.flashLightLife = duration;
    this.flashLightPriority = priority;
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

  private makeShockwaveTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(128, 128, 68, 128, 128, 122);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    g.addColorStop(0.58, 'rgba(255, 210, 140, 0.10)');
    g.addColorStop(0.80, 'rgba(255, 242, 210, 0.92)');
    g.addColorStop(0.92, 'rgba(255, 165, 65, 0.38)');
    g.addColorStop(1.0, 'rgba(255, 120, 20, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  }

  private makeFireballTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    const lobes = [
      [128, 128, 92, 1.0],
      [96, 110, 62, 0.72],
      [162, 118, 58, 0.68],
      [120, 162, 60, 0.65],
      [148, 92, 54, 0.60],
      [104, 148, 48, 0.55],
    ];
    for (const [lx, ly, lr, alpha] of lobes) {
      const g = ctx.createRadialGradient(lx, ly, lr * 0.08, lx, ly, lr);
      g.addColorStop(0.0, `rgba(255, 252, 232, ${alpha})`);
      g.addColorStop(0.28, `rgba(255, 190, 68, ${alpha * 0.92})`);
      g.addColorStop(0.58, `rgba(240, 82, 14, ${alpha * 0.56})`);
      g.addColorStop(0.82, `rgba(110, 24, 4, ${alpha * 0.16})`);
      g.addColorStop(1.0, 'rgba(20, 4, 0, 0.0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
    }
    return new THREE.CanvasTexture(c);
  }

  private makeHeavySmokeTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    const puffs = [
      [128, 128, 96, 0.62],
      [88, 118, 66, 0.48],
      [166, 122, 64, 0.46],
      [126, 86, 62, 0.42],
      [118, 166, 60, 0.44],
      [158, 156, 52, 0.36],
    ];
    for (const [px, py, pr, a] of puffs) {
      const g = ctx.createRadialGradient(px, py, pr * 0.1, px, py, pr);
      g.addColorStop(0.0, `rgba(218, 214, 208, ${a})`);
      g.addColorStop(0.50, `rgba(128, 126, 124, ${a * 0.68})`);
      g.addColorStop(0.80, `rgba(62, 64, 68, ${a * 0.25})`);
      g.addColorStop(1.0, 'rgba(30, 32, 36, 0.0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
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
    slot.life = 0.44;
    slot.maxLife = 0.44;
    slot.baseScale = 0.18;
    slot.peakOpacity = 0.32;
    slot.expandRate = 2.0;
    slot.mesh.position.copy(pos);
    slot.mesh.rotation.z = Math.random() * Math.PI * 2;
    slot.vel.copy(dir).multiplyScalar(1.4);
    slot.vel.x += (Math.random() - 0.5) * 0.4;
    slot.vel.y += 0.65;
    slot.vel.z += (Math.random() - 0.5) * 0.4;
    slot.mat.color.setHex(0xb8c2cc);
    slot.mat.opacity = 0.32;
    slot.mesh.visible = true;
  }

  spawnImpact(point: THREE.Vector3, normal: THREE.Vector3, isMetalOrDrone: boolean): void {
    const count = isMetalOrDrone ? 12 : 7;
    let spawned = 0;
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      if (s.active) continue;
      s.active = true;
      s.maxLife = 0.16 + Math.random() * 0.22;
      s.life = s.maxLife;
      s.gravity = 14;
      s.pos.copy(point).addScaledVector(normal, 0.03);
      s.vel.copy(normal).multiplyScalar(2.2 + Math.random() * 4.5);
      s.vel.x += (Math.random() - 0.5) * 4.2;
      s.vel.y += Math.random() * 2.8;
      s.vel.z += (Math.random() - 0.5) * 4.2;
      s.scale.set(1, 1, 1);
      if (++spawned >= count) break;
    }

    const sm = this.smokes.find((x) => !x.active);
    if (sm) {
      sm.active = true;
      sm.maxLife = 0.55;
      sm.life = 0.55;
      sm.baseScale = isMetalOrDrone ? 0.32 : 0.38;
      sm.peakOpacity = 0.42;
      sm.expandRate = 2.2;
      sm.mesh.position.copy(point).addScaledVector(normal, 0.08);
      sm.vel.copy(normal).multiplyScalar(0.9);
      sm.vel.y += 0.4;
      sm.mat.color.setHex(isMetalOrDrone ? 0xff9d52 : 0x9fa5ad);
      sm.mat.opacity = 0.42;
      sm.mesh.visible = true;
    }

    this.tmpVec.copy(point).addScaledVector(normal, 0.14);
    this.triggerFlash(
      this.tmpVec,
      isMetalOrDrone ? 0xff9230 : 0xffd28a,
      isMetalOrDrone ? 11 : 5,
      6.0,
      0.06,
      1
    );

    if (!isMetalOrDrone) {
      const idx = this.decalCursor;
      this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
      this.decalCount = Math.min(MAX_DECALS, this.decalCount + 1);
      this.tmpDummy.position.copy(point).addScaledVector(normal, 0.01);
      this.tmpLook.copy(point).add(normal);
      this.tmpDummy.lookAt(this.tmpLook);
      this.tmpDummy.rotation.z = Math.random() * Math.PI * 2;
      this.tmpDummy.scale.set(1, 1, 1);
      this.tmpDummy.updateMatrix();
      this.decalsInst.setMatrixAt(idx, this.tmpDummy.matrix);
      this.decalsInst.count = this.decalCount;
      this.decalsInst.instanceMatrix.needsUpdate = true;
      this.decalsInst.visible = true;
    }
  }

  spawnDoorBreachBlast(doorCenter: THREE.Vector3): void {
    this.tmpVec.copy(doorCenter);
    this.tmpVec.y += 0.2;
    this.tmpVec.z += 0.4;
    this.triggerFlash(this.tmpVec, 0xff7a22, 95, 26, 0.52, 2);

    this.shockwaveMesh.position.set(doorCenter.x, doorCenter.y, doorCenter.z + 0.22);
    this.shockwaveMesh.scale.set(0.5, 0.5, 1);
    this.shockwaveMesh.visible = true;
    this.shockwaveMaxLife = 0.36;
    this.shockwaveLife = 0.36;

    let fbCount = 0;
    for (const fb of this.fireballs) {
      fb.active = true;
      fb.maxLife = 0.44 + Math.random() * 0.28;
      fb.life = fb.maxLife;
      fb.baseScale = 1.32 + Math.random() * 1.42;
      fb.spin = (Math.random() - 0.5) * 3.8;
      fb.mesh.position.set(
        doorCenter.x + (Math.random() - 0.5) * 1.8,
        doorCenter.y + (Math.random() - 0.45) * 1.45,
        doorCenter.z + (fbCount % 2 === 0 ? 0.25 + Math.random() * 0.55 : -(0.2 + Math.random() * 0.6))
      );
      const zBlast = fbCount % 2 === 0 ? 2.6 + Math.random() * 3.8 : -(4.2 + Math.random() * 6.2);
      fb.vel.set((Math.random() - 0.5) * 5.6, 1.0 + Math.random() * 3.4, zBlast);
      fb.mat.color.setRGB(3.0, 1.48 + Math.random() * 0.45, 0.42);
      fb.mesh.visible = true;
      if (++fbCount >= 16) break;
    }

    let smCount = 0;
    for (const sm of this.smokes) {
      sm.active = true;
      sm.maxLife = 2.1 + Math.random() * 1.3;
      sm.life = sm.maxLife;
      sm.baseScale = 1.35 + Math.random() * 1.4;
      sm.peakOpacity = smCount < 10 ? 0.72 : 0.52;
      sm.expandRate = 1.65;
      sm.mesh.position.set(
        doorCenter.x + (Math.random() - 0.5) * 2.4,
        doorCenter.y + (Math.random() - 0.4) * 1.8,
        doorCenter.z + (Math.random() - 0.5) * 1.4
      );
      const zVel = smCount < 8 ? 1.8 + Math.random() * 2.8 : -(2.5 + Math.random() * 4.5);
      sm.vel.set((Math.random() - 0.5) * 3.4, 0.45 + Math.random() * 1.6, zVel);
      sm.mat.color.setHex(smCount % 4 === 0 ? 0x8e7258 : smCount % 2 === 0 ? 0x3b3f45 : 0x5d6168);
      sm.mesh.visible = true;
      if (++smCount >= 22) break;
    }

    let spCount = 0;
    for (const s of this.sparks) {
      s.active = true;
      s.maxLife = 0.55 + Math.random() * 0.95;
      s.life = s.maxLife;
      s.gravity = 9.5;
      s.pos.set(
        doorCenter.x + (Math.random() - 0.5) * 1.6,
        doorCenter.y + (Math.random() - 0.5) * 1.4,
        doorCenter.z
      );
      const zSp = spCount % 2 === 0 ? 4.5 + Math.random() * 8.0 : -(5.0 + Math.random() * 10.0);
      s.vel.set((Math.random() - 0.5) * 11.0, 2.0 + Math.random() * 6.5, zSp);
      s.scale.set(1.6, 1.6, 2.8);
      if (++spCount >= 75) break;
    }

    let debCount = 0;
    for (const d of this.debris) {
      d.active = true;
      d.life = 2.6 + Math.random() * 1.0;
      const sc = 0.75 + Math.random() * 1.25;
      d.scale.set(sc, sc * 0.7, sc);
      d.pos.set(
        doorCenter.x + (Math.random() - 0.5) * 1.8,
        doorCenter.y + (Math.random() - 0.5) * 1.4,
        doorCenter.z
      );
      d.rot.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      d.vel.set((Math.random() - 0.5) * 8.0, 1.8 + Math.random() * 5.2, -(4.0 + Math.random() * 8.5));
      d.angVel.set(Math.random() * 16, Math.random() * 16, Math.random() * 16);
      if (++debCount >= 24) break;
    }
  }

  spawnDroneExplosion(center: THREE.Vector3): void {
    this.triggerFlash(center, 0xff6b1a, 54, 24, 0.34, 2);

    let fbCount = 0;
    for (const fb of this.fireballs) {
      if (fb.active) continue;
      fb.active = true;
      fb.maxLife = 0.28 + Math.random() * 0.16;
      fb.life = fb.maxLife;
      fb.baseScale = 0.75 + Math.random() * 0.55;
      fb.spin = (Math.random() - 0.5) * 4.0;
      fb.mesh.position.set(
        center.x + (Math.random() - 0.5) * 0.35,
        center.y + (Math.random() - 0.5) * 0.3,
        center.z + (Math.random() - 0.5) * 0.35
      );
      fb.vel.set((Math.random() - 0.5) * 2.5, 0.8 + Math.random() * 1.8, (Math.random() - 0.5) * 2.5);
      fb.mat.color.setRGB(2.5, 1.35, 0.42);
      fb.mesh.visible = true;
      if (++fbCount >= 5) break;
    }

    let spawned = 0;
    for (const s of this.sparks) {
      if (s.active) continue;
      s.active = true;
      s.maxLife = 0.32 + Math.random() * 0.42;
      s.life = s.maxLife;
      s.gravity = 12;
      s.pos.copy(center);
      s.vel.set((Math.random() - 0.5) * 12, Math.random() * 6.5 + 1.5, (Math.random() - 0.5) * 12);
      s.scale.set(1.4, 1.4, 1.9);
      if (++spawned >= 34) break;
    }

    let smokeCount = 0;
    for (const sm of this.smokes) {
      if (sm.active) continue;
      sm.active = true;
      sm.maxLife = 0.85 + Math.random() * 0.45;
      sm.life = sm.maxLife;
      sm.baseScale = 0.8 + Math.random() * 0.55;
      sm.peakOpacity = 0.55;
      sm.expandRate = 2.0;
      sm.mesh.position.set(
        center.x + (Math.random() - 0.5) * 0.5,
        center.y + (Math.random() - 0.5) * 0.4,
        center.z + (Math.random() - 0.5) * 0.5
      );
      sm.vel.set((Math.random() - 0.5) * 2.2, 1.2 + Math.random() * 1.8, (Math.random() - 0.5) * 2.2);
      sm.mat.color.setHex(smokeCount < 2 ? 0x6a5544 : 0x383e46);
      sm.mesh.visible = true;
      if (++smokeCount >= 8) break;
    }

    let debCount = 0;
    for (const d of this.debris) {
      if (d.active) continue;
      d.active = true;
      d.life = 2.0 + Math.random() * 0.8;
      const sc = 0.65 + Math.random() * 0.85;
      d.scale.set(sc, sc, sc);
      d.pos.set(
        center.x + (Math.random() - 0.5) * 0.35,
        center.y + (Math.random() - 0.5) * 0.25,
        center.z + (Math.random() - 0.5) * 0.35
      );
      d.rot.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      d.vel.set((Math.random() - 0.5) * 8.5, 2.0 + Math.random() * 5.0, (Math.random() - 0.5) * 8.5);
      d.angVel.set(Math.random() * 14, Math.random() * 14, Math.random() * 14);
      if (++debCount >= 10) break;
    }
  }

  update(dt: number, cameraQuat: THREE.Quaternion): void {
    if (this.flashLightLife > 0) {
      this.flashLightLife = Math.max(0, this.flashLightLife - dt);
      const frac = this.flashLightLife / this.flashLightMaxLife;
      this.flashLight.intensity = Math.pow(frac, 1.4) * this.flashLightPeak;
      if (this.flashLightLife <= 0) {
        this.flashLight.intensity = 0;
        this.flashLightPriority = 0;
      }
    } else if (this.flashLight.intensity !== 0) {
      this.flashLight.intensity = 0;
    }

    if (this.shockwaveLife > 0) {
      this.shockwaveLife = Math.max(0, this.shockwaveLife - dt);
      const p = 1 - this.shockwaveLife / this.shockwaveMaxLife;
      const sc = 0.55 + (1 - Math.pow(1 - p, 2.5)) * 6.6;
      this.shockwaveMesh.scale.set(sc, sc, 1);
      this.shockwaveMesh.quaternion.copy(cameraQuat);
      this.shockwaveMat.opacity = (1 - p) * 0.94;
      if (this.shockwaveLife <= 0) this.shockwaveMesh.visible = false;
    }

    for (let i = 0; i < this.tracers.length; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.active = false;
        t.mesh.visible = false;
      } else {
        t.mat.opacity = (t.life / t.maxLife) * 0.9;
      }
    }

    // Update instanced sparks (2 draw calls total for up to 140 sparks!)
    let hotCount = 0;
    let whiteCount = 0;
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        continue;
      }
      s.vel.y -= s.gravity * dt;
      s.pos.addScaledVector(s.vel, dt);
      if (s.pos.y < 0.03) {
        s.pos.y = 0.03;
        s.vel.y *= -0.45;
        s.vel.x *= 0.7;
        s.vel.z *= 0.7;
      }
      this.tmpDummy.position.copy(s.pos);
      this.tmpLook.copy(s.pos).add(s.vel);
      this.tmpDummy.lookAt(this.tmpLook);
      this.tmpDummy.scale.copy(s.scale);
      this.tmpDummy.updateMatrix();
      if (s.isWhite) {
        this.sparkWhiteInst.setMatrixAt(whiteCount++, this.tmpDummy.matrix);
      } else {
        this.sparkHotInst.setMatrixAt(hotCount++, this.tmpDummy.matrix);
      }
    }
    this.sparkHotInst.count = hotCount;
    this.sparkHotInst.visible = hotCount > 0;
    if (hotCount > 0) this.sparkHotInst.instanceMatrix.needsUpdate = true;

    this.sparkWhiteInst.count = whiteCount;
    this.sparkWhiteInst.visible = whiteCount > 0;
    if (whiteCount > 0) this.sparkWhiteInst.instanceMatrix.needsUpdate = true;

    const fbDrag = Math.pow(0.14, dt);
    for (let i = 0; i < this.fireballs.length; i++) {
      const fb = this.fireballs[i];
      if (!fb.active) continue;
      fb.life -= dt;
      if (fb.life <= 0) {
        fb.active = false;
        fb.mesh.visible = false;
        continue;
      }
      const p = 1 - fb.life / fb.maxLife;
      fb.mesh.position.addScaledVector(fb.vel, dt);
      fb.vel.multiplyScalar(fbDrag);
      fb.mesh.quaternion.copy(cameraQuat);
      fb.mesh.rotateZ(fb.spin * p);
      const sc = fb.baseScale * (0.65 + p * 1.9);
      fb.mesh.scale.set(sc, sc, 1);
      fb.mat.opacity = Math.sin(Math.min(1, p * 5) * Math.PI * 0.5) * Math.pow(1 - p, 1.5);
    }

    const smDrag = Math.pow(0.28, dt);
    for (let i = 0; i < this.smokes.length; i++) {
      const sm = this.smokes[i];
      if (!sm.active) continue;
      sm.life -= dt;
      if (sm.life <= 0) {
        sm.active = false;
        sm.mesh.visible = false;
        continue;
      }
      const p = 1 - sm.life / sm.maxLife;
      sm.mesh.position.addScaledVector(sm.vel, dt);
      sm.vel.multiplyScalar(smDrag);
      sm.mesh.quaternion.copy(cameraQuat);
      const sc = sm.baseScale * (1 + p * sm.expandRate);
      sm.mesh.scale.set(sc, sc, 1);
      const fadeIn = Math.min(1, p * 7);
      sm.mat.opacity = fadeIn * Math.pow(1 - p, 1.2) * sm.peakOpacity;
    }

    // Update instanced debris (1 draw call total for up to 36 chunks!)
    let debCount = 0;
    for (let i = 0; i < this.debris.length; i++) {
      const d = this.debris[i];
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        continue;
      }
      d.vel.y -= 16 * dt;
      d.pos.addScaledVector(d.vel, dt);
      if (d.pos.y < 0.04) {
        d.pos.y = 0.04;
        d.vel.y *= -0.35;
        d.vel.x *= 0.72;
        d.vel.z *= 0.72;
        d.angVel.multiplyScalar(0.65);
      }
      d.rot.x += d.angVel.x * dt;
      d.rot.y += d.angVel.y * dt;
      d.rot.z += d.angVel.z * dt;
      this.tmpQuat.setFromEuler(d.rot);
      this.tmpMat4.compose(d.pos, this.tmpQuat, d.scale);
      this.debrisInst.setMatrixAt(debCount++, this.tmpMat4);
    }
    this.debrisInst.count = debCount;
    this.debrisInst.visible = debCount > 0;
    if (debCount > 0) this.debrisInst.instanceMatrix.needsUpdate = true;
    void this.tmpScale;
  }
}
