import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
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

/**
 * AAA RIGGED 2K M4A1 + ANATOMICAL FINGERLESS GLOVED HANDS + 2K EOTECH XPS2-1 HOLOGRAPHIC SCOPE.
 * Drives built-in skeletal animations (`Draw`, `Fire`, `Reload`, `Reload_Empty`) via AnimationMixer,
 * layered with critically-damped walk/sprint/ADS/recoil springs and BO4 twin-port muzzle flame jets!
 */
export class WeaponSystem {
  readonly viewmodelScene = new THREE.Scene();
  readonly viewmodelCamera: THREE.PerspectiveCamera;
  readonly rig = new THREE.Group();

  private readonly m4Root: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions: Record<string, THREE.AnimationAction> = {};

  private readonly eotechRoot: THREE.Object3D;
  private readonly holoMat: THREE.ShaderMaterial;
  private readonly muzzleAnchor = new THREE.Object3D();
  private readonly ejectAnchor = new THREE.Object3D();

  readonly muzzleFlashMesh: THREE.Group;
  private readonly muzzleVmLight: THREE.PointLight;
  readonly muzzleWorldLight: THREE.PointLight;

  // Computed mathematically at startup from `FPS_Camera_j_01` and EOTech `red_dot_low_Red_dot_0`!
  private readonly hipPos = new THREE.Vector3(0.0, 0.0, 0.0);
  private readonly hipRot = new THREE.Euler(0.0, 0.0, 0.0);
  private readonly adsPos = new THREE.Vector3(0.0, 0.0, 0.0);
  private readonly adsRot = new THREE.Euler(0.0, 0.0, 0.0);

  ammo = 30;
  readonly maxAmmo = 30;
  reserve = 180;
  private readonly fireInterval = 60 / 740; // Crisp BO4 M4A1 / ICR-7 740 RPM!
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

  isReloading = false;
  private reloadTimer = 0;
  private reloadDuration = 2.2;
  private reloadStage = 0;

  isInspecting = false;
  private inspectTimer = 0;
  private readonly inspectDuration = 3.2;

