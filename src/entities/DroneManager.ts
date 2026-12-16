import * as THREE from 'three';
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

export interface HitResult {
  drone: DroneUnit;
  crit: boolean;
  killed: boolean;
  damage: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

export class DroneManager {
  readonly drones: DroneUnit[] = [];
  private readonly scene: THREE.Scene;
  private readonly assets: LoadedAssets;
  private readonly audio: AudioManager;
  private readonly vfx: CombatVFX;
  private readonly hatches: THREE.Vector3[];

  // FIXED POOL OF 8 DRONE EYE LIGHTS (ZERO runtime PointLight add/remove -> ZERO shader compilation freezes!)
  private readonly pooledEyeLights: THREE.PointLight[] = [];

  private nextId = 1;
  wave = 1;
  killsInWave = 0;
  waveTargetKills = 6;
  totalKills = 0;

  spawnerActive = true;
  readonly maxActiveDrones = 7;
  private readonly spawnInterval = 10.0; // 1 new drone every 10s up to max 7 active!
  private spawnTimer = 10.0;

  private readonly laserGeo: THREE.CylinderGeometry;
  private readonly losRay = new THREE.Raycaster();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  playerInCover = false;

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    audio: AudioManager,
    vfx: CombatVFX,
    hatches: THREE.Vector3[]
  ) {
    this.scene = scene;
    this.assets = assets;
    this.audio = audio;
    this.vfx = vfx;
    this.hatches = hatches;

    // Pre-allocate 6 fixed drone crimson eye lights permanently in the scene (supports 6-8 drones cleanly with zero freezes!)
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xff1e3c, 0, 6.2, 1.8);
      scene.add(l);
      this.pooledEyeLights.push(l);
    }

    this.laserGeo = new THREE.CylinderGeometry(0.0045, 0.011, 1.0, 10, 1, true);
    this.laserGeo.rotateX(Math.PI / 2);
    this.laserGeo.translate(0, 0, 0.5);
  }

  clearAll(): void {
    for (const d of this.drones) {
      this.disposeDrone(d);
    }
    this.drones.length = 0;
    this.spawnerActive = false;
    for (const l of this.pooledEyeLights) l.intensity = 0;
  }

  private disposeDrone(d: DroneUnit): void {
    this.scene.remove(d.root);
    this.scene.remove(d.laserBeam);
    if (d.audioLoop) {
      try {
        d.audioLoop.source.stop();
      } catch {
        // ignore
      }
    }
  }

  /**
   * Starts the high-intensity 6-drone Black Ops 4 tactical breach mission:
   *  - 6 drones active immediately across flanking lanes
   *  - +1 reinforcement drone drops every 10s (cap: 7 active) until player purges the Catwalk Relay!
   */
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

    // Initial tactical spread across left, center, right-catwalk, and far North positions!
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
      d.fireCooldown = 1.4 + (slotIdx % 6) * 0.55;
      slotIdx++;
    }
  }

  disableSpawner(): void {
    this.spawnerActive = false;
  }

  /** Spawns 3 aggressive ambush drones for the 5-second Trailer Hook Cutscene! */
  spawnCutsceneSwarm(): DroneUnit[] {
    this.clearAll();
    const lead = this.spawnDrone(true, 0, new THREE.Vector3(0.0, 2.45, -2.6));
    const flankL = this.spawnDrone(true, 1, new THREE.Vector3(-4.4, 3.05, -5.0));
    const flankR = this.spawnDrone(true, 2, new THREE.Vector3(4.5, 3.15, -4.6));
    lead.dropProgress = 0;
    flankL.dropProgress = 0;
    flankR.dropProgress = 0;
    return [lead, flankL, flankR];
  }

  spawnDrone(isCutsceneHero = false, forcedHatchIdx?: number, forcedHome?: THREE.Vector3): DroneUnit {
    const id = this.nextId++;
    const root = new THREE.Group();
    const model = this.assets.models.drone.scene.clone(true);

    model.rotation.y = Math.PI;
    model.scale.setScalar(1.12);

    model.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mat = (obj.material as THREE.MeshStandardMaterial).clone();
      obj.material = mat;
      if (mat.name === 'DroneEyeRed') {
        mat.emissiveIntensity = 6.2;
      } else if (mat.name === 'DroneBeaconAmber') {
        mat.emissiveIntensity = 4.5;
      } else {
        // Subtle brushed gunmetal micro-detail on the Sketchfab stealth drone shell
        mat.normalMap = this.assets.textures.metalPlate.normalMap;
        mat.normalScale = new THREE.Vector2(0.32, 0.32);
        mat.envMapIntensity = 1.35;
      }
      obj.userData.droneId = id;
      obj.userData.isCritSpot = obj.name === 'EyeCore' || obj.name === 'EyeBezel';
    });

    root.add(model);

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

    const hatchIdx = forcedHatchIdx ?? Math.floor(Math.random() * this.hatches.length);
    const hatchStart = (this.hatches[hatchIdx] ?? new THREE.Vector3(0, 7.0, -5.0)).clone();

    const homePos =
      forcedHome?.clone() ??
      new THREE.Vector3(
        (Math.random() - 0.5) * 11.5,
        2.05 + Math.random() * 2.0,
        -2.5 - Math.random() * 8.5
      );

    root.position.copy(hatchStart);
    this.scene.add(root);

    const audioLoop = this.audio.createDroneLoop();

    const unit: DroneUnit = {
      id,
      label: `TALON-0${id % 10}`,
      root,
      model,
      leftRotor: model.getObjectByName('LeftRotor') ?? null,
      rightRotor: model.getObjectByName('RightRotor') ?? null,
      eyeMesh: model.getObjectByName('EyeCore') ?? null,
      laserBeam,
      hp: 100,
      maxHp: 100,
      position: hatchStart.clone(),
      velocity: new THREE.Vector3(),
      homePos,
      targetPos: homePos.clone(),
      repositionTimer: 1.5 + Math.random() * 2.5,
      hoverSeed: Math.random() * Math.PI * 2,
      hitFlash: 0,
      flinchRot: new THREE.Vector3(),
      fireCooldown: 2.4 + Math.random() * 2.2,
      lockTimer: 0,
      isCutsceneHero,
      dropProgress: 0,
      hatchStart,
      audioLoop,
    };

    this.drones.push(unit);
    return unit;
  }

  getShootableObjects(): THREE.Object3D[] {
    return this.drones.map((d) => d.root);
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

    const pushDir = drone.position.clone().sub(listenerPos).normalize();
    drone.velocity.addScaledVector(pushDir, crit ? 3.5 : 2.2);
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
      this.disposeDrone(drone);
      this.drones.splice(idx, 1);
      this.killsInWave++;
      this.totalKills++;
    }

    return { drone, crit, killed, damage, point: hitPoint, normal: hitNormal };
  }

  aimDroneLaser(drone: DroneUnit, targetPoint: THREE.Vector3, opacity: number): void {
    const eyeWorld = new THREE.Vector3();
    if (drone.eyeMesh) {
      drone.eyeMesh.getWorldPosition(eyeWorld);
    } else {
      eyeWorld.set(0, -0.02, 0.36).applyMatrix4(drone.root.matrixWorld);
    }
    const dist = eyeWorld.distanceTo(targetPoint);
    drone.laserBeam.visible = opacity > 0.01;
    drone.laserBeam.position.copy(eyeWorld);
    drone.laserBeam.lookAt(targetPoint);
    drone.laserBeam.scale.set(1, 1, Math.max(0.2, dist));
    (drone.laserBeam.material as THREE.MeshBasicMaterial).opacity = opacity;
  }

  private hasLineOfSight(drone: DroneUnit, playerPos: THREE.Vector3, losMeshes: THREE.Object3D[]): boolean {
    if (drone.eyeMesh) {
      drone.eyeMesh.getWorldPosition(this.tmpEye);
    } else {
      this.tmpEye.copy(drone.position);
    }
    // Check LOS to player's upper chest/head (drops cleanly below 1.18m cover when player crouches to 0.96m!)
    this.tmpTarget.set(playerPos.x, playerPos.y - 0.08, playerPos.z);
    this.tmpDir.subVectors(this.tmpTarget, this.tmpEye);
    const dist = this.tmpDir.length();
    if (dist < 0.5) return true;
    this.tmpDir.divideScalar(dist);

    this.losRay.set(this.tmpEye, this.tmpDir);
    this.losRay.near = 0.25;
    this.losRay.far = dist - 0.15;
    const hits = this.losRay.intersectObjects(losMeshes, true);
    return hits.length === 0;
  }

  update(
    dt: number,
    time: number,
    playerPos: THREE.Vector3,
    playerRight: THREE.Vector3,
    losMeshes: THREE.Object3D[],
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
            this.vfx.spawnImpact(spawned.hatchStart, new THREE.Vector3(0, -1, 0), true);
            this.audio.playSpatial('drone_lockon', spawned.hatchStart, playerPos, playerRight, 0.45, 0.85);
          }
        }
      } else if (this.drones.length === 0) {
        onAllDronesCleared();
      }
    }

    // Update fixed pool of 4 eye lights cleanly
    for (let i = 0; i < this.pooledEyeLights.length; i++) {
      const l = this.pooledEyeLights[i];
      const d = this.drones[i];
      if (!d) {
        l.intensity = 0;
      } else {
        l.position.copy(d.position).add(new THREE.Vector3(0, 0, 0.45));
        l.intensity = 4.8 + d.hitFlash * 10;
      }
    }

    for (const d of this.drones) {
      if (d.leftRotor) d.leftRotor.rotation.y += dt * 36;
      if (d.rightRotor) d.rightRotor.rotation.y -= dt * 36;

      if (d.audioLoop) {
        const delta = d.position.clone().sub(playerPos);
        const dist = Math.max(1.5, delta.length());
        const vol = Math.min(0.26, 1.3 / (dist * 0.65 + 1.5));
        const pan = THREE.MathUtils.clamp(delta.normalize().dot(playerRight), -0.85, 0.85);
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
      const desired = d.targetPos.clone();
      desired.y += hoverY;

      const toTarget = desired.sub(d.position);
      d.velocity.addScaledVector(toTarget, dt * 3.6);
      d.velocity.multiplyScalar(Math.pow(0.18, dt));
      d.position.addScaledVector(d.velocity, dt);

      d.position.x = THREE.MathUtils.clamp(d.position.x, -7.8, 7.8);
      d.position.y = THREE.MathUtils.clamp(d.position.y, 1.45, 6.2);
      d.position.z = THREE.MathUtils.clamp(d.position.z, -12.4, 2.5);

      d.root.position.copy(d.position);
      d.root.lookAt(playerPos.x, playerPos.y - 0.12, playerPos.z);

      d.flinchRot.lerp(new THREE.Vector3(0, 0, 0), Math.min(1, dt * 12));
      const bankRoll = THREE.MathUtils.clamp(-d.velocity.x * 0.08, -0.35, 0.35);
      d.model.rotation.z = bankRoll + d.flinchRot.z;
      d.model.rotation.x = THREE.MathUtils.clamp(d.velocity.z * 0.04, -0.2, 0.2) + d.flinchRot.x;

      d.hitFlash = Math.max(0, d.hitFlash - dt * 6);

      if (combatActive) {
        const hasLOS = this.hasLineOfSight(d, playerPos, losMeshes);
        if (hasLOS) anyDroneSeesPlayer = true;

        if (!hasLOS) {
          // Player is safely behind cover (pillar, barrier crouch, or ammo alcove) -> BREAK LOCK & FLANK!
          d.lockTimer = 0;
          d.laserBeam.visible = false;
          d.fireCooldown = Math.max(d.fireCooldown, 0.85);
          // Actively reposition to try to flank the player's cover!
          d.repositionTimer = Math.min(d.repositionTimer, 0.45);
        } else {
          d.fireCooldown -= dt;
          if (d.fireCooldown <= 0.72 && d.lockTimer === 0) {
            d.lockTimer = 0.72;
            this.audio.playSpatial('drone_lockon', d.position, playerPos, playerRight, 0.55);
          }
          if (d.lockTimer > 0) {
            d.lockTimer = Math.max(0, d.lockTimer - dt);
            const aimPt = playerPos.clone();
            aimPt.y -= 0.16;
            const pulse = 0.55 + 0.45 * Math.sin(time * 42);
            this.aimDroneLaser(d, aimPt, pulse * 0.85);

            if (d.fireCooldown <= 0) {
              d.fireCooldown = 2.4 + Math.random() * 1.8;
              d.lockTimer = 0;
              d.laserBeam.visible = false;

              const eyeWorld = new THREE.Vector3();
              if (d.eyeMesh) d.eyeMesh.getWorldPosition(eyeWorld);
              else eyeWorld.set(0, -0.02, 0.45).applyMatrix4(d.root.matrixWorld);

              const shotTarget = playerPos.clone().add(
                new THREE.Vector3((Math.random() - 0.5) * 0.72, -0.14 + (Math.random() - 0.5) * 0.36, (Math.random() - 0.5) * 0.36)
              );
              this.vfx.spawnTracer(eyeWorld, shotTarget, true);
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
