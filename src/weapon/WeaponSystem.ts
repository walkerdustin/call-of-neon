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

interface BrassShell {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
}

export class WeaponSystem {
  readonly viewmodelScene = new THREE.Scene();
  readonly viewmodelCamera: THREE.PerspectiveCamera;
  readonly rig = new THREE.Group();

  private readonly weaponRoot: THREE.Object3D;
  private readonly boltCarrier: THREE.Object3D | null;
  private readonly chargingHandle: THREE.Object3D | null;
  private readonly magazine: THREE.Object3D | null;
  private readonly leftArm: THREE.Object3D | null;
  private readonly muzzlePoint: THREE.Object3D | null;
  private readonly ejectPoint: THREE.Object3D | null;

  private readonly holoMat: THREE.ShaderMaterial;
  private readonly ammoCanvas: HTMLCanvasElement;
  private readonly ammoCtx: CanvasRenderingContext2D;
  private readonly ammoTex: THREE.CanvasTexture;

  private readonly muzzleFlashMesh: THREE.Group;
  private readonly muzzleVmLight: THREE.PointLight;
  readonly muzzleWorldLight: THREE.PointLight;

  // Base local transforms recorded from GLB
  private readonly boltBasePos = new THREE.Vector3();
  private readonly chgBasePos = new THREE.Vector3();
  private readonly magBasePos = new THREE.Vector3();
  private readonly magBaseRot = new THREE.Euler();
  private readonly leftArmBasePos = new THREE.Vector3();
  private readonly leftArmBaseRot = new THREE.Euler();

  // Exact Hipfire vs ADS poses in viewmodelCamera local space!
  private readonly hipPos = new THREE.Vector3(0.165, -0.175, -0.34);
  private readonly hipRot = new THREE.Euler(0.015, 0.035, -0.015);
  private readonly adsPos = new THREE.Vector3(0.0, -0.092, -0.225);
  private readonly adsRot = new THREE.Euler(0.0, 0.0, 0.0);

  // Gameplay weapon state
  ammo = 30;
  readonly maxAmmo = 30;
  reserve = 180;
  private readonly fireInterval = 60 / 740; // Crisp 740 RPM BO4 Maddox/ICR sweet spot!
  private fireCooldown = 0;

  // Smooth procedural springs & timers
  adsAmount = 0;
  private adsVel = 0;
  private wasAiming = false;

  private sprintAmount = 0;
  private walkBlend = 0;
  private walkPhase = 0;
  private swayX = 0;
  private swayY = 0;

  // Recoil springs (positional + rotational kick)
  private recoilZ = 0;
  private recoilZVel = 0;
  private recoilPitch = 0;
  private recoilPitchVel = 0;
  private recoilRoll = 0;
  private recoilRollVel = 0;
  private boltKick = 0;
  private flashTimer = 0;

  // Reload & Inspect & Cutscene Rack state
  isReloading = false;
  private reloadTimer = 0;
  private readonly reloadDuration = 1.85;
  private reloadStage = 0;

  isInspecting = false;
  private inspectTimer = 0;
  private readonly inspectDuration = 3.2;

  // Cutscene override controls (for 5-second trailer hook!)
  cutsceneMode = false;
  cutscenePosePos = new THREE.Vector3();
  cutscenePoseRot = new THREE.Euler();
  cutsceneRackProgress = 0; // 0 = idle, 0..1 = left hand pulls charging handle back & releases!
  opticPower = 1.0;

  // Spinning ejected brass shell casings in viewmodel space
  private shells: BrassShell[] = [];
  private readonly shellGeo = new THREE.CylinderGeometry(0.0042, 0.0045, 0.022, 8);
  private readonly shellMat = new THREE.MeshStandardMaterial({
    color: 0xdcb04c,
    metalness: 0.95,
    roughness: 0.22,
  });

  private readonly audio: AudioManager;

