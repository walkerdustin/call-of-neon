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
  yaw = 0; // 0 looks straight down -Z toward SECTOR 04 holographic wall!
  pitch = 0;

  // Smooth camera recoil & hit-flinch offsets
  private recoilPitch = 0;
  private recoilYaw = 0;
  private shakeIntensity = 0;

  private readonly keys = new Set<string>();
  private grounded = true;
  private walkPhase = 0;
  private lastStepHalf = 0;

  private readonly eyeHeight = 1.68;
  private readonly radius = 0.44;
  private readonly walkSpeed = 4.9;
  private readonly sprintSpeed = 7.4;
  private readonly adsSpeed = 2.85;

  private readonly audio: AudioManager;

  constructor(audio: AudioManager) {
    this.audio = audio;

    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
    });
  }

  resetToSpawn(): void {
    this.position.set(0, this.eyeHeight, 9.2);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0.015;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.shakeIntensity = 0;
    this.grounded = true;
  }

  applyMouseDelta(dx: number, dy: number, adsAmount: number): void {
    const sens = THREE.MathUtils.lerp(0.0021, 0.00115, adsAmount);
    this.yaw -= dx * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -1.38, 1.38);
  }

  addRecoilKick(pitchKick: number, yawKick: number): void {
    this.recoilPitch = Math.min(0.14, this.recoilPitch + pitchKick);
    this.recoilYaw = THREE.MathUtils.clamp(this.recoilYaw + yawKick, -0.08, 0.08);
    this.shakeIntensity = Math.min(0.016, this.shakeIntensity + 0.0045);
  }

  addScreenShake(amount: number): void {
    this.shakeIntensity = Math.min(0.04, this.shakeIntensity + amount);
  }

  update(
    dt: number,
    time: number,
    camera: THREE.PerspectiveCamera,
    colliders: THREE.Box3[],
    adsAmount: number,
    controlsLocked: boolean
  ): PlayerMoveSnapshot {
    // Decay recoil & camera shake smoothly
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, Math.min(1, dt * 11));
    this.recoilYaw = THREE.MathUtils.lerp(this.recoilYaw, 0, Math.min(1, dt * 11));
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 0.085);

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

    // Gravity
    this.velocity.y -= 15.5 * dt;

    // Axis-separated sliding collision against walls & ballistic cover
    this.moveWithCollisions(this.velocity.x * dt, 0, colliders);
    this.moveWithCollisions(0, this.velocity.z * dt, colliders);

    this.position.y += this.velocity.y * dt;
    if (this.position.y <= this.eyeHeight) {
      this.position.y = this.eyeHeight;
      this.velocity.y = 0;
      this.grounded = true;
    }

    // Clamp cleanly inside room boundaries
    this.position.x = THREE.MathUtils.clamp(this.position.x, -8.35, 8.35);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -13.1, 13.1);

    // Smooth walking cycle phase & synchronized footsteps!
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

    // Apply camera position + subtle head bob + micro screen shake
    if (!controlsLocked) {
      const headBobAmp = THREE.MathUtils.lerp(0.042, 0.008, adsAmount) * Math.min(1, moveSpeedRatio);
      const headBobY = this.grounded ? Math.abs(Math.sin(this.walkPhase)) * headBobAmp : 0;
      const headBobRoll = this.grounded ? Math.cos(this.walkPhase) * 0.0065 * Math.min(1, moveSpeedRatio) * (1 - adsAmount * 0.8) : 0;

      const shakeX = (Math.sin(time * 73) * 0.6 + Math.cos(time * 119) * 0.4) * this.shakeIntensity;
      const shakeY = (Math.cos(time * 89) * 0.6 + Math.sin(time * 131) * 0.4) * this.shakeIntensity;

      camera.position.set(
        this.position.x + shakeX * 0.4,
        this.position.y + headBobY + shakeY * 0.4,
        this.position.z
      );

      const euler = new THREE.Euler(
        THREE.MathUtils.clamp(this.pitch + this.recoilPitch + shakeY, -1.45, 1.45),
        this.yaw + this.recoilYaw + shakeX,
        headBobRoll,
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
        return; // Blocked on this axis; other axis still slides smoothly!
      }
    }
    this.position.x = nextX;
    this.position.z = nextZ;
  }
}
