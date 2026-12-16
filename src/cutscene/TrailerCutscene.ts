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

    this.player.resetToSpawn();
    this.weapon.refillAmmo();
    this.weapon.cutsceneMode = true;
    this.weapon.opticPower = 0.0;

    // Start bay in tense dark emergency lighting
    this.level.setAllLightsPower(0.04);
    this.level.emergencyLight.intensity = 16;

    // Hold M4 ready at hip anchor; skeletal Draw clip itself starts lowered & snaps crisply into view at 1.55s!
    const hip = this.weapon.getHipPose();
    this.weapon.cutscenePosePos.copy(hip.pos).add(new THREE.Vector3(0.0, -0.34, 0.0));
    this.weapon.cutscenePoseRot.set(-0.22, 0.12, 0.08);

    this.heroDrone = this.drones.spawnCutsceneHeroDrone();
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

    const emergFade = 1 - THREE.MathUtils.smoothstep(t, 1.0, 1.8);
    this.level.emergencyLight.intensity = (14 + 10 * Math.sin(t * 14)) * emergFade + 2.5;

    // 1. Sequential Overhead Bay Floodlights Slam On!
    if (t >= 0.40) {
      this.once('light0', () => {
        this.level.setLightBankPower(0, 1.0);
        this.audio.play('cutscene_lights', 0.85, 0.96, true);
      });
    }
    if (t >= 0.78) {
      this.once('light1', () => {
        this.level.setLightBankPower(1, 1.0);
        this.audio.play('cutscene_lights', 0.90, 1.02, true);
      });
    }
    if (t >= 1.14) {
      this.once('light2', () => {
        this.level.setLightBankPower(2, 1.0);
        this.audio.play('cutscene_lights', 0.92, 1.08, true);
      });
    }

    // 2. Visor HUD Boot + Overwatch Radio Voiceover
    if (t >= 1.20) {
      this.once('visor', () => {
        this.visorEl.classList.add('active');
        this.audio.play('cutscene_visor', 0.75, 1.0, true);
        this.audio.play('voice_hook', 0.92, 1.0, true);
        this.captionTextEl.textContent = 'Systems online. Weapons hot — clear the bay.';
        this.captionEl.classList.add('visible');
      });
    }
    if (t >= 3.85) this.once('visorOff', () => this.visorEl.classList.remove('active'));
    if (t >= 4.48) this.once('barsOpen', () => document.body.classList.remove('cinematic-bars'));
    if (t >= 4.55) this.once('captionOff', () => this.captionEl.classList.remove('visible'));

    // 3. Cinematic First-Person Camera Push & Sub-Drop Impact Shake (from Staging Vestibule into Main Bay!)
    const pushT = THREE.MathUtils.smoothstep(t, 0.15, 3.2);
    const camZ = THREE.MathUtils.lerp(11.4, 10.6, pushT);
    const camY = THREE.MathUtils.lerp(1.54, 1.68, pushT);
    const breathX = Math.sin(t * 1.7) * 0.012;
    const breathY = Math.cos(t * 2.3) * 0.008;

    const dropImpact = t >= 3.45 && t < 4.15 ? Math.exp(-(t - 3.45) * 6.5) : 0;
    const shakeX = Math.sin(t * 88) * 0.018 * dropImpact;
    const shakeY = Math.cos(t * 102) * 0.016 * dropImpact;

    const droneGlancePitch =
      THREE.MathUtils.smoothstep(t, 2.95, 3.45) * (1 - THREE.MathUtils.smoothstep(t, 4.35, 4.95)) * 0.08;

    camera.position.set(breathX + shakeX * 0.5, camY + breathY + shakeY * 0.5, camZ);
    camera.quaternion.setFromEuler(
      new THREE.Euler(0.025 + droneGlancePitch + shakeY, shakeX, Math.sin(t * 1.4) * 0.006, 'YXZ')
    );

    const zoomBump = THREE.MathUtils.smoothstep(t, 3.25, 3.55) * (1 - THREE.MathUtils.smoothstep(t, 4.35, 5.0));
    camera.fov = THREE.MathUtils.lerp(72, 76, THREE.MathUtils.smoothstep(t, 4.1, 5.0)) - zoomBump * 7.0;
    camera.updateProjectionMatrix();

    this.postfx.setChromaticPulse(dropImpact * 1.1);
    this.postfx.setVignetteDarkness(0.56 - THREE.MathUtils.smoothstep(t, 4.2, 5.0) * 0.06 + dropImpact * 0.14);

    // 4. REAL SKELETAL M4A1 DRAW + BOLT RACK + EOTECH IGNITION (1.50s -> 2.70s)!
    const hip = this.weapon.getHipPose();
    const lowPos = hip.pos.clone().add(new THREE.Vector3(0.0, -0.34, 0.0));
    const lowRot = new THREE.Euler(-0.22, 0.12, 0.08);

    if (t >= 1.50) {
      this.once('skelDraw', () => {
        this.weapon.playDrawAnimation(0.92);
        this.audio.play('bolt_rack', 0.94, 0.98, true);
      });
    }

    const raiseK = THREE.MathUtils.smoothstep(t, 1.48, 2.10);
    this.weapon.cutscenePosePos.lerpVectors(lowPos, hip.pos, raiseK);
    this.weapon.cutscenePosePos.z += dropImpact * 0.022;
    this.weapon.cutscenePoseRot.set(
      THREE.MathUtils.lerp(lowRot.x, hip.rot.x, raiseK) + dropImpact * 0.05,
      THREE.MathUtils.lerp(lowRot.y, hip.rot.y, raiseK),
      THREE.MathUtils.lerp(lowRot.z, hip.rot.z, raiseK) - dropImpact * 0.03
    );

    this.weapon.opticPower = THREE.MathUtils.smoothstep(t, 2.05, 2.35);

    // 5. Hero TALON-X Combat Drone Ceiling Hatch Breach & Crimson Laser Lock!
    if (this.heroDrone) {
      const d = this.heroDrone;
      const dropK = THREE.MathUtils.smoothstep(t, 2.75, 3.45);
      const startH = new THREE.Vector3(0, 7.1, -4.6);
      const hoverH = new THREE.Vector3(0, 2.38 + Math.sin(t * 3.5) * 0.12, -3.2);
      d.position.lerpVectors(startH, hoverH, dropK);
      d.root.position.copy(d.position);
      d.root.lookAt(camera.position.x, camera.position.y - 0.15, camera.position.z);
      d.root.updateMatrixWorld(true);

      if (t >= 3.30) {
        this.once('droneLock', () => {
          this.audio.play('drone_lockon', 0.92, 0.96, true);
        });
        const sweepK = THREE.MathUtils.clamp((t - 3.30) / 0.65, 0, 1);
        const sweepX = THREE.MathUtils.lerp(-2.2, 0.15, 1 - Math.pow(1 - sweepK, 3));
        const sweepY = THREE.MathUtils.lerp(0.85, camera.position.y - 0.28, sweepK);
        const laserTarget = new THREE.Vector3(sweepX, sweepY, camera.position.z - 0.5);
        const pulse = 0.78 + 0.22 * Math.sin(t * 48);
        this.drones.aimDroneLaser(d, laserTarget, pulse);
      } else {
        d.laserBeam.visible = false;
      }
    }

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
    this.level.emergencyLight.intensity = 2.5;

    this.weapon.cutsceneMode = false;
    this.weapon.opticPower = 1.0;
    this.weapon.setIdlePoseImmediate();

    this.postfx.setChromaticPulse(0);
    this.postfx.setVignetteDarkness(0.50);

    if (this.heroDrone) {
      this.heroDrone.laserBeam.visible = false;
      this.heroDrone.dropProgress = 1.0;
      this.heroDrone.isCutsceneHero = false;
      if (aborted) this.heroDrone.position.set(0, 2.42, -3.5);
    }

    this.onComplete();
  }
}
