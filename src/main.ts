import './styles/main.css';
import * as THREE from 'three';
import { AssetLoader } from './engine/AssetLoader';
import { AudioManager } from './engine/AudioManager';
import { PostFXPipeline } from './engine/PostFX';
import {
  QUALITY_PRESETS,
  computeEffectivePixelRatio,
  loadInitialSettings,
  saveSettings,
  type AaQuality,
  type GraphicsSettings,
  type QualityPreset,
  type ShadowQuality,
} from './engine/QualitySettings';
import { buildKillhouseLevel } from './world/KillhouseLevel';
import { WeaponSystem } from './weapon/WeaponSystem';
import { CombatVFX } from './effects/CombatVFX';
import { DroneManager } from './entities/DroneManager';
import { PlayerController } from './player/PlayerController';
import { TrailerCutscene } from './cutscene/TrailerCutscene';
import { HudController } from './ui/HudController';
import { VictoryBroadcast } from './engine/VictoryBroadcast';

const nextAnimFrame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));

function waitForGpuSync(gl: WebGLRenderingContext | WebGL2RenderingContext, timeoutMs = 4000): Promise<void> {
  if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) {
      gl.finish();
      return Promise.resolve();
    }
    gl.flush();
    const start = performance.now();
    return new Promise((resolve) => {
      const poll = () => {
        const status = gl.clientWaitSync(sync, 0, 0);
        if (
          status === gl.ALREADY_SIGNALED ||
          status === gl.CONDITION_SATISFIED ||
          status === gl.WAIT_FAILED ||
          performance.now() - start > timeoutMs
        ) {
          gl.deleteSync(sync);
          resolve();
          return;
        }
        requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    });
  }
  gl.finish();
  return Promise.resolve();
}

function collectAllSceneTextures(
  scenes: THREE.Scene[],
  extraLists: THREE.Texture[][]
): THREE.Texture[] {
  const seen = new Set<THREE.Texture>();
  const addTex = (t: THREE.Texture | null | undefined) => {
    if (t) seen.add(t);
  };
  for (const list of extraLists) {
    for (const t of list) addTex(t);
  }
  for (const scene of scenes) {
    addTex(scene.environment);
    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh || obj instanceof THREE.Points) || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        addTex(std.map);
        addTex(std.normalMap);
        addTex(std.roughnessMap);
        addTex(std.metalnessMap);
        addTex(std.aoMap);
        addTex(std.emissiveMap);
        const sm = m as THREE.ShaderMaterial;
        if (sm.uniforms) {
          for (const key in sm.uniforms) {
            const val = sm.uniforms[key]?.value;
            if (val instanceof THREE.Texture) addTex(val);
          }
        }
      }
    });
  }
  return Array.from(seen);
}

