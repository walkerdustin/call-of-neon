import * as THREE from 'three';
import type { AudioManager } from '../engine/AudioManager';
import type { PostFXPipeline } from '../engine/PostFX';
import type { KillhouseData } from '../world/KillhouseLevel';
import type { WeaponSystem } from '../weapon/WeaponSystem';
import type { DroneManager, DroneUnit } from '../entities/DroneManager';
import type { CombatVFX } from '../effects/CombatVFX';
import type { PlayerController } from '../player/PlayerController';

/**
 * FIRST-PERSON EXTERIOR C4 DOOR-BREACH 5-SECOND TRAILER HOOK (Zero-Cut Into Live Combat!):
 *  0.00s - 1.20s: OUTSIDE closed armored Steel Breach Door -> Operator leans in and SLAPS 3D C4 charge onto door lock!
 *  1.20s - 2.35s: Operator steps back & takes hard cover behind the Left Concrete Buttress, raises M4A1 as C4 beeps rapidly!
 *  2.35s - 3.15s: C4 DETONATES! Heavy steel breach doors BLOW INWARD off their hinges into the Staging Vestibule in smoke & sparks!
 *  3.15s - 5.00s: Operator RUSHES THROUGH THE SMOKING BREACHED DOORWAY checking corners, bursting straight into live 6-drone combat!
 */
export class TrailerCutscene {
  active = false;
  private elapsed = 0;
  private readonly duration = 5.0;

  private swarmDrones: DroneUnit[] = [];
  private firedFlags = new Set<string>();

  private readonly visorEl = document.getElementById('visor-boot-overlay')!;
  private readonly breachFlashEl = document.getElementById('breach-flash')!;
  private readonly captionEl = document.getElementById('cutscene-caption')!;
  private readonly captionTextEl = document.getElementById('cutscene-caption-text')!;

  private readonly audio: AudioManager;
  private readonly level: KillhouseData;
  private readonly weapon: WeaponSystem;
  private readonly drones: DroneManager;
  private readonly vfx: CombatVFX;
  private readonly player: PlayerController;
  private readonly postfx: PostFXPipeline;
  private readonly onComplete: () => void;

  constructor(
    audio: AudioManager,
    level: KillhouseData,
    weapon: WeaponSystem,
    drones: DroneManager,
    vfx: CombatVFX,
    player: PlayerController,
    postfx: PostFXPipeline,
    onComplete: () => void
  ) {
    this.audio = audio;
    this.level = level;
    this.weapon = weapon;
    this.drones = drones;
    this.vfx = vfx;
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
    this.breachFlashEl.style.opacity = '0';
    this.captionEl.classList.remove('visible');

    this.player.resetToSpawn();
    this.weapon.refillAmmo();
    this.weapon.setActiveWeaponImmediate('rifle');
    this.weapon.cutsceneMode = true;
    this.weapon.opticPower = 0.0;

    // Reset exterior breach door to CLOSED & LOCKED + keep interior lit ready for breach rush!
    this.level.resetBreachDoor();
    this.level.setExtractionOpen(false);
    this.level.setAllLightsPower(0.85);
    this.level.emergencyLight.intensity = 10;

    // Keep M4 lowered during C4 plant (0.0s -> 1.35s)
    const hip = this.weapon.getHipPose();
    this.weapon.cutscenePosePos.copy(hip.pos).add(new THREE.Vector3(0.02, -0.42, 0.06));
    this.weapon.cutscenePoseRot.set(-0.42, 0.18, 0.10);

    // Pre-position ambush drones inside the room so they snap lasers onto you as you rush through the doorway!
    this.swarmDrones = this.drones.spawnCutsceneSwarm();
    const roomSlots = [
      new THREE.Vector3(0.0, 2.55, -2.6),
      new THREE.Vector3(-4.2, 2.95, -4.4),
      new THREE.Vector3(4.4, 3.05, -4.0),
    ];
    this.swarmDrones.forEach((d, i) => {
      d.position.copy(roomSlots[i % roomSlots.length]);
      d.root.position.copy(d.position);
      d.dropProgress = 1.0;
    });

    this.audio.play('cutscene_riser', 0.85, 1.0, true);
  }

