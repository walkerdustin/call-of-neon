import * as THREE from 'three';
import type { AudioManager } from '../engine/AudioManager';
import type { PostFXPipeline } from '../engine/PostFX';
import type { KillhouseData } from '../world/KillhouseLevel';
import type { WeaponSystem } from '../weapon/WeaponSystem';
import type { DroneManager, DroneUnit } from '../entities/DroneManager';
import type { CombatVFX } from '../effects/CombatVFX';
import type { PlayerController } from '../player/PlayerController';

/**
 * HIGH-IMPACT 5-SECOND BLACK OPS 4 TRAILER HOOK (Zero-Cut Transition into Live 6-Drone Combat!):
 *  0.00s - 1.05s: Emergency crimson strobe blackout + low crouch breach rise + blast-door spark burst + bass riser
 *  1.05s - 2.10s: Sequential floodlight breaker slams + dramatic hero M4A1 Draw/Bolt-Rack + EOTech ignition
 *  2.10s - 3.85s: 3-DRONE SWARM BREACH from ceiling hatches + converging triple red targeting lasers + LIVE NEAR-MISS VOLLEY
 *                 blasting concrete cover right in front of the player in sparks, smoke & camera shockwave!
 *  3.85s - 5.00s: Overwatch tactical callout, letterbox snaps open, 6 drones live & Security Override armed — ZERO CUT!
 */
export class TrailerCutscene {
  active = false;
  private elapsed = 0;
  private readonly duration = 5.0;

  private swarmDrones: DroneUnit[] = [];
  private firedFlags = new Set<string>();

  private readonly visorEl = document.getElementById('visor-boot-overlay')!;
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
    this.captionEl.classList.remove('visible');

    this.player.resetToSpawn();
    this.weapon.refillAmmo();
    this.weapon.setActiveWeaponImmediate('rifle');
    this.weapon.cutsceneMode = true;
    this.weapon.opticPower = 0.0;

    // Plunge complex into tense emergency red blackout
    this.level.setAllLightsPower(0.03);
    this.level.emergencyLight.intensity = 24;

    const hip = this.weapon.getHipPose();
    this.weapon.cutscenePosePos.copy(hip.pos).add(new THREE.Vector3(0.0, -0.34, 0.0));
    this.weapon.cutscenePoseRot.set(-0.24, 0.14, 0.08);

    this.swarmDrones = this.drones.spawnCutsceneSwarm();
    this.audio.play('cutscene_riser', 0.96, 1.0, true);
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

    // Violent emergency crimson strobe early, fading into combat lighting
    const emergFade = 1 - THREE.MathUtils.smoothstep(t, 1.25, 2.2);
    this.level.emergencyLight.intensity = (20 + 18 * Math.sin(t * 22)) * emergFade + 3.0;

    // 1. Breach Blast Sparks + Sequential Overhead Floodlight Breaker Slams!
    if (t >= 0.35) {
      this.once('breachBlast', () => {
        this.audio.play('drone_explode', 0.62, 0.78, true);
        this.vfx.spawnImpact(new THREE.Vector3(0, 2.4, -13.2), new THREE.Vector3(0, 0, 1), true);
        this.vfx.spawnMuzzleSmoke(new THREE.Vector3(0, 2.0, -12.6), new THREE.Vector3(0, 0.2, 1));
      });
    }
    if (t >= 0.65) {
      this.once('light0', () => {
        this.level.setLightBankPower(0, 1.0);
        this.audio.play('cutscene_lights', 0.88, 0.94, true);
      });
    }
    if (t >= 1.02) {
      this.once('light1', () => {
        this.level.setLightBankPower(1, 1.0);
        this.audio.play('cutscene_lights', 0.92, 1.02, true);
      });
    }
    if (t >= 1.38) {
      this.once('light2', () => {
        this.level.setLightBankPower(2, 1.0);
        this.audio.play('cutscene_lights', 0.95, 1.10, true);
      });
    }

