import * as THREE from 'three';
import type { LoadedAssets } from '../engine/AssetLoader';
import type { AudioManager } from '../engine/AudioManager';
import { createHoloOpticMaterial } from '../shaders/HoloOpticMaterial';

export interface WeaponStateSnapshot {
  ammo: number;
  maxAmmo: number;
  reserve: number;
  adsAmount: number;
  isReloading: boolean;
  isInspecting: boolean;
  spread: number;
}

interface PooledBrassShell {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  active: boolean;
  life: number;
}

export class WeaponSystem {
  readonly viewmodelScene = new THREE.Scene();
  readonly viewmodelCamera: THREE.PerspectiveCamera;
  readonly rig = new THREE.Group();

  private readonly weaponRoot: THREE.Object3D;
  private readonly chargingHandle: THREE.Object3D | null;
  private readonly leftArm: THREE.Object3D | null;
  private readonly muzzlePoint: THREE.Object3D | null;
  private readonly ejectPoint: THREE.Object3D | null;

  private readonly holoMat: THREE.ShaderMaterial;
  private readonly ammoCanvas: HTMLCanvasElement;
  private readonly ammoCtx: CanvasRenderingContext2D;
  private readonly ammoTex: THREE.CanvasTexture;

  readonly muzzleFlashMesh: THREE.Group;
  private readonly muzzleVmLight: THREE.PointLight;
  readonly muzzleWorldLight: THREE.PointLight;

  private readonly chgBasePos = new THREE.Vector3();
  private readonly leftArmBasePos = new THREE.Vector3();
  private readonly leftArmBaseRot = new THREE.Euler();

  // Tuned first-person hipfire & crystal-clear curved-arch BO4 ADS poses!
  private readonly hipPos = new THREE.Vector3(0.175, -0.195, -0.35);
  private readonly hipRot = new THREE.Euler(0.015, 0.032, -0.015);
  private readonly adsPos = new THREE.Vector3(0.0, -0.145, -0.175);
  private readonly adsRot = new THREE.Euler(0.0, 0.0, 0.0);

  ammo = 30;
  readonly maxAmmo = 30;
  reserve = 180;
  private readonly fireInterval = 60 / 680; // Heavy punchy 680 RPM BO4 Rampart 17 / SCAR-H cadence!
  private fireCooldown = 0;
  private burstShotCount = 0;
  private timeSinceLastShot = 10;

  adsAmount = 0;
  private adsVel = 0;
  private wasAiming = false;

  private sprintAmount = 0;
  private walkBlend = 0;
  private walkPhase = 0;
  private swayX = 0;
  private swayY = 0;

  // VISCERAL MODERN WARFARE / BLACK OPS 4 MULTI-AXIS RECOIL SPRINGS!
  private recoilZ = 0;
  private recoilZVel = 0;
  private recoilPitch = 0;
  private recoilPitchVel = 0;
  private recoilYaw = 0;
  private recoilYawVel = 0;
  private recoilRoll = 0;
  private recoilRollVel = 0;
  private fovKick = 0;
  private flashTimer = 0;

  isReloading = false;
  private reloadTimer = 0;
  private readonly reloadDuration = 1.95;
  private reloadStage = 0;

  isInspecting = false;
  private inspectTimer = 0;
  private readonly inspectDuration = 3.2;

  cutsceneMode = false;
  cutscenePosePos = new THREE.Vector3();
  cutscenePoseRot = new THREE.Euler();
  cutsceneRackProgress = 0;
  opticPower = 1.0;

  // Pre-allocated pool of 20 real 3D 414-poly brass shell casings (ZERO runtime allocation!)
  private readonly shells: PooledBrassShell[] = [];
  private shellCursor = 0;

  private readonly audio: AudioManager;

