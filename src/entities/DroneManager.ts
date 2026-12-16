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
  eyeLight: THREE.PointLight;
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
  lockTimer: number; // > 0 means telegraphing crimson lock laser before burst!
  isCutsceneHero: boolean;
  dropProgress: number; // 0..1 descending from ceiling hatch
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

  private nextId = 1;
  wave = 1;
  killsInWave = 0;
  waveTargetKills = 6;
  totalKills = 0;

  private waveSpawnQueue = 0;
  private spawnTimer = 0;
  private waveBreakTimer = 0;

  // Reusable laser beam geometry (unit length along +Z so scaling Z stretches from eye to target!)
  private readonly laserGeo: THREE.CylinderGeometry;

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

    this.laserGeo = new THREE.CylinderGeometry(0.0045, 0.011, 1.0, 10, 1, true);
    this.laserGeo.rotateX(Math.PI / 2);
    this.laserGeo.translate(0, 0, 0.5); // stretches from z=0 to z=+1
  }

  clearAll(): void {
    for (const d of this.drones) {
      this.disposeDrone(d);
    }
    this.drones.length = 0;
    this.waveSpawnQueue = 0;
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

  startWave(waveNum: number, keepExistingHero = false): void {
    if (!keepExistingHero) {
      this.clearAll();
    } else {
      for (const d of this.drones) {
        d.isCutsceneHero = false;
        d.fireCooldown = 2.0;
      }
    }
    this.wave = waveNum;
    this.killsInWave = 0;
    this.waveTargetKills = 4 + waveNum * 2; // Wave 1: 6 drones, Wave 2: 8 drones, etc.
    const alreadyAlive = this.drones.length;
    this.waveSpawnQueue = Math.max(0, this.waveTargetKills - alreadyAlive);
    this.spawnTimer = 0.6;
    this.waveBreakTimer = 0;

    // Immediately ensure at least 3 active targets in the bay!
    while (this.drones.length < 3 && this.waveSpawnQueue > 0) {
      this.spawnDrone(false);
      this.waveSpawnQueue--;
    }
  }

  /**
   * Spawns the dramatic Hero TALON-X drone for the 5-second trailer hook cutscene!
   */
  spawnCutsceneHeroDrone(): DroneUnit {
    this.clearAll();
    const drone = this.spawnDrone(true, 0, new THREE.Vector3(0, 2.55, -3.6));
    drone.dropProgress = 0;
    return drone;
  }

  spawnDrone(isCutsceneHero = false, forcedHatchIdx?: number, forcedHome?: THREE.Vector3): DroneUnit {
    const id = this.nextId++;
    const root = new THREE.Group();
    const model = this.assets.models.drone.scene.clone(true);

    // Blender +Y forward -> glTF -Z forward. Rotate Y by PI so Three.js lookAt(+Z) faces the eye forward!
    model.rotation.y = Math.PI;
    model.scale.setScalar(1.12);

    // Upgrade PBR materials & tag meshes with droneId for instant raycast hit detection
    model.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mat = (obj.material as THREE.MeshStandardMaterial).clone();
      obj.material = mat;
      if (mat.name === 'DroneArmor' || mat.name === 'DroneMetal') {
        mat.normalMap = this.assets.textures.metalPlate.normalMap;
        mat.roughnessMap = this.assets.textures.metalPlate.roughnessMap;
        mat.normalScale = new THREE.Vector2(0.55, 0.55);
        mat.envMapIntensity = 1.45;
      } else if (mat.name === 'DroneCarbon') {
        mat.map = this.assets.textures.carbonWeave;
        mat.roughness = 0.34;
      } else if (mat.name === 'DroneEyeRed') {
        mat.emissiveIntensity = 5.5;
      } else if (mat.name === 'DroneThruster') {
        mat.emissiveIntensity = 4.2;
      }
      obj.userData.droneId = id;
      obj.userData.isCritSpot = obj.name === 'EyeCore' || obj.name === 'EyeBezel';
    });

    root.add(model);

    // Crimson optical eye glow light
    const eyeLight = new THREE.PointLight(0xff1e3c, 5.5, 6.5, 1.8);
    eyeLight.position.set(0, 0, 0.48);
    root.add(eyeLight);

    // Volumetric crimson targeting laser beam (world space!)
    const laserMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.6, 0.14, 0.28), // HDR crimson bloom!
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
        2.1 + Math.random() * 2.1,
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
      eyeLight,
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
    listenerRight: THREE.Vector3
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

    const damage = crit ? 52 : 26;
    drone.hp = Math.max(0, drone.hp - damage);
    drone.hitFlash = 1.0;

    // Physical knockback & rotational flinch!
    const pushDir = drone.position.clone().sub(listenerPos).normalize();
    drone.velocity.addScaledVector(pushDir, crit ? 3.4 : 2.1);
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

  /**
   * Positions a drone's volumetric crimson targeting laser from its eye toward an arbitrary world target.
   */
  aimDroneLaser(drone: DroneUnit, targetPoint: THREE.Vector3, opacity: number): void {
    const eyeWorld = new THREE.Vector3(0, -0.02, 0.42).applyMatrix4(drone.root.matrixWorld);
    const dist = eyeWorld.distanceTo(targetPoint);
    drone.laserBeam.visible = opacity > 0.01;
    drone.laserBeam.position.copy(eyeWorld);
    drone.laserBeam.lookAt(targetPoint);
    drone.laserBeam.scale.set(1, 1, Math.max(0.2, dist));
    (drone.laserBeam.material as THREE.MeshBasicMaterial).opacity = opacity;
  }

  update(
    dt: number,
    time: number,
    playerPos: THREE.Vector3,
    playerRight: THREE.Vector3,
    combatActive: boolean,
    onPlayerDamaged: (amount: number) => void,
    onWaveCleared: (nextWave: number) => void
  ): void {
    // Manage wave spawning
    if (combatActive) {
      if (this.waveSpawnQueue > 0 && this.drones.length < 4) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          this.spawnDrone(false);
          this.waveSpawnQueue--;
          this.spawnTimer = 1.6;
        }
      } else if (this.waveSpawnQueue === 0 && this.drones.length === 0) {
        this.waveBreakTimer += dt;
        if (this.waveBreakTimer >= 2.2) {
          const nextW = this.wave + 1;
          this.startWave(nextW, false);
          onWaveCleared(nextW);
        }
      }
    }

    for (const d of this.drones) {
      // Spin dual ducted turbine rotors rapidly!
      if (d.leftRotor) d.leftRotor.rotation.y += dt * 36;
      if (d.rightRotor) d.rightRotor.rotation.y -= dt * 36;

      // Update spatialized turbine audio loop
      if (d.audioLoop) {
        const delta = d.position.clone().sub(playerPos);
        const dist = Math.max(1.5, delta.length());
        const vol = Math.min(0.28, 1.35 / (dist * 0.65 + 1.5));
        const pan = THREE.MathUtils.clamp(delta.normalize().dot(playerRight), -0.85, 0.85);
        d.audioLoop.gain.gain.value = vol;
        d.audioLoop.panner.pan.value = pan;
      }

      if (d.isCutsceneHero) {
        // Cutscene director controls hero drone drop & crimson laser sweep directly!
        d.root.position.copy(d.position);
        continue;
      }

      // 1. Ceiling hatch drop-in animation (first 1.1s of life)
      if (d.dropProgress < 1) {
        d.dropProgress = Math.min(1, d.dropProgress + dt * 1.05);
        const ease = 1 - Math.pow(1 - d.dropProgress, 3);
        d.position.lerpVectors(d.hatchStart, d.homePos, ease);
        d.root.position.copy(d.position);
        d.root.lookAt(playerPos.x, playerPos.y - 0.15, playerPos.z);
        continue;
      }

      // 2. Tactical combat strafing & hovering
      d.repositionTimer -= dt;
      if (d.repositionTimer <= 0) {
        d.repositionTimer = 2.1 + Math.random() * 2.2;
        d.targetPos.set(
          THREE.MathUtils.clamp((Math.random() - 0.5) * 13.5, -7.2, 7.2),
          1.95 + Math.random() * 2.5,
          THREE.MathUtils.clamp(-1.8 - Math.random() * 9.5, -11.6, -1.5)
        );
      }

      const hoverY = Math.sin(time * 2.8 + d.hoverSeed) * 0.24;
      const desired = d.targetPos.clone();
      desired.y += hoverY;

      const toTarget = desired.sub(d.position);
      d.velocity.addScaledVector(toTarget, dt * 3.6);
      d.velocity.multiplyScalar(Math.pow(0.18, dt)); // Smooth aerodynamic drag
      d.position.addScaledVector(d.velocity, dt);

      // Keep inside room bounds cleanly
      d.position.x = THREE.MathUtils.clamp(d.position.x, -7.8, 7.8);
      d.position.y = THREE.MathUtils.clamp(d.position.y, 1.45, 6.2);
      d.position.z = THREE.MathUtils.clamp(d.position.z, -12.4, 2.5);

      d.root.position.copy(d.position);
      d.root.lookAt(playerPos.x, playerPos.y - 0.12, playerPos.z);

      // Bank naturally into lateral velocity + apply bullet impact flinch!
      d.flinchRot.lerp(new THREE.Vector3(0, 0, 0), Math.min(1, dt * 12));
      const bankRoll = THREE.MathUtils.clamp(-d.velocity.x * 0.08, -0.35, 0.35);
      d.model.rotation.z = bankRoll + d.flinchRot.z;
      d.model.rotation.x = THREE.MathUtils.clamp(d.velocity.z * 0.04, -0.2, 0.2) + d.flinchRot.x;

      // Hit flash recovery on crimson eye light
      d.hitFlash = Math.max(0, d.hitFlash - dt * 6);
      d.eyeLight.intensity = 5.5 + d.hitFlash * 10;

      // 3. Telegraph crimson laser lock-on & fire kinetic burst at player!
      if (combatActive) {
        d.fireCooldown -= dt;
        if (d.fireCooldown <= 0.72 && d.lockTimer === 0) {
          d.lockTimer = 0.72;
          this.audio.playSpatial('drone_lockon', d.position, playerPos, playerRight, 0.55);
        }
        if (d.lockTimer > 0) {
          d.lockTimer = Math.max(0, d.lockTimer - dt);
          const aimPt = playerPos.clone();
          aimPt.y -= 0.18;
          const pulse = 0.55 + 0.45 * Math.sin(time * 42);
          this.aimDroneLaser(d, aimPt, pulse * 0.85);

          if (d.fireCooldown <= 0) {
            d.fireCooldown = 3.2 + Math.random() * 2.4;
            d.lockTimer = 0;
            d.laserBeam.visible = false;

            const eyeWorld = new THREE.Vector3(0, -0.02, 0.45).applyMatrix4(d.root.matrixWorld);
            const shotTarget = playerPos.clone().add(
              new THREE.Vector3((Math.random() - 0.5) * 0.9, -0.2 + (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.5)
            );
            this.vfx.spawnTracer(eyeWorld, shotTarget, 0xff3050);
            this.audio.playSpatial('drone_fire', d.position, playerPos, playerRight, 0.72);

            // Fair hit chance if player isn't actively strafing fast
            if (Math.random() < 0.58) {
              onPlayerDamaged(12);
            }
          }
        } else {
          d.laserBeam.visible = false;
        }
      }
    }
  }
}
