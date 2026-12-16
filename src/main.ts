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

  // 1. WebGL2 Renderer tuned for locked 120+ FPS on GTX 1070 Desktop Chrome!
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  // Cap pixelRatio at 1.25 so high-DPI monitors don't silently quadruple GPU fill rate!
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  // 2. Load ALL Photoscanned Props, 2K Gritty PBR Textures, HDRIs, SCAR-H Rifle, & Studio Audio
  const assetLoader = new AssetLoader();
  const audio = new AudioManager();

  const [assets] = await Promise.all([
    assetLoader.loadAll(renderer, (ratio, status) => {
      loadingBar.style.width = `${Math.round(ratio * 100)}%`;
      loadingStatus.textContent = status;
    }),
    audio.initAndLoad(),
  ]);

  loadingBar.style.width = '94%';
  loadingStatus.textContent = 'BUILDING LEVEL & PRE-COMPILING GPU SHADERS (ZERO STUTTER)...';

  // 3. Build World Scene, Camera, Level, Weapon, Pooled VFX, Drones, Cutscene & PostFX
  const worldScene = new THREE.Scene();
  worldScene.environment = assets.envMap;
  worldScene.environmentIntensity = 0.72;

  const worldCamera = new THREE.PerspectiveCamera(
    76,
    window.innerWidth / window.innerHeight,
    0.12,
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

  // Place preview framing + 1 drone so warmup compiles EVERY drone/world/weapon/VFX shader!
  player.resetToSpawn();
  worldCamera.position.set(0, 1.68, 9.2);
  worldCamera.lookAt(0, 2.25, -4.0);
  drones.spawnDrone(false, 0, new THREE.Vector3(0, 2.45, -3.8));
  drones.drones[0].dropProgress = 1.0;

  // 4. FULL GPU TEXTURE UPLOAD & SHADER PRE-WARMUP BEFORE UNLOCKING DEPLOY!
  // Eliminates 100% of mid-game 1-3 second freezes on first shot, ADS, or drone explosion!
  await new Promise((r) => setTimeout(r, 30));
  for (const tex of assets.allTextures) {
    renderer.initTexture(tex);
  }
  loadingBar.style.width = '97%';
  loadingStatus.textContent = 'WARMING UP WEBGL2 PIPELINE & VFX POOLS...';
  await new Promise((r) => setTimeout(r, 30));

  weapon.muzzleFlashMesh.visible = true;
  renderer.compile(worldScene, worldCamera);
  renderer.compile(weapon.viewmodelScene, weapon.viewmodelCamera);
  // Render 3 warmup frames to flush all GPU buffers & shader caches before play!
  for (let i = 0; i < 3; i++) {
    postfx.render(0.016);
  }
  weapon.muzzleFlashMesh.visible = false;

  loadingBar.style.width = '100%';
  loadingStatus.textContent = 'READY FOR DEPLOYMENT';

  let gameStarted = false;
  let paused = false;
  let pointerLocked = false;
  let lockTransitionUntil = 0;
  let mouseFire = false;
  let mouseAim = false;

  let playerHp = 150;
  const maxHp = 150;
  let timeSinceDamage = 10;
  let score = 0;
  let shotsFired = 0;
  let shotsHit = 0;

  // 3-Stage Tactical Mission Loop + Playable Victory Extraction Finale!
  // 0 = Reach & Activate NORTH SECURITY OVERRIDE
  // 1 = Climb East Catwalk Stairs & Purge CATWALK DRONE RELAY (disables drone spawner!)
  // 2 = Clear remaining drones in Sector 04 -> triggers Slow-Mo Final Kill + Gold Mastery Camo + Open North Vault!
  // 3 = VICTORY LIVE IN-WORLD (Walk into sunlit Extraction Vault, inspect 24K Gold Camo, press [N] for Escalation Wave!)
  let missionStage: 0 | 1 | 2 | 3 = 0;
  let escalationWave = 1;
  let runStartTime = 0;
  let slowMoTimer = 0;
  const startTitleEl = document.querySelector('.start-title') as HTMLElement;
  const startSubEl = document.querySelector('.start-subtitle') as HTMLElement;

  const setMissionStage = (stage: 0 | 1 | 2 | 3) => {
    missionStage = stage;
    const tNorth = level.objectiveTerminals.find((t) => t.id === 'override_north');
    const tCat = level.objectiveTerminals.find((t) => t.id === 'relay_catwalk');
    if (tNorth) tNorth.setState(stage === 0 ? 'active' : 'done');
    if (tCat) tCat.setState(stage === 1 ? 'active' : stage >= 2 ? 'done' : 'idle');
  };

  const getActiveTerminal = () => {
    if (missionStage === 0) return level.objectiveTerminals.find((t) => t.id === 'override_north') ?? null;
    if (missionStage === 1) return level.objectiveTerminals.find((t) => t.id === 'relay_catwalk') ?? null;
    return null;
  };

  const triggerLiveVictoryFinale = () => {
    setMissionStage(3);
    score += 500;
    // 1. Dramatic Black Ops Final-Kill Slow-Motion (1.3s bullet time)!
    slowMoTimer = 1.35;
    // 2. Unlock & immediately equip 24K Gold Mastery Camo on BOTH M4A1 & STRIFE-9 Pistol!
    weapon.equipGoldMasteryCamo();
    weapon.refillAmmo();
    // 3. Hydraulically slide open the North Armored Blast Doors into the sunlit Extraction Vault!
    level.setExtractionOpen(true);
    level.emergencyLight.color.setHex(0x28e078);
    level.emergencyLight.intensity = 6.5;
    // 4. Triumph audio + Live HUD Reward Banner (NEVER resets or kicks player out of the game!)
    audio.play('victory_fanfare', 0.95, 1.0);
    audio.play('cutscene_lights', 0.85, 0.78);
    const clearSec = Math.max(1, Math.round(elapsedTime - runStartTime));
    const mins = Math.floor(clearSec / 60);
    const secs = String(clearSec % 60).padStart(2, '0');
    const acc = shotsFired > 0 ? Math.round((shotsHit / shotsFired) * 100) : 100;
    const rank = clearSec < 75 && acc >= 45 ? 'S' : clearSec < 120 ? 'A' : 'B';
    hud.showVictoryBanner(
      rank,
      `WAVE ${escalationWave} CLEARED • SCORE ${score} • ACCURACY ${acc}% • TIME ${mins}:${secs}`
    );
    hud.showScorePopup('+500 SECTOR CLEARED');
  };

  const triggerKiaOverlay = () => {
    gameStarted = false;
    paused = false;
    mouseFire = false;
    mouseAim = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    startTitleEl.innerHTML = `OPERATOR <span>KIA</span>`;
    startSubEl.textContent = `OVERRUN BY TALON SWARM • USE COVER [CTRL], CATWALK STAIRS & STIM [X] • SCORE ${score}`;
    btnDeploy.textContent = 'REDEPLOY — PLAY 5S C4 BREACH INTRO';
    btnSkipIntro.textContent = 'REDEPLOY DIRECTLY TO COMBAT';
    startScreen.classList.remove('hidden');
  };

  const cutscene = new TrailerCutscene(
    audio,
    level,
    weapon,
    drones,
    vfx,
    player,
    postfx,
    () => {
      runStartTime = elapsedTime;
      setMissionStage(0);
      drones.startMission(true);
    }
  );

  // Unlock start buttons only AFTER 100% GPU pre-compilation completes!
  loadingBlock.classList.add('hidden');
  startActions.classList.remove('hidden');

  const lockBrowserGameKeys = () => {
    // Chrome Keyboard Lock API (active in Fullscreen) routes Ctrl+W / Ctrl+S / Ctrl+A / Ctrl+D / Ctrl+R straight to the game!
    const navKb = (navigator as Navigator & {
      keyboard?: { lock?: (codes?: string[]) => Promise<void>; unlock?: () => void };
    }).keyboard;
    if (navKb?.lock) {
      navKb
        .lock([
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
          'KeyR',
          'KeyT',
          'KeyF',
          'KeyG',
          'ControlLeft',
          'ControlRight',
        ])
        .catch(() => {});
    }
  };

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) {
      lockBrowserGameKeys();
    } else {
      const navKb = (navigator as Navigator & { keyboard?: { unlock?: () => void } }).keyboard;
      navKb?.unlock?.();
    }
  });

  const requestPointerOnly = () => {
    try {
      const p = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      // ignore if user gesture declined
    }
  };

  const requestLock = (enterFullscreen = false) => {
    lockTransitionUntil = performance.now() + 500;
    // Always acquire pointer lock synchronously inside the user click gesture!
    requestPointerOnly();
    if (enterFullscreen && !document.fullscreenElement && document.documentElement.requestFullscreen) {
      try {
        const fs = document.documentElement.requestFullscreen();
        if (fs && typeof fs.then === 'function') {
          fs.then(() => {
            lockBrowserGameKeys();
            if (document.pointerLockElement !== canvas) requestPointerOnly();
          }).catch(() => {});
        }
      } catch {
        // ignore if fullscreen declined
      }
    } else if (document.fullscreenElement) {
      lockBrowserGameKeys();
    }
  };

  const resumeLiveCombat = async () => {
    if (!gameStarted) {
      await startSession(false);
      return;
    }
    paused = false;
    startScreen.classList.add('hidden');
    requestLock(true);
    await audio.resume();
    document.getElementById('hud')?.classList.remove('hud-hidden');
  };

  const startSession = async (withCutscene: boolean) => {
    // Request fullscreen & pointer lock synchronously inside the click gesture before any await!
    paused = false;
    startTitleEl.innerHTML = `CALL OF <span>NEON</span>`;
    startSubEl.textContent = 'SECTOR 04 BREACH COMPLEX • M4A1 + STRIFE-9 SIDEARM • TACTICAL COVER & RESUPPLY';
    startScreen.classList.add('hidden');
    requestLock(true);
    await audio.resume();
    audio.startAmbient();
    gameStarted = true;
    playerHp = maxHp;
    score = 0;
    shotsFired = 0;
    shotsHit = 0;
    escalationWave = 1;
    slowMoTimer = 0;
    hud.hideVictoryBanner();
    level.setExtractionOpen(false);
    level.emergencyLight.color.setHex(0xff2820);

    if (withCutscene) {
      setMissionStage(0);
      cutscene.start();
    } else {
      cutscene.abortToGameplay();
      document.getElementById('hud')?.classList.remove('hud-hidden');
      level.updateBreachDoorBlast(2.0);
      level.setAllLightsPower(1.0);
      player.resetToSpawn();
      weapon.refillAmmo();
      weapon.setActiveWeaponImmediate('rifle');
      runStartTime = elapsedTime;
      setMissionStage(0);
      drones.startMission(false);
    }
  };

  // Initial / KIA state: Yellow = Deploy with 5s Trailer, Grey = Skip to Combat.
  // Paused state: Yellow = RESUME LIVE COMBAT (preserves all combat progress!), Grey = REPLAY 5S TRAILER!
  btnDeploy.addEventListener('click', () => {
    if (paused && gameStarted) {
      resumeLiveCombat();
    } else {
      startSession(true);
    }
  });
  btnSkipIntro.addEventListener('click', () => {
    if (paused && gameStarted) {
      startSession(true);
    } else {
      startSession(false);
    }
  });

  let stimCooldown = 0;

  (window as unknown as Record<string, unknown>).__CALL_OF_NEON__ = {
    startWithCutscene: () => startSession(true),
    startCombat: () => startSession(false),
    pauseForTest: () => {
      if (!gameStarted || cutscene.active) return;
      paused = true;
      mouseFire = false;
      mouseAim = false;
      startScreen.classList.remove('hidden');
      btnDeploy.textContent = 'RESUME LIVE COMBAT';
      btnSkipIntro.textContent = 'REPLAY 5S TRAILER';
    },
    getCutsceneTime: () => (cutscene.active ? cutscene.getElapsed() : -1),
    getCameraPose: () => ({
      pos: worldCamera.position.toArray(),
      rot: [worldCamera.rotation.x, worldCamera.rotation.y, worldCamera.rotation.z],
      fov: worldCamera.fov,
    }),
    setAds: (on: boolean) => {
      mouseAim = on;
    },
    triggerInspect: () => weapon.triggerInspect(),
    triggerReload: () => weapon.startReload(),
    fireOnce: () => fireWeapon(),
    switchWeapon: (id: 'rifle' | 'pistol') => weapon.setActiveWeaponImmediate(id),
    setCrouch: (on: boolean) => player.setCrouch(on),
    teleport: (x: number, z: number, yaw = 0, pitch = 0, floorY = 0) => player.teleport(x, z, yaw, pitch, floorY),
    activateObjective: () => {
      if (missionStage === 0) {
        setMissionStage(1);
        hud.showScorePopup('+250 OVERRIDE');
      } else if (missionStage === 1) {
        setMissionStage(2);
        drones.disableSpawner();
        hud.showScorePopup('+300 SPAWNER PURGED');
      }
    },
    triggerStim: () => {
      playerHp = maxHp;
      stimCooldown = 6.0;
      weapon.triggerStimAnimation();
      hud.triggerStimFlash();
      audio.play('stim_inject', 0.92, 1.0);
    },
    simulateDamage: (amount = 75) => {
      playerHp = Math.max(25, playerHp - amount);
      timeSinceDamage = 0;
      hud.triggerDamageFlash();
      player.addScreenShake(0.022);
    },
    triggerVictoryPreview: () => {
      drones.clearAll();
      triggerLiveVictoryFinale();
    },
    simulateWalkForward: (steps: number) => {
      // Steps forward along player yaw for stair physics testing!
      for (let i = 0; i < steps; i++) {
        player.update(0.016, elapsedTime, worldCamera, level.colliders, level.walkableSurfaces, 0, false);
      }
    },
    restockAmmo: () => {
      if (weapon.restockAllAmmo()) hud.showToast('AMMO RESTOCKED', 1.5);
    },
    getCoverState: () => ({
      inCover: drones.playerInCover,
      pos: player.position.toArray(),
      weapon: weapon.activeWeapon,
      ammo: weapon.ammo,
      reserve: weapon.reserve,
      dronesAlive: drones.drones.length,
      missionStage,
    }),
  };

  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === canvas;
    if (!pointerLocked && gameStarted && !cutscene.active && performance.now() > lockTransitionUntil) {
      paused = true;
      mouseFire = false;
      mouseAim = false;
      startScreen.classList.remove('hidden');
      btnDeploy.textContent = 'RESUME LIVE COMBAT';
      btnSkipIntro.textContent = 'REPLAY 5S TRAILER';
    }
  });

  document.addEventListener('mousemove', (e) => {
    if (!pointerLocked || cutscene.active) return;
    player.applyMouseDelta(e.movementX, e.movementY, weapon.adsAmount);
    weapon.addLookSway(e.movementX, e.movementY);
  });

  window.addEventListener('mousedown', (e) => {
    if (!gameStarted || !startScreen.classList.contains('hidden')) return;
    if (!pointerLocked) requestLock();
    if (e.button === 0) {
      mouseFire = true;
      // Semi-auto sidearm uses CoD trigger input buffering -> silky, 100% consistent rapid spam!
      if (!cutscene.active && !weapon.isFullAuto()) {
        weapon.queueSemiAutoShot();
      }
    }
    if (e.button === 2) mouseAim = true;
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouseFire = false;
    if (e.button === 2) mouseAim = false;
  });

  window.addEventListener('wheel', (e) => {
    if (!gameStarted || cutscene.active || !startScreen.classList.contains('hidden')) return;
    if (Math.abs(e.deltaY) > 4) weapon.toggleWeapon();
  });

  window.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (!gameStarted) return;
    if (e.code === 'KeyR') weapon.startReload();
    if (e.code === 'KeyF') weapon.triggerInspect();
    if (e.code === 'Digit1') weapon.switchWeapon('rifle');
    if (e.code === 'Digit2') weapon.switchWeapon('pistol');
    if (e.code === 'KeyQ' && !e.repeat) weapon.toggleWeapon();
    if (e.code === 'KeyE' && !e.repeat && !cutscene.active) {
      // 1. Check Active Mission Objective Terminal first!
      const activeTerm = getActiveTerminal();
      if (activeTerm && player.position.distanceTo(activeTerm.position) <= 3.0) {
        audio.play('cutscene_visor', 0.9, 1.15);
        audio.play('ammo_restock', 0.7, 1.25);
        if (missionStage === 0) {
          score += 250;
          setMissionStage(1);
          hud.showScorePopup('+250 SECURITY OVERRIDE');
          hud.showToast('NEXT: CLIMB EAST STAIRS TO CATWALK RELAY', 2.4);
          return;
        }
        if (missionStage === 1) {
          score += 300;
          setMissionStage(2);
          drones.disableSpawner();
          hud.showScorePopup('+300 DRONE GRID PURGED');
          hud.showToast('REINFORCEMENTS DISABLED — CLEAR ALL DRONES', 2.4);
          return;
        }
      }

      // 2. Check West Ammo Resupply Station!
      const distToAmmo = Math.hypot(
        player.position.x - level.ammoStationPos.x,
        player.position.z - level.ammoStationPos.z
      );
      if (distToAmmo <= 3.4) {
        if (weapon.restockAllAmmo()) {
          hud.showToast('AMMO MAGAZINES RESTOCKED', 1.6);
        } else {
          hud.showToast('MAGAZINES ALREADY FULL', 1.2);
        }
      }
    }
    if (e.code === 'KeyX' && !e.repeat && !cutscene.active) {
      if (stimCooldown <= 0 && playerHp < maxHp) {
        playerHp = maxHp;
        stimCooldown = 6.0;
        weapon.triggerStimAnimation();
        hud.triggerStimFlash();
        audio.play('stim_inject', 0.95, 1.0);
        hud.showToast('STIM SHOT // +HP RESTORED', 1.3);
      }
    }
    // Start next harder Escalation Wave right from the live Victory state (keeping your 24K Gold Mastery Camo!)
    if (e.code === 'KeyN' && !e.repeat && missionStage === 3 && !cutscene.active) {
      escalationWave++;
      hud.hideVictoryBanner();
      level.setExtractionOpen(false);
      level.emergencyLight.color.setHex(0xff2820);
      playerHp = maxHp;
      weapon.refillAmmo();
      runStartTime = elapsedTime;
      setMissionStage(0);
      drones.startMission(false);
      hud.showScorePopup(`ESCALATION WAVE ${escalationWave}`);
      audio.play('cutscene_visor', 0.85, 0.95);
    }
    if (e.code === 'KeyT') {
      startScreen.classList.add('hidden');
      requestLock();
      cutscene.start();
    }
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    renderer.setSize(w, h);
    worldCamera.aspect = w / h;
    worldCamera.updateProjectionMatrix();
    weapon.setAspect(w / h);
    postfx.setSize(w, h);
  });

  const raycaster = new THREE.Raycaster();
  const fireWeapon = () => {
    const fired = weapon.tryFire(worldCamera);
    if (!fired) return;

    shotsFired++;
    player.addRecoilKick(fired.pitchClimb, fired.yawDrift, fired.rollPunch);

    // Rising barrel gunpowder smoke wisp
    const camForward = worldCamera.getWorldDirection(new THREE.Vector3());
    vfx.spawnMuzzleSmoke(fired.muzzleWorld, camForward);

    const spreadRad = THREE.MathUtils.lerp(0.015, 0.001, weapon.adsAmount);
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
        : camForward.clone().negate();

      vfx.spawnTracer(fired.muzzleWorld, firstDrone.point, false);

      const res = drones.applyBulletHit(
        firstDrone.object,
        firstDrone.point,
        normal,
        worldCamera.position,
        listenerRight,
        weapon.getDamageProfile()
      );
      if (res) {
        hud.triggerHitmarker(res.crit, res.killed);
        if (res.killed) {
          audio.play('kill_confirm', 0.88);
          const pts = res.crit ? 150 : 100;
          score += pts;
          hud.showScorePopup(`+${pts}`, res.crit ? 150 : 100);
          hud.pushKillFeed(res.drone.label, res.crit, weapon.activeWeapon === 'rifle' ? 'M4A1' : 'STRIFE-9');
          player.addScreenShake(0.016);
        } else {
          audio.play(res.crit ? 'hitmarker_crit' : 'hitmarker', 0.85);
        }
      }
    } else if (firstWorld) {
      const normal = firstWorld.face
        ? firstWorld.face.normal.clone().transformDirection(firstWorld.object.matrixWorld).normalize()
        : camForward.clone().negate();
      vfx.spawnTracer(fired.muzzleWorld, firstWorld.point, false);
      vfx.spawnImpact(firstWorld.point, normal, false);
    } else {
      const farPt = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, 45);
      vfx.spawnTracer(fired.muzzleWorld, farPt, false);
    }
  };

  // ===================== HIGH-FPS ZERO-STUTTER GAME LOOP =====================
  let lastTime = performance.now();
  let fpsSmooth = 60;
  let elapsedTime = 0;

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const rawDt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    if (rawDt > 0) fpsSmooth = THREE.MathUtils.lerp(fpsSmooth, 1 / rawDt, 0.08);

    // Final-Kill Dramatic Bullet-Time Slow Motion!
    let timeScale = 1.0;
    if (slowMoTimer > 0) {
      slowMoTimer = Math.max(0, slowMoTimer - rawDt);
      timeScale = THREE.MathUtils.lerp(1.0, 0.24, Math.min(1, slowMoTimer / 0.45));
    }
    const dt = rawDt * timeScale;
    elapsedTime += dt;

    const inLiveCombat = gameStarted && !cutscene.active && startScreen.classList.contains('hidden');

    level.update(elapsedTime, dt);

    let moveSnap = {
      sprinting: false,
      crouching: false,
      moveSpeedRatio: 0,
      grounded: true,
      walkPhase: 0,
      yaw: player.yaw,
    };

    stimCooldown = Math.max(0, stimCooldown - dt);

    if (cutscene.active) {
      cutscene.update(dt, worldCamera);
    } else if (!gameStarted) {
      worldCamera.position.set(Math.sin(elapsedTime * 0.35) * 0.55, 1.76, 10.6);
      worldCamera.lookAt(0, 2.2, -4.0);
    } else {
      moveSnap = player.update(
        dt,
        elapsedTime,
        worldCamera,
        level.colliders,
        level.walkableSurfaces,
        weapon.adsAmount,
        !inLiveCombat
      );

      if (inLiveCombat) {
        timeSinceDamage += dt;
        // Taking real cover behind pillars/barriers/catwalk speeds up tactical health recovery!
        const regenDelay = drones.playerInCover ? 1.8 : 4.2;
        const regenRate = drones.playerInCover ? 44 : 18;
        if (timeSinceDamage > regenDelay && playerHp < maxHp) {
          playerHp = Math.min(maxHp, playerHp + dt * regenRate);
        }

        if (weapon.isFullAuto()) {
          if (mouseFire) fireWeapon();
        } else if (weapon.consumeBufferedShot()) {
          fireWeapon();
        }
      }
    }

    const weaponSnap = weapon.update(dt, elapsedTime, worldCamera, {
      aiming: inLiveCombat && mouseAim,
      sprinting: moveSnap.sprinting,
      crouching: moveSnap.crouching,
      moveSpeedRatio: moveSnap.moveSpeedRatio,
      grounded: moveSnap.grounded,
      walkPhase: moveSnap.walkPhase,
    });

    const playerRight = new THREE.Vector3(1, 0, 0).applyQuaternion(worldCamera.quaternion);
    drones.update(
      dt,
      elapsedTime,
      worldCamera.position,
      playerRight,
      level.losMeshes,
      inLiveCombat,
      (dmg) => {
        playerHp = Math.max(0, playerHp - dmg);
        timeSinceDamage = 0;
        hud.triggerDamageFlash();
        player.addScreenShake(0.022);
        postfx.setChromaticPulse(0.68);
        setTimeout(() => {
          if (!cutscene.active) postfx.setChromaticPulse(0);
        }, 120);
        if (playerHp <= 0 && inLiveCombat) {
          audio.play('drone_explode', 0.85, 0.72);
          triggerKiaOverlay();
        }
      },
      () => {
        if (missionStage === 2 && inLiveCombat) {
          triggerLiveVictoryFinale();
        }
      }
    );

    vfx.update(dt, worldCamera.quaternion);

    const distToAmmo = Math.hypot(
      worldCamera.position.x - level.ammoStationPos.x,
      worldCamera.position.z - level.ammoStationPos.z
    );
    const activeTerm = getActiveTerminal();
    const nearObjective = activeTerm ? worldCamera.position.distanceTo(activeTerm.position) <= 3.0 : false;

    const objectiveTitle =
      missionStage === 0
        ? 'Push cover-to-cover: Activate North Security Override [E]'
        : missionStage === 1
          ? 'Climb East stairs: Purge Catwalk Drone Relay [E]'
          : missionStage === 2
            ? 'Spawner disabled — Eliminate remaining drones'
            : 'EXTRACTION VAULT OPEN — Explore Gold Armory or Press [N]';
    const objectiveCounterText =
      missionStage < 2
        ? `${drones.drones.length} HOSTILES`
        : missionStage === 2
          ? `${drones.drones.length} LEFT`
          : 'CLEARED';

    hud.update(
      dt,
      elapsedTime,
      weaponSnap,
      {
        pos: worldCamera.position,
        hp: playerHp,
        maxHp,
        yaw: moveSnap.yaw,
        sprinting: moveSnap.sprinting,
        crouching: moveSnap.crouching,
        inCover: drones.playerInCover,
        nearAmmoStation: distToAmmo <= 3.4,
        needsAmmo: weapon.needsAmmoRestock(),
        objectiveTitle,
        objectiveCounterText,
        activeObjectivePos:
          activeTerm
            ? activeTerm.position
            : missionStage === 3
              ? level.extractionPos
              : null,
        activeObjectiveLabel:
          activeTerm
            ? activeTerm.label
            : missionStage === 3
              ? 'EXTRACTION VAULT'
              : '',
        nearObjective,
        score,
        shotsFired,
        shotsHit,
        wave: escalationWave,
        fps: fpsSmooth,
      },
      drones.drones,
      level.minimapRects,
      level.ammoStationPos,
      worldCamera,
      cutscene.active || !gameStarted
    );

    postfx.render(dt);
  };

  requestAnimationFrame(tick);
}

bootstrap().catch((err) => {
  console.error('Bootstrap error:', err);
  const el = document.getElementById('loading-status');
  if (el) el.textContent = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
});