  constructor(
    assets: LoadedAssets,
    audio: AudioManager,
    worldScene: THREE.Scene
  ) {
    this.audio = audio;
    this.viewmodelCamera = new THREE.PerspectiveCamera(
      52,
      window.innerWidth / window.innerHeight,
      0.015,
      12
    );
    this.viewmodelScene.environment = assets.weaponEnvMap;
    this.viewmodelScene.environmentIntensity = 0.85;

    // Grounded, realistic 3-point military lighting for our sculpted two-tone FN SCAR-H!
    const vmKey = new THREE.DirectionalLight(0xf2f4f8, 1.85);
    vmKey.position.set(1.5, 2.8, 1.4);
    this.viewmodelScene.add(vmKey);

    const vmRimCool = new THREE.DirectionalLight(0x88bce6, 0.95);
    vmRimCool.position.set(-2.2, 1.2, -1.6);
    this.viewmodelScene.add(vmRimCool);

    const vmWarmFill = new THREE.DirectionalLight(0xffcb90, 0.65);
    vmWarmFill.position.set(1.8, -0.5, -1.0);
    this.viewmodelScene.add(vmWarmFill);

    this.viewmodelScene.add(new THREE.HemisphereLight(0x708498, 0x1c1a18, 0.65));

    this.viewmodelCamera.add(this.rig);
    this.viewmodelScene.add(this.viewmodelCamera);

    // Clone our real artist-sculpted FN SCAR-H + Curved BO4 Reflex Sight GLB!
    this.weaponRoot = assets.models.rifle.scene.clone(true);
    this.rig.add(this.weaponRoot);

    this.ammoCanvas = document.createElement('canvas');
    this.ammoCanvas.width = 256;
    this.ammoCanvas.height = 128;
    this.ammoCtx = this.ammoCanvas.getContext('2d')!;
    this.ammoTex = new THREE.CanvasTexture(this.ammoCanvas);
    this.ammoTex.colorSpace = THREE.SRGBColorSpace;
    this.redrawAmmoScreen();

    this.holoMat = createHoloOpticMaterial();

    this.weaponRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.name === 'OpticLens') {
        obj.material = this.holoMat;
        obj.renderOrder = 20;
        return;
      }
      if (obj.name === 'AmmoScreen') {
        obj.material = new THREE.MeshStandardMaterial({
          map: this.ammoTex,
          emissiveMap: this.ammoTex,
          emissive: new THREE.Color(0xffffff),
          emissiveIntensity: 1.35,
          roughness: 0.16,
          metalness: 0.1,
        });
        return;
      }

