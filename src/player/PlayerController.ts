import * as THREE from 'three';
import type { AudioManager } from '../engine/AudioManager';

export interface WalkableSurface {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  getY: (x: number, z: number) => number;
}

export interface PlayerMoveSnapshot {
  sprinting: boolean;
  crouching: boolean;
  moveSpeedRatio: number;
  grounded: boolean;
  walkPhase: number;
  yaw: number;
}

export class PlayerController {
  readonly position = new THREE.Vector3(0, 1.68, 10.6);
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0.02;

  private recoilKickPitch = 0;
  private recoilKickYaw = 0;
  private recoilKickRoll = 0;
  private pendingRecoveryPitch = 0;
  private timeSinceShot = 10;
  private shakeIntensity = 0;

  private readonly keys = new Set<string>();
  private crouchToggled = false;
  private forcedCrouch = false;
  private grounded = true;
  private walkPhase = 0;
  private lastStepHalf = 0;

  private readonly standEyeHeight = 1.68;
  private readonly crouchEyeHeight = 0.92;
  private currentEyeHeight = 1.68;
  private feetY = 0;

  private readonly radius = 0.42;
  private readonly walkSpeed = 5.2;
  private readonly sprintSpeed = 7.8;
  private readonly crouchSpeed = 2.9;
  private readonly adsSpeed = 2.95;
  private sensitivityMultiplier = 1.0;

  // Scratch objects to keep update() 100% allocation-free
  private readonly tmpWishDir = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  private readonly audio: AudioManager;

