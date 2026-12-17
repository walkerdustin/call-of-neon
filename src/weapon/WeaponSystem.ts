import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { LoadedAssets } from '../engine/AssetLoader';
import type { AudioManager } from '../engine/AudioManager';
import { createHoloOpticMaterial } from '../shaders/HoloOpticMaterial';

export type WeaponId = 'rifle' | 'pistol';

export interface WeaponStateSnapshot {
  weaponId: WeaponId;
  weaponName: string;
  ammo: number;
  maxAmmo: number;
  reserve: number;
  maxReserve: number;
  adsAmount: number;
  isReloading: boolean;
  isInspecting: boolean;
  spread: number;
}

interface WeaponAmmoPool {
  ammo: number;
  maxAmmo: number;
  reserve: number;
  maxReserve: number;
}

interface PooledBrassShell {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  active: boolean;
  life: number;
}

/**
 * Dual-Weapon AAA Viewmodel System:
 *  - Primary ('rifle'): 2K Rigged M4A1 + 2K Fingerless Gloved Hands + Flush-Clamped 2K EOTech XPS2-1 Holo Scope
 *    (All 56 bones baked across Draw / Fire / Reload / Reload_Empty / Holster -> ZERO disappearing hands!)
 *  - Secondary ('pistol'): STRIFE-9 Tactical 9mm Sidearm + 2K Gloved Hand + Glowing 3-Dot Green Tritium Iron Sights,
 *    reciprocating steel slide blowback, tactical reload, and crisp semi-auto punch!
 */
export class WeaponSystem {
  readonly viewmodelScene = new THREE.Scene();
  readonly viewmodelCamera: THREE.PerspectiveCamera;
  readonly rig = new THREE.Group();

  // Primary M4A1 Rig
  private readonly m4Group = new THREE.Group();
  private readonly m4Root: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions: Record<string, THREE.AnimationAction> = {};
  private readonly eotechRoot: THREE.Object3D;
  private readonly holoMat: THREE.ShaderMaterial;
  private readonly rifleMuzzleAnchor = new THREE.Object3D();
  private readonly rifleEjectAnchor = new THREE.Object3D();

  // Secondary STRIFE-9 Pistol Rig
  private readonly pistolGroup = new THREE.Group();
  private readonly pistolRoot: THREE.Object3D;
  private readonly pistolSlide: THREE.Object3D | null;
  private readonly pistolSlideBaseZ: number;
  private readonly pistolMag: THREE.Object3D | null;
  private readonly pistolMagBasePos = new THREE.Vector3();
  private readonly pistolMuzzleAnchor: THREE.Object3D;
  private readonly pistolEjectAnchor: THREE.Object3D;
  private pistolSlideKick = 0;

  readonly muzzleFlashMesh: THREE.Group;
  private readonly pistolFlashMesh: THREE.Group;
  private readonly muzzleVmLight: THREE.PointLight;
  readonly muzzleWorldLight: THREE.PointLight;

  // Mathematically computed Hipfire & ADS poses for both weapons
  private readonly rifleHipPos = new THREE.Vector3(0.028, -0.015, -0.045);
  private readonly rifleHipRot = new THREE.Euler(0, 0, 0);
  private readonly rifleAdsPos = new THREE.Vector3();
  private readonly rifleAdsRot = new THREE.Euler(0, 0, 0);

  private readonly pistolHipPos = new THREE.Vector3(0.118, -0.105, -0.265);
  private readonly pistolHipRot = new THREE.Euler(0.015, 0.04, -0.015);
  private readonly pistolAdsPos = new THREE.Vector3();
  private readonly pistolAdsRot = new THREE.Euler(0, 0, 0);

  activeWeapon: WeaponId = 'rifle';
  private pendingWeapon: WeaponId | null = null;
  private swapPhase: 'none' | 'down' | 'up' = 'none';
  private swapTimer = 0;
  private readonly swapHalfDuration = 0.16;

  private readonly pools: Record<WeaponId, WeaponAmmoPool> = {
    rifle: { ammo: 30, maxAmmo: 30, reserve: 120, maxReserve: 150 },
    pistol: { ammo: 15, maxAmmo: 15, reserve: 60, maxReserve: 75 },
  };

  private fireCooldown = 0;
  private semiAutoBufferTimer = 0; // CoD-style trigger input buffer -> 100% crisp consistent pistol spam!
  private burstShotCount = 0;
  private timeSinceLastShot = 10;

  adsAmount = 0;
  private adsVel = 0;
  private wasAiming = false;

  private sprintAmount = 0;
  private crouchAmount = 0;
  private walkBlend = 0;
  private walkPhase = 0;
  private swayX = 0;
  private swayY = 0;

  // Heavy multi-axis MW/BO4 recoil springs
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
  private flashMaxDuration = 0.056;

  isReloading = false;
  private reloadTimer = 0;
  private reloadDuration = 2.2;
  private reloadStage = 0;

  isInspecting = false;
  private inspectTimer = 0;
  private readonly inspectDuration = 3.0;

  // Black Ops 4 Stim Shot combat injection animation + 24K Gold Mastery Camo unlock!
  private stimAnimTimer = 0;
  private readonly stimAnimDuration = 0.68;
  private stimInjectorMesh: THREE.Group;
  goldMasteryUnlocked = false;

  cutsceneMode = false;
  cutscenePosePos = new THREE.Vector3();
  cutscenePoseRot = new THREE.Euler();
  opticPower = 1.0;

  private readonly shells: PooledBrassShell[] = [];
  private shellCursor = 0;
  private readonly audio: AudioManager;
  private readonly extraTextures: THREE.Texture[] = [];
  private readonly whiteFallbackTex: THREE.DataTexture;

  // Scratch vectors/eulers for zero-allocation update() & tryFire()
  private readonly tmpShellWp = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpPistolReloadPos = new THREE.Vector3();
  private readonly tmpPistolReloadRot = new THREE.Euler();
  private readonly tmpInspPos = new THREE.Vector3();
  private readonly tmpInspRot = new THREE.Euler();
  private readonly tmpStimPos = new THREE.Vector3();
  private readonly tmpStimRot = new THREE.Euler();

  get ammo(): number {
    return this.pools[this.activeWeapon].ammo;
  }
  get maxAmmo(): number {
    return this.pools[this.activeWeapon].maxAmmo;
  }
  get reserve(): number {
    return this.pools[this.activeWeapon].reserve;
  }

