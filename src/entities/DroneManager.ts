import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LoadedAssets } from '../engine/AssetLoader';
import type { AudioManager } from '../engine/AudioManager';
import type { CombatVFX } from '../effects/CombatVFX';

export interface DroneUnit {
  id: number;
  label: string;
  root: THREE.Group;
  model: THREE.Object3D;
  leftRotor: THREE.Object3D | null;
  rightRotor: THREE.Object3D | null;
  eyeMesh: THREE.Object3D | null;
  laserBeam: THREE.Mesh;
  hp: number;
  maxHp: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  homePos: THREE.Vector3;
  targetPos: THREE.Vector3;
  repositionTimer: number;
  hoverSeed: number;
  hitFlash: number;
  flinchRot: THREE.Vector3;
  fireCooldown: number;
  lockTimer: number;
  isCutsceneHero: boolean;
  dropProgress: number;
  hatchStart: THREE.Vector3;
  audioLoop: { gain: GainNode; panner: StereoPannerNode; source: AudioBufferSourceNode } | null;
}

interface PooledDroneSlot {
  inUse: boolean;
  unit: DroneUnit;
  meshes: THREE.Mesh[];
}

export interface HitResult {
  drone: DroneUnit;
  crit: boolean;
  killed: boolean;
  damage: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

const ZERO_VEC = new THREE.Vector3(0, 0, 0);

export class DroneManager {
  readonly drones: DroneUnit[] = [];
  private readonly pool: PooledDroneSlot[] = [];
  private readonly scene: THREE.Scene;
  private readonly audio: AudioManager;
  private readonly vfx: CombatVFX;
  private readonly hatches: THREE.Vector3[];

  // Fixed 2 drone crimson eye lights ALWAYS attached to scene (intensity toggled by quality) so changing quality NEVER recompiles shaders!
  private readonly eyeLights: THREE.PointLight[] = [];
  private activeEyeLightCount = 2;

  private nextId = 1;
  wave = 1;
  killsInWave = 0;
  waveTargetKills = 6;
  totalKills = 0;

  spawnerActive = true;
  readonly maxActiveDrones = 7;
  private readonly spawnInterval = 10.0;
  private spawnTimer = 10.0;

