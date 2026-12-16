import * as THREE from 'three';
import type { AudioManager } from '../engine/AudioManager';

export interface PlayerMoveSnapshot {
  sprinting: boolean;
  moveSpeedRatio: number;
  grounded: boolean;
  walkPhase: number;
  yaw: number;
}

export class PlayerController {
  readonly position = new THREE.Vector3(0, 1.68, 9.2);
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0.025;

  // Real Call of Duty persistent camera climb + snappy recoil kick & roll punch!
  private recoilKickPitch = 0;
  private recoilKickYaw = 0;
  private recoilKickRoll = 0;
  private pendingRecoveryPitch = 0;
  private timeSinceShot = 10;
  private shakeIntensity = 0;

  private readonly keys = new Set<string>();
  private grounded = true;
  private walkPhase = 0;
  private lastStepHalf = 0;

  private readonly eyeHeight = 1.68;
  private readonly radius = 0.44;
  private readonly walkSpeed = 5.0;
  private readonly sprintSpeed = 7.5;
  private readonly adsSpeed = 2.85;

  private readonly audio: AudioManager;

  constructor(audio: AudioManager) {
    this.audio = audio;

    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  resetToSpawn(): void {
    this.position.set(0, this.eyeHeight, 9.2);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0.025;
    this.recoilKickPitch = 0;
    this.recoilKickYaw = 0;
    this.recoilKickRoll = 0;
    this.pendingRecoveryPitch = 0;
    this.shakeIntensity = 0;
    this.grounded = true;
  }

  applyMouseDelta(dx: number, dy: number, adsAmount: number): void {
    const sens = THREE.MathUtils.lerp(0.0021, 0.00115, adsAmount);
    this.yaw -= dx * sens;
    const dPitch = -dy * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -1.38, 1.38);
    // If player actively pulls down to control spray, consume pending auto-recovery so it feels 100% natural!
    if (dPitch < 0 && this.pendingRecoveryPitch > 0) {
      this.pendingRecoveryPitch = Math.max(0, this.pendingRecoveryPitch + dPitch);
    }
  }

  /**
   * Authentic Call of Duty recoil:
   *  - Immediate persistent camera climb (pull down to stay on target!)
   *  - Snappy punchy transient camera kick + roll jolt + micro screen shake
   */
  addRecoilKick(pitchClimb: number, yawDrift: number, rollPunch: number): void {
    this.timeSinceShot = 0;
    // Persistent climb that actually moves your aim upward on sustained fire!
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitchClimb * 0.55, -1.38, 1.38);
    this.yaw += yawDrift * 0.65;
    this.pendingRecoveryPitch = Math.min(0.18, this.pendingRecoveryPitch + pitchClimb * 0.42);

