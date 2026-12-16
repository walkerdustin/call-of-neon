import * as THREE from 'three';
import type { AudioManager } from '../engine/AudioManager';
import type { PostFXPipeline } from '../engine/PostFX';
import type { KillhouseData } from '../world/KillhouseLevel';
import type { WeaponSystem } from '../weapon/WeaponSystem';
import type { DroneManager, DroneUnit } from '../entities/DroneManager';
import type { PlayerController } from '../player/PlayerController';

export class TrailerCutscene {
  active = false;
  private elapsed = 0;
  private readonly duration = 5.0;

  private heroDrone: DroneUnit | null = null;
  private firedFlags = new Set<string>();

  private readonly visorEl = document.getElementById('visor-boot-overlay')!;
  private readonly captionEl = document.getElementById('cutscene-caption')!;
  private readonly captionTextEl = document.getElementById('cutscene-caption-text')!;

  private readonly audio: AudioManager;
  private readonly level: KillhouseData;
  private readonly weapon: WeaponSystem;
  private readonly drones: DroneManager;
  private readonly player: PlayerController;
  private readonly postfx: PostFXPipeline;
  private readonly onComplete: () => void;

  constructor(
    audio: AudioManager,
    level: KillhouseData,
    weapon: WeaponSystem,
    drones: DroneManager,
    player: PlayerController,
    postfx: PostFXPipeline,
    onComplete: () => void
  ) {
    this.audio = audio;
    this.level = level;
    this.weapon = weapon;
    this.drones = drones;
    this.player = player;
    this.postfx = postfx;
    this.onComplete = onComplete;
  }

  start(): void {
    this.audio.stopCutsceneAudio();
    this.active = true;
    this.elapsed = 0;
    this.firedFlags.clear();

    document.body.classList.add('cinematic-bars');
    document.getElementById('hud')?.classList.add('hud-hidden');
    this.visorEl.classList.remove('active');
    this.captionEl.classList.remove('visible');

    // Reset player & weapon to exact cinematic opening beat
    this.player.resetToSpawn();
    this.weapon.refillAmmo();
    this.weapon.cutsceneMode = true;
    this.weapon.opticPower = 0.0;
    this.weapon.cutsceneRackProgress = 0.0;

    // Killhouse starts dark & tense (emergency amber beacon only!)
    this.level.setAllLightsPower(0.03);
    this.level.emergencyLight.intensity = 18;

    // Spawn Hero TALON-X drone waiting in front ceiling hatch
    this.heroDrone = this.drones.spawnCutsceneHeroDrone();

    // Launch the 5-second cinema-grade tension riser & sub-drop!
    this.audio.play('cutscene_riser', 0.92, 1.0, true);
  }

  abortToGameplay(): void {
    if (!this.active) return;
    this.audio.stopCutsceneAudio();
    this.finish(true);
  }

  private once(key: string, fn: () => void): void {
    if (this.firedFlags.has(key)) return;
    this.firedFlags.add(key);
    fn();
  }

  update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (!this.active) return;
    this.elapsed += dt;
    const t = this.elapsed;

    // 1. Emergency amber beacon pulse fades out once main bay floodlights slam on
    const emergFade = 1 - THREE.MathUtils.smoothstep(t, 1.0, 1.8);
    this.level.emergencyLight.intensity = (14 + 10 * Math.sin(t * 14)) * emergFade + 3.5;

    // 2. SEQUENTIAL OVERHEAD FLOODLIGHT SLAM (0.40s, 0.78s, 1.14s)
    if (t >= 0.40) {
      this.once('light0', () => {
        this.level.setLightBankPower(0, 1.0);
        this.audio.play('cutscene_lights', 0.85, 0.96, true);
      });
    }
    if (t >= 0.78) {
      this.once('light1', () => {
        this.level.setLightBankPower(1, 1.0);
        this.audio.play('cutscene_lights', 0.9, 1.02, true);
      });
    }
    if (t >= 1.14) {
      this.once('light2', () => {
        this.level.setLightBankPower(2, 1.0);
        this.audio.play('cutscene_lights', 0.92, 1.08, true);
      });
    }