    // 2. Visor HUD Ignition + Overwatch Urgent Breach Callout
    if (t >= 1.10) {
      this.once('visor', () => {
        this.visorEl.classList.add('active');
        this.audio.play('cutscene_visor', 0.78, 1.0, true);
        this.audio.play('voice_hook', 0.94, 1.0, true);
        this.captionTextEl.textContent = 'Hostile drone swarm breach! Use cover — hit the Security Override!';
        this.captionEl.classList.add('visible');
      });
    }
    if (t >= 3.85) this.once('visorOff', () => this.visorEl.classList.remove('active'));
    if (t >= 4.45) this.once('barsOpen', () => document.body.classList.remove('cinematic-bars'));
    if (t >= 4.55) this.once('captionOff', () => this.captionEl.classList.remove('visible'));

    // 3. Dynamic Breach Camera: Low Crouch Rise -> Aggressive Push -> Near-Miss Impact Flinch!
    const riseT = THREE.MathUtils.smoothstep(t, 0.05, 1.85);
    const pushT = THREE.MathUtils.smoothstep(t, 0.4, 3.2);
    const camZ = THREE.MathUtils.lerp(11.6, 10.6, pushT);
    const camY = THREE.MathUtils.lerp(1.12, 1.68, riseT);

    // Dual kinetic camera impacts: hatch breach (2.15s) + near-miss drone explosion on cover right in front of you (3.42s)!
    const hatchShake = t >= 2.15 && t < 2.75 ? Math.exp(-(t - 2.15) * 8.0) : 0;
    const blastImpact = t >= 3.42 && t < 4.25 ? Math.exp(-(t - 3.42) * 5.2) : 0;
    const totalShake = hatchShake * 0.55 + blastImpact * 1.45;

    const shakeX = Math.sin(t * 95) * 0.024 * totalShake;
    const shakeY = Math.cos(t * 112) * 0.020 * totalShake;
    const flinchRoll = Math.sin(t * 42) * 0.045 * blastImpact;

    // Dramatic upward glance at ceiling hatches as 3 drones dive out, tracking lead drone down!
    const glancePitch =
      THREE.MathUtils.smoothstep(t, 1.85, 2.30) * (1 - THREE.MathUtils.smoothstep(t, 2.65, 3.35)) * 0.20;

    camera.position.set(Math.sin(t * 2.1) * 0.015 + shakeX * 0.5, camY + shakeY * 0.5, camZ);
    camera.quaternion.setFromEuler(
      new THREE.Euler(0.02 + glancePitch + shakeY, shakeX * 0.9, flinchRoll + Math.sin(t * 1.5) * 0.008, 'YXZ')
    );

    const zoomBump = THREE.MathUtils.smoothstep(t, 3.05, 3.45) * (1 - THREE.MathUtils.smoothstep(t, 4.25, 5.0));
    camera.fov = THREE.MathUtils.lerp(68, 76, THREE.MathUtils.smoothstep(t, 3.9, 5.0)) - zoomBump * 9.0;
    camera.updateProjectionMatrix();

    this.postfx.setChromaticPulse(totalShake * 1.3);
    this.postfx.setVignetteDarkness(0.58 - THREE.MathUtils.smoothstep(t, 4.2, 5.0) * 0.08 + blastImpact * 0.22);

    // 4. HERO M4A1 SKELETAL DRAW + BOLT RACK + EOTECH IGNITION (1.25s -> 2.10s)
    const hip = this.weapon.getHipPose();
    const lowPos = hip.pos.clone().add(new THREE.Vector3(0.0, -0.34, 0.0));
    const lowRot = new THREE.Euler(-0.24, 0.14, 0.08);

    if (t >= 1.25) {
      this.once('skelDraw', () => {
        this.weapon.playDrawAnimation(1.05);
        this.audio.play('bolt_rack', 0.96, 0.96, true);
      });
    }

    const raiseK = THREE.MathUtils.smoothstep(t, 1.22, 1.92);
    this.weapon.cutscenePosePos.lerpVectors(lowPos, hip.pos, raiseK);
    this.weapon.cutscenePosePos.z += blastImpact * 0.036;
    this.weapon.cutscenePosePos.y -= blastImpact * 0.018;
    this.weapon.cutscenePoseRot.set(
      THREE.MathUtils.lerp(lowRot.x, hip.rot.x, raiseK) + blastImpact * 0.09,
      THREE.MathUtils.lerp(lowRot.y, hip.rot.y, raiseK),
      THREE.MathUtils.lerp(lowRot.z, hip.rot.z, raiseK) - blastImpact * 0.06
    );
    this.weapon.opticPower = THREE.MathUtils.smoothstep(t, 1.80, 2.08);