  constructor(
    assets: LoadedAssets,
    audio: AudioManager,
    worldScene: THREE.Scene
  ) {
    this.audio = audio;
    this.viewmodelCamera = new THREE.PerspectiveCamera(
      54,
      window.innerWidth / window.innerHeight,
      0.02,
      12
    );
    this.viewmodelScene.environment = assets.weaponEnvMap;
    this.viewmodelScene.environmentIntensity = 0.72;

    // Dedicated high-contrast 3-point specular rim lighting tuned for matte BO4 gunmetal!
    const vmKey = new THREE.DirectionalLight(0xd8ecff, 1.45);
    vmKey.position.set(1.4, 2.5, 1.2);
    this.viewmodelScene.add(vmKey);

    const vmRimCyan = new THREE.DirectionalLight(0x38d2ff, 1.15);
    vmRimCyan.position.set(-2.2, 1.2, -1.6);
    this.viewmodelScene.add(vmRimCyan);

    const vmWarmFill = new THREE.DirectionalLight(0xffb462, 0.58);
    vmWarmFill.position.set(1.8, -0.6, -1.2);
    this.viewmodelScene.add(vmWarmFill);

    this.viewmodelScene.add(new THREE.HemisphereLight(0x527496, 0x101620, 0.52));

    // Attach weapon rig to viewmodelCamera so rotating camera rotates HDRI reflections accurately!
    this.viewmodelCamera.add(this.rig);
    this.viewmodelScene.add(this.viewmodelCamera);

    // Clone rifle GLB
    this.weaponRoot = assets.models.rifle.scene.clone(true);
    this.rig.add(this.weaponRoot);

    // Live Diegetic Ammo Counter CanvasTexture
    this.ammoCanvas = document.createElement('canvas');
    this.ammoCanvas.width = 256;
    this.ammoCanvas.height = 128;
    this.ammoCtx = this.ammoCanvas.getContext('2d')!;
    this.ammoTex = new THREE.CanvasTexture(this.ammoCanvas);
    this.ammoTex.colorSpace = THREE.SRGBColorSpace;
    this.redrawAmmoScreen();

    // Custom Optical-Infinity Parallax Holographic Sight shader
    this.holoMat = createHoloOpticMaterial();

    // Upgrade every GLB material with 2K PBR maps & clearcoat!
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
          emissiveIntensity: 1.65,
          roughness: 0.14,
          metalness: 0.1,
        });
        return;
      }

      const m = (obj.material as THREE.MeshStandardMaterial).clone();
      obj.material = m;
      const mn = m.name || '';
      if (mn === 'GunmetalDark') {
        m.normalMap = assets.textures.metalPlate.normalMap;
        m.roughnessMap = assets.textures.metalPlate.roughnessMap;
        m.normalScale = new THREE.Vector2(0.35, 0.35);
        m.color.setHex(0x282e36);
        m.metalness = 0.84;
        m.roughness = 0.44;
        m.envMapIntensity = 1.1;
      } else if (mn === 'TitaniumMachined') {
        m.normalMap = assets.textures.metalPlate.normalMap;
        m.roughnessMap = assets.textures.metalPlate.roughnessMap;
        m.normalScale = new THREE.Vector2(0.38, 0.38);
        m.color.setHex(0x464e5a);
        m.metalness = 0.88;
        m.roughness = 0.36;
        m.envMapIntensity = 1.2;
      } else if (mn === 'TacticalPolymer') {
        m.color.setHex(0x161a20);
        m.metalness = 0.08;
        m.roughness = 0.68;
        m.envMapIntensity = 0.65;
      } else if (mn === 'CarbonFiber') {
        m.map = assets.textures.carbonWeave;
        m.color.setHex(0xc8d2de);
        m.roughness = 0.40;
        m.metalness = 0.24;
        m.envMapIntensity = 0.95;
      } else if (mn === 'RubberGrip') {
        m.normalMap = assets.textures.rubber.normalMap;
        m.roughnessMap = assets.textures.rubber.roughnessMap;
        m.normalScale = new THREE.Vector2(0.55, 0.55);
        m.color.setHex(0x13161b);
        m.roughness = 0.88;
        m.envMapIntensity = 0.4;
      } else if (mn === 'OperatorSleeve' || mn === 'TacticalGlove') {
        m.normalMap = assets.textures.fabric.normalMap;
        m.roughnessMap = assets.textures.fabric.roughnessMap;
        m.normalScale = new THREE.Vector2(0.8, 0.8);
        m.color.setHex(mn === 'OperatorSleeve' ? 0x1a2029 : 0x161a20);
        m.metalness = 0.0;
        m.roughness = 0.92;
        m.envMapIntensity = 0.32;
      } else if (mn === 'KnuckleArmor') {
        m.color.setHex(0x242a32);
        m.metalness = 0.35;
        m.roughness = 0.52;
        m.envMapIntensity = 0.65;
      } else if (mn === 'NeonCyan') {
        m.emissiveIntensity = 2.6;
      } else if (mn === 'NeonAmber') {
        m.emissiveIntensity = 2.6;
      }
    });

    // Grab animatable sub-parts
    this.boltCarrier = this.weaponRoot.getObjectByName('BoltCarrier') ?? null;
    this.chargingHandle = this.weaponRoot.getObjectByName('ChargingHandle') ?? null;
    this.magazine = this.weaponRoot.getObjectByName('Magazine') ?? null;
    this.leftArm = this.weaponRoot.getObjectByName('LeftArm') ?? null;
    this.muzzlePoint = this.weaponRoot.getObjectByName('MuzzlePoint') ?? null;
    this.ejectPoint = this.weaponRoot.getObjectByName('EjectPoint') ?? null;

    if (this.boltCarrier) this.boltBasePos.copy(this.boltCarrier.position);
    if (this.chargingHandle) this.chgBasePos.copy(this.chargingHandle.position);
    if (this.magazine) {
      this.magBasePos.copy(this.magazine.position);
      this.magBaseRot.copy(this.magazine.rotation);
    }
    if (this.leftArm) {
      this.leftArmBasePos.copy(this.leftArm.position);
      this.leftArmBaseRot.copy(this.leftArm.rotation);
    }

    // Measure exact OpticLens center so ADS aligns the red dot pixel-perfectly to screen center!
    this.weaponRoot.updateMatrixWorld(true);
    const lensObj = this.weaponRoot.getObjectByName('OpticLens');
    if (lensObj) {
      const box = new THREE.Box3().setFromObject(lensObj);
      const center = new THREE.Vector3();
      box.getCenter(center);
      this.adsPos.set(-center.x, -center.y, -0.205 - center.z);
    }

    // Sculpted multi-plane glowing 3D Muzzle Flash
    this.muzzleFlashMesh = this.buildMuzzleFlash();
    this.muzzleFlashMesh.visible = false;
    if (this.muzzlePoint) {
      this.muzzlePoint.add(this.muzzleFlashMesh);
    }

    // Dynamic Muzzle Flash Lights (one lights up rifle & gloves, one illuminates the room!)
    this.muzzleVmLight = new THREE.PointLight(0xffb44c, 0, 2.2, 2);
    if (this.muzzlePoint) {
      this.muzzlePoint.add(this.muzzleVmLight);
    }
    this.muzzleWorldLight = new THREE.PointLight(0xffa940, 0, 11, 1.8);
    worldScene.add(this.muzzleWorldLight);
  }

  private buildMuzzleFlash(): THREE.Group {
    const grp = new THREE.Group();
    // Create crisp star-burst radial texture procedurally
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 124);
    grad.addColorStop(0.0, 'rgba(255, 255, 240, 1.0)');
    grad.addColorStop(0.22, 'rgba(255, 200, 90, 0.95)');
    grad.addColorStop(0.55, 'rgba(255, 110, 20, 0.45)');
    grad.addColorStop(1.0, 'rgba(255, 60, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Add 4 crisp star spikes
    ctx.save();
    ctx.translate(128, 128);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 4);
      const sg = ctx.createLinearGradient(-120, 0, 120, 0);
      sg.addColorStop(0, 'rgba(255,120,20,0)');
      sg.addColorStop(0.5, 'rgba(255,245,200,0.95)');
      sg.addColorStop(1, 'rgba(255,120,20,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(-120, -10, 240, 20);
    }
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: new THREE.Color(2.4, 1.85, 1.0), // HDR > 1 so Mipmap Bloom lights it up!
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const frontPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16), mat);
    frontPlane.position.z = -0.03;
    grp.add(frontPlane);

    const sidePlane1 = new THREE.Mesh(new THREE.PlaneGeometry(0.20, 0.08), mat);
    sidePlane1.rotation.y = Math.PI / 2;
    sidePlane1.position.z = -0.07;
    grp.add(sidePlane1);

    const sidePlane2 = new THREE.Mesh(new THREE.PlaneGeometry(0.20, 0.08), mat);
    sidePlane2.rotation.y = Math.PI / 2;
    sidePlane2.rotation.x = Math.PI / 2;
    sidePlane2.position.z = -0.07;
    grp.add(sidePlane2);

    return grp;
  }

  private redrawAmmoScreen(): void {
    const ctx = this.ammoCtx;
    ctx.fillStyle = '#040b12';
    ctx.fillRect(0, 0, 256, 128);

    const low = this.ammo <= 8;
    const empty = this.ammo === 0;
    const accent = empty ? '#ff2a4b' : low ? '#ff9800' : '#00e5ff';

    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 120);

    ctx.fillStyle = accent;
    ctx.font = 'bold 68px "Orbitron", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(this.ammo.toString().padStart(2, '0'), 128, 76);

    // Segmented micro bar at bottom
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
    const scale = THREE.MathUtils.lerp(1.0, 0.24, this.adsAmount);
    this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.00018 * scale, -0.032, 0.032);
    this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.00016 * scale, -0.025, 0.025);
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
    this.audio.play('ads_in', 0.45, 0.9);
  }

  refillAmmo(): void {
    this.ammo = this.maxAmmo;
    this.reserve = 180;
    this.redrawAmmoScreen();
  }

  /**
   * Attempts to fire one round. Returns recoil kick vector (pitch, yaw) + spread if fired, or null if blocked.
   */
  tryFire(worldCamera: THREE.PerspectiveCamera): { pitchKick: number; yawKick: number; muzzleWorld: THREE.Vector3 } | null {
    if (this.cutsceneMode || this.isReloading || this.fireCooldown > 0) return null;
    if (this.ammo <= 0) {
      this.startReload();
      return null;
    }

    this.isInspecting = false;
    this.ammo--;
    this.fireCooldown = this.fireInterval;
    this.redrawAmmoScreen();

    // Punchy BO4 visual kickback + bolt carrier snap!
    const adsDamp = THREE.MathUtils.lerp(1.0, 0.56, this.adsAmount);
    this.recoilZVel += 0.48 * adsDamp;
    this.recoilPitchVel += 0.68 * adsDamp;
    this.recoilRollVel += (Math.random() - 0.5) * 0.85 * adsDamp;
    this.boltKick = 1.0;

    // Muzzle flash burst
    this.flashTimer = 0.038;
    this.muzzleFlashMesh.visible = true;
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;
    const s = 0.85 + Math.random() * 0.42;
    this.muzzleFlashMesh.scale.set(s, s, s);
    this.muzzleVmLight.intensity = 6.5;

    // Eject spinning brass casing from ejection port!
    this.spawnBrassShell();

    // Studio gunshot SFX
    this.audio.playGunshot();

    // Compute approximate world-space muzzle position for tracer & room light
    const muzzleWorld = new THREE.Vector3(
      THREE.MathUtils.lerp(0.14, 0.0, this.adsAmount),
      THREE.MathUtils.lerp(-0.11, -0.055, this.adsAmount),
      -0.78
    );
    muzzleWorld.applyQuaternion(worldCamera.quaternion).add(worldCamera.position);
    this.muzzleWorldLight.position.copy(muzzleWorld);
    this.muzzleWorldLight.intensity = 16;

    // Camera recoil impulse (tight, controllable BO4 laser-beam AR feel!)
    const pitchKick = (0.0115 + Math.random() * 0.004) * THREE.MathUtils.lerp(1.0, 0.62, this.adsAmount);
    const yawKick = (Math.random() - 0.5) * 0.0065 * THREE.MathUtils.lerp(1.0, 0.5, this.adsAmount);

    if (this.ammo === 0 && this.reserve > 0) {
      // Auto tactical reload slightly after last shot
      setTimeout(() => {
        if (this.ammo === 0 && !this.isReloading && !this.cutsceneMode) {
          this.startReload();
        }
      }, 220);
    }

    return { pitchKick, yawKick, muzzleWorld };
  }

  private spawnBrassShell(): void {
    if (!this.ejectPoint) return;
    const mesh = new THREE.Mesh(this.shellGeo, this.shellMat);
    const wp = new THREE.Vector3();
    this.ejectPoint.getWorldPosition(wp);
    // Convert into viewmodelCamera local space so shell ejects cleanly relative to viewer
    this.viewmodelCamera.worldToLocal(wp);
    mesh.position.copy(wp);
    mesh.rotation.set(Math.random(), Math.random(), Math.random());
    this.viewmodelCamera.add(mesh);

    this.shells.push({
      mesh,
      vel: new THREE.Vector3(
        0.95 + Math.random() * 0.35,
        0.55 + Math.random() * 0.25,
        0.15 + Math.random() * 0.25
      ),
      angVel: new THREE.Vector3(18 + Math.random() * 14, 22 + Math.random() * 16, 12),
      life: 0.42,
    });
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

    // Sync viewmodelCamera orientation with worldCamera so HDRI metallic reflections match the room!
    this.viewmodelCamera.quaternion.copy(worldCamera.quaternion);
    this.viewmodelCamera.position.set(0, 0, 0);

    // Smooth ADS spring (snappy BO4 Quickdraw II feel: ~145ms to full lock!)
    const wantAds = !this.cutsceneMode && !this.isReloading && !this.isInspecting && opts.aiming;
    if (wantAds !== this.wasAiming) {
      this.audio.play(wantAds ? 'ads_in' : 'ads_out', 0.46, 0.97 + Math.random() * 0.06);
      this.wasAiming = wantAds;
    }

    const adsTarget = wantAds ? 1 : 0;
    const adsK = 420;
    const adsDamp = 39;
    this.adsVel += ((adsTarget - this.adsAmount) * adsK - this.adsVel * adsDamp) * dt;
    this.adsAmount = THREE.MathUtils.clamp(this.adsAmount + this.adsVel * dt, 0, 1);

    // Smooth FOV zoom (world 78° -> 56° in ADS, +4° sprint; viewmodel 54° -> 40° in ADS)
    const sprintTarget = !this.cutsceneMode && opts.sprinting && !wantAds && !this.isReloading ? 1 : 0;
    this.sprintAmount = THREE.MathUtils.lerp(this.sprintAmount, sprintTarget, Math.min(1, dt * 10));

    if (!this.cutsceneMode) {
      const targetWorldFov = THREE.MathUtils.lerp(78, 56, this.adsAmount) + this.sprintAmount * 4.5;
      worldCamera.fov = THREE.MathUtils.lerp(worldCamera.fov, targetWorldFov, Math.min(1, dt * 16));
      worldCamera.updateProjectionMatrix();
    }
    const targetVmFov = THREE.MathUtils.lerp(54, 40, this.adsAmount);
    this.viewmodelCamera.fov = THREE.MathUtils.lerp(this.viewmodelCamera.fov, targetVmFov, Math.min(1, dt * 16));
    this.viewmodelCamera.updateProjectionMatrix();

    // Update holo optic shader uniforms
    this.holoMat.uniforms.uTime.value = time;
    this.holoMat.uniforms.uAdsFactor.value = this.adsAmount;
    this.holoMat.uniforms.uPower.value = this.opticPower;

    // Update recoil springs (critically damped snappy kick & settle)
    const rK = 360;
    const rD = 26;
    this.recoilZVel += (-this.recoilZ * rK - this.recoilZVel * rD) * dt;
    this.recoilZ += this.recoilZVel * dt;

    this.recoilPitchVel += (-this.recoilPitch * 280 - this.recoilPitchVel * 22) * dt;
    this.recoilPitch += this.recoilPitchVel * dt;

    this.recoilRollVel += (-this.recoilRoll * 260 - this.recoilRollVel * 20) * dt;
    this.recoilRoll += this.recoilRollVel * dt;

    // Bolt carrier snap recovery
    this.boltKick = Math.max(0, this.boltKick - dt * 18);
    if (this.boltCarrier) {
      this.boltCarrier.position.copy(this.boltBasePos);
      this.boltCarrier.position.z += this.boltKick * 0.055; // Slides back toward shooter (+Z in Three.js)
    }

    // Muzzle flash decay
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.muzzleFlashMesh.visible = false;
        this.muzzleVmLight.intensity = 0;
        this.muzzleWorldLight.intensity = 0;
      } else {
        const f = this.flashTimer / 0.038;
        this.muzzleVmLight.intensity = 6.5 * f;
        this.muzzleWorldLight.intensity = 16 * f;
      }
    }

    // Mouse look sway spring back to 0
    this.swayX = THREE.MathUtils.lerp(this.swayX, 0, Math.min(1, dt * 11));
    this.swayY = THREE.MathUtils.lerp(this.swayY, 0, Math.min(1, dt * 11));

    // Smooth walking figure-8 bob
    this.walkBlend = THREE.MathUtils.lerp(
      this.walkBlend,
      opts.grounded ? opts.moveSpeedRatio : 0,
      Math.min(1, dt * 10)
    );
    this.walkPhase = opts.walkPhase;
    const bobScale = THREE.MathUtils.lerp(1.0, 0.14, this.adsAmount) * this.walkBlend;
    const sprintMult = 1.0 + this.sprintAmount * 0.65;
    const bobX = Math.cos(this.walkPhase) * 0.014 * bobScale * sprintMult;
    const bobY = Math.abs(Math.sin(this.walkPhase)) * -0.015 * bobScale * sprintMult;
    const bobRoll = Math.cos(this.walkPhase) * 0.022 * bobScale * sprintMult;

    // Subtle breathing idle motion
    const breathScale = THREE.MathUtils.lerp(1.0, 0.2, this.adsAmount);
    const breathY = Math.sin(time * 1.9) * 0.0028 * breathScale;
    const breathX = Math.cos(time * 0.95) * 0.0018 * breathScale;

    // Reset sub-parts to base transforms before reload / cutscene animations
    if (this.chargingHandle) this.chargingHandle.position.copy(this.chgBasePos);
    if (this.magazine) {
      this.magazine.position.copy(this.magBasePos);
      this.magazine.rotation.copy(this.magBaseRot);
    }
    if (this.leftArm) {
      this.leftArm.position.copy(this.leftArmBasePos);
      this.leftArm.rotation.copy(this.leftArmBaseRot);
    }

    // Compose base weapon rig transform
    if (this.cutsceneMode) {
      this.rig.position.copy(this.cutscenePosePos);
      this.rig.rotation.copy(this.cutscenePoseRot);
      // Apply charging-handle rack choreography if active in 5s intro!
      if (this.cutsceneRackProgress > 0) {
        this.applyChargingRackPose(this.cutsceneRackProgress);
      }
    } else {
      // Base Hipfire <-> ADS interpolation
      const pos = this.hipPos.clone().lerp(this.adsPos, this.adsAmount);
      const rotX = THREE.MathUtils.lerp(this.hipRot.x, this.adsRot.x, this.adsAmount);
      const rotY = THREE.MathUtils.lerp(this.hipRot.y, this.adsRot.y, this.adsAmount);
      const rotZ = THREE.MathUtils.lerp(this.hipRot.z, this.adsRot.z, this.adsAmount);

      // Tactical Sprint diagonal low-ready pose
      pos.x += this.sprintAmount * -0.04;
      pos.y += this.sprintAmount * -0.055;
      pos.z += this.sprintAmount * 0.03;
      const sprintPitch = this.sprintAmount * -0.22;
      const sprintYaw = this.sprintAmount * 0.44;
      const sprintRoll = this.sprintAmount * 0.24;

      // Weapon Inspect showcase pose (`F` key!)
      let inspPos = new THREE.Vector3();
      let inspRot = new THREE.Euler();
      if (this.isInspecting) {
        this.inspectTimer += dt;
        const p = this.inspectTimer / this.inspectDuration;
        if (p >= 1) {
          this.isInspecting = false;
        } else {
          // Smooth showcase sweep: raise center, tilt left flank (ammo counter + carbon), then right flank (bolt + brass)
          const env = Math.sin(Math.min(1, p * 4.5) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - p) * 4.5) * Math.PI * 0.5);
          const tiltWave = Math.sin(p * Math.PI * 2.0);
          inspPos.set(-0.075 * env, 0.038 * env, 0.045 * env);
          inspRot.set(0.14 * env, (0.58 + tiltWave * 0.28) * env, (-0.36 + tiltWave * 0.45) * env);
        }
      }

      // Reload Choreography (Mag out -> Mag in -> Charging handle slap!)
      let relPos = new THREE.Vector3();
      let relRot = new THREE.Euler();
      if (this.isReloading) {
        this.reloadTimer += dt;
        const p = Math.min(1, this.reloadTimer / this.reloadDuration);
        const tilt = Math.sin(Math.min(1, p * 5) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - p) * 5) * Math.PI * 0.5);
        relPos.set(-0.04 * tilt, -0.035 * tilt, 0.03 * tilt);
        relRot.set(0.24 * tilt, 0.28 * tilt, -0.44 * tilt);

        if (p > 0.08 && this.reloadStage === 0) {
          this.reloadStage = 1;
          this.audio.play('mag_out', 0.72);
        }
        if (p > 0.52 && this.reloadStage === 1) {
          this.reloadStage = 2;
          this.audio.play('mag_in', 0.78);
        }
        if (p > 0.76 && this.reloadStage === 2) {
          this.reloadStage = 3;
          this.audio.play('bolt_rack', 0.75);
        }

        // Animate magazine dropping out & snapping back in + left arm following it!
        if (this.magazine && this.leftArm) {
          if (p < 0.42) {
            const k = THREE.MathUtils.smoothstep(p, 0.08, 0.38);
            this.magazine.position.y -= k * 0.24;
            this.magazine.rotation.x += k * 0.35;
            this.leftArm.position.lerp(new THREE.Vector3(-0.03, -0.18, -0.05), k);
          } else if (p < 0.72) {
            const k = 1 - THREE.MathUtils.smoothstep(p, 0.44, 0.66);
            this.magazine.position.y -= k * 0.24;
            this.magazine.rotation.x += k * 0.35;
            this.leftArm.position.lerp(new THREE.Vector3(-0.02, -0.14, -0.05), Math.sin(((p - 0.42) / 0.3) * Math.PI));
          } else {
            const rackP = (p - 0.72) / 0.28;
            this.applyChargingRackPose(rackP);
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

      this.rig.position.set(
        pos.x + bobX + breathX + this.swayX + inspPos.x + relPos.x,
        pos.y + bobY + breathY + this.swayY + inspPos.y + relPos.y,
        pos.z + this.recoilZ * 0.085 + inspPos.z + relPos.z
      );

      this.rig.rotation.set(
        rotX + sprintPitch + this.recoilPitch * 0.14 + this.swayY * 1.4 + inspRot.x + relRot.x,
        rotY + sprintYaw + this.swayX * 1.6 + inspRot.y + relRot.y,
        rotZ + sprintRoll + bobRoll + this.recoilRoll * 0.16 - this.swayX * 1.5 + inspRot.z + relRot.z
      );
    }

    // Update ejected brass casings physics
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const sh = this.shells[i];
      sh.life -= dt;
      if (sh.life <= 0) {
        this.viewmodelCamera.remove(sh.mesh);
        this.shells.splice(i, 1);
        continue;
      }
      sh.vel.y -= 9.5 * dt;
      sh.mesh.position.addScaledVector(sh.vel, dt);
      sh.mesh.rotation.x += sh.angVel.x * dt;
      sh.mesh.rotation.y += sh.angVel.y * dt;
      sh.mesh.rotation.z += sh.angVel.z * dt;
    }

    // Dynamic crosshair spread
    const spread =
      THREE.MathUtils.lerp(1.0, 0.05, this.adsAmount) +
      this.walkBlend * 0.55 +
      this.sprintAmount * 0.7 +
      Math.abs(this.recoilZ) * 2.8;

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

  /**
   * Animates the left hand reaching to the left-side ChargingHandle, pulling it back
   * (with the bolt carrier reciprocating in sync!) and snapping it forward.
   */
  private applyChargingRackPose(p: number): void {
    const reach = Math.sin(Math.min(1, p * 3.2) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - p) * 3.2) * Math.PI * 0.5);
    // Pull peaks around p = 0.52 then violently snaps forward by p = 0.72!
    let pull = 0;
    if (p > 0.25 && p < 0.74) {
      if (p < 0.54) {
        pull = THREE.MathUtils.smoothstep(p, 0.25, 0.54);
      } else {
        pull = 1 - THREE.MathUtils.smoothstep(p, 0.54, 0.72);
      }
    }
    if (this.chargingHandle) {
      this.chargingHandle.position.copy(this.chgBasePos);
      this.chargingHandle.position.z += pull * 0.068;
    }
    if (this.boltCarrier) {
      this.boltCarrier.position.copy(this.boltBasePos);
      this.boltCarrier.position.z += pull * 0.058;
    }
    if (this.leftArm) {
      const targetArm = new THREE.Vector3(-0.045, 0.015, -0.09 + pull * 0.072);
      this.leftArm.position.copy(this.leftArmBasePos).lerp(targetArm, reach);
      this.leftArm.rotation.x = this.leftArmBaseRot.x + reach * 0.22;
      this.leftArm.rotation.z = this.leftArmBaseRot.z - reach * 0.32;
    }
  }
}