  getElapsed(): number {
    return this.elapsed;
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

    // ==================== PHASE 1: PLANTING 3D C4 ON EXTERIOR BREACH DOOR (0.00s - 2.38s) ====================
    if (t < 2.38) {
      const slapK = THREE.MathUtils.clamp((t - 0.14) / 0.48, 0, 1);
      // Accelerating C4 armed LED blink frequency before detonation!
      const blinkFreq = t < 1.25 ? 5.0 : t < 1.85 ? 11.0 : 24.0;
      const ledOn = t >= 0.58 && (Math.sin(t * blinkFreq * Math.PI) > 0 || t > 2.18);
      this.level.setC4ChargeState(t >= 0.12, slapK, ledOn);

      if (t >= 0.62) {
        this.once('c4Slap', () => {
          this.audio.play('mag_in', 0.92, 0.82, true); // Heavy tactical C4 slap onto steel door!
          this.audio.play('c4_beep', 0.85, 1.0, true);
          this.captionTextEl.textContent = 'Charge set! Taking cover — blowing the breach door in 3...';
          this.captionEl.classList.add('visible');
        });
      }
      if (t >= 1.15) this.once('beep2', () => this.audio.play('c4_beep', 0.88, 1.05, true));
      if (t >= 1.55) this.once('beep3', () => this.audio.play('c4_beep', 0.92, 1.14, true));
      if (t >= 1.88) this.once('beep4', () => this.audio.play('c4_beep', 0.95, 1.24, true));
      if (t >= 2.14) this.once('beep5', () => this.audio.play('c4_beep', 0.98, 1.36, true));
    }

    // ==================== PHASE 2: CINEMATIC VOLUMETRIC C4 DETONATION! (2.38s+) ====================
    const tBlast = t - 2.38;
    if (tBlast >= 0) {
      this.once('c4Detonate', () => {
        this.audio.play('c4_breach_boom', 1.0, 1.0, true);
        this.audio.play('voice_hook', 0.95, 1.0, true);
        this.level.setAllLightsPower(1.0);
        // Full volumetric fireball + concussive shockwave + 34 billowing breach smoke clouds + 75 glowing sparks + 24 debris chunks!
        this.vfx.spawnDoorBreachBlast(new THREE.Vector3(0, 1.42, 13.55));
        this.captionTextEl.textContent = 'BREACH! Push in — hit the Security Override!';
      });
      // Heavy metallic crash + concrete dust puff as the two blown-off steel door panels slam onto the floor inside!
      if (tBlast >= 0.36) {
        this.once('doorCrash', () => {
          this.audio.play('cutscene_lights', 0.88, 0.62, true);
          this.vfx.spawnImpact(new THREE.Vector3(-1.5, 0.25, 10.6), new THREE.Vector3(0, 1, 0), false);
          this.vfx.spawnImpact(new THREE.Vector3( 1.8, 0.25, 10.1), new THREE.Vector3(0, 1, 0), false);
        });
      }
      this.level.updateBreachDoorBlast(tBlast);
    }

    // ==================== CONTINUOUS ZERO-PAUSE CINEMATIC CAMERA CHOREOGRAPHY ====================
    // Subtle organic handheld operator breathing across all 5 seconds so no frame ever feels static!
    const breathX = Math.sin(t * 2.6) * 0.016;
    const breathY = Math.cos(t * 2.1) * 0.012;
    const breathYaw = Math.sin(t * 1.9) * 0.014;
    const breathPitch = Math.sin(t * 2.3) * 0.009;

    const camPos = new THREE.Vector3();
    let yaw = 0;
    let pitch = 0;
    let roll = 0;

    if (t < 0.92) {
      // 0.00 - 0.92s: Continuous approach & lean right up to Breach Door slamming C4 onto seam!
      const leanK = THREE.MathUtils.smoothstep(t, 0.0, 0.92);
      const slapThud = t >= 0.60 && t < 0.86 ? Math.sin(((t - 0.60) / 0.26) * Math.PI) : 0;
      camPos.set(
        THREE.MathUtils.lerp(-0.22, -0.06, leanK),
        THREE.MathUtils.lerp(1.58, 1.44, leanK) - slapThud * 0.025,
        THREE.MathUtils.lerp(15.38, 14.52, leanK) - slapThud * 0.03
      );
      yaw = THREE.MathUtils.lerp(0.06, -0.02, leanK);
      pitch = THREE.MathUtils.lerp(-0.03, -0.09, leanK) - slapThud * 0.025;
      roll = THREE.MathUtils.lerp(0.0, -0.045, leanK) - slapThud * 0.02;
    } else if (t < 1.85) {
      // 0.92 - 1.85s: Smooth continuous tactical retreat & duck behind Left Concrete Buttress!
      const coverK = THREE.MathUtils.smoothstep(t, 0.92, 1.85);
      const backStepBob = Math.abs(Math.sin((t - 0.92) * 8.5)) * 0.022 * Math.sin(coverK * Math.PI);
      camPos.set(
        THREE.MathUtils.lerp(-0.06, -2.04, coverK),
        THREE.MathUtils.lerp(1.44, 1.38, coverK) + backStepBob,
        THREE.MathUtils.lerp(14.52, 15.62, coverK)
      );
      yaw = THREE.MathUtils.lerp(-0.02, -0.76, coverK);
      pitch = THREE.MathUtils.lerp(-0.09, -0.03, coverK);
      roll = THREE.MathUtils.lerp(-0.045, 0.065, coverK);
    } else if (t < 2.38) {
      // 1.85 - 2.38s: Active anticipation peek around concrete buttress tracking rapid C4 countdown (ZERO freeze!)
      const peekK = THREE.MathUtils.smoothstep(t, 1.85, 2.38);
      camPos.set(
        THREE.MathUtils.lerp(-2.04, -1.84, peekK),
        THREE.MathUtils.lerp(1.38, 1.44, peekK),
        THREE.MathUtils.lerp(15.62, 15.46, peekK)
      );
      yaw = THREE.MathUtils.lerp(-0.76, -0.68, peekK);
      pitch = THREE.MathUtils.lerp(-0.03, -0.015, peekK);
      roll = THREE.MathUtils.lerp(0.065, -0.025, peekK);
    } else if (t < 2.86) {
      // 2.38 - 2.86s: Instinctive concussive flinch & brace as massive C4 fireball erupts past the corner!
      const flinchK = THREE.MathUtils.smoothstep(t, 2.38, 2.66);
      const recoverK = THREE.MathUtils.smoothstep(t, 2.66, 2.86);
      camPos.set(
        THREE.MathUtils.lerp(-1.84, -2.14, flinchK) + recoverK * 0.18,
        THREE.MathUtils.lerp(1.44, 1.32, flinchK) + recoverK * 0.10,
        THREE.MathUtils.lerp(15.46, 15.74, flinchK) - recoverK * 0.22
      );
      yaw = THREE.MathUtils.lerp(-0.68, -0.78, flinchK) + recoverK * 0.14;
      pitch = THREE.MathUtils.lerp(-0.015, -0.05, flinchK) + recoverK * 0.04;
      roll = THREE.MathUtils.lerp(-0.025, 0.095, flinchK) - recoverK * 0.06;
    } else {
      // 2.86 - 5.00s: DYNAMIC BREACH RUSH THROUGH THE SMOKING DOORWAY INTO SECTOR 04!
      const rushK = THREE.MathUtils.smoothstep(t, 2.86, 4.94);
      if (rushK < 0.42) {
        const k1 = rushK / 0.42;
        const e1 = 1 - Math.pow(1 - k1, 2);
        camPos.set(
          THREE.MathUtils.lerp(-1.96, 0.0, e1),
          THREE.MathUtils.lerp(1.42, 1.60, e1),
          THREE.MathUtils.lerp(15.52, 13.6, e1)
        );
        yaw = THREE.MathUtils.lerp(-0.64, 0.06, e1);
        pitch = THREE.MathUtils.lerp(-0.01, 0.01, e1);
      } else {
        const k2 = (rushK - 0.42) / 0.58;
        const e2 = THREE.MathUtils.smoothstep(k2, 0, 1);
        camPos.set(
          Math.sin(k2 * Math.PI) * 0.14,
          THREE.MathUtils.lerp(1.60, 1.68, e2),
          THREE.MathUtils.lerp(13.6, 10.6, e2)
        );
        // Quick Tier-1 left-right corner check sweeping into center combat lock!
        yaw = Math.sin(k2 * Math.PI * 2.0) * 0.12 * (1 - k2);
        pitch = THREE.MathUtils.lerp(0.01, 0.02, e2);
      }
      // Realistic tactical sprint footsteps bob as you rush through the doorway!
      const stepBob = Math.abs(Math.sin((t - 2.86) * 11.5)) * 0.048 * (1 - rushK * 0.5);
      camPos.y += stepBob;
      roll = Math.cos((t - 2.86) * 11.5) * 0.018 * (1 - rushK * 0.6);
      if (t >= 3.18) this.once('step1', () => this.audio.playFootstep(true));
      if (t >= 3.58) this.once('step2', () => this.audio.playFootstep(true));
      if (t >= 3.98) this.once('step3', () => this.audio.playFootstep(true));
    }

    // Concussive C4 blast shockwave shake & exposure flash right at t = 2.38s!
    const blastShake = tBlast >= 0 && tBlast < 0.78 ? Math.exp(-tBlast * 5.2) : 0;
    const flashOpacity = tBlast >= 0 && tBlast < 0.34 ? Math.pow(1 - tBlast / 0.34, 2.1) * 0.56 : 0;
    this.breachFlashEl.style.opacity = flashOpacity.toFixed(3);
    const shakeX = Math.sin(t * 98) * 0.032 * blastShake;
    const shakeY = Math.cos(t * 114) * 0.028 * blastShake;

    camera.position.set(camPos.x + breathX + shakeX * 0.4, camPos.y + breathY + shakeY * 0.4, camPos.z);
    camera.quaternion.setFromEuler(
      new THREE.Euler(
        pitch + breathPitch + shakeY,
        yaw + breathYaw + shakeX,
        roll + Math.sin(t * 48) * 0.05 * blastShake,
        'YXZ'
      )
    );

    const countdownZoom = THREE.MathUtils.smoothstep(t, 1.85, 2.36) * (1 - THREE.MathUtils.smoothstep(t, 2.38, 2.85)) * -2.6;
    const rushFovBoost = THREE.MathUtils.smoothstep(t, 2.86, 3.75) * (1 - THREE.MathUtils.smoothstep(t, 4.3, 5.0)) * 6.0;
    camera.fov = THREE.MathUtils.lerp(72, 76, THREE.MathUtils.smoothstep(t, 2.8, 5.0)) + countdownZoom + rushFovBoost;
    camera.updateProjectionMatrix();

    this.postfx.setChromaticPulse(blastShake * 1.4);
    this.postfx.setVignetteDarkness(0.56 + blastShake * 0.24 - THREE.MathUtils.smoothstep(t, 4.3, 5.0) * 0.06);

    // ==================== HERO M4A1 SKELETAL DRAW WHILE MOVING INTO COVER (1.25s+) ====================
    const hip = this.weapon.getHipPose();
    const lowPos = hip.pos.clone().add(new THREE.Vector3(0.02, -0.42, 0.06));
    const lowRot = new THREE.Euler(-0.42, 0.18, 0.10);

    if (t >= 1.25) {
      this.once('skelDraw', () => {
        this.weapon.playDrawAnimation(1.0);
        this.audio.play('bolt_rack', 0.94, 0.98, true);
      });
    }
    if (t >= 3.28) {
      this.once('visorOn', () => {
        this.visorEl.classList.add('active');
        this.audio.play('cutscene_visor', 0.72, 1.0, true);
      });
    }
    if (t >= 4.40) this.once('visorOff', () => this.visorEl.classList.remove('active'));
    if (t >= 4.50) this.once('barsOpen', () => document.body.classList.remove('cinematic-bars'));
    if (t >= 4.65) this.once('captionOff', () => this.captionEl.classList.remove('visible'));

    const raiseK = THREE.MathUtils.smoothstep(t, 1.20, 2.05);
    const rushBobX = t >= 2.86 ? Math.cos((t - 2.86) * 11.5) * 0.018 * (1 - THREE.MathUtils.smoothstep(t, 4.5, 5.0)) : Math.sin(t * 2.4) * 0.006;
    const rushBobY = t >= 2.86 ? Math.abs(Math.sin((t - 2.86) * 11.5)) * -0.016 * (1 - THREE.MathUtils.smoothstep(t, 4.5, 5.0)) : Math.cos(t * 2.0) * 0.005;
    this.weapon.cutscenePosePos.lerpVectors(lowPos, hip.pos, raiseK);
    this.weapon.cutscenePosePos.x += rushBobX;
    this.weapon.cutscenePosePos.y += rushBobY;
    this.weapon.cutscenePosePos.z += blastShake * 0.032;
    this.weapon.cutscenePoseRot.set(
      THREE.MathUtils.lerp(lowRot.x, hip.rot.x, raiseK) + blastShake * 0.08 + Math.sin(t * 2.2) * 0.008,
      THREE.MathUtils.lerp(lowRot.y, hip.rot.y, raiseK),
      THREE.MathUtils.lerp(lowRot.z, hip.rot.z, raiseK)
    );
    this.weapon.opticPower = THREE.MathUtils.smoothstep(t, 1.85, 2.15);

    // Interior drones lock crimson targeting lasers onto the breached doorway as you rush in!
    for (let i = 0; i < this.swarmDrones.length; i++) {
      const d = this.swarmDrones[i];
      d.root.position.set(d.position.x, d.position.y + Math.sin(t * 3.8 + i) * 0.14, d.position.z);
      d.root.lookAt(camera.position.x, camera.position.y - 0.15, camera.position.z);
      d.root.updateMatrixWorld(true);
      if (t >= 3.55) {
        if (i === 0) this.once('droneAlert', () => this.audio.play('drone_lockon', 0.9, 0.96, true));
        this.drones.aimDroneLaser(d, new THREE.Vector3((i - 1) * 0.35, 1.45, 10.6), 0.78);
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
    this.breachFlashEl.style.opacity = '0';
    this.captionEl.classList.remove('visible');
    document.getElementById('hud')?.classList.remove('hud-hidden');

    // Leave breached doors visibly blown inward on the Vestibule floor!
    this.level.updateBreachDoorBlast(2.0);
    this.level.setAllLightsPower(1.0);
    this.level.emergencyLight.intensity = 2.2;

    this.weapon.cutsceneMode = false;
    this.weapon.opticPower = 1.0;
    this.weapon.setIdlePoseImmediate();

    this.postfx.setChromaticPulse(0);
    this.postfx.setVignetteDarkness(0.50);

    for (const d of this.swarmDrones) {
      d.laserBeam.visible = false;
      d.dropProgress = 1.0;
      d.isCutsceneHero = false;
    }
    if (aborted) {
      this.swarmDrones = [];
    }

    this.onComplete();
  }
}