    // 5. TRIPLE DRONE CEILING HATCH BREACH + CONVERGING LASERS + EXPLOSIVE COVER NEAR-MISS!
    if (t >= 2.15) {
      this.once('hatchSparks', () => {
        this.audio.play('drone_explode', 0.55, 1.15, true);
        for (const d of this.swarmDrones) {
          this.vfx.spawnImpact(d.hatchStart, new THREE.Vector3(0, -1, 0), true);
        }
      });
    }

    const targets = [
      new THREE.Vector3(0.0, 2.45, -1.8),
      new THREE.Vector3(-4.2, 3.10, -4.6),
      new THREE.Vector3(4.5, 3.20, -4.2),
    ];

    for (let i = 0; i < this.swarmDrones.length; i++) {
      const d = this.swarmDrones[i];
      const stagger = i * 0.18;
      const dropK = THREE.MathUtils.smoothstep(t, 2.05 + stagger, 2.85 + stagger);
      const hover = targets[i].clone();
      hover.y += Math.sin(t * 4.0 + i * 2.1) * 0.14;
      hover.x += Math.cos(t * 2.4 + i) * 0.25 * dropK;

      d.position.lerpVectors(d.hatchStart, hover, dropK);
      d.root.position.copy(d.position);
      d.root.lookAt(camera.position.x, camera.position.y - 0.15, camera.position.z);
      d.root.updateMatrixWorld(true);

      // All 3 drones snap triple crimson targeting beams sweeping straight onto your visor!
      if (t >= 2.75 + stagger * 0.5) {
        if (i === 0) {
          this.once('tripleLock', () => {
            this.audio.play('drone_lockon', 0.96, 0.95, true);
          });
        }
        const sweepK = THREE.MathUtils.clamp((t - (2.75 + stagger * 0.5)) / 0.55, 0, 1);
        const sideSign = i === 1 ? -1 : i === 2 ? 1 : 0;
        const sweepX = THREE.MathUtils.lerp(sideSign * 3.2 + (i === 0 ? -1.8 : 0), sideSign * 0.18, 1 - Math.pow(1 - sweepK, 3));
        const sweepY = THREE.MathUtils.lerp(0.95, camera.position.y - 0.22, sweepK);
        const laserTarget = new THREE.Vector3(sweepX, sweepY, camera.position.z - 0.4);
        const pulse = 0.75 + 0.25 * Math.sin(t * 52 + i);
        this.drones.aimDroneLaser(d, laserTarget, pulse);
      } else {
        d.laserBeam.visible = false;
      }
    }

    // 6. THE TRAILER HOOK MOMENT (3.42s): Lead Drone fires live burst slamming into the center barrier right in front of you!
    if (t >= 3.42 && this.swarmDrones[0]) {
      this.once('nearMissShot1', () => {
        const lead = this.swarmDrones[0];
        const eyeW = new THREE.Vector3();
        if (lead.eyeMesh) lead.eyeMesh.getWorldPosition(eyeW);
        else eyeW.copy(lead.position);

        const impactPt = new THREE.Vector3(0.45, 1.15, 4.65);
        this.vfx.spawnTracer(eyeW, impactPt, true);
        this.vfx.spawnImpact(impactPt, new THREE.Vector3(0, 0.4, 1).normalize(), true);
        this.vfx.spawnDroneExplosion(new THREE.Vector3(0.45, 1.35, 4.75));
        this.audio.play('drone_fire', 0.98, 0.92, true);
        this.audio.play('drone_explode', 0.85, 1.12, true);
      });
    }
    if (t >= 3.62 && this.swarmDrones[1]) {
      this.once('nearMissShot2', () => {
        const flank = this.swarmDrones[1];
        const eyeW = new THREE.Vector3();
        if (flank.eyeMesh) flank.eyeMesh.getWorldPosition(eyeW);
        else eyeW.copy(flank.position);
        const impactPt = new THREE.Vector3(-2.6, 1.12, 5.25);
        this.vfx.spawnTracer(eyeW, impactPt, true);
        this.vfx.spawnImpact(impactPt, new THREE.Vector3(0.2, 0.3, 1).normalize(), true);
        this.audio.play('drone_fire', 0.90, 1.04, true);
      });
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