async function bootstrap() {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  const startScreen = document.getElementById('start-screen')!;
  const loadingBlock = document.getElementById('loading-block')!;
  const loadingBar = document.getElementById('loading-bar-fill')!;
  const loadingStatus = document.getElementById('loading-status')!;
  const startActions = document.getElementById('start-actions')!;
  const btnDeploy = document.getElementById('btn-deploy') as HTMLButtonElement;
  const btnSkipIntro = document.getElementById('btn-skip-intro') as HTMLButtonElement;
  const btnToggleSettings = document.getElementById('btn-toggle-settings') as HTMLButtonElement;
  const qualityAdvanced = document.getElementById('quality-advanced')!;
  const qualityAutoBadge = document.getElementById('quality-auto-badge')!;
  const presetBtns = Array.from(document.querySelectorAll('#quality-preset-buttons .qs-btn')) as HTMLButtonElement[];
  const optRenderScale = document.getElementById('opt-render-scale') as HTMLSelectElement;
  const optShadows = document.getElementById('opt-shadows') as HTMLSelectElement;
  const optAa = document.getElementById('opt-aa') as HTMLSelectElement;
  const optVolumetrics = document.getElementById('opt-volumetrics') as HTMLInputElement;
  const optBloom = document.getElementById('opt-bloom') as HTMLInputElement;
  const optLowLatency = document.getElementById('opt-low-latency') as HTMLInputElement;
  const optMouseSens = document.getElementById('opt-mouse-sens') as HTMLInputElement;
  const optMouseSensVal = document.getElementById('opt-mouse-sens-val')!;
  const linkedinPromptEl = document.getElementById('linkedin-prompt')!;
  const liBlinkPill = document.getElementById('li-blink-pill')!;
  const liPromptText = document.getElementById('li-prompt-text')!;
  const liCard = document.getElementById('li-card')!;
  const liCardTime = document.getElementById('li-card-time')!;
  const btnCopyTime = document.getElementById('btn-copy-time') as HTMLButtonElement;
  const btnReplayBroadcast = document.getElementById('btn-replay-broadcast') as HTMLButtonElement;
  const btnCloseLinkedin = document.getElementById('btn-close-linkedin') as HTMLButtonElement;

  // Strictly lock play buttons until 100% of assets, VRAM uploads, shaders & engine spin-up complete!
  btnDeploy.disabled = true;
  btnSkipIntro.disabled = true;
  let systemReady = false;

  const setProgress = (pct: number, msg: string) => {
    loadingBar.style.width = `${Math.min(100, Math.max(0, Math.round(pct)))}%`;
    loadingStatus.textContent = msg;
  };

  // 1. WebGL2 Renderer tuned for high FPS & minimal input latency
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
    preserveDrawingBuffer: false,
  });

  const { settings: initialSettings, autoPreset } = loadInitialSettings(renderer);
  let activeSettings: GraphicsSettings = { ...initialSettings };

  renderer.setPixelRatio(computeEffectivePixelRatio(activeSettings.renderScale));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = activeSettings.shadows !== 'off';
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  // 2. Load ALL Models, 2K PBR Textures, HDRIs, Studio Audio & Web Fonts in parallel
  const assetLoader = new AssetLoader();
  const audio = new AudioManager();

  const fontsReady = document.fonts?.ready
    ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))])
    : Promise.resolve();

  const [assets] = await Promise.all([
    assetLoader.loadAll(
      renderer,
      (ratio, status) => {
        setProgress(ratio * 100, status);
      },
      activeSettings.anisotropy
    ),
    audio.initAndLoad(),
    fontsReady,
  ]);

  setProgress(78, 'BUILDING TACTICAL COMPLEX & POOLING ENTITIES...');
  await nextAnimFrame();

  // 3. Build World Scene, Camera, Batched Level, Pooled VFX, Weapon, Pre-Pooled Drones & PostFX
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
  const victoryBroadcast = new VictoryBroadcast(level, audio);

  const postfx = new PostFXPipeline(
    renderer,
    worldScene,
    worldCamera,
    weapon.viewmodelScene,
    weapon.viewmodelCamera
  );

  const allSceneTextures = collectAllSceneTextures(
    [worldScene, weapon.viewmodelScene],
    [assets.allTextures, level.extraTextures, vfx.getTextures(), weapon.getTextures()]
  );

  const syncSettingsUI = () => {
    for (const btn of presetBtns) {
      btn.classList.toggle('active', btn.dataset.preset === activeSettings.preset);
    }
    qualityAutoBadge.textContent =
      activeSettings.preset === 'custom'
        ? 'CUSTOM'
        : activeSettings.preset === autoPreset
          ? `AUTO: ${activeSettings.preset.toUpperCase()}`
          : activeSettings.preset.toUpperCase();
    optRenderScale.value = String(activeSettings.renderScale);
    optShadows.value = activeSettings.shadows;
    optAa.value = activeSettings.aa;
    optVolumetrics.checked = activeSettings.volumetrics;
    optBloom.checked = activeSettings.bloom;
    optLowLatency.checked = activeSettings.lowLatencySync;
    optMouseSens.value = activeSettings.mouseSensitivity.toFixed(2);
    optMouseSensVal.textContent = `${activeSettings.mouseSensitivity.toFixed(2)}x`;
  };

  const precompileAllShaders = () => {
    const prevCulled = new Map<THREE.Object3D, boolean>();
    const unculled = (scene: THREE.Scene) => {
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          prevCulled.set(o, o.frustumCulled);
          o.frustumCulled = false;
        }
      });
    };
    const wasWarm = !systemReady;
    if (!wasWarm) {
      level.setWarmupVisible(true);
      vfx.setWarmupVisible(true, new THREE.Vector3(0, 2.0, 2.5));
    }
    unculled(worldScene);
    renderer.compile(worldScene, worldCamera);
    postfx.render(0.016, true);
    for (const [obj, prev] of prevCulled.entries()) {
      obj.frustumCulled = prev;
    }
    if (!wasWarm) {
      level.setWarmupVisible(false);
      vfx.setWarmupVisible(false, new THREE.Vector3());
    }
  };

  const applyGraphicsSettings = (next: GraphicsSettings, persist = true) => {
    const shadowEnableChanged = (next.shadows === 'off') !== (activeSettings.shadows === 'off');
    activeSettings = { ...next };

    const dpr = computeEffectivePixelRatio(activeSettings.renderScale);
    renderer.setPixelRatio(dpr);
    postfx.setSize(window.innerWidth, window.innerHeight);

    level.applyQuality(activeSettings, renderer);
    drones.setEyeLightBudget(activeSettings.droneEyeLights);
    drones.setCastShadows(activeSettings.shadows === 'high' || activeSettings.shadows === 'ultra');
    player.setSensitivityMultiplier(activeSettings.mouseSensitivity);
    postfx.applyQuality(activeSettings);

    // If shadow on/off toggled while in menu/pause, pre-compile ALL hidden/culled meshes right now so gameplay & cutscene have ZERO shader stalls!
    if (shadowEnableChanged && systemReady) {
      precompileAllShaders();
    }

    syncSettingsUI();
    if (persist) saveSettings(activeSettings);
  };

  applyGraphicsSettings(activeSettings, false);

  // Wire Quality Settings Controls (usable immediately on Start Screen AND Pause Menu!)
  btnToggleSettings.addEventListener('click', () => {
    const isHidden = qualityAdvanced.classList.toggle('hidden');
    btnToggleSettings.classList.toggle('active', !isHidden);
  });

  for (const btn of presetBtns) {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset as Exclude<QualityPreset, 'custom'>;
      if (preset && preset in QUALITY_PRESETS) {
        // Preserve player's chosen mouse sensitivity when switching graphics presets!
        applyGraphicsSettings({
          ...QUALITY_PRESETS[preset],
          mouseSensitivity: activeSettings.mouseSensitivity,
        });
      }
    });
  }

  optMouseSens.addEventListener('input', () => {
    const sens = THREE.MathUtils.clamp(Number(optMouseSens.value) || 1.0, 0.25, 3.0);
    activeSettings = { ...activeSettings, mouseSensitivity: sens };
    player.setSensitivityMultiplier(sens);
    optMouseSensVal.textContent = `${sens.toFixed(2)}x`;
    saveSettings(activeSettings);
  });

  const onCustomChange = () => {
    applyGraphicsSettings({
      preset: 'custom',
      renderScale: Number(optRenderScale.value) || 1.0,
      shadows: optShadows.value as ShadowQuality,
      aa: optAa.value as AaQuality,
      volumetrics: optVolumetrics.checked,
      bloom: optBloom.checked,
      lowLatencySync: optLowLatency.checked,
      droneEyeLights: activeSettings.droneEyeLights,
      anisotropy: activeSettings.anisotropy,
      mouseSensitivity: activeSettings.mouseSensitivity,
    });
  };
  optRenderScale.addEventListener('change', onCustomChange);
  optShadows.addEventListener('change', onCustomChange);
  optAa.addEventListener('change', onCustomChange);
  optVolumetrics.addEventListener('change', onCustomChange);
  optBloom.addEventListener('change', onCustomChange);
  optLowLatency.addEventListener('change', onCustomChange);

  // 4. EXHAUSTIVE VRAM TEXTURE UPLOAD (Asset + Procedural Level + VFX + Weapon + HUD!)
  setProgress(81, `UPLOADING ${allSceneTextures.length} TEXTURES TO GPU VRAM...`);
  await hud.warmup();
  const chunkSize = 10;
  for (let i = 0; i < allSceneTextures.length; i += chunkSize) {
    const end = Math.min(i + chunkSize, allSceneTextures.length);
    for (let j = i; j < end; j++) {
      renderer.initTexture(allSceneTextures[j]);
    }
    const frac = end / Math.max(1, allSceneTextures.length);
    setProgress(81 + frac * 7, `UPLOADING TEXTURES TO VRAM (${end} / ${allSceneTextures.length})...`);
    await nextAnimFrame();
  }

  // 5. EXHAUSTIVE HIDDEN-MESH, SHADER, BUFFER & 360° MULTI-ZONE GPU WARMUP!
  setProgress(89, 'PRE-COMPILING ALL GPU SHADERS, VFX POOLS & VIEWMODELS...');
  await nextAnimFrame();

  player.resetToSpawn();
  weapon.setWarmupVisible(true);
  level.setWarmupVisible(true);
  drones.setWarmupVisible(true);
  vfx.setWarmupVisible(true, new THREE.Vector3(0, 2.0, 2.5));

  // Temporarily disable frustum culling on ALL meshes so WebGL2/D3D11 uploads EVERY buffer & compiles EVERY PSO!
  const prevFrustumCulled = new Map<THREE.Object3D, boolean>();
  const disableCulling = (scene: THREE.Scene) => {
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        prevFrustumCulled.set(o, o.frustumCulled);
        o.frustumCulled = false;
      }
    });
  };
  disableCulling(worldScene);
  disableCulling(weapon.viewmodelScene);

  worldCamera.position.set(0, 1.68, 9.2);
  worldCamera.lookAt(0, 2.25, -4.0);
  worldCamera.updateMatrixWorld(true);
  weapon.viewmodelCamera.updateMatrixWorld(true);

  renderer.compile(worldScene, worldCamera);
  renderer.compile(weapon.viewmodelScene, weapon.viewmodelCamera);

  // Warm up EVERY PostFX pass variant (N8AO + Bloom + SMAA Med, AND Fast Color + SMAA Low)
  postfx.warmupAllPasses(activeSettings);

  // Sweep 6 camera poses covering 360° of the entire facility (Exterior Breach Corridor, Bay, Ammo Alcove, Catwalk, Vault)
  const warmupPoses: Array<[number, number, number, number, number, number]> = [
    [0, 1.68, 9.2, 0, 2.25, -4.0],        // Main bay North
    [-0.2, 1.5, 15.2, 0, 1.4, 13.5],      // Exterior C4 breach corridor!
    [-7.5, 1.68, 4.0, -10.8, 1.5, 3.8],   // West Ammo Resupply Alcove
    [8.3, 4.9, 2.0, 0.0, 2.2, -5.0],      // East Observation Catwalk
    [0, 1.68, -13.2, 0, 1.8, -18.5],      // North Extraction Vault
    [0, 2.2, -6.0, 0, 1.68, 10.6],        // Looking South back toward breach door
  ];
  for (let i = 0; i < warmupPoses.length; i++) {
    const [px, py, pz, tx, ty, tz] = warmupPoses[i];
    worldCamera.position.set(px, py, pz);
    worldCamera.lookAt(tx, ty, tz);
    worldCamera.updateMatrixWorld(true);
    postfx.render(0.016, true);
    setProgress(90 + ((i + 1) / warmupPoses.length) * 4, `WARMING UP SECTOR ZONES (${i + 1}/${warmupPoses.length})...`);
    await nextAnimFrame();
  }

  // Restore exact culling flags & hide all warmup helper meshes
  for (const [obj, prev] of prevFrustumCulled.entries()) {
    obj.frustumCulled = prev;
  }
  prevFrustumCulled.clear();
  weapon.setWarmupVisible(false);
  level.setWarmupVisible(false);
  drones.setWarmupVisible(false);
  vfx.setWarmupVisible(false, new THREE.Vector3());

  // Place clean preview framing + 1 preview drone for the live background menu
  worldCamera.position.set(0, 1.68, 9.2);
  worldCamera.lookAt(0, 2.25, -4.0);
  const previewDrone = drones.spawnDrone(false, 0, new THREE.Vector3(0, 2.45, -3.8));
  if (previewDrone) {
    previewDrone.dropProgress = 1.0;
    previewDrone.position.set(0, 2.45, -3.8);
    previewDrone.root.position.copy(previewDrone.position);
  }

  // 6. WAIT FOR GPU FENCE SYNC COMPLETION & SPIN UP FULL ENGINE LOOP (V8 JIT + GPU CLOCKS)!
  setProgress(95, 'SYNCHRONIZING GPU PIPELINE & SPINNING UP ENGINE...');
  await waitForGpuSync(renderer.getContext());

  let gameStarted = false;
  let paused = false;
  let pointerLocked = false;
  let lockTransitionUntil = 0;
  let mouseFire = false;
  let fireClickBuffered = false;
  let mouseAim = false;

  let playerHp = 150;
  const maxHp = 150;
  let timeSinceDamage = 10;
  let score = 0;
  let shotsFired = 0;
  let shotsHit = 0;

  let missionStage: 0 | 1 | 2 | 3 = 0;
  let escalationWave = 1;
  let runStartTime = 0;
  let slowMoTimer = 0;
  let linkedinCardOpen = false;
  let lastClearTimeLabel = '0:54';
  let lastClearShareText = 'Cleared Call of Neon!';
  let lastBroadcastState = victoryBroadcast.state;
  const startTitleEl = document.querySelector('.start-title') as HTMLElement;
  const startSubEl = document.querySelector('.start-subtitle') as HTMLElement;

  const hideLinkedInUI = () => {
    linkedinCardOpen = false;
    linkedinPromptEl.classList.add('hidden');
    liBlinkPill.classList.remove('hidden');
    liCard.classList.add('hidden');
  };

  const showLinkedInBlinkPill = () => {
    liPromptText.innerHTML = `PRESS <kbd>L</kbd> &mdash; FOLLOW DUSTIN ON LINKEDIN &amp; SHARE YOUR TIME (${lastClearTimeLabel})`;
    linkedinPromptEl.classList.remove('hidden');
    if (!linkedinCardOpen) {
      liBlinkPill.classList.remove('hidden');
      liCard.classList.add('hidden');
    }
  };

  const openLinkedInCard = () => {
    if (missionStage !== 3) return;
    linkedinCardOpen = true;
    mouseFire = false;
    fireClickBuffered = false;
    mouseAim = false;
    liCardTime.textContent = `CLEAR TIME ${lastClearTimeLabel}`;
    btnCopyTime.textContent = `COPY TIME (${lastClearTimeLabel})`;
    linkedinPromptEl.classList.remove('hidden');
    liBlinkPill.classList.add('hidden');
    liCard.classList.remove('hidden');
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock();
    }
  };

  const closeLinkedInCard = (reacquirePointer = true) => {
    linkedinCardOpen = false;
    liCard.classList.add('hidden');
    if (missionStage === 3) {
      liBlinkPill.classList.remove('hidden');
      linkedinPromptEl.classList.remove('hidden');
    } else {
      linkedinPromptEl.classList.add('hidden');
    }
    if (reacquirePointer && gameStarted && !paused && startScreen.classList.contains('hidden')) {
      requestLock(false);
    }
  };

  victoryBroadcast.onLinkedInPromptReady = () => {
    if (missionStage === 3) showLinkedInBlinkPill();
  };
  victoryBroadcast.onBroadcastEnded = () => {
    if (missionStage === 3 && !paused && startScreen.classList.contains('hidden')) {
      openLinkedInCard();
    }
  };

  btnCopyTime.addEventListener('click', () => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(lastClearShareText).catch(() => {});
    }
    btnCopyTime.textContent = 'COPIED ✓';
    setTimeout(() => {
      btnCopyTime.textContent = `COPY TIME (${lastClearTimeLabel})`;
    }, 1800);
  });

  btnReplayBroadcast.addEventListener('click', () => {
    closeLinkedInCard(true);
    victoryBroadcast.replay();
  });

  btnCloseLinkedin.addEventListener('click', () => {
    closeLinkedInCard(true);
  });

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
    slowMoTimer = 1.35;
    weapon.equipGoldMasteryCamo();
    weapon.refillAmmo();
    level.setExtractionOpen(true);
    level.emergencyLight.color.setHex(0x28e078);
    level.emergencyLight.intensity = 6.5;
    audio.play('victory_fanfare', 0.95, 1.0);
    audio.play('cutscene_lights', 0.85, 0.78);
    const clearSec = Math.max(1, Math.round(elapsedTime - runStartTime));
    const mins = Math.floor(clearSec / 60);
    const secs = String(clearSec % 60).padStart(2, '0');
    const acc = shotsFired > 0 ? Math.round((shotsHit / shotsFired) * 100) : 100;
    const rank = clearSec < 75 && acc >= 45 ? 'S' : clearSec < 120 ? 'A' : 'B';
    lastClearTimeLabel = `${mins}:${secs}`;
    lastClearShareText = `Cleared Call of Neon (Wave ${escalationWave}) in ${mins}:${secs} — Rank ${rank} • ${score} pts • ${acc}% accuracy!`;
    hud.showVictoryBanner(
      rank,
      `WAVE ${escalationWave} CLEARED • SCORE ${score} • ACCURACY ${acc}% • TIME ${mins}:${secs}`
    );
    hud.showScorePopup('+500 SECTOR CLEARED');
    // 5. Schedule motorized drop-down projector screen & Dustin's creator message ~2.2s after victory!
    victoryBroadcast.scheduleAfterVictory(2.2);
  };

  const triggerKiaOverlay = () => {
    gameStarted = false;
    paused = false;
    mouseFire = false;
    fireClickBuffered = false;
    mouseAim = false;
    victoryBroadcast.reset();
    hideLinkedInUI();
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

  const lockBrowserGameKeys = () => {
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

  // Request RAW unadjusted hardware mouse movement (eliminates Windows OS mouse smoothing/acceleration lag!)
  const requestPointerOnly = () => {
    try {
      const req = canvas.requestPointerLock as (opts?: { unadjustedMovement?: boolean }) => Promise<void> | void;
      const p = req.call(canvas, { unadjustedMovement: true });
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          try {
            const fallback = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
            if (fallback && typeof fallback.catch === 'function') fallback.catch(() => {});
          } catch {
            // ignore
          }
        });
      }
    } catch {
      try {
        canvas.requestPointerLock();
      } catch {
        // ignore if user gesture declined
      }
    }
  };

  const requestLock = (enterFullscreen = false) => {
    lockTransitionUntil = performance.now() + 500;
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
        // ignore
      }
    } else if (document.fullscreenElement) {
      lockBrowserGameKeys();
    }
  };

  const resumeLiveCombat = async () => {
    if (!systemReady) return;
    if (!gameStarted) {
      await startSession(false);
      return;
    }
    paused = false;
    startScreen.classList.add('hidden');
    requestLock(true);
    await audio.resume();
    victoryBroadcast.setPaused(false);
    document.getElementById('hud')?.classList.remove('hud-hidden');
  };

  const startSession = async (withCutscene: boolean) => {
    if (!systemReady) return;
    paused = false;
    victoryBroadcast.reset();
    victoryBroadcast.preloadInBackground();
    hideLinkedInUI();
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

  btnDeploy.addEventListener('click', () => {
    if (!systemReady) return;
    if (paused && gameStarted) {
      resumeLiveCombat();
    } else {
      startSession(true);
    }
  });
  btnSkipIntro.addEventListener('click', () => {
    if (!systemReady) return;
    if (paused && gameStarted) {
      startSession(true);
    } else {
      startSession(false);
    }
  });

  let stimCooldown = 0;
  let lastCpuTickMs = 0;
  let lastRenderCalls = 0;
  let lastRenderTriangles = 0;
  const renderedFrameDeltas: number[] = [];
  let recordFrames = false;

  (window as unknown as Record<string, unknown>).__CALL_OF_NEON__ = {
    isReady: () => systemReady,
    startWithCutscene: () => startSession(true),
    startCombat: () => startSession(false),
    setQuality: (preset: Exclude<QualityPreset, 'custom'>) => {
      if (preset in QUALITY_PRESETS) applyGraphicsSettings({ ...QUALITY_PRESETS[preset] });
    },
    getQuality: () => ({ ...activeSettings }),
    startFrameLog: () => {
      renderedFrameDeltas.length = 0;
      recordFrames = true;
    },
    stopFrameLog: () => {
      recordFrames = false;
      const arr = [...renderedFrameDeltas].sort((a, b) => a - b);
      if (!arr.length) return { count: 0 };
      const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
      const pct = (p: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
      return {
        count: arr.length,
        avgMs: +avg.toFixed(2),
        avgFps: +(1000 / avg).toFixed(1),
        p50Ms: +pct(0.50).toFixed(2),
        p95Ms: +pct(0.95).toFixed(2),
        p99Ms: +pct(0.99).toFixed(2),
        maxMs: +arr[arr.length - 1].toFixed(2),
        hitchesOver33ms: arr.filter((x) => x > 33.3).length,
        hitchesOver50ms: arr.filter((x) => x > 50).length,
      };
    },
    getPerfStats: () => {
      let activePointLights = 0;
      let activeSpotLights = 0;
      worldScene.traverse((o) => {
        if (o instanceof THREE.PointLight) activePointLights++;
        else if (o instanceof THREE.SpotLight) activeSpotLights++;
      });
      return {
        preset: activeSettings.preset,
        pixelRatio: renderer.getPixelRatio(),
        drawCalls: lastRenderCalls,
        triangles: lastRenderTriangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? 0,
        activePointLights,
        activeSpotLights,
        cpuTickMs: +lastCpuTickMs.toFixed(2),
        fpsSmooth: +fpsSmooth.toFixed(1),
      };
    },
    pauseForTest: () => {
      if (!gameStarted || cutscene.active) return;
      paused = true;
      mouseFire = false;
      fireClickBuffered = false;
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
    triggerBroadcastPreview: () => {
      drones.clearAll();
      triggerLiveVictoryFinale();
      victoryBroadcast.replay();
      showLinkedInBlinkPill();
    },
    openLinkedInCard: () => openLinkedInCard(),
    getBroadcastState: () => ({
      state: victoryBroadcast.state,
      videoTime: victoryBroadcast.getVideoTime(),
      linkedinCardOpen,
    }),
    simulateWalkForward: (steps: number) => {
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
    if (!pointerLocked && gameStarted && !cutscene.active && !linkedinCardOpen && performance.now() > lockTransitionUntil) {
      paused = true;
      mouseFire = false;
      fireClickBuffered = false;
      mouseAim = false;
      victoryBroadcast.setPaused(true);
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
    if (!systemReady || !gameStarted || !startScreen.classList.contains('hidden')) return;
    // Allow clicking buttons/links inside the center-bottom LinkedIn card without firing or stealing the click!
    if (linkedinCardOpen) {
      if ((e.target as HTMLElement)?.closest?.('#linkedin-prompt')) return;
      closeLinkedInCard(true);
      return;
    }
    if (!pointerLocked) requestLock();
    if (e.button === 0) {
      mouseFire = true;
      fireClickBuffered = true; // Never drop quick clicks even at 30-40 FPS!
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
    if (!systemReady || !gameStarted || cutscene.active || !startScreen.classList.contains('hidden')) return;
    if (Math.abs(e.deltaY) > 4) weapon.toggleWeapon();
  });

  window.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (!systemReady || !gameStarted) return;
    if (e.code === 'KeyR') weapon.startReload();
    if (e.code === 'KeyF') weapon.triggerInspect();
    if (e.code === 'Digit1') weapon.switchWeapon('rifle');
    if (e.code === 'Digit2') weapon.switchWeapon('pistol');
    if (e.code === 'KeyQ' && !e.repeat) weapon.toggleWeapon();
    if (e.code === 'KeyE' && !e.repeat && !cutscene.active) {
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
    if (e.code === 'KeyL' && !e.repeat && missionStage === 3 && !cutscene.active) {
      if (linkedinCardOpen) {
        closeLinkedInCard(true);
      } else {
        openLinkedInCard();
      }
    }
    if (e.code === 'Escape' && linkedinCardOpen) {
      closeLinkedInCard(true);
    }
    if (e.code === 'KeyN' && !e.repeat && missionStage === 3 && !cutscene.active) {
      escalationWave++;
      hud.hideVictoryBanner();
      victoryBroadcast.reset();
      hideLinkedInUI();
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
    renderer.setPixelRatio(computeEffectivePixelRatio(activeSettings.renderScale));
    worldCamera.aspect = w / h;
    worldCamera.updateProjectionMatrix();
    weapon.setAspect(w / h);
    postfx.setSize(w, h);
    hud.onResize(w, h);
  });

  // Scratch objects for zero-allocation shooting & tick loop
  const raycaster = new THREE.Raycaster();
  const tmpSpread = new THREE.Vector2();
  const tmpCamForward = new THREE.Vector3();
  const tmpListenerRight = new THREE.Vector3();
  const tmpNormal = new THREE.Vector3();
  const tmpFarPt = new THREE.Vector3();
  const tmpWorldCandidates: THREE.Object3D[] = [];
  const tmpPlayerRight = new THREE.Vector3();

  const fireWeapon = () => {
    const fired = weapon.tryFire(worldCamera);
    if (!fired) return;

    shotsFired++;
    player.addRecoilKick(fired.pitchClimb, fired.yawDrift, fired.rollPunch);

    worldCamera.getWorldDirection(tmpCamForward);
    vfx.spawnMuzzleSmoke(fired.muzzleWorld, tmpCamForward);

    const spreadRad = THREE.MathUtils.lerp(0.015, 0.001, weapon.adsAmount);
    tmpSpread.set((Math.random() - 0.5) * spreadRad, (Math.random() - 0.5) * spreadRad);
    raycaster.setFromCamera(tmpSpread, worldCamera);
    raycaster.far = 75;

    // Fast broadphase culling: ONLY triangle-test drones & world objects whose bounds intersect the bullet ray!
    const droneCandidates = drones.getShootableObjectsNearRay(raycaster.ray);
    const droneHits = droneCandidates.length > 0 ? raycaster.intersectObjects(droneCandidates, true) : [];

    tmpWorldCandidates.length = 0;
    const entries = level.shootableEntries;
    for (let i = 0; i < entries.length; i++) {
      if (raycaster.ray.intersectsBox(entries[i].box)) {
        tmpWorldCandidates.push(entries[i].obj);
      }
    }
    const worldHits = tmpWorldCandidates.length > 0 ? raycaster.intersectObjects(tmpWorldCandidates, true) : [];

    const firstDrone = droneHits[0];
    const firstWorld = worldHits[0];
    tmpListenerRight.set(1, 0, 0).applyQuaternion(worldCamera.quaternion);

    if (firstDrone && (!firstWorld || firstDrone.distance < firstWorld.distance)) {
      shotsHit++;
      if (firstDrone.face) {
        tmpNormal.copy(firstDrone.face.normal).transformDirection(firstDrone.object.matrixWorld).normalize();
      } else {
        tmpNormal.copy(tmpCamForward).negate();
      }

      vfx.spawnTracer(fired.muzzleWorld, firstDrone.point, false);

      const res = drones.applyBulletHit(
        firstDrone.object,
        firstDrone.point,
        tmpNormal,
        worldCamera.position,
        tmpListenerRight,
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
      if (firstWorld.face) {
        tmpNormal.copy(firstWorld.face.normal).transformDirection(firstWorld.object.matrixWorld).normalize();
      } else {
        tmpNormal.copy(tmpCamForward).negate();
      }
      vfx.spawnTracer(fired.muzzleWorld, firstWorld.point, false);
      vfx.spawnImpact(firstWorld.point, tmpNormal, false);
    } else {
      tmpFarPt.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, 45);
      vfx.spawnTracer(fired.muzzleWorld, tmpFarPt, false);
    }
  };

  // ===================== LOW-LATENCY ZERO-STUTTER GAME LOOP =====================
  let lastTime = performance.now();
  let fpsSmooth = 60;
  let elapsedTime = 0;

  // WebGL2 Low-Latency GPU Fence Queue (caps max in-flight GPU frames to 2 -> prevents 3-4 frame swapchain input lag on 40 FPS laptops!)
  const glCtx = renderer.getContext();
  const gl2 = typeof WebGL2RenderingContext !== 'undefined' && glCtx instanceof WebGL2RenderingContext ? glCtx : null;
  const inFlightFences: WebGLSync[] = [];

  const isGpuQueueSaturated = (): boolean => {
    if (!gl2 || !activeSettings.lowLatencySync) return false;
    // Drain completed fences
    while (inFlightFences.length > 0) {
      const status = gl2.clientWaitSync(inFlightFences[0], 0, 0);
      if (status === gl2.ALREADY_SIGNALED || status === gl2.CONDITION_SATISFIED || status === gl2.WAIT_FAILED) {
        gl2.deleteSync(inFlightFences.shift()!);
      } else {
        break;
      }
    }
    // If 2 previous frames are STILL uncompleted on the GPU, skip queuing a 3rd stale frame!
    return inFlightFences.length >= 2;
  };

  const stepFrame = (now: number, isSpinup = false) => {
    // Low-latency backpressure guard MUST run BEFORE updating lastTime so skipped ticks never lose elapsed dt!
    if (!isSpinup && isGpuQueueSaturated()) {
      return;
    }

    const deltaMs = Math.max(0.1, now - lastTime);
    lastTime = now;
    if (recordFrames && deltaMs < 2000) {
      renderedFrameDeltas.push(deltaMs);
    }
    const rawDt = Math.min(0.05, deltaMs / 1000);

    const tickStart = performance.now();
    if (rawDt > 0) fpsSmooth = THREE.MathUtils.lerp(fpsSmooth, 1 / rawDt, 0.08);

    let timeScale = 1.0;
    if (slowMoTimer > 0) {
      slowMoTimer = Math.max(0, slowMoTimer - rawDt);
      timeScale = THREE.MathUtils.lerp(1.0, 0.24, Math.min(1, slowMoTimer / 0.45));
    }
    const dt = rawDt * timeScale;
    elapsedTime += dt;

    const inLiveCombat = gameStarted && !cutscene.active && !linkedinCardOpen && startScreen.classList.contains('hidden');

    level.update(elapsedTime, dt);
    if (!paused) {
      victoryBroadcast.update(rawDt);
      if (victoryBroadcast.state !== lastBroadcastState) {
        if (victoryBroadcast.state === 'deploying') {
          hud.showToast('▲ INCOMING TRANSMISSION — LOOK UP AT SECURITY OFFICE', 3.4);
        }
        lastBroadcastState = victoryBroadcast.state;
      }
    }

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
        const regenDelay = drones.playerInCover ? 1.8 : 4.2;
        const regenRate = drones.playerInCover ? 44 : 18;
        if (timeSinceDamage > regenDelay && playerHp < maxHp) {
          playerHp = Math.min(maxHp, playerHp + dt * regenRate);
        }

        if (weapon.isFullAuto()) {
          if (mouseFire || fireClickBuffered) {
            fireWeapon();
            fireClickBuffered = false;
          }
        } else if (weapon.consumeBufferedShot()) {
          fireWeapon();
          fireClickBuffered = false;
        }
      } else {
        fireClickBuffered = false;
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

    tmpPlayerRight.set(1, 0, 0).applyQuaternion(worldCamera.quaternion);
    drones.update(
      dt,
      elapsedTime,
      worldCamera.position,
      tmpPlayerRight,
      level.losBoxes,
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

    renderer.info.autoReset = false;
    renderer.info.reset();
    postfx.render(dt, activeSettings.lowLatencySync);
    lastRenderCalls = renderer.info.render.calls;
    lastRenderTriangles = renderer.info.render.triangles;

    if (gl2 && activeSettings.lowLatencySync && !isSpinup) {
      const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) inFlightFences.push(sync);
    }

    lastCpuTickMs = performance.now() - tickStart;
  };

  // Run 8 full-engine spin-up frames (warms V8 TurboFan JIT + ramps GPU clocks + stabilizes frame pacing) BEFORE unlocking Deploy!
  lastTime = performance.now();
  for (let i = 0; i < 8; i++) {
    const ts = await nextAnimFrame();
    stepFrame(ts, true);
    setProgress(96 + ((i + 1) / 8) * 4, `STABILIZING FRAME PACING (${i + 1}/8)...`);
  }
  await waitForGpuSync(renderer.getContext());

  setProgress(100, 'SYSTEMS ARMED — READY FOR DEPLOYMENT');
  systemReady = true;
  loadingBlock.classList.add('hidden');
  startActions.classList.remove('hidden');
  btnDeploy.disabled = false;
  btnSkipIntro.disabled = false;

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    stepFrame(now, false);
  };

  lastTime = performance.now();
  requestAnimationFrame(tick);
}

bootstrap().catch((err) => {
  console.error('Bootstrap error:', err);
  const el = document.getElementById('loading-status');
  if (el) el.textContent = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
});