  constructor(
    assets: LoadedAssets,
    audio: AudioManager,
    worldScene: THREE.Scene
  ) {
    this.audio = audio;
    this.whiteFallbackTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.whiteFallbackTex.colorSpace = THREE.SRGBColorSpace;
    this.whiteFallbackTex.needsUpdate = true;
    this.extraTextures.push(this.whiteFallbackTex);

    this.viewmodelCamera = new THREE.PerspectiveCamera(
      54,
      window.innerWidth / window.innerHeight,
      0.012,
      12
    );
    this.viewmodelScene.environment = assets.weaponEnvMap;
    this.viewmodelScene.environmentIntensity = 0.80;

    // Grounded 3-point military lighting matching Specialist HQ bay!
    const vmKey = new THREE.DirectionalLight(0xf6f4ee, 1.9);
    vmKey.position.set(1.4, 2.6, 1.4);
    this.viewmodelScene.add(vmKey);

    const vmRimCool = new THREE.DirectionalLight(0x98bddb, 0.85);
    vmRimCool.position.set(-2.0, 1.3, -1.6);
    this.viewmodelScene.add(vmRimCool);

    const vmWarmFill = new THREE.DirectionalLight(0xffcb90, 0.52);
    vmWarmFill.position.set(1.6, -0.5, -1.0);
    this.viewmodelScene.add(vmWarmFill);

    this.viewmodelScene.add(new THREE.HemisphereLight(0x788896, 0x221f1c, 0.65));

    this.viewmodelCamera.add(this.rig);
    this.viewmodelScene.add(this.viewmodelCamera);

    this.rig.add(this.m4Group);
    this.rig.add(this.pistolGroup);
    this.pistolGroup.visible = false;

    // 3D Tactical BO4 Stim Shot Auto-Injector (jabs in from left hand when pressing X!)
    this.stimInjectorMesh = this.buildStimInjector();
    this.stimInjectorMesh.visible = false;
    this.viewmodelCamera.add(this.stimInjectorMesh);

    // ==================== 1. PRIMARY: 2K RIGGED M4A1 + GLOVED HANDS ====================
    this.m4Root = cloneSkinned(assets.models.m4Fps.scene);
    this.m4Root.rotation.y = Math.PI;
    this.m4Root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.name.toLowerCase().includes('icosphere')) {
          obj.visible = false;
          return;
        }
        obj.frustumCulled = false;
        const m = obj.material as THREE.MeshStandardMaterial;
        if (m) {
          const isSkin = obj.name.includes('Hand_D') || m.name === 'Hand_D';
          m.envMapIntensity = isSkin ? 0.25 : 1.15;
          if (isSkin) {
            m.color.setHex(0xdcc0aa);
            m.roughness = 0.72;
          }
        }
      }
    });
    this.m4Group.add(this.m4Root);

    this.mixer = new THREE.AnimationMixer(this.m4Root);
    for (const clip of assets.models.m4Fps.animations) {
      const act = this.mixer.clipAction(clip);
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = true;
      this.actions[clip.name] = act;
    }
    this.setIdlePoseImmediate();

    // Attach Real 2K EOTech XPS2-1 FLUSH-CLAMPED onto M4 Picatinny Rail (top rail Y = 5.079, EOTech minY = 0.0 -> Y = 4.96 clamps cleanly onto teeth with ZERO gap!)
    this.holoMat = createHoloOpticMaterial();
    this.eotechRoot = assets.models.eotech.scene.clone(true);
    const clearGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0d1c22,
      roughness: 0.04,
      metalness: 0.05,
      transparent: true,
      opacity: 0.06,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    let reticleMesh: THREE.Object3D | null = null;
    this.eotechRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.frustumCulled = false;
      const nm = obj.name.toLowerCase();
      if (nm.includes('red_dot')) {
        obj.material = this.holoMat;
        obj.renderOrder = 22;
        reticleMesh = obj;
      } else if (nm.includes('glass_')) {
        obj.material = clearGlassMat;
        obj.renderOrder = 21;
      } else if (obj.material) {
        const std = (obj.material as THREE.MeshStandardMaterial).clone();
        std.envMapIntensity = 1.1;
        obj.material = std;
      }
    });

    const mainBone = this.m4Root.getObjectByName('Main_j_049');
    if (mainBone) {
      // Rail centerline X = +0.34, top rail teeth Y = 5.079 -> Y = 4.95 seats mount clamp 1.3mm snugly OVER the Picatinny rail!
      this.eotechRoot.position.set(0.34, 4.95, 2.8);
      this.eotechRoot.rotation.set(0.0, Math.PI, 0.0);
      this.eotechRoot.scale.setScalar(0.90);
      mainBone.add(this.eotechRoot);

      this.rifleMuzzleAnchor.position.set(0.34, 3.55, 53.6);
      mainBone.add(this.rifleMuzzleAnchor);

      this.rifleEjectAnchor.position.set(-1.9, 4.1, 4.2);
      mainBone.add(this.rifleEjectAnchor);
    }

    // Re-center m4Root at FPS_Camera_j_01 so this.rig pivots cleanly around hands/shoulder!
    this.rig.position.set(0, 0, 0);
    this.rig.rotation.set(0, 0, 0);
    this.m4Root.position.set(0, 0, 0);
    this.viewmodelCamera.updateMatrixWorld(true);
    this.m4Root.updateMatrixWorld(true);

    const camBone = this.m4Root.getObjectByName('FPS_Camera_j_01');
    if (camBone) {
      const camPos = new THREE.Vector3();
      camBone.getWorldPosition(camPos);
      this.m4Root.position.set(-camPos.x, -camPos.y, -camPos.z);
    } else {
      this.m4Root.position.set(0.0, -1.55, 0.0);
    }

    // Compute exact EOTech ADS pose with the newly flush-clamped rail height!
    this.rig.position.copy(this.rifleHipPos);
    this.rig.updateMatrixWorld(true);
    if (reticleMesh) {
      const rBox = new THREE.Box3().setFromObject(reticleMesh);
      const rCenter = new THREE.Vector3();
      rBox.getCenter(rCenter);
      this.rifleAdsPos.set(
        this.rifleHipPos.x - rCenter.x,
        this.rifleHipPos.y - rCenter.y,
        this.rifleHipPos.z + (-0.215 - rCenter.z)
      );
    } else {
      this.rifleAdsPos.copy(this.rifleHipPos).add(new THREE.Vector3(-0.07, 0.05, 0.08));
    }

    // ==================== 2. SECONDARY: STRIFE-9 TACTICAL PISTOL WITH 3-DOT TRITIUM IRON SIGHTS ====================
    this.pistolRoot = assets.models.pistol.scene.clone(true);
    this.pistolRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.frustumCulled = false;
      const m = obj.material as THREE.MeshStandardMaterial;
      if (!m) return;
      const isSkin = m.name === 'Hand_D';
      if (isSkin) {
        m.envMapIntensity = 0.25;
        m.color.setHex(0xdcc0aa);
        m.roughness = 0.72;
      } else if (m.name === 'PistolTritiumGreen') {
        m.emissiveIntensity = 2.2;
      } else if (m.name === 'PistolSlideSteel' || m.name === 'PistolBarrelBronze') {
        if (m.name === 'PistolSlideSteel') {
          m.color.setHex(0x454c57);
          m.roughness = 0.30;
        }
        m.normalMap = assets.textures.metalPlate.normalMap;
        m.normalScale = new THREE.Vector2(0.18, 0.18);
        m.envMapIntensity = 1.4;
      } else if (m.name === 'PistolStipple') {
        m.normalMap = assets.textures.rubber.normalMap;
        m.normalScale = new THREE.Vector2(0.55, 0.55);
      }
    });
    this.pistolGroup.add(this.pistolRoot);

    this.pistolSlide = this.pistolRoot.getObjectByName('PistolSlide') ?? null;
    this.pistolSlideBaseZ = this.pistolSlide ? this.pistolSlide.position.z : 0;

    this.pistolMag = this.pistolRoot.getObjectByName('PistolMagazine') ?? null;
    if (this.pistolMag) this.pistolMagBasePos.copy(this.pistolMag.position);

    this.pistolMuzzleAnchor =
      this.pistolRoot.getObjectByName('PistolMuzzleAnchor') ?? new THREE.Object3D();
    this.pistolEjectAnchor =
      this.pistolRoot.getObjectByName('PistolEjectAnchor') ?? new THREE.Object3D();

    // Compute MATHEMATICALLY EXACT Iron-Sight ADS Pose from IronSightAnchor!
    this.pistolGroup.visible = true;
    this.rig.position.set(0, 0, 0);
    this.rig.rotation.set(0, 0, 0);
    this.rig.updateMatrixWorld(true);
    const ironAnchor = this.pistolRoot.getObjectByName('IronSightAnchor');
    if (ironAnchor) {
      const sp = new THREE.Vector3();
      ironAnchor.getWorldPosition(sp);
      // Place 3-dot green tritium sight line dead center at clean CoD pistol ADS eye-relief (z = -0.320, keeps forearm cuff out of lens)!
      this.pistolAdsPos.set(-sp.x, -sp.y, -0.320 - sp.z);
    } else {
      this.pistolAdsPos.set(0, -0.058, -0.22);
    }
    this.pistolGroup.visible = false;

    // ==================== 3. MUZZLE FLASH & DYNAMIC LIGHTS (PERMANENTLY POOLED) ====================
    this.muzzleFlashMesh = this.buildTwinJetMuzzleFlash(100);
    this.muzzleFlashMesh.visible = false;
    this.rifleMuzzleAnchor.add(this.muzzleFlashMesh);

    this.pistolFlashMesh = this.buildTwinJetMuzzleFlash(0.45);
    this.pistolFlashMesh.visible = false;
    this.pistolMuzzleAnchor.add(this.pistolFlashMesh);

    this.muzzleVmLight = new THREE.PointLight(0xff8e2b, 0, 4.5, 1.8);
    this.viewmodelCamera.add(this.muzzleVmLight);
    this.muzzleVmLight.position.set(0.05, -0.04, -0.65);

    this.muzzleWorldLight = new THREE.PointLight(0xff9434, 0, 14, 1.6);
    worldScene.add(this.muzzleWorldLight);

    // ==================== 4. PRE-ALLOCATED 3D BRASS SHELL CASINGS ====================
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xdcb04c,
      metalness: 0.94,
      roughness: 0.24,
    });
    for (let i = 0; i < 20; i++) {
      const shell = assets.models.brassShell.scene.clone(true);
      shell.scale.set(0.0044, 0.0044, 0.0092);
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

  private buildTwinJetMuzzleFlash(baseScale: number): THREE.Group {
    const grp = new THREE.Group();
    grp.scale.setScalar(baseScale);

    const makeFlameTex = () => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 128;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, 256, 128);
      ctx.save();
      ctx.translate(128, 64);
      ctx.scale(1.0, 0.44);
      const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 108);
      g.addColorStop(0.0, 'rgba(255, 250, 224, 1.0)');
      g.addColorStop(0.22, 'rgba(255, 194, 72, 0.88)');
      g.addColorStop(0.52, 'rgba(255, 96, 18, 0.34)');
      g.addColorStop(0.78, 'rgba(255, 48, 0, 0.06)');
      g.addColorStop(1.0, 'rgba(255, 20, 0, 0.0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 108, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const tex = new THREE.CanvasTexture(c);
      this.extraTextures.push(tex);
      return tex;
    };

    const flameMat = new THREE.MeshBasicMaterial({
      map: makeFlameTex(),
      color: new THREE.Color(1.72, 1.04, 0.44),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const horizJets = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.14), flameMat);
    horizJets.position.set(0, 0.0, 0.04);
    grp.add(horizJets);

    const horizJetsTop = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.13), flameMat);
    horizJetsTop.rotation.x = Math.PI / 2;
    horizJetsTop.position.set(0, 0.0, 0.04);
    grp.add(horizJetsTop);

    const fwdPlane1 = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.11), flameMat);
    fwdPlane1.rotation.y = Math.PI / 2;
    fwdPlane1.position.set(0, 0.0, 0.11);
    grp.add(fwdPlane1);

    const fwdPlane2 = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.11), flameMat);
    fwdPlane2.rotation.y = Math.PI / 2;
    fwdPlane2.rotation.x = Math.PI / 2;
    fwdPlane2.position.set(0, 0.0, 0.11);
    grp.add(fwdPlane2);

    return grp;
  }

  setIdlePoseImmediate(): void {
    this.mixer.stopAllAction();
    const draw = this.actions['Draw'];
    if (draw) {
      draw.reset();
      draw.play();
      draw.time = Math.max(0, draw.getClip().duration - 0.01);
      this.mixer.update(0);
    }
  }

  playDrawAnimation(speed = 1.0): void {
    this.setActiveWeaponImmediate('rifle');
    this.mixer.stopAllAction();
    const draw = this.actions['Draw'];
    if (draw) {
      draw.reset();
      draw.setEffectiveTimeScale(speed);
      draw.play();
    }
  }

  setActiveWeaponImmediate(id: WeaponId): void {
    this.activeWeapon = id;
    this.pendingWeapon = null;
    this.swapPhase = 'none';
    this.isReloading = false;
    this.isInspecting = false;
    this.m4Group.visible = id === 'rifle';
    this.pistolGroup.visible = id === 'pistol';
    if (id === 'rifle') this.setIdlePoseImmediate();
    if (this.pistolMag) this.pistolMag.position.copy(this.pistolMagBasePos);
  }

  switchWeapon(target: WeaponId): void {
    if (this.cutsceneMode) return;
    if (target === this.activeWeapon && this.swapPhase === 'none') return;
    if (this.pendingWeapon === target) return;

    this.isReloading = false;
    this.isInspecting = false;
    if (this.pistolMag) this.pistolMag.position.copy(this.pistolMagBasePos);
    this.pendingWeapon = target;
    this.swapPhase = 'down';
    this.swapTimer = 0;
    this.audio.play('ads_out', 0.6, 0.94);
  }

  toggleWeapon(): void {
    this.switchWeapon(this.activeWeapon === 'rifle' ? 'pistol' : 'rifle');
  }

  getHipPose(): { pos: THREE.Vector3; rot: THREE.Euler } {
    return this.activeWeapon === 'rifle'
      ? { pos: this.rifleHipPos.clone(), rot: this.rifleHipRot.clone() }
      : { pos: this.pistolHipPos.clone(), rot: this.pistolHipRot.clone() };
  }

  setAspect(aspect: number): void {
    this.viewmodelCamera.aspect = aspect;
    this.viewmodelCamera.updateProjectionMatrix();
  }

  addLookSway(dx: number, dy: number): void {
    const scale = THREE.MathUtils.lerp(1.0, 0.16, this.adsAmount);
    this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.00020 * scale, -0.032, 0.032);
    this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.00016 * scale, -0.024, 0.024);
  }

  startReload(): void {
    const pool = this.pools[this.activeWeapon];
    if (
      this.isReloading ||
      this.swapPhase !== 'none' ||
      pool.ammo >= pool.maxAmmo ||
      pool.reserve <= 0 ||
      this.cutsceneMode
    ) {
      return;
    }
    this.isReloading = true;
    this.isInspecting = false;
    this.reloadTimer = 0;
    this.reloadStage = 0;

    if (this.activeWeapon === 'rifle') {
      const clipName = pool.ammo === 0 && this.actions['Reload_Empty'] ? 'Reload_Empty' : 'Reload';
      const act = this.actions[clipName];
      if (act) {
        this.mixer.stopAllAction();
        act.reset();
        act.setEffectiveTimeScale(1.55);
        act.play();
        this.reloadDuration = act.getClip().duration / 1.55;
      } else {
        this.reloadDuration = 2.0;
      }
    } else {
      // Crisp 1.45s tactical pistol reload!
      this.reloadDuration = 1.45;
    }
  }

  private buildStimInjector(): THREE.Group {
    const grp = new THREE.Group();
    grp.scale.setScalar(0.56); // Sleek handheld tactical auto-injector proportions!
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1c2026, metalness: 0.78, roughness: 0.34 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x4b525c, metalness: 0.88, roughness: 0.28 });
    const glowMat = new THREE.MeshStandardMaterial({
      color: 0x20f080,
      emissive: new THREE.Color(0x14d870),
      emissiveIntensity: 2.6,
      roughness: 0.18,
    });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xd49a18, metalness: 0.65, roughness: 0.34 });

    // Lower & upper machined metal sleeve wrapping a recessed emerald medical ampoule!
    const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.014, 0.068, 16), bodyMat);
    lower.position.y = -0.042;
    grp.add(lower);
    const vial = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.046, 16), glowMat);
    vial.position.y = 0.014;
    grp.add(vial);
    // Cage ribs framing the green medicine vial so it reads as high-tech hardware!
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.052, 0.004), steelMat);
      rib.position.set(Math.cos(a) * 0.014, 0.014, Math.sin(a) * 0.014);
      grp.add(rib);
    }
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.015, 0.026, 16), steelMat);
    upper.position.y = 0.048;
    grp.add(upper);
    const plunger = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.020, 16), capMat);
    plunger.position.y = 0.070;
    grp.add(plunger);
    const needleCap = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.010, 0.022, 12), steelMat);
    needleCap.position.y = -0.085;
    grp.add(needleCap);
    return grp;
  }

  triggerStimAnimation(): void {
    this.stimAnimTimer = this.stimAnimDuration;
    this.isInspecting = false;
    this.fovKick = -3.8;
  }

  getTextures(): THREE.Texture[] {
    return this.extraTextures;
  }

  /**
   * Temporarily reveals BOTH rifle & pistol rigs, BOTH muzzle flashes, the stim injector,
   * and a brass shell casing so every viewmodel shader & texture is uploaded and compiled BEFORE play!
   */
  setWarmupVisible(active: boolean): void {
    if (active) {
      this.m4Group.visible = true;
      this.pistolGroup.visible = true;
      this.muzzleFlashMesh.visible = true;
      this.pistolFlashMesh.visible = true;
      this.stimInjectorMesh.visible = true;
      this.stimInjectorMesh.position.set(-0.1, -0.1, -0.26);
      if (this.shells[0]) {
        this.shells[0].mesh.visible = true;
        this.shells[0].mesh.position.set(0.08, -0.05, -0.28);
      }
      this.muzzleVmLight.intensity = 4.0;
      this.muzzleWorldLight.intensity = 8.0;
    } else {
      this.m4Group.visible = this.activeWeapon === 'rifle';
      this.pistolGroup.visible = this.activeWeapon === 'pistol';
      this.muzzleFlashMesh.visible = false;
      this.pistolFlashMesh.visible = false;
      this.stimInjectorMesh.visible = false;
      if (this.shells[0]) {
        this.shells[0].mesh.visible = false;
      }
      this.muzzleVmLight.intensity = 0;
      this.muzzleWorldLight.intensity = 0;
    }
  }

  /** REAL PLAYABLE VICTORY REWARD: Unlocks & equips gleaming 24K Black Ops Gold Mastery Camo on M4A1 & STRIFE-9! */
  equipGoldMasteryCamo(): void {
    this.goldMasteryUnlocked = true;
    const applyGold = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !obj.material) return;
        const m = obj.material as THREE.MeshStandardMaterial;
        if (!m || !m.color) return;
        const nm = (m.name || '').toLowerCase();
        if (nm.includes('hand') || nm.includes('glove') || nm.includes('tritium') || nm.includes('red_dot') || nm.includes('glass')) {
          return;
        }
        if (nm.includes('m4_d') || nm.includes('slide') || nm.includes('barrel')) {
          // Swap diffuse map to pre-uploaded 1x1 white texture instead of null so #define USE_MAP stays intact -> ZERO shader recompile stutter!
          if (m.map) {
            m.map = this.whiteFallbackTex;
          }
          m.color.setHex(0xffcb3c);
          m.metalness = 0.96;
          m.roughness = 0.17;
          m.emissive.setHex(0x3a2604);
          m.emissiveIntensity = 0.28;
          m.envMapIntensity = 1.85;
        }
      });
    };
    applyGold(this.m4Root);
    applyGold(this.pistolRoot);
  }

  triggerInspect(): void {
    if (this.isReloading || this.isInspecting || this.swapPhase !== 'none' || this.cutsceneMode || this.adsAmount > 0.2) {
      return;
    }
    this.isInspecting = true;
    this.inspectTimer = 0;
    this.audio.play('ads_in', 0.5, 0.92);
  }

  refillAmmo(): void {
    this.pools.rifle.ammo = this.pools.rifle.maxAmmo;
    this.pools.rifle.reserve = 120;
    this.pools.pistol.ammo = this.pools.pistol.maxAmmo;
    this.pools.pistol.reserve = 60;
    this.isReloading = false;
  }

  /** Called when player interacts with the Tactical Munitions / Ammo Resupply Station (`E`)! */
  restockAllAmmo(): boolean {
    const needsRifle =
      this.pools.rifle.reserve < this.pools.rifle.maxReserve ||
      this.pools.rifle.ammo < this.pools.rifle.maxAmmo;
    const needsPistol =
      this.pools.pistol.reserve < this.pools.pistol.maxReserve ||
      this.pools.pistol.ammo < this.pools.pistol.maxAmmo;
    if (!needsRifle && !needsPistol) return false;

    this.pools.rifle.reserve = this.pools.rifle.maxReserve;
    this.pools.pistol.reserve = this.pools.pistol.maxReserve;
    if (this.pools.rifle.ammo === 0) this.pools.rifle.ammo = this.pools.rifle.maxAmmo;
    if (this.pools.pistol.ammo === 0) this.pools.pistol.ammo = this.pools.pistol.maxAmmo;
    this.audio.play('ammo_restock', 0.92, 1.0);
    return true;
  }

  needsAmmoRestock(): boolean {
    return (
      this.pools.rifle.reserve < this.pools.rifle.maxReserve ||
      this.pools.pistol.reserve < this.pools.pistol.maxReserve
    );
  }

  isFullAuto(): boolean {
    return this.activeWeapon === 'rifle';
  }

  getDamageProfile(): { body: number; crit: number } {
    return this.activeWeapon === 'rifle'
      ? { body: 28, crit: 52 }
      : { body: 34, crit: 64 };
  }

  queueSemiAutoShot(): void {
    // 135ms input buffer: if player clicks rapidly right before slide finishes cycling, shot fires on exact millisecond ready!
    this.semiAutoBufferTimer = 0.135;
  }

  consumeBufferedShot(): boolean {
    if (this.semiAutoBufferTimer > 0 && this.fireCooldown <= 0 && !this.isReloading && this.swapPhase === 'none') {
      this.semiAutoBufferTimer = 0;
      return true;
    }
    return false;
  }

  tryFire(worldCamera: THREE.PerspectiveCamera): {
    pitchClimb: number;
    yawDrift: number;
    rollPunch: number;
    muzzleWorld: THREE.Vector3;
  } | null {
    if (this.cutsceneMode || this.isReloading || this.swapPhase !== 'none' || this.fireCooldown > 0) {
      return null;
    }
    const pool = this.pools[this.activeWeapon];
    if (pool.ammo <= 0) {
      if (pool.reserve > 0) this.startReload();
      else this.audio.play('ads_out', 0.45, 1.45);
      return null;
    }

    this.semiAutoBufferTimer = 0;
    this.isInspecting = false;
    pool.ammo--;
    const isRifle = this.activeWeapon === 'rifle';
    // Rifle: 740 RPM full-auto | Pistol STRIFE-9: crisp 580 RPM (103ms) semi-auto cap for silky fast trigger spam!
    this.fireCooldown = isRifle ? 60 / 740 : 60 / 580;
    this.timeSinceLastShot = 0;
    this.burstShotCount = Math.min(18, this.burstShotCount + 1);

    if (isRifle) {
      const fireAct = this.actions['Fire'];
      if (fireAct) {
        this.mixer.stopAllAction();
        fireAct.reset();
        fireAct.setEffectiveTimeScale(2.8);
        fireAct.play();
      }
      this.audio.playGunshot();
    } else {
      this.pistolSlideKick = 1.0;
      this.audio.playPistolShot();
    }

    const adsDamp = THREE.MathUtils.lerp(1.0, isRifle ? 0.58 : 0.72, this.adsAmount);
    const dirSign = Math.random() < 0.5 ? -1 : 1;

    if (isRifle) {
      this.recoilZVel += (1.15 + Math.random() * 0.25) * adsDamp;
      this.recoilPitchVel += (2.1 + Math.random() * 0.5) * adsDamp;
      this.recoilYawVel += (Math.random() - 0.45) * 0.85 * adsDamp;
      this.recoilRollVel += dirSign * (1.45 + Math.random() * 0.65) * adsDamp;
      this.fovKick = Math.min(2.4, this.fovKick + 1.05);
    } else {
      // Punchy, crisp CoD Strife-9 muzzle flip & tactile snap!
      this.recoilZVel += (1.45 + Math.random() * 0.25) * adsDamp;
      this.recoilPitchVel += (4.4 + Math.random() * 0.7) * adsDamp;
      this.recoilYawVel += (Math.random() - 0.5) * 0.85 * adsDamp;
      this.recoilRollVel += dirSign * (1.55 + Math.random() * 0.5) * adsDamp;
      this.fovKick = Math.min(2.0, this.fovKick + 0.95);
    }

    this.flashMaxDuration = isRifle ? 0.056 : 0.044;
    this.flashTimer = this.flashMaxDuration;
    if (isRifle) {
      this.muzzleFlashMesh.visible = true;
      this.pistolFlashMesh.visible = false;
      this.muzzleFlashMesh.rotation.z = (Math.random() - 0.5) * 0.22;
      const s = 54 + Math.random() * 20;
      this.muzzleFlashMesh.scale.set(s, s, s);
      this.muzzleVmLight.intensity = 7.5;
    } else {
      this.pistolFlashMesh.visible = true;
      this.muzzleFlashMesh.visible = false;
      this.pistolFlashMesh.rotation.z = (Math.random() - 0.5) * 0.35;
      const s = 0.38 + Math.random() * 0.14;
      this.pistolFlashMesh.scale.set(s, s, s);
      this.muzzleVmLight.intensity = 6.5;
    }

    this.spawnBrassShell(isRifle);

    const muzzleWorld = new THREE.Vector3(
      THREE.MathUtils.lerp(isRifle ? 0.14 : 0.11, 0.0, this.adsAmount),
      THREE.MathUtils.lerp(isRifle ? -0.10 : -0.09, -0.045, this.adsAmount),
      isRifle ? -0.84 : -0.48
    );
    muzzleWorld.applyQuaternion(worldCamera.quaternion).add(worldCamera.position);
    this.muzzleWorldLight.position.copy(muzzleWorld);
    this.muzzleWorldLight.intensity = isRifle ? 20 : 16;

    const climbRamp = 1.0 + Math.min(0.42, this.burstShotCount * 0.042);
    const pitchClimb =
      (isRifle ? 0.020 : 0.036) *
      THREE.MathUtils.lerp(1.0, isRifle ? 0.64 : 0.76, this.adsAmount) *
      climbRamp;
    const yawDrift = (Math.random() - 0.47) * 0.013 * THREE.MathUtils.lerp(1.0, 0.54, this.adsAmount);
    const rollPunch = dirSign * (0.012 + Math.random() * 0.006);

    if (pool.ammo === 0 && pool.reserve > 0) {
      setTimeout(() => {
        const pNow = this.pools[this.activeWeapon];
        if (pNow.ammo === 0 && pNow.reserve > 0 && !this.isReloading && !this.cutsceneMode) {
          this.startReload();
        }
      }, 220);
    }

    return { pitchClimb, yawDrift, rollPunch, muzzleWorld };
  }

  private spawnBrassShell(isRifle: boolean): void {
    const slot = this.shells[this.shellCursor];
    this.shellCursor = (this.shellCursor + 1) % this.shells.length;

    const anchor = isRifle ? this.rifleEjectAnchor : this.pistolEjectAnchor;
    anchor.getWorldPosition(this.tmpShellWp);
    this.viewmodelCamera.worldToLocal(this.tmpShellWp);

    slot.active = true;
    slot.life = 0.45;
    slot.mesh.position.copy(this.tmpShellWp);
    slot.mesh.scale.set(
      isRifle ? 0.0044 : 0.0038,
      isRifle ? 0.0044 : 0.0038,
      isRifle ? 0.0092 : 0.0062
    );
    slot.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    slot.mesh.visible = true;
    slot.vel.set(
      1.10 + Math.random() * 0.35,
      0.55 + Math.random() * 0.25,
      0.16 + Math.random() * 0.22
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
      crouching: boolean;
      moveSpeedRatio: number;
      grounded: boolean;
      walkPhase: number;
    }
  ): WeaponStateSnapshot {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.semiAutoBufferTimer = Math.max(0, this.semiAutoBufferTimer - dt);
    this.timeSinceLastShot += dt;
    if (this.timeSinceLastShot > 0.22) this.burstShotCount = 0;

    // Advance M4 skeletal animations!
    if (this.activeWeapon === 'rifle') {
      this.mixer.update(dt);
    }

    // Reciprocate STRIFE-9 steel slide cleanly on shot (or hold locked-back when empty!)
    this.pistolSlideKick = Math.max(0, this.pistolSlideKick - dt * 13.5);
    if (this.pistolSlide) {
      const emptyLock = this.pools.pistol.ammo === 0 && !this.isReloading ? 0.85 : 0;
      const slideBack = Math.max(this.pistolSlideKick, emptyLock);
      this.pistolSlide.position.z = this.pistolSlideBaseZ + slideBack * 0.032;
    }

    // Handle smooth weapon swap down -> switch -> up!
    let swapDropY = 0;
    let swapPitch = 0;
    if (this.swapPhase !== 'none') {
      this.swapTimer += dt;
      const p = Math.min(1, this.swapTimer / this.swapHalfDuration);
      if (this.swapPhase === 'down') {
        const ease = p * p;
        swapDropY = -0.26 * ease;
        swapPitch = -0.55 * ease;
        if (p >= 1 && this.pendingWeapon) {
          this.activeWeapon = this.pendingWeapon;
          this.pendingWeapon = null;
          this.m4Group.visible = this.activeWeapon === 'rifle';
          this.pistolGroup.visible = this.activeWeapon === 'pistol';
          if (this.activeWeapon === 'rifle') this.setIdlePoseImmediate();
          this.swapPhase = 'up';
          this.swapTimer = 0;
          this.audio.play('ads_in', 0.62, this.activeWeapon === 'pistol' ? 1.15 : 0.92);
        }
      } else {
        const ease = 1 - Math.pow(1 - p, 3);
        swapDropY = -0.26 * (1 - ease);
        swapPitch = -0.55 * (1 - ease);
        if (p >= 1) {
          this.swapPhase = 'none';
        }
      }
    }

    this.viewmodelCamera.quaternion.copy(worldCamera.quaternion);
    this.viewmodelCamera.position.set(0, 0, 0);

    const wantAds =
      !this.cutsceneMode && !this.isReloading && !this.isInspecting && this.swapPhase === 'none' && opts.aiming;
    if (wantAds !== this.wasAiming) {
      this.audio.play(wantAds ? 'ads_in' : 'ads_out', 0.44, this.activeWeapon === 'pistol' ? 1.12 : 0.96);
      this.wasAiming = wantAds;
    }

    // Sub-step stiff ADS & recoil springs at <= 1/120s so 30-40 FPS never oscillates or feels sluggish!
    const adsStiff = this.activeWeapon === 'pistol' ? 560 : 440;
    const adsDamp = this.activeWeapon === 'pistol' ? 46 : 40;
    const adsTarget = wantAds ? 1 : 0;
    const subSteps = Math.max(1, Math.min(6, Math.ceil(dt * 120)));
    const subDt = dt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      this.adsVel += ((adsTarget - this.adsAmount) * adsStiff - this.adsVel * adsDamp) * subDt;
      this.adsAmount = THREE.MathUtils.clamp(this.adsAmount + this.adsVel * subDt, 0, 1);

      this.recoilZVel += (-this.recoilZ * 320 - this.recoilZVel * 24) * subDt;
      this.recoilZ = THREE.MathUtils.clamp(this.recoilZ + this.recoilZVel * subDt, -0.02, 0.13);

      this.recoilPitchVel += (-this.recoilPitch * 235 - this.recoilPitchVel * 19) * subDt;
      this.recoilPitch = THREE.MathUtils.clamp(this.recoilPitch + this.recoilPitchVel * subDt, -0.06, 0.34);

      this.recoilYawVel += (-this.recoilYaw * 240 - this.recoilYawVel * 20) * subDt;
      this.recoilYaw += this.recoilYawVel * subDt;

      this.recoilRollVel += (-this.recoilRoll * 225 - this.recoilRollVel * 18) * subDt;
      this.recoilRoll += this.recoilRollVel * subDt;
    }

    const sprintTarget =
      !this.cutsceneMode && opts.sprinting && !wantAds && !this.isReloading && !opts.crouching ? 1 : 0;
    this.sprintAmount = THREE.MathUtils.lerp(this.sprintAmount, sprintTarget, 1 - Math.exp(-10 * dt));
    this.crouchAmount = THREE.MathUtils.lerp(this.crouchAmount, opts.crouching ? 1 : 0, 1 - Math.exp(-11 * dt));

    const k18 = 1 - Math.exp(-18 * dt);
    this.fovKick = THREE.MathUtils.lerp(this.fovKick, 0, k18);
    if (!this.cutsceneMode) {
      const adsFov = this.activeWeapon === 'rifle' ? 54 : 62;
      const targetWorldFov =
        THREE.MathUtils.lerp(76, adsFov, this.adsAmount) + this.sprintAmount * 4.5 - this.fovKick;
      const nextWorldFov = THREE.MathUtils.lerp(worldCamera.fov, targetWorldFov, k18);
      if (Math.abs(nextWorldFov - worldCamera.fov) > 0.005) {
        worldCamera.fov = nextWorldFov;
        worldCamera.updateProjectionMatrix();
      }
    }
    const targetVmFov = THREE.MathUtils.lerp(54, this.activeWeapon === 'rifle' ? 44 : 48, this.adsAmount);
    const nextVmFov = THREE.MathUtils.lerp(this.viewmodelCamera.fov, targetVmFov, k18);
    if (Math.abs(nextVmFov - this.viewmodelCamera.fov) > 0.005) {
      this.viewmodelCamera.fov = nextVmFov;
      this.viewmodelCamera.updateProjectionMatrix();
    }

    this.holoMat.uniforms.uTime.value = time;
    this.holoMat.uniforms.uAdsFactor.value = this.adsAmount;
    this.holoMat.uniforms.uPower.value = this.opticPower;

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.muzzleFlashMesh.visible = false;
        this.pistolFlashMesh.visible = false;
        this.muzzleVmLight.intensity = 0;
        this.muzzleWorldLight.intensity = 0;
      } else {
        const f = this.flashTimer / this.flashMaxDuration;
        this.muzzleVmLight.intensity = (this.activeWeapon === 'rifle' ? 7.5 : 6.0) * f;
        this.muzzleWorldLight.intensity = (this.activeWeapon === 'rifle' ? 20 : 15) * f;
      }
    }

    const k11 = 1 - Math.exp(-11 * dt);
    this.swayX = THREE.MathUtils.lerp(this.swayX, 0, k11);
    this.swayY = THREE.MathUtils.lerp(this.swayY, 0, k11);

    this.walkBlend = THREE.MathUtils.lerp(
      this.walkBlend,
      opts.grounded ? opts.moveSpeedRatio : 0,
      1 - Math.exp(-10 * dt)
    );
    this.walkPhase = opts.walkPhase;
    const bobScale = THREE.MathUtils.lerp(1.0, 0.10, this.adsAmount) * this.walkBlend;
    const sprintMult = 1.0 + this.sprintAmount * 0.65;
    const bobX = Math.cos(this.walkPhase) * 0.014 * bobScale * sprintMult;
    const bobY = Math.abs(Math.sin(this.walkPhase)) * -0.014 * bobScale * sprintMult;
    const bobRoll = Math.cos(this.walkPhase) * 0.020 * bobScale * sprintMult;

    const breathScale = THREE.MathUtils.lerp(1.0, 0.15, this.adsAmount);
    const breathY = Math.sin(time * 1.9) * 0.0022 * breathScale;
    const breathX = Math.cos(time * 0.95) * 0.0012 * breathScale;

    // Reload Foley & Pistol procedural tactical mag swap
    const pistolReloadPos = this.tmpPistolReloadPos.set(0, 0, 0);
    const pistolReloadRot = this.tmpPistolReloadRot.set(0, 0, 0);
    if (this.isReloading) {
      this.reloadTimer += dt;
      const p = Math.min(1, this.reloadTimer / this.reloadDuration);
      if (p > 0.15 && this.reloadStage === 0) {
        this.reloadStage = 1;
        this.audio.play('mag_out', 0.82, this.activeWeapon === 'pistol' ? 1.18 : 1.0);
      }
      if (p > 0.56 && this.reloadStage === 1) {
        this.reloadStage = 2;
        this.audio.play('mag_in', 0.86, this.activeWeapon === 'pistol' ? 1.18 : 1.0);
      }
      if (p > 0.78 && this.reloadStage === 2) {
        this.reloadStage = 3;
        this.audio.play('bolt_rack', 0.84, this.activeWeapon === 'pistol' ? 1.22 : 1.0);
        if (this.activeWeapon === 'pistol') this.pistolSlideKick = 0.75;
      }

      if (this.activeWeapon === 'pistol') {
        const tiltEnv = Math.sin(Math.min(1, p * 4.5) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - p) * 4.5) * Math.PI * 0.5);
        pistolReloadPos.set(-0.04 * tiltEnv, -0.025 * tiltEnv, 0.02 * tiltEnv);
        pistolReloadRot.set(0.35 * tiltEnv, -0.18 * tiltEnv, 0.42 * tiltEnv);
        if (this.pistolMag) {
          let magDrop = 0;
          if (p > 0.14 && p < 0.58) {
            magDrop = Math.sin(((p - 0.14) / 0.44) * Math.PI) * 0.18;
          }
          this.pistolMag.position.set(
            this.pistolMagBasePos.x,
            this.pistolMagBasePos.y - magDrop,
            this.pistolMagBasePos.z + magDrop * 0.3
          );
        }
      }

      if (p >= 1) {
        const pool = this.pools[this.activeWeapon];
        const needed = pool.maxAmmo - pool.ammo;
        const taken = Math.min(needed, pool.reserve);
        pool.ammo += taken;
        pool.reserve -= taken;
        this.isReloading = false;
        if (this.activeWeapon === 'rifle') {
          this.setIdlePoseImmediate();
        } else if (this.pistolMag) {
          this.pistolMag.position.copy(this.pistolMagBasePos);
        }
      }
    }

    if (this.cutsceneMode) {
      this.rig.position.copy(this.cutscenePosePos);
      this.rig.rotation.copy(this.cutscenePoseRot);
    } else {
      const hipP = this.activeWeapon === 'rifle' ? this.rifleHipPos : this.pistolHipPos;
      const hipR = this.activeWeapon === 'rifle' ? this.rifleHipRot : this.pistolHipRot;
      const adsP = this.activeWeapon === 'rifle' ? this.rifleAdsPos : this.pistolAdsPos;
      const adsR = this.activeWeapon === 'rifle' ? this.rifleAdsRot : this.pistolAdsRot;

      const pos = this.tmpPos.copy(hipP).lerp(adsP, this.adsAmount);
      const rotX = THREE.MathUtils.lerp(hipR.x, adsR.x, this.adsAmount);
      const rotY = THREE.MathUtils.lerp(hipR.y, adsR.y, this.adsAmount);
      const rotZ = THREE.MathUtils.lerp(hipR.z, adsR.z, this.adsAmount);

      // Authentic BO4 sprint drop
      pos.x += this.sprintAmount * -0.05;
      pos.y += this.sprintAmount * -0.062;
      pos.z += this.sprintAmount * 0.025;
      const sprintPitch = this.sprintAmount * -0.22;
      const sprintYaw = this.sprintAmount * 0.40;
      const sprintRoll = this.sprintAmount * 0.20;

      // Subtle tactical cant when crouching behind cover (un-canted in ADS!)
      const crouchHip = this.crouchAmount * (1 - this.adsAmount);
      const crouchRoll = crouchHip * 0.09;
      pos.y -= crouchHip * 0.012;

      const inspPos = this.tmpInspPos.set(0, 0, 0);
      const inspRot = this.tmpInspRot.set(0, 0, 0);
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
          inspPos.set(-0.075 * env, 0.022 * env, 0.035 * env);
          inspRot.set(0.08 * env, (0.46 + tiltWave * 0.22) * env, (-0.22 + tiltWave * 0.28) * env);
        }
      }

      // Black Ops 4 Stim Shot combat injection choreography (tucks rifle right/down & jabs glowing green stim!)
      const stimPos = this.tmpStimPos.set(0, 0, 0);
      const stimRot = this.tmpStimRot.set(0, 0, 0);
      if (this.stimAnimTimer > 0) {
        this.stimAnimTimer = Math.max(0, this.stimAnimTimer - dt);
        const p = 1 - this.stimAnimTimer / this.stimAnimDuration;
        const env = Math.sin(Math.min(1, p * 4.0) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - p) * 3.8) * Math.PI * 0.5);
        stimPos.set(0.08 * env, -0.10 * env, 0.04 * env);
        stimRot.set(-0.24 * env, -0.32 * env, -0.28 * env);

        this.stimInjectorMesh.visible = true;
        const jab = Math.sin(THREE.MathUtils.clamp((p - 0.22) / 0.34, 0, 1) * Math.PI);
        this.stimInjectorMesh.position.set(
          THREE.MathUtils.lerp(-0.20, -0.095, env) + jab * 0.018,
          THREE.MathUtils.lerp(-0.20, -0.088, env) - jab * 0.026,
          THREE.MathUtils.lerp(-0.28, -0.24, env) + jab * 0.015
        );
        this.stimInjectorMesh.rotation.set(0.32, 0.15, -0.62 - jab * 0.14);
      } else {
        this.stimInjectorMesh.visible = false;
      }

      this.rig.position.set(
        pos.x + bobX + breathX + this.swayX + inspPos.x + pistolReloadPos.x + stimPos.x,
        pos.y + bobY + breathY + this.swayY + this.recoilPitch * 0.014 + inspPos.y + pistolReloadPos.y + swapDropY + stimPos.y,
        pos.z + this.recoilZ * 0.42 + inspPos.z + pistolReloadPos.z + stimPos.z
      );

      this.rig.rotation.set(
        rotX + sprintPitch + this.recoilPitch * 0.24 + this.swayY * 1.2 + inspRot.x + pistolReloadRot.x + swapPitch + stimRot.x,
        rotY + sprintYaw + this.recoilYaw * 0.18 + this.swayX * 1.4 + inspRot.y + pistolReloadRot.y + stimRot.y,
        rotZ + sprintRoll + crouchRoll + bobRoll + this.recoilRoll * 0.16 - this.swayX * 1.3 + inspRot.z + pistolReloadRot.z + stimRot.z
      );
    }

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

    const pool = this.pools[this.activeWeapon];
    const spread =
      THREE.MathUtils.lerp(this.activeWeapon === 'rifle' ? 1.0 : 0.72, 0.04, this.adsAmount) +
      this.walkBlend * 0.50 +
      this.sprintAmount * 0.72 -
      this.crouchAmount * 0.22 +
      this.recoilZ * 8.5;

    return {
      weaponId: this.activeWeapon,
      weaponName: this.activeWeapon === 'rifle' ? 'M4A1' : 'STRIFE-9',
      ammo: pool.ammo,
      maxAmmo: pool.maxAmmo,
      reserve: pool.reserve,
      maxReserve: pool.maxReserve,
      adsAmount: this.adsAmount,
      isReloading: this.isReloading,
      isInspecting: this.isInspecting,
      spread: Math.max(0.05, spread),
    };
  }
}
