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

    // ==================== PHASE 1: PLANTING 3D C4 ON EXTERIOR BREACH DOOR (0.00s - 1.25s) ====================
    if (t < 2.38) {
      const slapK = THREE.MathUtils.clamp((t - 0.18) / 0.52, 0, 1);
      // Accelerating C4 armed LED blink frequency before detonation!
      const blinkFreq = t < 1.35 ? 4.5 : t < 1.95 ? 10.0 : 22.0;
      const ledOn = t >= 0.65 && (Math.sin(t * blinkFreq * Math.PI) > 0 || t > 2.18);
      this.level.setC4ChargeState(t >= 0.15, slapK, ledOn);

      if (t >= 0.68) {
        this.once('c4Slap', () => {
          this.audio.play('mag_in', 0.92, 0.82, true); // Heavy tactical C4 slap onto steel door!
          this.audio.play('c4_beep', 0.85, 1.0, true);
          this.captionTextEl.textContent = 'Charge set! Taking cover — blowing the breach door in 3...';
          this.captionEl.classList.add('visible');
        });
      }
      if (t >= 1.25) this.once('beep2', () => this.audio.play('c4_beep', 0.88, 1.04, true));
      if (t >= 1.65) this.once('beep3', () => this.audio.play('c4_beep', 0.92, 1.12, true));
      if (t >= 1.95) this.once('beep4', () => this.audio.play('c4_beep', 0.95, 1.22, true));
      if (t >= 2.18) this.once('beep5', () => this.audio.play('c4_beep', 0.98, 1.34, true));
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

    // ==================== CINEMATIC SINGLE-TAKE CAMERA CHOREOGRAPHY ====================
    const camPos = new THREE.Vector3();
    let yaw = 0;
    let pitch = 0;
    let roll = 0;

    if (t < 1.15) {
      // 0.00 - 1.15s: Leaning right up to closed Breach Door slapping C4 onto center lock!
      const leanK = THREE.MathUtils.smoothstep(t, 0.1, 0.72);
      camPos.set(
        THREE.MathUtils.lerp(-0.18, -0.10, leanK),
        THREE.MathUtils.lerp(1.56, 1.44, leanK),
        THREE.MathUtils.lerp(15.25, 14.55, leanK)
      );
      yaw = THREE.MathUtils.lerp(0.05, 0.0, leanK);
      pitch = THREE.MathUtils.lerp(-0.04, -0.09, leanK);
      roll = THREE.MathUtils.lerp(0, -0.04, leanK);
    } else if (t < 2.95) {
      // 1.15 - 2.95s: Step back & duck behind the Left Concrete Side-Cover Buttress looking around corner at C4!
      const coverK = THREE.MathUtils.smoothstep(t, 1.15, 1.85);
      camPos.set(
        THREE.MathUtils.lerp(-0.10, -2.05, coverK),
        THREE.MathUtils.lerp(1.44, 1.42, coverK),
        THREE.MathUtils.lerp(14.55, 15.65, coverK)
      );
      // Angle cleanly back toward the C4 charge on the steel door at (0, 1.36, 13.6)!
      yaw = THREE.MathUtils.lerp(0.0, -0.76, coverK);
      pitch = THREE.MathUtils.lerp(-0.09, -0.03, coverK);
      roll = THREE.MathUtils.lerp(-0.04, 0.07, coverK);
    } else {
      // 2.95 - 5.00s: DYNAMIC BREACH RUSH THROUGH THE SMOKING DOORWAY INTO SECTOR 04!
      const rushK = THREE.MathUtils.smoothstep(t, 2.95, 4.92);
      // Smooth curved entry path: from left cover (-2.05, 15.65) -> doorway center (0.0, 13.5) -> combat entry (0.0, 10.6)!
      if (rushK < 0.42) {
        const k1 = rushK / 0.42;
        const e1 = 1 - Math.pow(1 - k1, 2);
        camPos.set(
          THREE.MathUtils.lerp(-2.05, 0.0, e1),
          THREE.MathUtils.lerp(1.42, 1.60, e1),
          THREE.MathUtils.lerp(15.65, 13.6, e1)
        );
        yaw = THREE.MathUtils.lerp(-0.76, 0.06, e1);
        pitch = THREE.MathUtils.lerp(-0.03, 0.01, e1);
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
      const stepBob = Math.abs(Math.sin((t - 2.95) * 11.5)) * 0.048 * (1 - rushK * 0.5);
      camPos.y += stepBob;
      roll = Math.cos((t - 2.95) * 11.5) * 0.018 * (1 - rushK * 0.6);
      if (t >= 3.25) this.once('step1', () => this.audio.playFootstep(true));
      if (t >= 3.65) this.once('step2', () => this.audio.playFootstep(true));
      if (t >= 4.05) this.once('step3', () => this.audio.playFootstep(true));
    }

    // Concussive C4 blast shockwave shake & exposure flash right at t = 2.38s!
    const blastShake = tBlast >= 0 && tBlast < 0.78 ? Math.exp(-tBlast * 5.2) : 0;
    const flashOpacity = tBlast >= 0 && tBlast < 0.34 ? Math.pow(1 - tBlast / 0.34, 2.1) * 0.56 : 0;
    this.breachFlashEl.style.opacity = flashOpacity.toFixed(3);
    const shakeX = Math.sin(t * 98) * 0.032 * blastShake;
    const shakeY = Math.cos(t * 114) * 0.028 * blastShake;

    camera.position.set(camPos.x + shakeX * 0.4, camPos.y + shakeY * 0.4, camPos.z);
    camera.quaternion.setFromEuler(new THREE.Euler(pitch + shakeY, yaw + shakeX, roll + Math.sin(t * 48) * 0.05 * blastShake, 'YXZ'));

    const rushFovBoost = THREE.MathUtils.smoothstep(t, 2.95, 3.8) * (1 - THREE.MathUtils.smoothstep(t, 4.3, 5.0)) * 6.0;
    camera.fov = THREE.MathUtils.lerp(72, 76, THREE.MathUtils.smoothstep(t, 2.8, 5.0)) + rushFovBoost;
    camera.updateProjectionMatrix();

    this.postfx.setChromaticPulse(blastShake * 1.4);
    this.postfx.setVignetteDarkness(0.56 + blastShake * 0.24 - THREE.MathUtils.smoothstep(t, 4.3, 5.0) * 0.06);

    // ==================== HERO M4A1 SKELETAL DRAW WHILE IN SIDE COVER (1.45s+) ====================
    const hip = this.weapon.getHipPose();
    const lowPos = hip.pos.clone().add(new THREE.Vector3(0.02, -0.42, 0.06));
    const lowRot = new THREE.Euler(-0.42, 0.18, 0.10);

    if (t >= 1.45) {
      this.once('skelDraw', () => {
        this.weapon.playDrawAnimation(1.0);
        this.audio.play('bolt_rack', 0.94, 0.98, true);
      });
    }
    if (t >= 3.35) {
      this.once('visorOn', () => {
        this.visorEl.classList.add('active');
        this.audio.play('cutscene_visor', 0.72, 1.0, true);
      });
    }
    if (t >= 4.40) this.once('visorOff', () => this.visorEl.classList.remove('active'));
    if (t >= 4.50) this.once('barsOpen', () => document.body.classList.remove('cinematic-bars'));
    if (t >= 4.65) this.once('captionOff', () => this.captionEl.classList.remove('visible'));

    const raiseK = THREE.MathUtils.smoothstep(t, 1.42, 2.15);
    const rushBobX = t >= 2.95 ? Math.cos((t - 2.95) * 11.5) * 0.018 * (1 - THREE.MathUtils.smoothstep(t, 4.5, 5.0)) : 0;
    const rushBobY = t >= 2.95 ? Math.abs(Math.sin((t - 2.95) * 11.5)) * -0.016 * (1 - THREE.MathUtils.smoothstep(t, 4.5, 5.0)) : 0;
    this.weapon.cutscenePosePos.lerpVectors(lowPos, hip.pos, raiseK);
    this.weapon.cutscenePosePos.x += rushBobX;
    this.weapon.cutscenePosePos.y += rushBobY;
    this.weapon.cutscenePosePos.z += blastShake * 0.032;
    this.weapon.cutscenePoseRot.set(
      THREE.MathUtils.lerp(lowRot.x, hip.rot.x, raiseK) + blastShake * 0.08,
      THREE.MathUtils.lerp(lowRot.y, hip.rot.y, raiseK),
      THREE.MathUtils.lerp(lowRot.z, hip.rot.z, raiseK)
    );
    this.weapon.opticPower = THREE.MathUtils.smoothstep(t, 1.95, 2.25);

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
