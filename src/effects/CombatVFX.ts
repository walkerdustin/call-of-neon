import * as THREE from 'three';

interface Tracer {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface Spark {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
}

interface DebrisChunk {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
}

interface FlashLight {
  light: THREE.PointLight;
  life: number;
  maxLife: number;
  baseIntensity: number;
}

export class CombatVFX {
  private readonly scene: THREE.Scene;
  private tracers: Tracer[] = [];
  private sparks: Spark[] = [];
  private debris: DebrisChunk[] = [];
  private decals: THREE.Mesh[] = [];
  private lights: FlashLight[] = [];

  private readonly sparkGeo = new THREE.BoxGeometry(0.018, 0.018, 0.11);
  private readonly debrisGeo = new THREE.BoxGeometry(0.11, 0.045, 0.14);
  private readonly decalGeo = new THREE.PlaneGeometry(0.12, 0.12);
  private readonly decalMat: THREE.MeshBasicMaterial;
  private readonly debrisMat = new THREE.MeshStandardMaterial({
    color: 0x1e242c,
    metalness: 0.85,
    roughness: 0.32,
    emissive: new THREE.Color(0xff5a14),
    emissiveIntensity: 0.8,
  });

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 58);
    g.addColorStop(0.0, 'rgba(5, 5, 8, 0.95)');
    g.addColorStop(0.28, 'rgba(18, 20, 24, 0.85)');
    g.addColorStop(0.55, 'rgba(50, 52, 58, 0.35)');
    g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    this.decalMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
  }

  spawnTracer(start: THREE.Vector3, end: THREE.Vector3, colorHex = 0xffe49a): void {
    const dir = end.clone().sub(start);
    const len = dir.length();
    if (len < 0.2) return;
    const geo = new THREE.CylinderGeometry(0.0045, 0.0085, len, 6, 1, true);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(2.6),
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(start).lerp(end, 0.5);
    mesh.lookAt(end);
    this.scene.add(mesh);
    this.tracers.push({ mesh, life: 0.055, maxLife: 0.055 });
  }

  spawnImpact(point: THREE.Vector3, normal: THREE.Vector3, isMetalOrDrone: boolean): void {
    const count = isMetalOrDrone ? 14 : 8;
    const col = isMetalOrDrone ? new THREE.Color(3.2, 1.5, 0.35) : new THREE.Color(2.4, 1.8, 0.9);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(point).addScaledVector(normal, 0.03);
      const vel = normal
        .clone()
        .multiplyScalar(2.4 + Math.random() * 4.5)
        .add(new THREE.Vector3((Math.random() - 0.5) * 4.5, Math.random() * 3.2, (Math.random() - 0.5) * 4.5));
      mesh.lookAt(mesh.position.clone().add(vel));
      this.scene.add(mesh);
      const maxLife = 0.18 + Math.random() * 0.24;
      this.sparks.push({ mesh, vel, life: maxLife, maxLife, gravity: 14 });
    }
    const l = new THREE.PointLight(isMetalOrDrone ? 0xff9230 : 0xffd28a, isMetalOrDrone ? 9 : 4.5, 4.5, 2);
    l.position.copy(point).addScaledVector(normal, 0.12);
    this.scene.add(l);
    this.lights.push({ light: l, life: 0.065, maxLife: 0.065, baseIntensity: l.intensity });

    if (!isMetalOrDrone) {
      const decal = new THREE.Mesh(this.decalGeo, this.decalMat);
      decal.position.copy(point).addScaledVector(normal, 0.008);
      decal.lookAt(point.clone().add(normal));
      decal.rotation.z = Math.random() * Math.PI * 2;
      this.scene.add(decal);
      this.decals.push(decal);
      if (this.decals.length > 64) {
        const old = this.decals.shift()!;
        this.scene.remove(old);
      }
    }
  }

  spawnDroneExplosion(center: THREE.Vector3): void {
    const flash = new THREE.PointLight(0xff6b20, 48, 18, 1.6);
    flash.position.copy(center);
    this.scene.add(flash);
    this.lights.push({ light: flash, life: 0.34, maxLife: 0.34, baseIntensity: 48 });

    for (let i = 0; i < 38; i++) {
      const isCyan = i % 5 === 0;
      const mat = new THREE.MeshBasicMaterial({
        color: isCyan ? new THREE.Color(0.2, 2.6, 3.2) : new THREE.Color(3.4, 1.4, 0.25),
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.scale.set(1.3, 1.3, 1.8);
      mesh.position.copy(center);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 12,
        Math.random() * 7 + 1.2,
        (Math.random() - 0.5) * 12
      );
      mesh.lookAt(center.clone().add(vel));
      this.scene.add(mesh);
      const maxLife = 0.35 + Math.random() * 0.45;
      this.sparks.push({ mesh, vel, life: maxLife, maxLife, gravity: 12 });
    }

    for (let i = 0; i < 12; i++) {
      const mesh = new THREE.Mesh(this.debrisGeo, this.debrisMat);
      const sc = 0.65 + Math.random() * 0.95;
      mesh.scale.set(sc, sc, sc);
      mesh.position.copy(center).add(new THREE.Vector3((Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.4));
      this.scene.add(mesh);
      this.debris.push({
        mesh,
        vel: new THREE.Vector3((Math.random() - 0.5) * 8.5, 2.2 + Math.random() * 5.2, (Math.random() - 0.5) * 8.5),
        angVel: new THREE.Vector3(Math.random() * 14, Math.random() * 14, Math.random() * 14),
        life: 2.2 + Math.random() * 0.9,
      });
    }
  }

  update(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.scene.remove(t.mesh);
        t.mesh.geometry.dispose();
        (t.mesh.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      } else {
        (t.mesh.material as THREE.MeshBasicMaterial).opacity = (t.life / t.maxLife) * 0.88;
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.scene.remove(s.mesh);
        (s.mesh.material as THREE.Material).dispose();
        this.sparks.splice(i, 1);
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
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = s.life / s.maxLife;
    }
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (d.life <= 0) {
        this.scene.remove(d.mesh);
        this.debris.splice(i, 1);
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
    for (let i = this.lights.length - 1; i >= 0; i--) {
      const fl = this.lights[i];
      fl.life -= dt;
      if (fl.life <= 0) {
        this.scene.remove(fl.light);
        this.lights.splice(i, 1);
      } else {
        fl.light.intensity = fl.baseIntensity * (fl.life / fl.maxLife);
      }
    }
  }
}