  cutsceneMode = false;
  cutscenePosePos = new THREE.Vector3();
  cutscenePoseRot = new THREE.Euler();
  opticPower = 1.0;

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
      54,
      window.innerWidth / window.innerHeight,
      0.015,
      12
    );
    this.viewmodelScene.environment = assets.weaponEnvMap;
    this.viewmodelScene.environmentIntensity = 0.82;

    // Grounded 3-point military lighting matching Specialist HQ bay!
    const vmKey = new THREE.DirectionalLight(0xf6f4ee, 2.0);
    vmKey.position.set(1.4, 2.6, 1.4);
    this.viewmodelScene.add(vmKey);

    const vmRimCool = new THREE.DirectionalLight(0x98bddb, 0.85);
    vmRimCool.position.set(-2.0, 1.3, -1.6);
    this.viewmodelScene.add(vmRimCool);

    const vmWarmFill = new THREE.DirectionalLight(0xffcb90, 0.55);
    vmWarmFill.position.set(1.6, -0.5, -1.0);
    this.viewmodelScene.add(vmWarmFill);

    this.viewmodelScene.add(new THREE.HemisphereLight(0x788896, 0x221f1c, 0.68));

    this.viewmodelCamera.add(this.rig);
    this.viewmodelScene.add(this.viewmodelCamera);

    // 1. Clone Skinned Animated 2K M4A1 + Fingerless Gloved Hands Rig!
    this.m4Root = cloneSkinned(assets.models.m4Fps.scene);
    // In m4_fps.glb, gun faces +Z in glTF Y-up space -> rotate Y by PI so muzzle points straight along -Z!
    this.m4Root.rotation.y = Math.PI;
    this.m4Root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.name.toLowerCase().includes('icosphere')) {
          obj.visible = false;
          return;
        }
        // Prevent frustum-culling flicker on animated skinned weapon meshes!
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
    this.rig.add(this.m4Root);

    // 2. Setup AnimationMixer for built-in Sketchfab skeletal clips: Draw, Fire, Reload, Reload_Empty, Holster
    this.mixer = new THREE.AnimationMixer(this.m4Root);
    for (const clip of assets.models.m4Fps.animations) {
      const act = this.mixer.clipAction(clip);
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = true;
      this.actions[clip.name] = act;
    }

    // Put rig immediately into clean ready idle pose (end frame of Draw!) so we can measure exact bone/optic alignment!
    this.setIdlePoseImmediate();

    // 3. Attach Real 2K EOTech XPS2-1 Holographic Scope directly onto the M4's `Main_j_049` weapon bone!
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
      // Main_j_049 is in centimeter scale (rail centerline X = +0.34, top Picatinny rail Y = 6.205, barrel +Z!).
      // In eotech.glb (glTF Y-up), optic stands along +Y and looks along -Z -> rotate Y by PI to face +Z forward!
      this.eotechRoot.position.set(0.34, 6.12, 3.0);
      this.eotechRoot.rotation.set(0.0, Math.PI, 0.0);
      this.eotechRoot.scale.setScalar(0.90);
      mainBone.add(this.eotechRoot);

      // Exact Muzzle & Ejection anchors on Main_j_049 bone (cm space!)
      this.muzzleAnchor.position.set(0.34, 3.55, 53.6);
      mainBone.add(this.muzzleAnchor);

      this.ejectAnchor.position.set(-1.9, 4.1, 4.2);
      mainBone.add(this.ejectAnchor);
    }

    // 4. Re-center m4Root at FPS_Camera_j_01 so this.rig pivots cleanly around the hands/shoulder (NOT 1.55m below the floor!)
    this.rig.position.set(0, 0, 0);
    this.rig.rotation.set(0, 0, 0);
    this.m4Root.position.set(0, 0, 0);
    this.viewmodelCamera.updateMatrixWorld(true);
    this.m4Root.updateMatrixWorld(true);

    const camBone = this.m4Root.getObjectByName('FPS_Camera_j_01');
    if (camBone) {
      const camPos = new THREE.Vector3();
      camBone.getWorldPosition(camPos);
      // Shift m4Root itself so FPS_Camera_j_01 sits at rig local (0, 0, 0)!
      this.m4Root.position.set(-camPos.x, -camPos.y, -camPos.z);
    } else {
      this.m4Root.position.set(0.0, -1.55, 0.0);
    }

    // Now hipPos is a tiny clean offset around the camera origin -> sprint/recoil/sway/inspect pivot perfectly!
    this.hipPos.set(0.028, -0.015, -0.045);

    // Measure exact EOTech reticle pane center in idle pose so ADS aligns the red dot DEAD CENTER on crosshair!
    this.rig.position.copy(this.hipPos);
    this.rig.updateMatrixWorld(true);
    if (reticleMesh) {
      const rBox = new THREE.Box3().setFromObject(reticleMesh);
      const rCenter = new THREE.Vector3();
      rBox.getCenter(rCenter);
      // Shift from hipPos so reticle window sits dead center at (0, 0, -0.215) — ideal compact BO4 Holo ADS framing!
      this.adsPos.set(
        this.hipPos.x - rCenter.x,
        this.hipPos.y - rCenter.y,
        this.hipPos.z + (-0.215 - rCenter.z)
      );
    } else {
      this.adsPos.copy(this.hipPos).add(new THREE.Vector3(-0.07, 0.05, 0.08));
    }

    // 5. BO4 Twin-Port Horizontal Compensator Muzzle Flame Jets (matches 10b_firing_muzzle_flame.jpg!)
    this.muzzleFlashMesh = this.buildTwinJetMuzzleFlash();
    this.muzzleFlashMesh.visible = false;
    this.muzzleAnchor.add(this.muzzleFlashMesh);

    // Warm fiery orange bounce light right on the muzzle to light up the M4 top Picatinny rail & gloved hand!
    this.muzzleVmLight = new THREE.PointLight(0xff8e2b, 0, 4.5, 1.8);
    this.muzzleAnchor.add(this.muzzleVmLight);

    this.muzzleWorldLight = new THREE.PointLight(0xff9434, 0, 14, 1.6);
    worldScene.add(this.muzzleWorldLight);

    // 6. Pre-allocate 20 real 3D 5.56mm NATO brass shell casings (ZERO runtime allocation!)
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xdcb04c,
      metalness: 0.94,
      roughness: 0.24,
    });
    for (let i = 0; i < 20; i++) {
      const shell = assets.models.brassShell.scene.clone(true);
      // Real 5.56x45mm NATO brass casing (~9.5mm wide x 45mm long; raw GLB is 1.46 x 1.46 x 2.53)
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

  private buildTwinJetMuzzleFlash(): THREE.Group {
    const grp = new THREE.Group();
    // Note: muzzleAnchor is inside Main_j_049 centimeter space -> scale 100 maps meters to cm!
    grp.scale.setScalar(100);

    const makeFlameTex = () => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 128;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, 256, 128);
      // Tapered organic compensator flame jet (fades smoothly to 0.0 well inside border -> ZERO rectangular edges!)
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
      return new THREE.CanvasTexture(c);
    };

    const flameMat = new THREE.MeshBasicMaterial({
      map: makeFlameTex(),
      color: new THREE.Color(1.72, 1.04, 0.44), // Fiery BO4 orange glow without blinding the optic!
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // Twin horizontal compensator jets (Left & Right — signature Black Ops 4 look, sleek & unobstructed!)
    const horizJets = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.14), flameMat);
    horizJets.position.set(0, 0.0, 0.04);
    grp.add(horizJets);

    const horizJetsTop = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.13), flameMat);
    horizJetsTop.rotation.x = Math.PI / 2;
    horizJetsTop.position.set(0, 0.0, 0.04);
    grp.add(horizJetsTop);

    // Subtle forward muzzle jet cone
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
    this.mixer.stopAllAction();
    const draw = this.actions['Draw'];
    if (draw) {
      draw.reset();
      draw.setEffectiveTimeScale(speed);
      draw.play();
    }
  }

  getHipPose(): { pos: THREE.Vector3; rot: THREE.Euler } {
    return { pos: this.hipPos.clone(), rot: this.hipRot.clone() };
  }

  setAspect(aspect: number): void {
    this.viewmodelCamera.aspect = aspect;
    this.viewmodelCamera.updateProjectionMatrix();
  }

  addLookSway(dx: number, dy: number): void {
    const scale = THREE.MathUtils.lerp(1.0, 0.18, this.adsAmount);
    this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.00020 * scale, -0.032, 0.032);
    this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.00016 * scale, -0.024, 0.024);
  }

  startReload(): void {
    if (this.isReloading || this.ammo >= this.maxAmmo || this.reserve <= 0 || this.cutsceneMode) return;
    this.isReloading = true;
    this.isInspecting = false;
    this.reloadTimer = 0;
    this.reloadStage = 0;

    const clipName = this.ammo === 0 && this.actions['Reload_Empty'] ? 'Reload_Empty' : 'Reload';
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
    this.isReloading = false;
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

    // Play real skeletal `Fire` clip (bolt reciprocation + trigger pull + gloved grip kick!)
    const fireAct = this.actions['Fire'];
    if (fireAct) {
      fireAct.reset();
      fireAct.setEffectiveTimeScale(2.6);
      fireAct.play();
    }

    // Heavy multi-axis Modern Warfare / Black Ops 4 recoil punch!
    const adsDamp = THREE.MathUtils.lerp(1.0, 0.58, this.adsAmount);
    const dirSign = Math.random() < 0.5 ? -1 : 1;

    this.recoilZVel += (1.15 + Math.random() * 0.25) * adsDamp;
    this.recoilPitchVel += (2.1 + Math.random() * 0.5) * adsDamp;
    this.recoilYawVel += (Math.random() - 0.45) * 0.85 * adsDamp;
    this.recoilRollVel += dirSign * (1.45 + Math.random() * 0.65) * adsDamp;
    this.fovKick = Math.min(2.4, this.fovKick + 1.05);

    // Twin-port fiery compensator muzzle flame!
    this.flashTimer = 0.056;
    this.muzzleFlashMesh.visible = true;
    this.muzzleFlashMesh.rotation.z = (Math.random() - 0.5) * 0.22;
    const s = 54 + Math.random() * 20; // Sleek ~22cm BO4 twin-port flame (never blinds ADS sight!)
    this.muzzleFlashMesh.scale.set(s, s, s);
    this.muzzleVmLight.intensity = 7.5;

    // Eject pooled 3D brass shell casing
    this.spawnBrassShell();
    this.audio.playGunshot();

    const muzzleWorld = new THREE.Vector3(
      THREE.MathUtils.lerp(0.14, 0.0, this.adsAmount),
      THREE.MathUtils.lerp(-0.10, -0.055, this.adsAmount),
      -0.84
    );
    muzzleWorld.applyQuaternion(worldCamera.quaternion).add(worldCamera.position);
    this.muzzleWorldLight.position.copy(muzzleWorld);
    this.muzzleWorldLight.intensity = 22;

    const climbRamp = 1.0 + Math.min(0.42, this.burstShotCount * 0.042);
    const pitchClimb = (0.020 + Math.random() * 0.007) * THREE.MathUtils.lerp(1.0, 0.66, this.adsAmount) * climbRamp;
    const yawDrift = (Math.random() - 0.47) * 0.014 * THREE.MathUtils.lerp(1.0, 0.56, this.adsAmount);
    const rollPunch = dirSign * (0.013 + Math.random() * 0.007);

    if (this.ammo === 0 && this.reserve > 0) {
      setTimeout(() => {
        if (this.ammo === 0 && !this.isReloading && !this.cutsceneMode) {
          this.startReload();
        }
      }, 220);
    }

    return { pitchClimb, yawDrift, rollPunch, muzzleWorld };
  }

  private spawnBrassShell(): void {
    const slot = this.shells[this.shellCursor];
    this.shellCursor = (this.shellCursor + 1) % this.shells.length;

    const wp = new THREE.Vector3();
    this.ejectAnchor.getWorldPosition(wp);
    this.viewmodelCamera.worldToLocal(wp);

    slot.active = true;
    slot.life = 0.45;
    slot.mesh.position.copy(wp);
    slot.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    slot.mesh.visible = true;
    slot.vel.set(
      1.15 + Math.random() * 0.35,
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
      moveSpeedRatio: number;
      grounded: boolean;
      walkPhase: number;
    }
  ): WeaponStateSnapshot {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.timeSinceLastShot += dt;
    if (this.timeSinceLastShot > 0.22) this.burstShotCount = 0;

    // Advance real skeletal animations!
    this.mixer.update(dt);

    this.viewmodelCamera.quaternion.copy(worldCamera.quaternion);
    this.viewmodelCamera.position.set(0, 0, 0);

    const wantAds = !this.cutsceneMode && !this.isReloading && !this.isInspecting && opts.aiming;
    if (wantAds !== this.wasAiming) {
      this.audio.play(wantAds ? 'ads_in' : 'ads_out', 0.44, 0.96 + Math.random() * 0.08);
      this.wasAiming = wantAds;
    }

    const adsTarget = wantAds ? 1 : 0;
    this.adsVel += ((adsTarget - this.adsAmount) * 440 - this.adsVel * 40) * dt;
    this.adsAmount = THREE.MathUtils.clamp(this.adsAmount + this.adsVel * dt, 0, 1);

    const sprintTarget = !this.cutsceneMode && opts.sprinting && !wantAds && !this.isReloading ? 1 : 0;
    this.sprintAmount = THREE.MathUtils.lerp(this.sprintAmount, sprintTarget, Math.min(1, dt * 10));

    this.fovKick = THREE.MathUtils.lerp(this.fovKick, 0, Math.min(1, dt * 18));
    if (!this.cutsceneMode) {
      const targetWorldFov =
        THREE.MathUtils.lerp(76, 54, this.adsAmount) + this.sprintAmount * 4.5 - this.fovKick;
      worldCamera.fov = THREE.MathUtils.lerp(worldCamera.fov, targetWorldFov, Math.min(1, dt * 18));
      worldCamera.updateProjectionMatrix();
    }
    const targetVmFov = THREE.MathUtils.lerp(54, 44, this.adsAmount);
    this.viewmodelCamera.fov = THREE.MathUtils.lerp(this.viewmodelCamera.fov, targetVmFov, Math.min(1, dt * 18));
    this.viewmodelCamera.updateProjectionMatrix();

    this.holoMat.uniforms.uTime.value = time;
    this.holoMat.uniforms.uAdsFactor.value = this.adsAmount;
    this.holoMat.uniforms.uPower.value = this.opticPower;

    // Multi-axis recoil springs
    this.recoilZVel += (-this.recoilZ * 320 - this.recoilZVel * 24) * dt;
    this.recoilZ = THREE.MathUtils.clamp(this.recoilZ + this.recoilZVel * dt, -0.02, 0.13);

    this.recoilPitchVel += (-this.recoilPitch * 235 - this.recoilPitchVel * 19) * dt;
    this.recoilPitch = THREE.MathUtils.clamp(this.recoilPitch + this.recoilPitchVel * dt, -0.06, 0.30);

    this.recoilYawVel += (-this.recoilYaw * 240 - this.recoilYawVel * 20) * dt;
    this.recoilYaw += this.recoilYawVel * dt;

    this.recoilRollVel += (-this.recoilRoll * 225 - this.recoilRollVel * 18) * dt;
    this.recoilRoll += this.recoilRollVel * dt;

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.muzzleFlashMesh.visible = false;
        this.muzzleVmLight.intensity = 0;
        this.muzzleWorldLight.intensity = 0;
      } else {
        const f = this.flashTimer / 0.056;
        this.muzzleVmLight.intensity = 7.5 * f;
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
    const bobScale = THREE.MathUtils.lerp(1.0, 0.10, this.adsAmount) * this.walkBlend;
    const sprintMult = 1.0 + this.sprintAmount * 0.65;
    const bobX = Math.cos(this.walkPhase) * 0.015 * bobScale * sprintMult;
    const bobY = Math.abs(Math.sin(this.walkPhase)) * -0.015 * bobScale * sprintMult;
    const bobRoll = Math.cos(this.walkPhase) * 0.022 * bobScale * sprintMult;

    const breathScale = THREE.MathUtils.lerp(1.0, 0.16, this.adsAmount);
    const breathY = Math.sin(time * 1.9) * 0.0024 * breathScale;
    const breathX = Math.cos(time * 0.95) * 0.0014 * breathScale;

    // Reload Foley timing synced to real skeletal Reload / Reload_Empty clips!
    if (this.isReloading) {
      this.reloadTimer += dt;
      const p = Math.min(1, this.reloadTimer / this.reloadDuration);
      if (p > 0.15 && this.reloadStage === 0) {
        this.reloadStage = 1;
        this.audio.play('mag_out', 0.82);
      }
      if (p > 0.56 && this.reloadStage === 1) {
        this.reloadStage = 2;
        this.audio.play('mag_in', 0.86);
      }
      if (p > 0.78 && this.reloadStage === 2) {
        this.reloadStage = 3;
        this.audio.play('bolt_rack', 0.84);
      }
      if (p >= 1) {
        const needed = this.maxAmmo - this.ammo;
        const taken = Math.min(needed, this.reserve);
        this.ammo += taken;
        this.reserve -= taken;
        this.isReloading = false;
        this.setIdlePoseImmediate();
      }
    }

    if (this.cutsceneMode) {
      this.rig.position.copy(this.cutscenePosePos);
      this.rig.rotation.copy(this.cutscenePoseRot);
    } else {
      const pos = this.hipPos.clone().lerp(this.adsPos, this.adsAmount);
      const rotX = THREE.MathUtils.lerp(this.hipRot.x, this.adsRot.x, this.adsAmount);
      const rotY = THREE.MathUtils.lerp(this.hipRot.y, this.adsRot.y, this.adsAmount);
      const rotZ = THREE.MathUtils.lerp(this.hipRot.z, this.adsRot.z, this.adsAmount);

      // Authentic BO4 sprint drop across lower-left (`09_sprint_running.jpg` & `4k_03_sprinting.png`!)
      pos.x += this.sprintAmount * -0.055;
      pos.y += this.sprintAmount * -0.068;
      pos.z += this.sprintAmount * 0.025;
      const sprintPitch = this.sprintAmount * -0.22;
      const sprintYaw = this.sprintAmount * 0.42;
      const sprintRoll = this.sprintAmount * 0.22;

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
          inspPos.set(-0.085 * env, 0.025 * env, 0.04 * env);
          inspRot.set(0.08 * env, (0.48 + tiltWave * 0.22) * env, (-0.24 + tiltWave * 0.30) * env);
        }
      }

      this.rig.position.set(
        pos.x + bobX + breathX + this.swayX + inspPos.x,
        pos.y + bobY + breathY + this.swayY + this.recoilPitch * 0.014 + inspPos.y,
        pos.z + this.recoilZ * 0.42 + inspPos.z
      );

      this.rig.rotation.set(
        rotX + sprintPitch + this.recoilPitch * 0.24 + this.swayY * 1.2 + inspRot.x,
        rotY + sprintYaw + this.recoilYaw * 0.18 + this.swayX * 1.4 + inspRot.y,
        rotZ + sprintRoll + bobRoll + this.recoilRoll * 0.16 - this.swayX * 1.3 + inspRot.z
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

    const spread =
      THREE.MathUtils.lerp(1.0, 0.04, this.adsAmount) +
      this.walkBlend * 0.55 +
      this.sprintAmount * 0.75 +
      this.recoilZ * 9.0;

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
}