  constructor(audio: AudioManager) {
    this.audio = audio;

    // Hold Ctrl (ControlLeft / ControlRight) or Toggle C to crouch — with full capture-phase browser shortcut suppression!
    window.addEventListener(
      'keydown',
      (e) => {
        if (
          e.ctrlKey ||
          e.code === 'ControlLeft' ||
          e.code === 'ControlRight' ||
          e.code === 'Space' ||
          e.code === 'Tab'
        ) {
          e.preventDefault();
        }
        if ((e.code === 'KeyC' || e.key.toLowerCase() === 'c') && !e.repeat && !e.ctrlKey) {
          this.crouchToggled = !this.crouchToggled;
        }
        this.keys.add(e.code);
      },
      { capture: true }
    );
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
    });
  }

  resetToSpawn(): void {
    this.feetY = 0;
    this.currentEyeHeight = this.standEyeHeight;
    this.crouchToggled = false;
    this.forcedCrouch = false;
    this.position.set(0, this.standEyeHeight, 10.6);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0.02;
    this.recoilKickPitch = 0;
    this.recoilKickYaw = 0;
    this.recoilKickRoll = 0;
    this.pendingRecoveryPitch = 0;
    this.shakeIntensity = 0;
    this.grounded = true;
  }

  setCrouch(on: boolean): void {
    this.forcedCrouch = on;
    this.crouchToggled = on;
  }

  teleport(x: number, z: number, yaw = 0, pitch = 0, floorY = 0): void {
    this.feetY = floorY;
    this.position.set(x, this.feetY + this.currentEyeHeight, z);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = pitch;
    this.grounded = true;
  }

  setSensitivityMultiplier(mult: number): void {
    this.sensitivityMultiplier = THREE.MathUtils.clamp(mult, 0.25, 3.0);
  }

  applyMouseDelta(dx: number, dy: number, adsAmount: number): void {
    // Filter out rare Chromium Windows pointer-lock bogus spike events (>450px in a single event)
    if (Math.abs(dx) > 450 || Math.abs(dy) > 450) return;

    // Default sensitivity tuned 50% lower than initial build (0.00105 hip / 0.000575 ADS) * user slider multiplier
    const sens = THREE.MathUtils.lerp(0.00105, 0.000575, adsAmount) * this.sensitivityMultiplier;
    this.yaw -= dx * sens;
    const dPitch = -dy * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -1.38, 1.38);
    if (dPitch < 0 && this.pendingRecoveryPitch > 0) {
      this.pendingRecoveryPitch = Math.max(0, this.pendingRecoveryPitch + dPitch);
    }
  }

  addRecoilKick(pitchClimb: number, yawDrift: number, rollPunch: number): void {
    this.timeSinceShot = 0;
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitchClimb * 0.55, -1.38, 1.38);
    this.yaw += yawDrift * 0.65;
    this.pendingRecoveryPitch = Math.min(0.20, this.pendingRecoveryPitch + pitchClimb * 0.44);

    this.recoilKickPitch = Math.min(0.18, this.recoilKickPitch + pitchClimb * 0.78);
    this.recoilKickYaw = THREE.MathUtils.clamp(this.recoilKickYaw + yawDrift * 0.5, -0.08, 0.08);
    this.recoilKickRoll = THREE.MathUtils.clamp(this.recoilKickRoll + rollPunch, -0.06, 0.06);
    this.shakeIntensity = Math.min(0.026, this.shakeIntensity + 0.009);
  }

  addScreenShake(amount: number): void {
    this.shakeIntensity = Math.min(0.048, this.shakeIntensity + amount);
  }

  private sampleGroundY(x: number, z: number, curFeetY: number, surfaces: WalkableSurface[]): number {
    let bestY = 0;
    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i];
      if (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) {
        const sy = s.getY(x, z);
        if (sy <= curFeetY + 0.62 && sy > bestY) {
          bestY = sy;
        }
      }
    }
    return bestY;
  }

  update(
    dt: number,
    time: number,
    camera: THREE.PerspectiveCamera,
    colliders: THREE.Box3[],
    walkableSurfaces: WalkableSurface[],
    adsAmount: number,
    controlsLocked: boolean
  ): PlayerMoveSnapshot {
    this.timeSinceShot += dt;

    const k14 = 1 - Math.exp(-14 * dt);
    const k13 = 1 - Math.exp(-13 * dt);
    this.recoilKickPitch = THREE.MathUtils.lerp(this.recoilKickPitch, 0, k14);
    this.recoilKickYaw = THREE.MathUtils.lerp(this.recoilKickYaw, 0, k14);
    this.recoilKickRoll = THREE.MathUtils.lerp(this.recoilKickRoll, 0, k13);
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 0.095);

    if (this.timeSinceShot > 0.13 && this.pendingRecoveryPitch > 0.0005) {
      const rec = this.pendingRecoveryPitch * (1 - Math.exp(-7.2 * dt));
      this.pitch = THREE.MathUtils.clamp(this.pitch - rec, -1.38, 1.38);
      this.pendingRecoveryPitch -= rec;
    }

    let forwardIn = 0;
    let rightIn = 0;
    let sprinting = false;
    let crouching =
      this.forcedCrouch ||
      this.crouchToggled ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight');

    if (!controlsLocked) {
      if (this.keys.has('KeyW')) forwardIn += 1;
      if (this.keys.has('KeyS')) forwardIn -= 1;
      if (this.keys.has('KeyD')) rightIn += 1;
      if (this.keys.has('KeyA')) rightIn -= 1;

      if (this.keys.has('ShiftLeft') && forwardIn > 0 && adsAmount < 0.25 && this.grounded) {
        sprinting = true;
        crouching = false;
        this.crouchToggled = false;
        this.forcedCrouch = false;
      }

      if (this.keys.has('Space') && this.grounded) {
        if (crouching) {
          crouching = false;
          this.crouchToggled = false;
          this.forcedCrouch = false;
        } else {
          this.velocity.y = 5.6;
          this.grounded = false;
        }
      }
    }

    const targetEye = crouching ? this.crouchEyeHeight : this.standEyeHeight;
    this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, targetEye, 1 - Math.exp(-16 * dt));

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    this.tmpForward.set(-sinY, 0, -cosY);
    this.tmpRight.set(cosY, 0, -sinY);
    this.tmpWishDir.set(0, 0, 0).addScaledVector(this.tmpForward, forwardIn).addScaledVector(this.tmpRight, rightIn);
    const hasWish = this.tmpWishDir.lengthSq() > 0;
    if (hasWish) this.tmpWishDir.normalize();

    const baseSpeed = crouching
      ? this.crouchSpeed
      : sprinting
        ? this.sprintSpeed
        : this.walkSpeed;
    const maxSpeed = THREE.MathUtils.lerp(baseSpeed, Math.min(baseSpeed, this.adsSpeed), adsAmount);

    // Framerate-independent crisp acceleration & fast stopping (eliminates sluggish/floaty WASD feel at 40 FPS!)
    const accelRate = this.grounded ? (hasWish ? 18.5 : 23.0) : 5.5;
    const accelAlpha = 1 - Math.exp(-accelRate * dt);
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, this.tmpWishDir.x * maxSpeed, accelAlpha);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, this.tmpWishDir.z * maxSpeed, accelAlpha);
    this.velocity.y -= 16.0 * dt;

    this.moveWithCollisions(this.velocity.x * dt, 0, colliders, walkableSurfaces);
    this.moveWithCollisions(0, this.velocity.z * dt, colliders, walkableSurfaces);

    const groundY = this.sampleGroundY(this.position.x, this.position.z, this.feetY, walkableSurfaces);
    const wasGrounded = this.grounded;

    if (this.grounded && this.velocity.y <= 0 && Math.abs(groundY - this.feetY) <= 0.55) {
      this.feetY = THREE.MathUtils.lerp(this.feetY, groundY, 1 - Math.exp(-26 * dt));
      this.velocity.y = 0;
      this.grounded = true;
    } else {
      this.feetY += this.velocity.y * dt;
      if (this.feetY <= groundY) {
        if (!wasGrounded && this.velocity.y < -3.5) {
          this.audio.playFootstep(true);
          this.addScreenShake(0.008);
        }
        this.feetY = groundY;
        this.velocity.y = 0;
        this.grounded = true;
      } else {
        this.grounded = false;
      }
    }

    this.position.y = this.feetY + this.currentEyeHeight;
    this.position.x = THREE.MathUtils.clamp(this.position.x, -11.3, 9.45);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -21.0, 18.8);

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const moveSpeedRatio = THREE.MathUtils.clamp(horizSpeed / this.walkSpeed, 0, 1.4);

    if (this.grounded && horizSpeed > 0.45 && !controlsLocked) {
      const cadence = sprinting ? 12.6 : crouching ? 6.6 : 8.8;
      this.walkPhase += dt * cadence * Math.min(1.2, horizSpeed / this.walkSpeed);
      const halfCycle = Math.floor(this.walkPhase / Math.PI);
      if (halfCycle !== this.lastStepHalf) {
        this.lastStepHalf = halfCycle;
        if (!crouching || halfCycle % 2 === 0) {
          this.audio.playFootstep(sprinting);
        }
      }
    }

    if (!controlsLocked) {
      const headBobAmp = THREE.MathUtils.lerp(crouching ? 0.022 : 0.044, 0.008, adsAmount) * Math.min(1, moveSpeedRatio);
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

      this.tmpEuler.set(
        THREE.MathUtils.clamp(this.pitch + this.recoilKickPitch + shakeY, -1.45, 1.45),
        this.yaw + this.recoilKickYaw + shakeX,
        headBobRoll + this.recoilKickRoll,
        'YXZ'
      );
      camera.quaternion.setFromEuler(this.tmpEuler);
    }

    return {
      sprinting,
      crouching,
      moveSpeedRatio,
      grounded: this.grounded,
      walkPhase: this.walkPhase,
      yaw: this.yaw,
    };
  }

  private moveWithCollisions(
    dx: number,
    dz: number,
    colliders: THREE.Box3[],
    surfaces: WalkableSurface[]
  ): void {
    const nextX = this.position.x + dx;
    const nextZ = this.position.z + dz;
    const nextGroundY = this.sampleGroundY(nextX, nextZ, this.feetY, surfaces);
    const lowY = Math.max(this.feetY, nextGroundY) + 0.35;
    const highY = Math.max(this.feetY, nextGroundY) + this.currentEyeHeight + 0.12;

    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i];
      if (highY < box.min.y || lowY > box.max.y) continue;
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