    // 3. VISOR HUD BOOT-UP + OVERWATCH RADIO VOICEOVER (1.20s)
    if (t >= 1.20) {
      this.once('visor', () => {
        this.visorEl.classList.add('active');
        this.audio.play('cutscene_visor', 0.78, 1.0, true);
        this.audio.play('voice_hook', 0.92, 1.0, true);
        this.captionTextEl.textContent = 'SYSTEMS ONLINE. WEAPONS HOT — CLEAR THE BAY.';
        this.captionEl.classList.add('visible');
      });
    }
    if (t >= 3.85) {
      this.once('visorOff', () => {
        this.visorEl.classList.remove('active');
      });
    }
    if (t >= 4.48) {
      this.once('barsOpen', () => {
        document.body.classList.remove('cinematic-bars');
      });
    }
    if (t >= 4.55) {
      this.once('captionOff', () => {
        this.captionEl.classList.remove('visible');
      });
    }

    // 4. CINEMATIC FIRST-PERSON CAMERA PUSH & MICRO-SHAKE
    const pushT = THREE.MathUtils.smoothstep(t, 0.15, 3.2);
    const camZ = THREE.MathUtils.lerp(10.15, 9.2, pushT);
    const camY = THREE.MathUtils.lerp(1.52, 1.68, pushT);
    const breathX = Math.sin(t * 1.7) * 0.014;
    const breathY = Math.cos(t * 2.3) * 0.010;

    // Dramatic jolt at 3.45s (crimson laser lock-on + sub-drop BRAAAM!)
    const dropImpact = t >= 3.45 && t < 4.15 ? Math.exp(-(t - 3.45) * 6.5) : 0;
    const shakeX = Math.sin(t * 88) * 0.018 * dropImpact;
    const shakeY = Math.cos(t * 102) * 0.016 * dropImpact;

    // Camera looks up slightly during drone drop, then settles straight downrange for seamless combat!
    const droneGlancePitch =
      THREE.MathUtils.smoothstep(t, 2.95, 3.45) * (1 - THREE.MathUtils.smoothstep(t, 4.35, 4.95)) * 0.085;
    const rackDipPitch =
      -Math.sin(THREE.MathUtils.clamp((t - 1.8) / 1.15, 0, 1) * Math.PI) * 0.055;

    camera.position.set(breathX + shakeX * 0.5, camY + breathY + shakeY * 0.5, camZ);
    camera.quaternion.setFromEuler(
      new THREE.Euler(0.015 + droneGlancePitch + rackDipPitch + shakeY, shakeX, Math.sin(t * 1.4) * 0.008, 'YXZ')
    );

    // Subtle cinematic FOV zoom on laser lock-on, releasing cleanly into gameplay 78°!
    const zoomBump = THREE.MathUtils.smoothstep(t, 3.25, 3.55) * (1 - THREE.MathUtils.smoothstep(t, 4.35, 5.0));
    camera.fov = THREE.MathUtils.lerp(72, 78, THREE.MathUtils.smoothstep(t, 4.1, 5.0)) - zoomBump * 7.5;
    camera.updateProjectionMatrix();

    // Chromatic pulse & vignette hit right on the trailer sub-drop!
    this.postfx.setChromaticPulse(dropImpact * 1.15);
    this.postfx.setVignetteDarkness(0.56 - THREE.MathUtils.smoothstep(t, 4.2, 5.0) * 0.08 + dropImpact * 0.14);

    // 5. HERO RIFLE PRESENTATION & CHARGING HANDLE RACK (1.82s -> 3.05s)
    const hipPos = new THREE.Vector3(0.175, -0.195, -0.35);
    const hipRot = new THREE.Euler(0.015, 0.032, -0.015);
    const lowPos = new THREE.Vector3(0.21, -0.32, -0.32);
    const lowRot = new THREE.Euler(-0.32, 0.25, 0.14);
    const heroRackPos = new THREE.Vector3(0.055, -0.165, -0.295);
    const heroRackRot = new THREE.Euler(0.12, 0.44, -0.32);