  private readonly laserGeo: THREE.CylinderGeometry;
  private readonly losRay = new THREE.Ray();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpHitPt = new THREE.Vector3();
  private readonly tmpDelta = new THREE.Vector3();
  private readonly tmpDesired = new THREE.Vector3();
  private readonly tmpAimPt = new THREE.Vector3();
  private readonly tmpShotTarget = new THREE.Vector3();
  private readonly tmpPush = new THREE.Vector3();
  private readonly tmpShootList: THREE.Object3D[] = [];
  playerInCover = false;

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    audio: AudioManager,
    vfx: CombatVFX,
    hatches: THREE.Vector3[]
  ) {
    this.scene = scene;
    this.audio = audio;
    this.vfx = vfx;
    this.hatches = hatches;

    // Permanently attach 2 drone eye lights so NUM_POINT_LIGHTS is constant across quality presets (ZERO shader recompile on preset toggle!)
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0xff1e3c, 0, 6.2, 1.8);
      scene.add(l);
      this.eyeLights.push(l);
    }

    this.laserGeo = new THREE.CylinderGeometry(0.0045, 0.011, 1.0, 10, 1, true);
    this.laserGeo.rotateX(Math.PI / 2);
    this.laserGeo.translate(0, 0, 0.5);

    // Prepare ONE shared set of configured drone materials & merge the 35 rigid chassis sub-meshes by material
    // into ~6 merged geometries (keeping EyeCore/EyeBezel/Rotors intact!) -> cuts drone draw calls by 5.1x (36 -> 7)!
    const sharedMatMap = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    assets.models.drone.scene.updateMatrixWorld(true);
    assets.models.drone.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.material) return;
      const orig = obj.material as THREE.MeshStandardMaterial;
      if (sharedMatMap.has(orig)) return;
      const mat = orig.clone();
      if (mat.name === 'DroneEyeRed') {
        mat.emissiveIntensity = 6.2;
      } else if (mat.name === 'DroneBeaconAmber') {
        mat.emissiveIntensity = 4.5;
      } else {
        mat.normalMap = assets.textures.metalPlate.normalMap;
        mat.normalScale = new THREE.Vector2(0.32, 0.32);
        mat.envMapIntensity = 1.35;
      }
      sharedMatMap.set(orig, mat);
    });

    // Build ONE optimized prototype group with merged rigid body meshes (preserving EyeCore/EyeBezel/Rotors separately)
    const protoGroup = new THREE.Group();
    const bodyBuckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const rootInv = assets.models.drone.scene.matrixWorld.clone().invert();
    const relMat4 = new THREE.Matrix4();

    assets.models.drone.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry || !obj.material) return;
      const shared = sharedMatMap.get(obj.material as THREE.MeshStandardMaterial) ?? (obj.material as THREE.Material);
      const keepSeparate =
        obj.name === 'EyeCore' ||
        obj.name === 'EyeBezel' ||
        obj.name === 'LeftRotor' ||
        obj.name === 'RightRotor';

      relMat4.multiplyMatrices(rootInv, obj.matrixWorld);
      if (keepSeparate) {
        const cloneMesh = new THREE.Mesh(obj.geometry, shared);
        cloneMesh.name = obj.name;
        cloneMesh.applyMatrix4(relMat4);
        cloneMesh.userData.isCritSpot = obj.name === 'EyeCore' || obj.name === 'EyeBezel';
        protoGroup.add(cloneMesh);
      } else {
        let g = obj.geometry.clone();
        if (g.index) g = g.toNonIndexed();
        // Keep consistent core PBR attributes so mergeGeometries succeeds cleanly across all sub-meshes
        for (const attrName of Object.keys(g.attributes)) {
          if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
            g.deleteAttribute(attrName);
          }
        }
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) {
          g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        }
        g.applyMatrix4(relMat4);
        let list = bodyBuckets.get(shared);
        if (!list) {
          list = [];
          bodyBuckets.set(shared, list);
        }
        list.push(g);
      }
    });

    for (const [mat, geos] of bodyBuckets.entries()) {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (merged) {
        merged.computeBoundingBox();
        merged.computeBoundingSphere();
        const m = new THREE.Mesh(merged, mat);
        m.name = `DroneChassis_${mat.name || 'part'}`;
        protoGroup.add(m);
      }
    }
    bodyBuckets.clear();

    // PRE-ALLOCATE ALL 7 DRONES AT STARTUP (ZERO runtime GLB cloning, ZERO scene.add/remove hitches!)
    for (let i = 0; i < this.maxActiveDrones; i++) {
      const root = new THREE.Group();
      const model = protoGroup.clone(true);
      model.rotation.y = Math.PI;
      model.scale.setScalar(1.12);

      const meshes: THREE.Mesh[] = [];
      model.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.userData.droneId = 0;
        obj.userData.isCritSpot = obj.name === 'EyeCore' || obj.name === 'EyeBezel';
        meshes.push(obj);
      });

      root.add(model);
      root.visible = false;
      this.scene.add(root);

      const laserMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.6, 0.14, 0.24),
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const laserBeam = new THREE.Mesh(this.laserGeo, laserMat);
      laserBeam.visible = false;
      this.scene.add(laserBeam);

      const unit: DroneUnit = {
        id: 0,
        label: 'TALON-01',
        root,
        model,
        leftRotor: model.getObjectByName('LeftRotor') ?? null,
        rightRotor: model.getObjectByName('RightRotor') ?? null,
        eyeMesh: model.getObjectByName('EyeCore') ?? null,
        laserBeam,
        hp: 100,
        maxHp: 100,
        position: new THREE.Vector3(0, 2.5, -4),
        velocity: new THREE.Vector3(),
        homePos: new THREE.Vector3(0, 2.5, -4),
        targetPos: new THREE.Vector3(0, 2.5, -4),
        repositionTimer: 2,
        hoverSeed: 0,
        hitFlash: 0,
        flinchRot: new THREE.Vector3(),
        fireCooldown: 2,
        lockTimer: 0,
        isCutsceneHero: false,
        dropProgress: 0,
        hatchStart: new THREE.Vector3(0, 7, -5),
        audioLoop: null,
      };

      this.pool.push({ inUse: false, unit, meshes });
    }
  }

  /** Adjusts active drone PointLight budget cleanly without adding/removing lights (ZERO shader recompile!) */
  setEyeLightBudget(count: number): void {
    const clamped = Math.max(0, Math.min(this.eyeLights.length, count));
    this.activeEyeLightCount = clamped;
    for (let i = clamped; i < this.eyeLights.length; i++) {
      this.eyeLights[i].intensity = 0;
    }
  }

  setCastShadows(enabled: boolean): void {
    for (let i = 0; i < this.pool.length; i++) {
      const meshes = this.pool[i].meshes;
      for (let j = 0; j < meshes.length; j++) {
        meshes[j].castShadow = enabled;
      }
    }
  }

  /** Reveals 1 pooled drone + its laser beam during startup VRAM/shader warmup */
  setWarmupVisible(active: boolean): void {
    const slot = this.pool[0];
    if (!slot) return;
    if (active) {
      slot.unit.root.position.set(0, 2.45, -3.8);
      slot.unit.root.lookAt(0, 1.68, 9.2);
      slot.unit.root.visible = true;
      slot.unit.laserBeam.position.set(0, 2.45, -3.5);
      slot.unit.laserBeam.lookAt(0, 1.68, 9.2);
      slot.unit.laserBeam.scale.set(1, 1, 6);
      (slot.unit.laserBeam.material as THREE.MeshBasicMaterial).opacity = 0.7;
      slot.unit.laserBeam.visible = true;
    } else {
      slot.unit.root.visible = false;
      slot.unit.laserBeam.visible = false;
      (slot.unit.laserBeam.material as THREE.MeshBasicMaterial).opacity = 0.0;
    }
  }

  clearAll(): void {
    for (let i = 0; i < this.pool.length; i++) {
      const slot = this.pool[i];
      if (slot.inUse) {
        this.releaseSlot(slot);
      }
    }
    this.drones.length = 0;
    this.spawnerActive = false;
    for (let i = 0; i < this.eyeLights.length; i++) {
      this.eyeLights[i].intensity = 0;
    }
  }

  private releaseSlot(slot: PooledDroneSlot): void {
    slot.inUse = false;
    const d = slot.unit;
    d.root.visible = false;
    d.laserBeam.visible = false;
    if (d.audioLoop) {
      try {
        d.audioLoop.source.stop();
      } catch {
        // ignore
      }
      d.audioLoop = null;
    }
  }

  private releaseDrone(d: DroneUnit): void {
    const slot = this.pool.find((s) => s.unit === d);
    if (slot) this.releaseSlot(slot);
  }

  startMission(keepExistingCutscene = false): void {
    if (!keepExistingCutscene) {
      this.clearAll();
    } else {
      for (let i = 0; i < this.drones.length; i++) {
        const d = this.drones[i];
        d.isCutsceneHero = false;
        d.dropProgress = 1.0;
        d.laserBeam.visible = false;
        d.fireCooldown = 1.3 + i * 0.65;
      }
    }
    this.wave = 1;
    this.killsInWave = 0;
    this.totalKills = 0;
    this.spawnerActive = true;
    this.spawnTimer = this.spawnInterval;

    const spreadSlots: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 2.55, -3.4),
      new THREE.Vector3(-4.6, 2.85, -4.8),
      new THREE.Vector3(4.8, 3.35, -3.2),
      new THREE.Vector3(-2.4, 3.65, -8.8),
      new THREE.Vector3(3.4, 2.45, -8.4),
      new THREE.Vector3(-6.2, 2.45, 0.2),
    ];

    let slotIdx = this.drones.length;
    while (this.drones.length < 6) {
      const home = spreadSlots[slotIdx % spreadSlots.length];
      const d = this.spawnDrone(false, slotIdx % this.hatches.length, home);
      if (!d) break;
      d.fireCooldown = 1.4 + (slotIdx % 6) * 0.55;
      slotIdx++;
    }
  }

  disableSpawner(): void {
    this.spawnerActive = false;
  }

  spawnCutsceneSwarm(): DroneUnit[] {
    this.clearAll();
    const res: DroneUnit[] = [];
    const lead = this.spawnDrone(true, 0, new THREE.Vector3(0.0, 2.45, -2.6));
    const flankL = this.spawnDrone(true, 1, new THREE.Vector3(-4.4, 3.05, -5.0));
    const flankR = this.spawnDrone(true, 2, new THREE.Vector3(4.5, 3.15, -4.6));
    for (const d of [lead, flankL, flankR]) {
      if (d) {
        d.dropProgress = 0;
        res.push(d);
      }
    }
    return res;
  }

  spawnDrone(isCutsceneHero = false, forcedHatchIdx?: number, forcedHome?: THREE.Vector3): DroneUnit | null {
    const slot = this.pool.find((s) => !s.inUse);
    if (!slot) return null;

    slot.inUse = true;
    const id = this.nextId++;
    const unit = slot.unit;
    unit.id = id;
    unit.label = `TALON-0${id % 10}`;
    for (let i = 0; i < slot.meshes.length; i++) {
      slot.meshes[i].userData.droneId = id;
    }

    const hatchIdx = forcedHatchIdx ?? Math.floor(Math.random() * this.hatches.length);
    const hatchRef = this.hatches[hatchIdx];
    if (hatchRef) unit.hatchStart.copy(hatchRef);
    else unit.hatchStart.set(0, 7.0, -5.0);

    if (forcedHome) {
      unit.homePos.copy(forcedHome);
    } else {
      unit.homePos.set(
        (Math.random() - 0.5) * 11.5,
        2.05 + Math.random() * 2.0,
        -2.5 - Math.random() * 8.5
      );
    }

    unit.hp = 100;
    unit.maxHp = 100;
    unit.position.copy(unit.hatchStart);
    unit.velocity.set(0, 0, 0);
    unit.targetPos.copy(unit.homePos);
    unit.repositionTimer = 1.5 + Math.random() * 2.5;
    unit.hoverSeed = Math.random() * Math.PI * 2;
    unit.hitFlash = 0;
    unit.flinchRot.set(0, 0, 0);
    unit.fireCooldown = 2.4 + Math.random() * 2.2;
    unit.lockTimer = 0;
    unit.isCutsceneHero = isCutsceneHero;
    unit.dropProgress = 0;

    unit.root.position.copy(unit.hatchStart);
    unit.model.rotation.set(0, Math.PI, 0);
    unit.root.visible = true;
    unit.laserBeam.visible = false;
    (unit.laserBeam.material as THREE.MeshBasicMaterial).opacity = 0;

    unit.audioLoop = this.audio.createDroneLoop();

    this.drones.push(unit);
    return unit;
  }

  /** Fast bounding-sphere broadphase culling so bullet raycast ONLY tests drones near the line of fire! */
  getShootableObjectsNearRay(ray: THREE.Ray): THREE.Object3D[] {
    this.tmpShootList.length = 0;
    const radiusSq = 0.95 * 0.95;
    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i];
      if (ray.distanceSqToPoint(d.position) <= radiusSq) {
        this.tmpShootList.push(d.root);
      }
    }
    return this.tmpShootList;
  }

  applyBulletHit(
    hitObject: THREE.Object3D,
    hitPoint: THREE.Vector3,
    hitNormal: THREE.Vector3,
    listenerPos: THREE.Vector3,
    listenerRight: THREE.Vector3,
    damageProfile = { body: 28, crit: 52 }
  ): HitResult | null {
    let cur: THREE.Object3D | null = hitObject;
    let droneId: number | undefined;
    let crit = false;
    while (cur) {
      if (cur.userData?.droneId !== undefined) {
        droneId = cur.userData.droneId as number;
        if (cur.userData.isCritSpot) crit = true;
        break;
      }
      cur = cur.parent;
    }
    if (droneId === undefined) return null;

    const idx = this.drones.findIndex((d) => d.id === droneId);
    if (idx === -1) return null;
    const drone = this.drones[idx];

    const damage = crit ? damageProfile.crit : damageProfile.body;
    drone.hp = Math.max(0, drone.hp - damage);
    drone.hitFlash = 1.0;

    this.tmpPush.subVectors(drone.position, listenerPos).normalize();
    drone.velocity.addScaledVector(this.tmpPush, crit ? 3.5 : 2.2);
    drone.flinchRot.set(
      (Math.random() - 0.5) * 0.45,
      (Math.random() - 0.5) * 0.55,
      (Math.random() - 0.5) * 0.55
    );

    this.vfx.spawnImpact(hitPoint, hitNormal, true);

    const killed = drone.hp <= 0;
    if (killed) {
      this.vfx.spawnDroneExplosion(drone.position);
      this.audio.playSpatial('drone_explode', drone.position, listenerPos, listenerRight, 0.96, 0.92 + Math.random() * 0.14);
      this.releaseDrone(drone);
      this.drones.splice(idx, 1);
      this.killsInWave++;
      this.totalKills++;
    }

    return { drone, crit, killed, damage, point: hitPoint, normal: hitNormal };
  }

  aimDroneLaser(drone: DroneUnit, targetPoint: THREE.Vector3, opacity: number): void {
    if (drone.eyeMesh) {
      drone.eyeMesh.getWorldPosition(this.tmpEye);
    } else {
      this.tmpEye.set(0, -0.02, 0.36).applyMatrix4(drone.root.matrixWorld);
    }
    const dist = this.tmpEye.distanceTo(targetPoint);
    drone.laserBeam.visible = opacity > 0.01;
    drone.laserBeam.position.copy(this.tmpEye);
    drone.laserBeam.lookAt(targetPoint);
    drone.laserBeam.scale.set(1, 1, Math.max(0.2, dist));
    (drone.laserBeam.material as THREE.MeshBasicMaterial).opacity = opacity;
  }

  /**
   * Ultra-fast analytical Ray-vs-Box3 line-of-sight test (<0.01ms for all 7 drones combined,
   * replacing 7 recursive triangle-level raycasts against high-poly photoscanned props every frame!).
   */
  private hasLineOfSight(drone: DroneUnit, playerPos: THREE.Vector3, losBoxes: THREE.Box3[]): boolean {
    if (drone.eyeMesh) {
      drone.eyeMesh.getWorldPosition(this.tmpEye);
    } else {
      this.tmpEye.copy(drone.position);
    }
    // Check LOS to player's upper chest/head (drops cleanly below 1.18m cover when crouching to 0.92m!)
    this.tmpTarget.set(playerPos.x, playerPos.y - 0.08, playerPos.z);
    this.tmpDir.subVectors(this.tmpTarget, this.tmpEye);
    const dist = this.tmpDir.length();
    if (dist < 0.5) return true;
    this.tmpDir.divideScalar(dist);

    this.losRay.origin.copy(this.tmpEye);
    this.losRay.direction.copy(this.tmpDir);

    const minDistSq = 0.25 * 0.25;
    const maxDistSq = (dist - 0.15) * (dist - 0.15);

    for (let i = 0; i < losBoxes.length; i++) {
      const hit = this.losRay.intersectBox(losBoxes[i], this.tmpHitPt);
      if (hit) {
        const dSq = this.tmpEye.distanceToSquared(hit);
        if (dSq >= minDistSq && dSq <= maxDistSq) {
          return false;
        }
      }
    }
    return true;
  }

  update(
    dt: number,
    time: number,
    playerPos: THREE.Vector3,
    playerRight: THREE.Vector3,
    losBoxes: THREE.Box3[],
    combatActive: boolean,
    onPlayerDamaged: (amount: number) => void,
    onAllDronesCleared: () => void
  ): void {
    let anyDroneSeesPlayer = false;
    if (combatActive) {
      if (this.spawnerActive) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          this.spawnTimer = this.spawnInterval;
          if (this.drones.length < this.maxActiveDrones) {
            const spawned = this.spawnDrone(false);
            if (spawned) {
              this.tmpDir.set(0, -1, 0);
              this.vfx.spawnImpact(spawned.hatchStart, this.tmpDir, true);
              this.audio.playSpatial('drone_lockon', spawned.hatchStart, playerPos, playerRight, 0.45, 0.85);
            }
          }
        }
      } else if (this.drones.length === 0) {
        onAllDronesCleared();
      }
    }

    // Update active drone crimson eye lights (strictly within active quality budget!)
    for (let i = 0; i < this.activeEyeLightCount; i++) {
      const l = this.eyeLights[i];
      const d = this.drones[i];
      if (!d) {
        l.intensity = 0;
      } else {
        l.position.set(d.position.x, d.position.y, d.position.z + 0.45);
        l.intensity = 4.8 + d.hitFlash * 10;
      }
    }

    const drag = Math.pow(0.18, dt);
    const flinchAlpha = 1 - Math.exp(-12 * dt);

    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i];
      if (d.leftRotor) d.leftRotor.rotation.y += dt * 36;
      if (d.rightRotor) d.rightRotor.rotation.y -= dt * 36;

      if (d.audioLoop) {
        this.tmpDelta.subVectors(d.position, playerPos);
        const dist = Math.max(1.5, this.tmpDelta.length());
        const vol = Math.min(0.26, 1.3 / (dist * 0.65 + 1.5));
        const pan = THREE.MathUtils.clamp(this.tmpDelta.divideScalar(dist).dot(playerRight), -0.85, 0.85);
        d.audioLoop.gain.gain.value = vol;
        d.audioLoop.panner.pan.value = pan;
      }

      if (d.isCutsceneHero) {
        d.root.position.copy(d.position);
        continue;
      }

      if (d.dropProgress < 1) {
        d.dropProgress = Math.min(1, d.dropProgress + dt * 1.05);
        const ease = 1 - Math.pow(1 - d.dropProgress, 3);
        d.position.lerpVectors(d.hatchStart, d.homePos, ease);
        d.root.position.copy(d.position);
        d.root.lookAt(playerPos.x, playerPos.y - 0.15, playerPos.z);
        continue;
      }

      d.repositionTimer -= dt;
      if (d.repositionTimer <= 0) {
        d.repositionTimer = 2.1 + Math.random() * 2.2;
        d.targetPos.set(
          THREE.MathUtils.clamp((Math.random() - 0.5) * 13.5, -7.2, 7.2),
          1.95 + Math.random() * 2.3,
          THREE.MathUtils.clamp(-1.8 - Math.random() * 9.5, -11.6, -1.5)
        );
      }

      const hoverY = Math.sin(time * 2.8 + d.hoverSeed) * 0.22;
      this.tmpDesired.set(d.targetPos.x, d.targetPos.y + hoverY, d.targetPos.z);
      this.tmpDesired.sub(d.position);
      d.velocity.addScaledVector(this.tmpDesired, dt * 3.6);
      d.velocity.multiplyScalar(drag);
      d.position.addScaledVector(d.velocity, dt);

      d.position.x = THREE.MathUtils.clamp(d.position.x, -7.8, 7.8);
      d.position.y = THREE.MathUtils.clamp(d.position.y, 1.45, 6.2);
      d.position.z = THREE.MathUtils.clamp(d.position.z, -12.4, 2.5);

      d.root.position.copy(d.position);
      d.root.lookAt(playerPos.x, playerPos.y - 0.12, playerPos.z);

      d.flinchRot.lerp(ZERO_VEC, flinchAlpha);
      const bankRoll = THREE.MathUtils.clamp(-d.velocity.x * 0.08, -0.35, 0.35);
      d.model.rotation.z = bankRoll + d.flinchRot.z;
      d.model.rotation.x = THREE.MathUtils.clamp(d.velocity.z * 0.04, -0.2, 0.2) + d.flinchRot.x;

      d.hitFlash = Math.max(0, d.hitFlash - dt * 6);

      if (combatActive) {
        const hasLOS = this.hasLineOfSight(d, playerPos, losBoxes);
        if (hasLOS) anyDroneSeesPlayer = true;

        if (!hasLOS) {
          d.lockTimer = 0;
          d.laserBeam.visible = false;
          d.fireCooldown = Math.max(d.fireCooldown, 0.85);
          d.repositionTimer = Math.min(d.repositionTimer, 0.45);
        } else {
          d.fireCooldown -= dt;
          if (d.fireCooldown <= 0.72 && d.lockTimer === 0) {
            d.lockTimer = 0.72;
            this.audio.playSpatial('drone_lockon', d.position, playerPos, playerRight, 0.55);
          }
          if (d.lockTimer > 0) {
            d.lockTimer = Math.max(0, d.lockTimer - dt);
            this.tmpAimPt.set(playerPos.x, playerPos.y - 0.16, playerPos.z);
            const pulse = 0.55 + 0.45 * Math.sin(time * 42);
            this.aimDroneLaser(d, this.tmpAimPt, pulse * 0.85);

            if (d.fireCooldown <= 0) {
              d.fireCooldown = 2.4 + Math.random() * 1.8;
              d.lockTimer = 0;
              d.laserBeam.visible = false;

              if (d.eyeMesh) d.eyeMesh.getWorldPosition(this.tmpEye);
              else this.tmpEye.set(0, -0.02, 0.45).applyMatrix4(d.root.matrixWorld);

              this.tmpShotTarget.set(
                playerPos.x + (Math.random() - 0.5) * 0.72,
                playerPos.y - 0.14 + (Math.random() - 0.5) * 0.36,
                playerPos.z + (Math.random() - 0.5) * 0.36
              );
              this.vfx.spawnTracer(this.tmpEye, this.tmpShotTarget, true);
              this.audio.playSpatial('drone_fire', d.position, playerPos, playerRight, 0.76);

              if (Math.random() < 0.64) {
                onPlayerDamaged(14);
              }
            }
          } else {
            d.laserBeam.visible = false;
          }
        }
      }
    }

    this.playerInCover = combatActive && this.drones.length > 0 && !anyDroneSeesPlayer;
  }
}
