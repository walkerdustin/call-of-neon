import './styles/main.css';
import * as THREE from 'three';
import { AssetLoader } from './engine/AssetLoader';
import { AudioManager } from './engine/AudioManager';
import { PostFXPipeline } from './engine/PostFX';
import { buildKillhouseLevel } from './world/KillhouseLevel';
import { WeaponSystem } from './weapon/WeaponSystem';
import { CombatVFX } from './effects/CombatVFX';
import { DroneManager } from './entities/DroneManager';
import { PlayerController } from './player/PlayerController';
import { TrailerCutscene } from './cutscene/TrailerCutscene';
import { HudController } from './ui/HudController';

async function bootstrap() {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  const startScreen = document.getElementById('start-screen')!;
  const loadingBlock = document.getElementById('loading-block')!;
  const loadingBar = document.getElementById('loading-bar-fill')!;
  const loadingStatus = document.getElementById('loading-status')!;
  const startActions = document.getElementById('start-actions')!;
  const btnDeploy = document.getElementById('btn-deploy') as HTMLButtonElement;
  const btnSkipIntro = document.getElementById('btn-skip-intro') as HTMLButtonElement;
  const btnTrailerMode = document.getElementById('btn-trailer-mode') as HTMLButtonElement;

  // 1. WebGL2 Renderer tuned for GTX 1070+ Desktop Chrome AAA fidelity!
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false, // PostFX Composer runs MSAA 4x + SMAA High
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping; // Handled in HDR EffectComposer ACES Filmic pass!

  // 2. Load HDRIs, 2K PBR Textures, Blender GLBs, and Studio WAV Audio
  const assetLoader = new AssetLoader();
  const audio = new AudioManager();

  const [assets] = await Promise.all([
    assetLoader.loadAll(renderer, (ratio, status) => {
      loadingBar.style.width = `${Math.round(ratio * 100)}%`;
      loadingStatus.textContent = status;
    }),
    audio.initAndLoad(),
  ]);

  // 3. Build World Scene, Camera, Level, Weapon, VFX, Drones, Cutscene & PostFX
  const worldScene = new THREE.Scene();
  worldScene.environment = assets.envMap;
  worldScene.environmentIntensity = 0.65;

  const worldCamera = new THREE.PerspectiveCamera(
    78,
    window.innerWidth / window.innerHeight,
    0.08,
    90
  );

  const level = buildKillhouseLevel(worldScene, assets);
  const vfx = new CombatVFX(worldScene);
  const weapon = new WeaponSystem(assets, audio, worldScene);
  const drones = new DroneManager(worldScene, assets, audio, vfx, level.droneHatches);
  const player = new PlayerController(audio);
  const hud = new HudController();

  const postfx = new PostFXPipeline(
    renderer,
    worldScene,
    worldCamera,
    weapon.viewmodelScene,
    weapon.viewmodelCamera
  );

  // Gameplay state
  let gameStarted = false;
  let pointerLocked = false;
  let mouseFire = false;
  let mouseAim = false;
  let cleanTrailerMode = false;

  let playerHp = 150;
  const maxHp = 150;
  let timeSinceDamage = 10;
  let score = 0;
  let shotsFired = 0;
  let shotsHit = 0;

  const cutscene = new TrailerCutscene(
    audio,
    level,
    weapon,
    drones,
    player,
    postfx,
    () => {
      // Called cleanly at 5.00s when the trailer hook finishes into live combat!
      drones.startWave(1, true);
    }
  );

  // Place a dramatic live preview framing behind the start screen before Deploy is clicked!
  player.resetToSpawn();
  worldCamera.position.set(0, 1.68, 9.2);
  worldCamera.lookAt(0, 2.3, -4.0);
  drones.spawnDrone(false, 0, new THREE.Vector3(0, 2.55, -3.8));
  drones.drones[0].dropProgress = 1.0;

  // Ready to deploy!
  loadingBlock.classList.add('hidden');
  startActions.classList.remove('hidden');

  const requestLock = () => {
    try {
      const p = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      // ignore if user gesture declined
    }
  };

  const startSession = async (withCutscene: boolean) => {
    await audio.resume();
    audio.startAmbient();
    gameStarted = true;
    playerHp = maxHp;
    score = 0;
    shotsFired = 0;
    shotsHit = 0;
    startScreen.classList.add('hidden');
    requestLock();

    if (withCutscene) {
      cutscene.start();
    } else {
      cutscene.abortToGameplay();
      document.getElementById('hud')?.classList.remove('hud-hidden');
      level.setAllLightsPower(1.0);
      player.resetToSpawn();
      weapon.refillAmmo();
      drones.startWave(1, false);
    }
  };

  btnDeploy.addEventListener('click', () => startSession(true));
  btnSkipIntro.addEventListener('click', () => startSession(false));
  btnTrailerMode.addEventListener('click', () => {
    cleanTrailerMode = !cleanTrailerMode;
    document.body.classList.toggle('trailer-clean', cleanTrailerMode);
    btnTrailerMode.textContent = `CLEAN TRAILER CAPTURE MODE: ${cleanTrailerMode ? 'ON' : 'OFF'}`;
  });

  // Expose convenient debug/capture hooks on window for playtesting & trailer capture!
  (window as unknown as Record<string, unknown>).__CALL_OF_NEON__ = {
    startWithCutscene: () => startSession(true),
    startCombat: () => startSession(false),
    setAds: (on: boolean) => {
      mouseAim = on;
    },
    triggerInspect: () => weapon.triggerInspect(),
    fireOnce: () => fireWeapon(),
    setCleanTrailerMode: (on: boolean) => {
      cleanTrailerMode = on;
      document.body.classList.toggle('trailer-clean', on);
    },
  };

  // Pointer lock & input handling
  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === canvas;
    if (!pointerLocked && gameStarted && !cutscene.active) {
      mouseFire = false;
      mouseAim = false;
      startScreen.classList.remove('hidden');
      btnDeploy.textContent = 'RESUME / REPLAY 5S TRAILER HOOK';
      btnSkipIntro.textContent = 'RESUME LIVE COMBAT';
    }
  });

  document.addEventListener('mousemove', (e) => {
    if (!pointerLocked || cutscene.active) return;
    player.applyMouseDelta(e.movementX, e.movementY, weapon.adsAmount);
    weapon.addLookSway(e.movementX, e.movementY);
  });

  window.addEventListener('mousedown', (e) => {
    if (!gameStarted || !startScreen.classList.contains('hidden')) return;
    if (!pointerLocked) {
      requestLock();
    }
    if (e.button === 0) mouseFire = true;
    if (e.button === 2) mouseAim = true;
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouseFire = false;
    if (e.button === 2) mouseAim = false;
  });

  window.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (!gameStarted) return;
    if (e.code === 'KeyR') weapon.startReload();
    if (e.code === 'KeyF') weapon.triggerInspect();
    if (e.code === 'KeyT') {
      // Instant replay of the 5-second trailer hook anytime!
      startScreen.classList.add('hidden');
      requestLock();
      cutscene.start();
    }
    if (e.code === 'KeyH') {
      cleanTrailerMode = !cleanTrailerMode;
      document.body.classList.toggle('trailer-clean', cleanTrailerMode);
    }
  });

  // Resize handler
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h);
    worldCamera.aspect = w / h;
    worldCamera.updateProjectionMatrix();
    weapon.setAspect(w / h);
    postfx.setSize(w, h);
  });

  // Hitscan weapon firing with razor-accurate raycasting against drones + cover/walls
  const raycaster = new THREE.Raycaster();
  const fireWeapon = () => {
    const fired = weapon.tryFire(worldCamera);
    if (!fired) return;

    shotsFired++;
    player.addRecoilKick(fired.pitchKick, fired.yawKick);

    // Subtle hipfire spread; dead-center laser precision in ADS!
    const spreadRad = THREE.MathUtils.lerp(0.016, 0.0012, weapon.adsAmount);
    const sx = (Math.random() - 0.5) * spreadRad;
    const sy = (Math.random() - 0.5) * spreadRad;
    raycaster.setFromCamera(new THREE.Vector2(sx, sy), worldCamera);
    raycaster.far = 75;

    const droneHits = raycaster.intersectObjects(drones.getShootableObjects(), true);
    const worldHits = raycaster.intersectObjects(level.shootableMeshes, true);

    const firstDrone = droneHits[0];
    const firstWorld = worldHits[0];

    const listenerRight = new THREE.Vector3(1, 0, 0).applyQuaternion(worldCamera.quaternion);

    if (firstDrone && (!firstWorld || firstDrone.distance < firstWorld.distance)) {
      shotsHit++;
      const normal = firstDrone.face
        ? firstDrone.face.normal.clone().transformDirection(firstDrone.object.matrixWorld).normalize()
        : worldCamera.getWorldDirection(new THREE.Vector3()).negate();

      vfx.spawnTracer(fired.muzzleWorld, firstDrone.point, 0xffe49a);

      const res = drones.applyBulletHit(
        firstDrone.object,
        firstDrone.point,
        normal,
        worldCamera.position,
        listenerRight
      );
      if (res) {
        hud.triggerHitmarker(res.crit, res.killed);
        if (res.killed) {
          audio.play('kill_confirm', 0.88);
          const pts = res.crit ? 150 : 100;
          score += pts;
          hud.showScorePopup(res.crit ? `+${pts} CORE CRIT` : `+${pts} DRONE DOWN`);
          hud.pushKillFeed(res.drone.label, res.crit);
          player.addScreenShake(0.014);
        } else {
          audio.play(res.crit ? 'hitmarker_crit' : 'hitmarker', 0.84);
        }
      }
    } else if (firstWorld) {
      const normal = firstWorld.face
        ? firstWorld.face.normal.clone().transformDirection(firstWorld.object.matrixWorld).normalize()
        : worldCamera.getWorldDirection(new THREE.Vector3()).negate();
      vfx.spawnTracer(fired.muzzleWorld, firstWorld.point, 0xffe49a);
      vfx.spawnImpact(firstWorld.point, normal, false);
    } else {
      const farPt = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, 45);
      vfx.spawnTracer(fired.muzzleWorld, farPt, 0xffe49a);
    }
  };

  // ===================== MAIN 60+ FPS GAME LOOP =====================
  let lastTime = performance.now();
  let fpsSmooth = 60;
  let elapsedTime = 0;

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    elapsedTime += dt;
    if (dt > 0) fpsSmooth = THREE.MathUtils.lerp(fpsSmooth, 1 / dt, 0.08);

    const inLiveCombat = gameStarted && !cutscene.active && startScreen.classList.contains('hidden');

    // Update Killhouse lights & floating volumetric dust
    level.update(elapsedTime, dt);

    // Update 5-second Trailer Hook Cutscene OR Live Player Movement
    let moveSnap = {
      sprinting: false,
      moveSpeedRatio: 0,
      grounded: true,
      walkPhase: 0,
      yaw: player.yaw,
    };

    if (cutscene.active) {
      cutscene.update(dt, worldCamera);
    } else if (!gameStarted) {
      // Subtle atmospheric camera drift on title screen!
      worldCamera.position.set(Math.sin(elapsedTime * 0.35) * 0.6, 1.78, 9.2);
      worldCamera.lookAt(0, 2.25, -4.0);
    } else {
      moveSnap = player.update(
        dt,
        elapsedTime,
        worldCamera,
        level.colliders,
        weapon.adsAmount,
        !inLiveCombat
      );

      // Automatic BO4 health regeneration after 3.2s out of fire
      timeSinceDamage += dt;
      if (timeSinceDamage > 3.2 && playerHp < maxHp) {
        playerHp = Math.min(maxHp, playerHp + dt * 38);
      }

      if (inLiveCombat && mouseFire) {
        fireWeapon();
      }
    }

    // Update NX-7 Weapon Viewmodel, Springs, ADS, Brass Casings & Holographic Optic
    const weaponSnap = weapon.update(dt, elapsedTime, worldCamera, {
      aiming: inLiveCombat && mouseAim,
      sprinting: moveSnap.sprinting,
      moveSpeedRatio: moveSnap.moveSpeedRatio,
      grounded: moveSnap.grounded,
      walkPhase: moveSnap.walkPhase,
    });

    // Update TALON-X Drones
    const playerRight = new THREE.Vector3(1, 0, 0).applyQuaternion(worldCamera.quaternion);
    drones.update(
      dt,
      elapsedTime,
      worldCamera.position,
      playerRight,
      inLiveCombat,
      (dmg) => {
        playerHp = Math.max(15, playerHp - dmg); // Tutorial resilience: intense feedback without frustrating death reset
        timeSinceDamage = 0;
        hud.triggerDamageFlash();
        player.addScreenShake(0.018);
        postfx.setChromaticPulse(0.65);
        setTimeout(() => {
          if (!cutscene.active) postfx.setChromaticPulse(0);
        }, 120);
      },
      (nextWave) => {
        weapon.refillAmmo();
        hud.showScorePopup(`WAVE ${nextWave} INCOMING`);
        audio.play('cutscene_visor', 0.72);
      }
    );

    // Update Tracers, Sparks, Shrapnel & Impact Lights
    vfx.update(dt);

    // Update BO4 Tactical HUD
    hud.update(
      dt,
      weaponSnap,
      {
        hp: playerHp,
        maxHp,
        yaw: moveSnap.yaw,
        sprinting: moveSnap.sprinting,
        score,
        shotsFired,
        shotsHit,
        wave: drones.wave,
        killsInWave: drones.killsInWave,
        waveTarget: drones.waveTargetKills,
        fps: fpsSmooth,
      },
      drones.drones,
      worldCamera,
      cutscene.active || !gameStarted
    );

    // Render full HDR World + N8AO + Viewmodel + Mipmap Bloom + ACES Filmic + SMAA!
    postfx.render(dt);
  };

  requestAnimationFrame(tick);
}

bootstrap().catch((err) => {
  console.error('Bootstrap error:', err);
  const el = document.getElementById('loading-status');
  if (el) el.textContent = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
});