    if (t < 1.75) {
      // Low-ready rising slightly as floodlights come online
      const rise = THREE.MathUtils.smoothstep(t, 0.5, 1.75);
      this.weapon.cutscenePosePos.lerpVectors(lowPos, new THREE.Vector3(0.18, -0.24, -0.33), rise);
      this.weapon.cutscenePoseRot.set(
        THREE.MathUtils.lerp(lowRot.x, -0.14, rise),
        THREE.MathUtils.lerp(lowRot.y, 0.15, rise),
        THREE.MathUtils.lerp(lowRot.z, 0.05, rise)
      );
      this.weapon.cutsceneRackProgress = 0;
    } else if (t < 3.15) {
      // Swing rifle heroically into center showcase angle & rack charging handle!
      const inK = THREE.MathUtils.smoothstep(t, 1.75, 2.08);
      const outK = THREE.MathUtils.smoothstep(t, 2.78, 3.15);
      const blend = inK * (1 - outK);

      const baseP = new THREE.Vector3(0.18, -0.24, -0.33).lerp(hipPos, outK);
      this.weapon.cutscenePosePos.lerpVectors(baseP, heroRackPos, blend);
      this.weapon.cutscenePoseRot.set(
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.14, hipRot.x, outK), heroRackRot.x, blend),
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.15, hipRot.y, outK), heroRackRot.y, blend),
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.05, hipRot.z, outK), heroRackRot.z, blend)
      );

      const rackP = THREE.MathUtils.clamp((t - 1.98) / 0.85, 0, 1);
      this.weapon.cutsceneRackProgress = rackP;

      if (t >= 2.06) {
        this.once('boltRack', () => {
          this.audio.play('bolt_rack', 0.94, 0.98, true);
        });
      }
      // Holographic optic ignites right as the bolt slams forward!
      this.weapon.opticPower = THREE.MathUtils.smoothstep(t, 2.42, 2.68);
    } else {
      // Settled cleanly into combat hipfire ready stance with slight anticipation brace on laser sweep!
      this.weapon.cutsceneRackProgress = 0;
      this.weapon.opticPower = 1.0;
      this.weapon.cutscenePosePos.set(
        hipPos.x - dropImpact * 0.015,
        hipPos.y + Math.sin(t * 2.2) * 0.004 - dropImpact * 0.01,
        hipPos.z + dropImpact * 0.025
      );
      this.weapon.cutscenePoseRot.set(
        hipRot.x + dropImpact * 0.06,
        hipRot.y,
        hipRot.z - dropImpact * 0.04
      );
    }

    // 6. HERO TALON-X DRONE CEILING BREACH & CRIMSON TARGETING LASER SWEEP (2.90s -> 5.00s)
    if (this.heroDrone) {
      const d = this.heroDrone;
      const dropK = THREE.MathUtils.smoothstep(t, 2.85, 3.55);
      const startH = new THREE.Vector3(0, 7.1, -4.6);
      const hoverH = new THREE.Vector3(0, 2.48 + Math.sin(t * 3.5) * 0.14, -3.2);
      d.position.lerpVectors(startH, hoverH, dropK);
      d.root.position.copy(d.position);
      d.root.lookAt(camera.position.x, camera.position.y - 0.15, camera.position.z);
      d.root.updateMatrixWorld(true);

      // Crimson targeting laser sweeps dramatically across camera lens right on the 3.45s BRAAAM drop!
      if (t >= 3.32) {
        this.once('droneLock', () => {
          this.audio.play('drone_lockon', 0.92, 0.96, true);
        });
        const sweepK = THREE.MathUtils.clamp((t - 3.32) / 0.55, 0, 1);
        const sweepX = THREE.MathUtils.lerp(-2.4, 0.08, 1 - Math.pow(1 - sweepK, 3));
        const sweepY = THREE.MathUtils.lerp(camera.position.y - 0.65, camera.position.y - 0.06, sweepK);
        // Extend ray cleanly past the camera plane so no cylinder end-cap ever floats in frame!
        const laserTarget = new THREE.Vector3(sweepX, sweepY, camera.position.z + 2.2);
        const pulse = 0.78 + 0.22 * Math.sin(t * 48);
        this.drones.aimDroneLaser(d, laserTarget, pulse);
      } else {
        d.laserBeam.visible = false;
      }
    }

    // 7. SEAMLESS ZERO-CUT HANDOFF AT 5.00 SECONDS!
    if (t >= this.duration) {
      this.finish(false);
    }
  }

  private finish(aborted: boolean): void {
    this.active = false;
    document.body.classList.remove('cinematic-bars');
    this.visorEl.classList.remove('active');
    this.captionEl.classList.remove('visible');
    document.getElementById('hud')?.classList.remove('hud-hidden');

    this.level.setAllLightsPower(1.0);
    this.level.emergencyLight.intensity = 3.5;

    this.weapon.cutsceneMode = false;
    this.weapon.cutsceneRackProgress = 0;
    this.weapon.opticPower = 1.0;

    this.postfx.setChromaticPulse(0);
    this.postfx.setVignetteDarkness(0.46);

    if (this.heroDrone) {
      this.heroDrone.laserBeam.visible = false;
      this.heroDrone.dropProgress = 1.0;
      this.heroDrone.isCutsceneHero = false;
      if (aborted) {
        this.heroDrone.position.set(0, 2.48, -3.5);
      }
    }

    this.onComplete();
  }
}