      const m = (obj.material as THREE.MeshStandardMaterial).clone();
      obj.material = m;
      const mn = m.name || '';
      if (mn === 'scar Material') {
        // Keep artist's baked FN SCAR Albedo + NormalGL + ORM maps — just refine specular intensity!
        m.envMapIntensity = 1.2;
      } else if (mn === 'OpticAnodized') {
        m.color.setHex(0x16181c);
        m.metalness = 0.78;
        m.roughness = 0.42;
        m.envMapIntensity = 0.9;
      } else if (mn === 'OperatorSleeve' || mn === 'TacticalGlove') {
        m.normalMap = assets.textures.fabric.normalMap;
        m.roughnessMap = assets.textures.fabric.roughnessMap;
        m.normalScale = new THREE.Vector2(0.85, 0.85);
        m.color.setHex(mn === 'OperatorSleeve' ? 0x1d2126 : 0x17191d);
        m.metalness = 0.0;
        m.roughness = 0.93;
        m.envMapIntensity = 0.25;
      } else if (mn === 'KnuckleArmor') {
        m.color.setHex(0x23262c);
        m.metalness = 0.28;
        m.roughness = 0.54;
      }
    });

    this.chargingHandle = this.weaponRoot.getObjectByName('ChargingHandle') ?? null;
    this.leftArm = this.weaponRoot.getObjectByName('LeftArm') ?? null;
    this.muzzlePoint = this.weaponRoot.getObjectByName('MuzzlePoint') ?? null;
    this.ejectPoint = this.weaponRoot.getObjectByName('EjectPoint') ?? null;

    if (this.chargingHandle) this.chgBasePos.copy(this.chargingHandle.position);
    if (this.leftArm) {
      this.leftArmBasePos.copy(this.leftArm.position);
      this.leftArmBaseRot.copy(this.leftArm.rotation);
    }

    // Measure exact OpticLens center so ADS places the razor-thin curved arch & 1-MOA red dot DEAD CENTER!
    this.weaponRoot.updateMatrixWorld(true);
    const lensObj = this.weaponRoot.getObjectByName('OpticLens');
    if (lensObj) {
      const box = new THREE.Box3().setFromObject(lensObj);
      const center = new THREE.Vector3();
      box.getCenter(center);
      // Place eye cleanly 14.5cm behind the curved reflex window for wide-open BO4 Coyote/ELO sight picture!
      this.adsPos.set(-center.x, -center.y, -0.145 - center.z);
    }

    // Sculpted multi-plane HDR Muzzle Flash
    this.muzzleFlashMesh = this.buildMuzzleFlash();
    this.muzzleFlashMesh.visible = false;
    if (this.muzzlePoint) {
      this.muzzlePoint.add(this.muzzleFlashMesh);
    }

    // Pre-attached muzzle lights (ZERO runtime scene add/remove!)
    this.muzzleVmLight = new THREE.PointLight(0xffaa44, 0, 2.8, 2);
    if (this.muzzlePoint) {
      this.muzzlePoint.add(this.muzzleVmLight);
    }
    this.muzzleWorldLight = new THREE.PointLight(0xffa43c, 0, 13, 1.7);
    worldScene.add(this.muzzleWorldLight);

    // Pre-allocate 20 real 3D brass shell casings (enari_shell.glb) in viewmodelCamera!
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xdcb04c,
      metalness: 0.94,
      roughness: 0.24,
    });
    for (let i = 0; i < 20; i++) {
      const shell = assets.models.brassShell.scene.clone(true);
      shell.scale.setScalar(0.011);
      shell.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = brassMat;
      });
      shell.visible = false;
      this.viewmodelCamera.add(shell);
      this.shells.push({
        mesh: shell,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        active: false,
        life: 0,
      });
    }
  }

  private buildMuzzleFlash(): THREE.Group {
    const grp = new THREE.Group();
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 124);
    grad.addColorStop(0.0, 'rgba(255, 255, 245, 1.0)');
    grad.addColorStop(0.24, 'rgba(255, 205, 95, 0.95)');
    grad.addColorStop(0.58, 'rgba(255, 110, 25, 0.42)');
    grad.addColorStop(1.0, 'rgba(255, 50, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    ctx.save();
    ctx.translate(128, 128);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 4);
      const sg = ctx.createLinearGradient(-122, 0, 122, 0);
      sg.addColorStop(0, 'rgba(255,110,20,0)');
      sg.addColorStop(0.5, 'rgba(255,248,210,0.96)');
      sg.addColorStop(1, 'rgba(255,110,20,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(-122, -12, 244, 24);
    }
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: new THREE.Color(2.6, 1.9, 1.0),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const frontPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.19), mat);
    frontPlane.position.z = -0.04;
    grp.add(frontPlane);

    const sidePlane1 = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.095), mat);
    sidePlane1.rotation.y = Math.PI / 2;
    sidePlane1.position.z = -0.09;
    grp.add(sidePlane1);

    const sidePlane2 = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.095), mat);
    sidePlane2.rotation.y = Math.PI / 2;
    sidePlane2.rotation.x = Math.PI / 2;
    sidePlane2.position.z = -0.09;
    grp.add(sidePlane2);

    return grp;
  }

  private redrawAmmoScreen(): void {
    const ctx = this.ammoCtx;
    ctx.fillStyle = '#060a0e';
    ctx.fillRect(0, 0, 256, 128);

    const low = this.ammo <= 8;
    const empty = this.ammo === 0;
    const accent = empty ? '#ff2a4b' : low ? '#ff9800' : '#00d8ff';

    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 120);

    ctx.fillStyle = accent;
    ctx.font = 'bold 68px "Orbitron", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(this.ammo.toString().padStart(2, '0'), 128, 76);

    const ratio = this.ammo / this.maxAmmo;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(20, 94, 216, 16);
    ctx.fillStyle = accent;
    ctx.fillRect(20, 94, Math.round(216 * ratio), 16);

    this.ammoTex.needsUpdate = true;
  }

  setAspect(aspect: number): void {
    this.viewmodelCamera.aspect = aspect;
    this.viewmodelCamera.updateProjectionMatrix();
  }

  addLookSway(dx: number, dy: number): void {
    const scale = THREE.MathUtils.lerp(1.0, 0.22, this.adsAmount);
    this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.00022 * scale, -0.036, 0.036);
    this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.00018 * scale, -0.028, 0.028);
  }

  startReload(): void {
    if (this.isReloading || this.ammo >= this.maxAmmo || this.reserve <= 0 || this.cutsceneMode) return;
    this.isReloading = true;
    this.isInspecting = false;
    this.reloadTimer = 0;
    this.reloadStage = 0;
  }

  triggerInspect(): void {
    if (this.isReloading || this.isInspecting || this.cutsceneMode || this.adsAmount > 0.2) return;
    this.isInspecting = true;
    this.inspectTimer = 0;
    this.audio.play('ads_in', 0.5, 0.92);
  }

  refillAmmo(): void {
    this.ammo = this.maxAmmo;
    this.reserve = 180;
    this.redrawAmmoScreen();
  }

  tryFire(worldCamera: THREE.PerspectiveCamera): {
    pitchClimb: number;
    yawDrift: number;
    rollPunch: number;
    muzzleWorld: THREE.Vector3;
  } | null {
    if (this.cutsceneMode || this.isReloading || this.fireCooldown > 0) return null;
    if (this.ammo <= 0) {
      this.startReload();
      return null;
    }

    this.isInspecting = false;
    this.ammo--;
    this.fireCooldown = this.fireInterval;
    this.timeSinceLastShot = 0;
    this.burstShotCount = Math.min(18, this.burstShotCount + 1);
    this.redrawAmmoScreen();

    // HEAVY, VISCERAL MODERN WARFARE / BLACK OPS 4 MULTI-AXIS WEAPON RECOIL!
    const adsDamp = THREE.MathUtils.lerp(1.0, 0.64, this.adsAmount);
    const dirSign = Math.random() < 0.5 ? -1 : 1;

    this.recoilZVel += (1.18 + Math.random() * 0.25) * adsDamp;
    this.recoilPitchVel += (2.35 + Math.random() * 0.55) * adsDamp;
    this.recoilYawVel += (Math.random() - 0.45) * 0.95 * adsDamp;
    this.recoilRollVel += dirSign * (1.55 + Math.random() * 0.75) * adsDamp;
    this.fovKick = Math.min(2.6, this.fovKick + 1.15);

    // Muzzle flash burst
    this.flashTimer = 0.042;
    this.muzzleFlashMesh.visible = true;
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;
    const s = 0.92 + Math.random() * 0.45;
    this.muzzleFlashMesh.scale.set(s, s, s);
    this.muzzleVmLight.intensity = 8.5;

    // Eject pooled 3D brass shell casing
    this.spawnBrassShell();

    // Mastered real studio rifle gunshot SFX!
    this.audio.playGunshot();

    const muzzleWorld = new THREE.Vector3(
      THREE.MathUtils.lerp(0.14, 0.0, this.adsAmount),
      THREE.MathUtils.lerp(-0.11, -0.055, this.adsAmount),
      -0.82
    );
    muzzleWorld.applyQuaternion(worldCamera.quaternion).add(worldCamera.position);
    this.muzzleWorldLight.position.copy(muzzleWorld);
    this.muzzleWorldLight.intensity = 20;

    // Genuine persistent camera climb + horizontal drift (pull down to tame full-auto!)
    const climbRamp = 1.0 + Math.min(0.45, this.burstShotCount * 0.045);
    const pitchClimb = (0.022 + Math.random() * 0.008) * THREE.MathUtils.lerp(1.0, 0.68, this.adsAmount) * climbRamp;
    const yawDrift = (Math.random() - 0.47) * 0.015 * THREE.MathUtils.lerp(1.0, 0.58, this.adsAmount);
    const rollPunch = dirSign * (0.014 + Math.random() * 0.008);

    if (this.ammo === 0 && this.reserve > 0) {
      setTimeout(() => {
        if (this.ammo === 0 && !this.isReloading && !this.cutsceneMode) {
          this.startReload();
        }
      }, 240);
    }

    return { pitchClimb, yawDrift, rollPunch, muzzleWorld };
  }

  private spawnBrassShell(): void {
    if (!this.ejectPoint) return;
    const slot = this.shells[this.shellCursor];
    this.shellCursor = (this.shellCursor + 1) % this.shells.length;

    const wp = new THREE.Vector3();
    this.ejectPoint.getWorldPosition(wp);
    this.viewmodelCamera.worldToLocal(wp);

    slot.active = true;
    slot.life = 0.45;
    slot.mesh.position.copy(wp);
    slot.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    slot.mesh.visible = true;
    slot.vel.set(
      1.05 + Math.random() * 0.4,
      0.62 + Math.random() * 0.28,
      0.18 + Math.random() * 0.25
    );
    slot.angVel.set(20 + Math.random() * 14, 24 + Math.random() * 14, 15);
  }

  update(
    dt: number,
    time: number,
    worldCamera: THREE.PerspectiveCamera,
    opts: {
      aiming: boolean;
      sprinting: boolean;
      moveSpeedRatio: number;
      grounded: boolean;
      walkPhase: number;
    }
  ): WeaponStateSnapshot {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.timeSinceLastShot += dt;
    if (this.timeSinceLastShot > 0.22) {
      this.burstShotCount = 0;
    }

    this.viewmodelCamera.quaternion.copy(worldCamera.quaternion);
    this.viewmodelCamera.position.set(0, 0, 0);

    // Snappy BO4 Quickdraw ADS spring
    const wantAds = !this.cutsceneMode && !this.isReloading && !this.isInspecting && opts.aiming;
    if (wantAds !== this.wasAiming) {
      this.audio.play(wantAds ? 'ads_in' : 'ads_out', 0.45, 0.96 + Math.random() * 0.08);
      this.wasAiming = wantAds;
    }

    const adsTarget = wantAds ? 1 : 0;
    this.adsVel += ((adsTarget - this.adsAmount) * 420 - this.adsVel * 39) * dt;
    this.adsAmount = THREE.MathUtils.clamp(this.adsAmount + this.adsVel * dt, 0, 1);

    const sprintTarget = !this.cutsceneMode && opts.sprinting && !wantAds && !this.isReloading ? 1 : 0;
    this.sprintAmount = THREE.MathUtils.lerp(this.sprintAmount, sprintTarget, Math.min(1, dt * 10));

    // Dynamic FOV zoom + punchy firing micro-FOV kick!
    this.fovKick = THREE.MathUtils.lerp(this.fovKick, 0, Math.min(1, dt * 18));
    if (!this.cutsceneMode) {
      const targetWorldFov =
        THREE.MathUtils.lerp(76, 54, this.adsAmount) + this.sprintAmount * 4.5 - this.fovKick;
      worldCamera.fov = THREE.MathUtils.lerp(worldCamera.fov, targetWorldFov, Math.min(1, dt * 18));
      worldCamera.updateProjectionMatrix();
    }
    const targetVmFov = THREE.MathUtils.lerp(52, 42, this.adsAmount);
    this.viewmodelCamera.fov = THREE.MathUtils.lerp(this.viewmodelCamera.fov, targetVmFov, Math.min(1, dt * 18));
    this.viewmodelCamera.updateProjectionMatrix();

    this.holoMat.uniforms.uTime.value = time;
    this.holoMat.uniforms.uAdsFactor.value = this.adsAmount;
    this.holoMat.uniforms.uPower.value = this.opticPower;

    // Multi-axis recoil springs (fast violent kick -> weighty damped settle!)
    this.recoilZVel += (-this.recoilZ * 310 - this.recoilZVel * 24) * dt;
    this.recoilZ = THREE.MathUtils.clamp(this.recoilZ + this.recoilZVel * dt, -0.02, 0.14);

    this.recoilPitchVel += (-this.recoilPitch * 230 - this.recoilPitchVel * 19) * dt;
    this.recoilPitch = THREE.MathUtils.clamp(this.recoilPitch + this.recoilPitchVel * dt, -0.08, 0.35);

    this.recoilYawVel += (-this.recoilYaw * 240 - this.recoilYawVel * 20) * dt;
    this.recoilYaw += this.recoilYawVel * dt;

    this.recoilRollVel += (-this.recoilRoll * 220 - this.recoilRollVel * 18) * dt;
    this.recoilRoll += this.recoilRollVel * dt;

    // Charging handle reciprocates realistically on every shot (authentic FN SCAR reciprocating handle!)
    if (this.chargingHandle && !this.cutsceneMode && !this.isReloading) {
      this.chargingHandle.position.copy(this.chgBasePos);
      this.chargingHandle.position.z += Math.min(0.065, this.recoilZ * 0.95);
    }

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.muzzleFlashMesh.visible = false;
        this.muzzleVmLight.intensity = 0;
        this.muzzleWorldLight.intensity = 0;
      } else {
        const f = this.flashTimer / 0.042;
        this.muzzleVmLight.intensity = 8.5 * f;
        this.muzzleWorldLight.intensity = 20 * f;
      }
    }

    this.swayX = THREE.MathUtils.lerp(this.swayX, 0, Math.min(1, dt * 11));
    this.swayY = THREE.MathUtils.lerp(this.swayY, 0, Math.min(1, dt * 11));

    this.walkBlend = THREE.MathUtils.lerp(
      this.walkBlend,
      opts.grounded ? opts.moveSpeedRatio : 0,
      Math.min(1, dt * 10)
    );
    this.walkPhase = opts.walkPhase;
    const bobScale = THREE.MathUtils.lerp(1.0, 0.12, this.adsAmount) * this.walkBlend;
    const sprintMult = 1.0 + this.sprintAmount * 0.65;
    const bobX = Math.cos(this.walkPhase) * 0.015 * bobScale * sprintMult;
    const bobY = Math.abs(Math.sin(this.walkPhase)) * -0.016 * bobScale * sprintMult;
    const bobRoll = Math.cos(this.walkPhase) * 0.024 * bobScale * sprintMult;

    const breathScale = THREE.MathUtils.lerp(1.0, 0.18, this.adsAmount);
    const breathY = Math.sin(time * 1.9) * 0.0026 * breathScale;
    const breathX = Math.cos(time * 0.95) * 0.0016 * breathScale;

    if (this.leftArm) {
      this.leftArm.position.copy(this.leftArmBasePos);
      this.leftArm.rotation.copy(this.leftArmBaseRot);
    }

    if (this.cutsceneMode) {
      if (this.chargingHandle) this.chargingHandle.position.copy(this.chgBasePos);
      this.rig.position.copy(this.cutscenePosePos);
      this.rig.rotation.copy(this.cutscenePoseRot);
      if (this.cutsceneRackProgress > 0) {
        this.applyChargingRackPose(this.cutsceneRackProgress);
      }
    } else {
      const pos = this.hipPos.clone().lerp(this.adsPos, this.adsAmount);
      const rotX = THREE.MathUtils.lerp(this.hipRot.x, this.adsRot.x, this.adsAmount);
      const rotY = THREE.MathUtils.lerp(this.hipRot.y, this.adsRot.y, this.adsAmount);
      const rotZ = THREE.MathUtils.lerp(this.hipRot.z, this.adsRot.z, this.adsAmount);

      pos.x += this.sprintAmount * -0.045;
      pos.y += this.sprintAmount * -0.06;
      pos.z += this.sprintAmount * 0.03;
      const sprintPitch = this.sprintAmount * -0.24;
      const sprintYaw = this.sprintAmount * 0.46;
      const sprintRoll = this.sprintAmount * 0.25;

      let inspPos = new THREE.Vector3();
      let inspRot = new THREE.Euler();
      if (this.isInspecting) {
        this.inspectTimer += dt;
        const p = this.inspectTimer / this.inspectDuration;
        if (p >= 1) {
          this.isInspecting = false;
        } else {
          const env =
            Math.sin(Math.min(1, p * 4.5) * Math.PI * 0.5) *
            Math.sin(Math.min(1, (1 - p) * 4.5) * Math.PI * 0.5);
          const tiltWave = Math.sin(p * Math.PI * 2.0);
          inspPos.set(-0.08 * env, 0.04 * env, 0.04 * env);
          inspRot.set(0.14 * env, (0.62 + tiltWave * 0.30) * env, (-0.36 + tiltWave * 0.44) * env);
        }
      }

      let relPos = new THREE.Vector3();
      let relRot = new THREE.Euler();
      if (this.isReloading) {
        this.reloadTimer += dt;
        const p = Math.min(1, this.reloadTimer / this.reloadDuration);
        const tilt =
          Math.sin(Math.min(1, p * 5) * Math.PI * 0.5) *
          Math.sin(Math.min(1, (1 - p) * 5) * Math.PI * 0.5);
        relPos.set(-0.045 * tilt, -0.04 * tilt, 0.03 * tilt);
        relRot.set(0.28 * tilt, 0.32 * tilt, -0.48 * tilt);

        if (p > 0.08 && this.reloadStage === 0) {
          this.reloadStage = 1;
          this.audio.play('mag_out', 0.8);
        }
        if (p > 0.50 && this.reloadStage === 1) {
          this.reloadStage = 2;
          this.audio.play('mag_in', 0.85);
        }
        if (p > 0.74 && this.reloadStage === 2) {
          this.reloadStage = 3;
          this.audio.play('bolt_rack', 0.85);
        }

        if (this.leftArm) {
          if (p < 0.44) {
            const k = THREE.MathUtils.smoothstep(p, 0.08, 0.38);
            this.leftArm.position.lerp(new THREE.Vector3(-0.03, -0.19, -0.04), k);
          } else if (p < 0.72) {
            const k = Math.sin(((p - 0.44) / 0.28) * Math.PI);
            this.leftArm.position.lerp(new THREE.Vector3(-0.02, -0.15, -0.04), k);
          } else {
            this.applyChargingRackPose((p - 0.72) / 0.28);
          }
        }

        if (p >= 1) {
          const needed = this.maxAmmo - this.ammo;
          const taken = Math.min(needed, this.reserve);
          this.ammo += taken;
          this.reserve -= taken;
          this.isReloading = false;
          this.redrawAmmoScreen();
        }
      }

      // Apply heavy multi-axis recoil kick!
      this.rig.position.set(
        pos.x + bobX + breathX + this.swayX + inspPos.x + relPos.x,
        pos.y + bobY + breathY + this.swayY + this.recoilPitch * 0.018 + inspPos.y + relPos.y,
        pos.z + this.recoilZ * 0.58 + inspPos.z + relPos.z
      );

      this.rig.rotation.set(
        rotX + sprintPitch + this.recoilPitch * 0.42 + this.swayY * 1.4 + inspRot.x + relRot.x,
        rotY + sprintYaw + this.recoilYaw * 0.25 + this.swayX * 1.6 + inspRot.y + relRot.y,
        rotZ + sprintRoll + bobRoll + this.recoilRoll * 0.24 - this.swayX * 1.5 + inspRot.z + relRot.z
      );
    }

    // Update pooled 3D brass shell casings
    for (const sh of this.shells) {
      if (!sh.active) continue;
      sh.life -= dt;
      if (sh.life <= 0) {
        sh.active = false;
        sh.mesh.visible = false;
        continue;
      }
      sh.vel.y -= 9.8 * dt;
      sh.mesh.position.addScaledVector(sh.vel, dt);
      sh.mesh.rotation.x += sh.angVel.x * dt;
      sh.mesh.rotation.y += sh.angVel.y * dt;
      sh.mesh.rotation.z += sh.angVel.z * dt;
    }

    const spread =
      THREE.MathUtils.lerp(1.0, 0.04, this.adsAmount) +
      this.walkBlend * 0.55 +
      this.sprintAmount * 0.75 +
      this.recoilZ * 9.5;

    return {
      ammo: this.ammo,
      maxAmmo: this.maxAmmo,
      reserve: this.reserve,
      adsAmount: this.adsAmount,
      isReloading: this.isReloading,
      isInspecting: this.isInspecting,
      spread,
    };
  }

  private applyChargingRackPose(p: number): void {
    const reach =
      Math.sin(Math.min(1, p * 3.2) * Math.PI * 0.5) *
      Math.sin(Math.min(1, (1 - p) * 3.2) * Math.PI * 0.5);
    let pull = 0;
    if (p > 0.24 && p < 0.74) {
      pull =
        p < 0.52
          ? THREE.MathUtils.smoothstep(p, 0.24, 0.52)
          : 1 - THREE.MathUtils.smoothstep(p, 0.52, 0.72);
    }
    if (this.chargingHandle) {
      this.chargingHandle.position.copy(this.chgBasePos);
      this.chargingHandle.position.z += pull * 0.075;
    }
    if (this.leftArm) {
      const targetArm = new THREE.Vector3(-0.048, 0.04, -0.14 + pull * 0.075);
      this.leftArm.position.copy(this.leftArmBasePos).lerp(targetArm, reach);
      this.leftArm.rotation.x = this.leftArmBaseRot.x + reach * 0.24;
      this.leftArm.rotation.z = this.leftArmBaseRot.z - reach * 0.34;
    }
  }
}