    // Punchy immediate visual camera kick + roll jolt!
    this.recoilKickPitch = Math.min(0.16, this.recoilKickPitch + pitchClimb * 0.72);
    this.recoilKickYaw = THREE.MathUtils.clamp(this.recoilKickYaw + yawDrift * 0.5, -0.08, 0.08);
    this.recoilKickRoll = THREE.MathUtils.clamp(this.recoilKickRoll + rollPunch, -0.055, 0.055);
    this.shakeIntensity = Math.min(0.024, this.shakeIntensity + 0.0085);
  }

  addScreenShake(amount: number): void {
    this.shakeIntensity = Math.min(0.045, this.shakeIntensity + amount);
  }

  update(
    dt: number,
    time: number,
    camera: THREE.PerspectiveCamera,
    colliders: THREE.Box3[],
    adsAmount: number,
    controlsLocked: boolean
  ): PlayerMoveSnapshot {
    this.timeSinceShot += dt;

    // Transient kick decays briskly; gentle recoil recovery settles after releasing trigger!
    this.recoilKickPitch = THREE.MathUtils.lerp(this.recoilKickPitch, 0, Math.min(1, dt * 14));
    this.recoilKickYaw = THREE.MathUtils.lerp(this.recoilKickYaw, 0, Math.min(1, dt * 14));
    this.recoilKickRoll = THREE.MathUtils.lerp(this.recoilKickRoll, 0, Math.min(1, dt * 13));
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 0.095);

    if (this.timeSinceShot > 0.14 && this.pendingRecoveryPitch > 0.0005) {
      const rec = this.pendingRecoveryPitch * Math.min(1, dt * 6.5);
      this.pitch = THREE.MathUtils.clamp(this.pitch - rec, -1.38, 1.38);
      this.pendingRecoveryPitch -= rec;
    }

    let forwardIn = 0;
    let rightIn = 0;
    let sprinting = false;

    if (!controlsLocked) {
      if (this.keys.has('KeyW')) forwardIn += 1;
      if (this.keys.has('KeyS')) forwardIn -= 1;
      if (this.keys.has('KeyD')) rightIn += 1;
      if (this.keys.has('KeyA')) rightIn -= 1;

      sprinting =
        this.keys.has('ShiftLeft') &&
        forwardIn > 0 &&
        adsAmount < 0.25 &&
        this.grounded;

      if (this.keys.has('Space') && this.grounded) {
        this.velocity.y = 5.4;
        this.grounded = false;
      }
    }

    const wishDir = new THREE.Vector3();
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    wishDir.addScaledVector(forward, forwardIn).addScaledVector(right, rightIn);
    if (wishDir.lengthSq() > 0) wishDir.normalize();

    const maxSpeed = sprinting
      ? this.sprintSpeed
      : THREE.MathUtils.lerp(this.walkSpeed, this.adsSpeed, adsAmount);

    const accel = this.grounded ? 14.0 : 4.5;
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishDir.x * maxSpeed, Math.min(1, dt * accel));
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishDir.z * maxSpeed, Math.min(1, dt * accel));
    this.velocity.y -= 15.5 * dt;

    this.moveWithCollisions(this.velocity.x * dt, 0, colliders);
    this.moveWithCollisions(0, this.velocity.z * dt, colliders);

    this.position.y += this.velocity.y * dt;
    if (this.position.y <= this.eyeHeight) {
      this.position.y = this.eyeHeight;
      this.velocity.y = 0;
      this.grounded = true;
    }

    this.position.x = THREE.MathUtils.clamp(this.position.x, -8.35, 8.35);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -13.1, 13.1);

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const moveSpeedRatio = THREE.MathUtils.clamp(horizSpeed / this.walkSpeed, 0, 1.4);

    if (this.grounded && horizSpeed > 0.45 && !controlsLocked) {
      const cadence = sprinting ? 12.6 : 8.8;
      this.walkPhase += dt * cadence * Math.min(1.2, horizSpeed / this.walkSpeed);
      const halfCycle = Math.floor(this.walkPhase / Math.PI);
      if (halfCycle !== this.lastStepHalf) {
        this.lastStepHalf = halfCycle;
        this.audio.playFootstep(sprinting);
      }
    }

    if (!controlsLocked) {
      const headBobAmp = THREE.MathUtils.lerp(0.044, 0.008, adsAmount) * Math.min(1, moveSpeedRatio);
      const headBobY = this.grounded ? Math.abs(Math.sin(this.walkPhase)) * headBobAmp : 0;
      const headBobRoll = this.grounded
        ? Math.cos(this.walkPhase) * 0.007 * Math.min(1, moveSpeedRatio) * (1 - adsAmount * 0.8)
        : 0;

      const shakeX = (Math.sin(time * 78) * 0.6 + Math.cos(time * 124) * 0.4) * this.shakeIntensity;
      const shakeY = (Math.cos(time * 92) * 0.6 + Math.sin(time * 136) * 0.4) * this.shakeIntensity;

      camera.position.set(
        this.position.x + shakeX * 0.4,
        this.position.y + headBobY + shakeY * 0.4,
        this.position.z
      );

      const euler = new THREE.Euler(
        THREE.MathUtils.clamp(this.pitch + this.recoilKickPitch + shakeY, -1.45, 1.45),
        this.yaw + this.recoilKickYaw + shakeX,
        headBobRoll + this.recoilKickRoll,
        'YXZ'
      );
      camera.quaternion.setFromEuler(euler);
    }

    return {
      sprinting,
      moveSpeedRatio,
      grounded: this.grounded,
      walkPhase: this.walkPhase,
      yaw: this.yaw,
    };
  }

  private moveWithCollisions(dx: number, dz: number, colliders: THREE.Box3[]): void {
    const nextX = this.position.x + dx;
    const nextZ = this.position.z + dz;
    const feetY = this.position.y - this.eyeHeight + 0.15;
    const headY = this.position.y + 0.15;

    for (const box of colliders) {
      if (headY < box.min.y || feetY > box.max.y) continue;
      if (
        nextX + this.radius > box.min.x &&
        nextX - this.radius < box.max.x &&
        nextZ + this.radius > box.min.z &&
        nextZ - this.radius < box.max.z
      ) {
        return;
      }
    }
    this.position.x = nextX;
    this.position.z = nextZ;
  }
}
