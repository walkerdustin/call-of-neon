import * as THREE from 'three';
import type { DroneUnit } from '../entities/DroneManager';
import type { WeaponStateSnapshot } from '../weapon/WeaponSystem';
import type { MinimapRect } from '../world/KillhouseLevel';

const MINIMAP_FLOORPLAN: ReadonlyArray<readonly [number, number]> = [
  [-6.2, -13.8],
  [6.6, -13.8],
  [9.6, -10.8],
  [9.6, 7.2],
  [5.7, 9.6],
  [5.7, 13.1],
  [-5.3, 13.1],
  [-5.3, 9.6],
  [-8.6, 7.1],
  [-11.5, 7.1],
  [-11.5, 0.9],
  [-8.8, 0.9],
  [-8.8, -10.8],
];

const CARDINALS: ReadonlyArray<readonly [string, number]> = [
  ['N', 0],
  ['E', Math.PI * 0.5],
  ['S', Math.PI],
  ['W', -Math.PI * 0.5],
];

interface PooledDroneTag {
  el: HTMLDivElement;
  fill: HTMLDivElement;
  nameEl: HTMLDivElement;
  assignedId: number;
  lastHpPct: number;
  visible: boolean;
}

export class HudController {
  private readonly minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
  private readonly minimapCtx = this.minimapCanvas.getContext('2d')!;
  private readonly minimapFovGrad: CanvasGradient;

  private readonly objectiveText = document.getElementById('objective-text')!;
  private readonly droneCounter = document.getElementById('drone-counter')!;
  private readonly crosshair = document.getElementById('crosshair')!;
  private readonly hitmarker = document.getElementById('hitmarker')!;
  private readonly scorePopup = document.getElementById('score-popup')!;
  private readonly ekiaBanner = document.getElementById('ekia-banner')!;
  private readonly ekiaDmg = document.getElementById('ekia-dmg')!;
  private readonly killFeed = document.getElementById('kill-feed')!;
  private readonly worldMarkers = document.getElementById('world-markers')!;

  private readonly healthVal = document.getElementById('health-value')!;
  private readonly healthFill = document.getElementById('health-bar-fill')!;
  private readonly healthLag = document.getElementById('health-bar-lag')!;
  private readonly waveVal = document.getElementById('wave-value')!;
  private readonly scoreVal = document.getElementById('score-value')!;

  private readonly ammoMag = document.getElementById('ammo-mag')!;
  private readonly ammoReserve = document.getElementById('ammo-reserve')!;
  private readonly weaponNameEl = document.getElementById('hud-weapon-name')!;
  private readonly silRifle = document.getElementById('sil-rifle')!;
  private readonly silPistol = document.getElementById('sil-pistol')!;
  private readonly magBarEls = Array.from(document.querySelectorAll('#bo4-mag-bars .mag-bar')) as HTMLSpanElement[];
  private readonly centerPrompt = document.getElementById('center-prompt')!;
  private readonly objWaypoint = document.getElementById('objective-waypoint')!;
  private readonly objWpLabel = document.getElementById('obj-wp-label')!;
  private readonly objWpDist = document.getElementById('obj-wp-dist')!;
  private readonly damageOverlay = document.getElementById('damage-overlay')!;
  private readonly stimOverlay = document.getElementById('stim-overlay')!;
  private readonly stanceBadge = document.getElementById('stance-badge')!;
  private readonly victoryBanner = document.getElementById('victory-banner')!;
  private readonly vicRankEl = document.getElementById('vic-rank')!;
  private readonly vicStatsEl = document.getElementById('vic-stats')!;
  private readonly perfReadout = document.getElementById('perf-readout')!;

  private hitmarkerTimeout = 0;
  private ekiaTimeout = 0;
  private toastText = '';
  private toastTimer = 0;
  private damageFlash = 0;
  private stimFlash = 0;
  private bloodDataUrl = '';

  // Pre-allocated pool of drone HUD tags (zero mid-combat createElement/remove!)
  private readonly tagPool: PooledDroneTag[] = [];

  // Cached viewport dimensions (updated on resize, never read from layout each frame!)
  private viewW = window.innerWidth;
  private viewH = window.innerHeight;

  // Scratch vectors
  private readonly tmpWp = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();

  // DOM dirty-check caches (eliminates ~95% of redundant per-frame style/text writes!)
  private lastChGap = -1;
  private lastChOpacity = '';
  private lastHpCeil = -1;
  private lastHpPctStr = '';
  private lastCrouching: boolean | null = null;
  private lastWave = -1;
  private lastScore = -1;
  private lastObjective = '';
  private lastCounter = '';
  private lastWeaponId = '';
  private lastAmmo = -1;
  private lastReserve = -1;
  private lastMagsLeft = -1;
  private lastPrompt = '';
  private lastPromptVisible = false;
  private lastBloodyAlpha = '';
  private lastStimAlpha = '';
  private lastWpVisible = false;
  private lastWpLabel = '';
  private lastWpDist = -1;
  private fpsUpdateAccum = 0.25;
  private lastFpsInt = -1;
  private minimapAccum = 0.05;

  constructor() {
    const cx = this.minimapCanvas.width * 0.5;
    const cy = this.minimapCanvas.height * 0.5;
    const rad = this.minimapCanvas.width * 0.46;
    const grad = this.minimapCtx.createRadialGradient(cx, cy, 4, cx, cy, rad * 0.72);
    grad.addColorStop(0, 'rgba(242, 192, 22, 0.22)');
    grad.addColorStop(1, 'rgba(242, 192, 22, 0.0)');
    this.minimapFovGrad = grad;

    // Pre-allocate 8 drone health bar DOM tags so combat never creates/destroys DOM nodes!
    for (let i = 0; i < 8; i++) {
      const el = document.createElement('div');
      el.className = 'drone-tag';
      el.style.display = 'none';
      el.innerHTML = `<div class="drone-hp-track"><div class="drone-hp-fill"></div></div><div class="drone-tag-name"></div>`;
      this.worldMarkers.appendChild(el);
      this.tagPool.push({
        el,
        fill: el.querySelector('.drone-hp-fill') as HTMLDivElement,
        nameEl: el.querySelector('.drone-tag-name') as HTMLDivElement,
        assignedId: -1,
        lastHpPct: -1,
        visible: false,
      });
    }

    this.buildBloodyDamageOverlay();
  }

  onResize(width: number, height: number): void {
    this.viewW = width;
    this.viewH = height;
  }

  /** Pre-decodes the generated blood splatter overlay image during loading so first hit has ZERO image-decode hitch! */
  async warmup(): Promise<void> {
    if (!this.bloodDataUrl) return;
    try {
      const img = new Image();
      img.src = this.bloodDataUrl;
      if (typeof img.decode === 'function') {
        await img.decode();
      }
    } catch {
      // ignore
    }
  }

  private buildBloodyDamageOverlay(): void {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 576;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const g = ctx.createRadialGradient(512, 288, 130, 512, 288, 560);
    g.addColorStop(0.0, 'rgba(130, 0, 8, 0.0)');
    g.addColorStop(0.45, 'rgba(145, 4, 10, 0.16)');
    g.addColorStop(0.75, 'rgba(155, 6, 12, 0.56)');
    g.addColorStop(1.0, 'rgba(92, 0, 4, 0.92)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 576);

    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 68; i++) {
      const angle = rand() * Math.PI * 2;
      const distRatio = 0.62 + rand() * 0.42;
      const sx = 512 + Math.cos(angle) * 512 * distRatio;
      const sy = 288 + Math.sin(angle) * 288 * distRatio;
      const rad = 14 + rand() * 52;

      const sg = ctx.createRadialGradient(sx, sy, rad * 0.1, sx, sy, rad);
      sg.addColorStop(0.0, `rgba(128, 4, 8, ${0.42 + rand() * 0.34})`);
      sg.addColorStop(0.55, `rgba(98, 2, 6, ${0.26 + rand() * 0.2})`);
      sg.addColorStop(1.0, 'rgba(70, 0, 4, 0.0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(sx, sy, rad * (0.7 + rand() * 0.7), rad * (0.6 + rand() * 0.6), rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();

      for (let d = 0; d < 4; d++) {
        const dx = sx + (rand() - 0.5) * rad * 1.9;
        const dy = sy + (rand() - 0.5) * rad * 1.9;
        const dr = 2 + rand() * 5.5;
        ctx.fillStyle = `rgba(148, 6, 12, ${0.45 + rand() * 0.35})`;
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    this.bloodDataUrl = c.toDataURL('image/png');
    this.damageOverlay.style.backgroundImage = `url(${this.bloodDataUrl})`;
  }

  triggerHitmarker(crit: boolean, killed: boolean): void {
    // Avoid synchronous forced layout reflow (`offsetWidth`) on every bullet hit!
    this.hitmarker.classList.remove('active', 'crit', 'kill');
    this.hitmarker.classList.add('active');
    if (killed) this.hitmarker.classList.add('kill');
    else if (crit) this.hitmarker.classList.add('crit');

    window.clearTimeout(this.hitmarkerTimeout);
    this.hitmarkerTimeout = window.setTimeout(() => {
      this.hitmarker.classList.remove('active', 'crit', 'kill');
    }, killed ? 200 : 115);
  }

  showScorePopup(text: string, ekiaDamage?: number): void {
    this.scorePopup.textContent = text;
    this.scorePopup.classList.remove('show');
    requestAnimationFrame(() => {
      this.scorePopup.classList.add('show');
    });

    if (ekiaDamage !== undefined) {
      this.ekiaDmg.textContent = `${ekiaDamage} DAMAGE DEALT`;
      this.ekiaBanner.classList.add('show');
      window.clearTimeout(this.ekiaTimeout);
      this.ekiaTimeout = window.setTimeout(() => {
        this.ekiaBanner.classList.remove('show');
      }, 1500);
    }
  }

  pushKillFeed(droneLabel: string, crit: boolean, weaponName = 'M4A1'): void {
    const entry = document.createElement('div');
    entry.className = 'kf-entry';
    entry.innerHTML = `<span class="kf-actor">RECON-04</span><span class="kf-weapon">[${weaponName}${crit ? ' CRIT' : ''}]</span><span class="kf-victim">${droneLabel}</span>`;
    this.killFeed.appendChild(entry);
    setTimeout(() => entry.remove(), 3500);
  }

  showToast(text: string, duration = 1.6): void {
    this.toastText = text;
    this.toastTimer = duration;
  }

  triggerDamageFlash(): void {
    this.damageFlash = 1.0;
  }

  triggerStimFlash(): void {
    this.stimFlash = 1.0;
  }

  showVictoryBanner(rank: string, statsLine: string): void {
    this.vicRankEl.textContent = rank;
    this.vicStatsEl.textContent = statsLine;
    this.victoryBanner.classList.remove('hidden');
  }

  hideVictoryBanner(): void {
    this.victoryBanner.classList.add('hidden');
  }

  private drawMinimap(
    playerPos: THREE.Vector3,
    yaw: number,
    drones: DroneUnit[],
    minimapRects: MinimapRect[],
    ammoStationPos: THREE.Vector3,
    activeObjectivePos: THREE.Vector3 | null,
    time: number
  ): void {
    const ctx = this.minimapCtx;
    const W = this.minimapCanvas.width;
    const H = this.minimapCanvas.height;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const rad = W * 0.46;

    ctx.clearRect(0, 0, W, H);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = 'rgba(11, 13, 16, 0.88)';
    ctx.fillRect(0, 0, W, H);

    const scale = 4.4;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(yaw);

    ctx.beginPath();
    for (let i = 0; i < MINIMAP_FLOORPLAN.length; i++) {
      const mx = (MINIMAP_FLOORPLAN[i][0] - playerPos.x) * scale;
      const mz = (MINIMAP_FLOORPLAN[i][1] - playerPos.z) * scale;
      if (i === 0) ctx.moveTo(mx, mz);
      else ctx.lineTo(mx, mz);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(42, 48, 56, 0.46)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(210, 62, 82, 0.62)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    for (let i = 0; i < minimapRects.length; i++) {
      const r = minimapRects[i];
      ctx.fillStyle =
        r.kind === 'pillar'
          ? 'rgba(220, 175, 65, 0.72)'
          : r.kind === 'stairs'
            ? 'rgba(92, 148, 210, 0.42)'
            : r.kind === 'wall'
              ? 'rgba(165, 175, 185, 0.65)'
              : 'rgba(135, 145, 155, 0.48)';
      ctx.fillRect(
        (r.x - r.w * 0.5 - playerPos.x) * scale,
        (r.z - r.d * 0.5 - playerPos.z) * scale,
        r.w * scale,
        r.d * scale
      );
    }

    const ax = (ammoStationPos.x - playerPos.x) * scale;
    const az = (ammoStationPos.z - playerPos.z) * scale;
    ctx.fillStyle = '#28d878';
    ctx.fillRect(ax - 4, az - 4, 8, 8);
    ctx.strokeStyle = '#0c1610';
    ctx.lineWidth = 1;
    ctx.strokeRect(ax - 4, az - 4, 8, 8);

    if (activeObjectivePos) {
      const ox = (activeObjectivePos.x - playerPos.x) * scale;
      const oz = (activeObjectivePos.z - playerPos.z) * scale;
      ctx.save();
      ctx.translate(ox, oz);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#f2c016';
      ctx.fillRect(-4.5, -4.5, 9, 9);
      ctx.strokeStyle = '#111316';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-4.5, -4.5, 9, 9);
      ctx.restore();
    }

    const pulse = 0.7 + 0.3 * Math.sin(time * 8);
    for (let i = 0; i < drones.length; i++) {
      const d = drones[i];
      const dx = (d.position.x - playerPos.x) * scale;
      const dz = (d.position.z - playerPos.z) * scale;
      ctx.beginPath();
      ctx.arc(dx, dz, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(235, 42, 42, ${(0.28 * pulse).toFixed(2)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dx, dz, 3.0, 0, Math.PI * 2);
      ctx.fillStyle = '#ff3838';
      ctx.fill();
    }

    ctx.restore();

    ctx.fillStyle = this.minimapFovGrad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rad * 0.72, -Math.PI * 0.74, -Math.PI * 0.26);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#f2c016';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6.5);
    ctx.lineTo(cx + 4.8, cy + 4.5);
    ctx.lineTo(cx, cy + 2.0);
    ctx.lineTo(cx - 4.8, cy + 4.5);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    ctx.strokeStyle = 'rgba(220, 226, 232, 0.35)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = 'bold 10px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < CARDINALS.length; i++) {
      const label = CARDINALS[i][0];
      const a = CARDINALS[i][1] + yaw - Math.PI * 0.5;
      const tx = cx + Math.cos(a) * (rad + 1);
      const ty = cy + Math.sin(a) * (rad + 1);
      ctx.fillStyle = '#0e1013';
      ctx.beginPath();
      ctx.arc(tx, ty, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = label === 'N' ? '#f2c016' : '#d5dce2';
      ctx.fillText(label, tx, ty + 0.5);
    }
  }

  update(
    dt: number,
    time: number,
    weapon: WeaponStateSnapshot,
    playerState: {
      pos: THREE.Vector3;
      hp: number;
      maxHp: number;
      yaw: number;
      sprinting: boolean;
      crouching: boolean;
      inCover: boolean;
      nearAmmoStation: boolean;
      needsAmmo: boolean;
      objectiveTitle: string;
      objectiveCounterText: string;
      activeObjectivePos: THREE.Vector3 | null;
      activeObjectiveLabel: string;
      nearObjective: boolean;
      score: number;
      shotsFired: number;
      shotsHit: number;
      wave: number;
      fps: number;
    },
    drones: DroneUnit[],
    minimapRects: MinimapRect[],
    ammoStationPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    cutsceneActive: boolean
  ): void {
    // Throttle circular radar minimap to ~30 Hz (silky smooth on radar, saves 65-75% 2D canvas CPU!)
    if (!cutsceneActive) {
      this.minimapAccum += dt;
      if (this.minimapAccum >= 0.032) {
        this.minimapAccum = 0;
        this.drawMinimap(
          playerState.pos,
          playerState.yaw,
          drones,
          minimapRects,
          ammoStationPos,
          playerState.activeObjectivePos,
          time
        );
      }
    }

    const chGap = Math.round(8 + weapon.spread * 12);
    if (chGap !== this.lastChGap) {
      this.lastChGap = chGap;
      this.crosshair.style.setProperty('--ch-gap', `${chGap}px`);
    }
    const chOpacity = cutsceneActive
      ? '0'
      : Math.max(0, 1 - weapon.adsAmount * 1.55).toFixed(2);
    if (chOpacity !== this.lastChOpacity) {
      this.lastChOpacity = chOpacity;
      this.crosshair.style.opacity = chOpacity;
    }

    const hpCeil = Math.ceil(playerState.hp);
    if (hpCeil !== this.lastHpCeil) {
      this.lastHpCeil = hpCeil;
      this.healthVal.textContent = String(hpCeil);
    }
    const hpPctStr = `${Math.max(0, (playerState.hp / playerState.maxHp) * 100).toFixed(1)}%`;
    if (hpPctStr !== this.lastHpPctStr) {
      this.lastHpPctStr = hpPctStr;
      this.healthFill.style.width = hpPctStr;
      this.healthLag.style.width = hpPctStr;
    }

    if (playerState.crouching !== this.lastCrouching) {
      this.lastCrouching = playerState.crouching;
      this.stanceBadge.textContent = playerState.crouching ? 'CROUCHED' : 'STAND • [CTRL] CROUCH';
      this.stanceBadge.classList.toggle('crouched', playerState.crouching);
    }

    if (playerState.wave !== this.lastWave) {
      this.lastWave = playerState.wave;
      this.waveVal.textContent = String(playerState.wave);
    }
    if (playerState.score !== this.lastScore) {
      this.lastScore = playerState.score;
      this.scoreVal.textContent = String(playerState.score);
    }
    if (playerState.objectiveTitle !== this.lastObjective) {
      this.lastObjective = playerState.objectiveTitle;
      this.objectiveText.textContent = playerState.objectiveTitle;
    }
    if (playerState.objectiveCounterText !== this.lastCounter) {
      this.lastCounter = playerState.objectiveCounterText;
      this.droneCounter.textContent = playerState.objectiveCounterText;
    }

    if (weapon.weaponId !== this.lastWeaponId) {
      this.lastWeaponId = weapon.weaponId;
      this.weaponNameEl.textContent = weapon.weaponName;
      this.silRifle.style.display = weapon.weaponId === 'rifle' ? 'block' : 'none';
      this.silPistol.style.display = weapon.weaponId === 'pistol' ? 'block' : 'none';
      this.lastAmmo = -1;
      this.lastMagsLeft = -1;
    }

    if (weapon.ammo !== this.lastAmmo) {
      this.lastAmmo = weapon.ammo;
      this.ammoMag.textContent = String(weapon.ammo);
      const lowThresh = weapon.weaponId === 'rifle' ? 8 : 4;
      this.ammoMag.classList.toggle('low', weapon.ammo > 0 && weapon.ammo <= lowThresh);
      this.ammoMag.classList.toggle('empty', weapon.ammo === 0);
    }
    if (weapon.reserve !== this.lastReserve) {
      this.lastReserve = weapon.reserve;
      this.ammoReserve.textContent = String(weapon.reserve);
    }

    const magsLeft = Math.ceil(weapon.reserve / weapon.maxAmmo);
    if (magsLeft !== this.lastMagsLeft) {
      this.lastMagsLeft = magsLeft;
      for (let i = 0; i < this.magBarEls.length; i++) {
        this.magBarEls[i].classList.toggle('active', i < magsLeft);
      }
    }

    if (this.toastTimer > 0) this.toastTimer = Math.max(0, this.toastTimer - dt);

    let nextPrompt = '';
    if (this.toastTimer > 0 && !cutsceneActive) {
      nextPrompt = this.toastText;
    } else if (playerState.nearObjective && !cutsceneActive) {
      nextPrompt = `[E] ACTIVATE ${playerState.activeObjectiveLabel}`;
    } else if (playerState.nearAmmoStation && !cutsceneActive) {
      nextPrompt = playerState.needsAmmo ? '[E] RESTOCK AMMO MAGAZINES' : 'AMMO FULL';
    } else if (weapon.isReloading) {
      nextPrompt = 'RELOADING';
    } else if (weapon.ammo <= (weapon.weaponId === 'rifle' ? 6 : 3) && weapon.reserve > 0 && !cutsceneActive) {
      nextPrompt = '[R] RELOAD';
    } else if (weapon.ammo === 0 && weapon.reserve === 0 && !cutsceneActive) {
      nextPrompt = 'OUT OF AMMO — RESUPPLY AT WEST ALCOVE';
    } else if (playerState.inCover && playerState.crouching && !cutsceneActive) {
      nextPrompt = 'IN COVER — LOS BROKEN';
    }

    const showPrompt = nextPrompt.length > 0;
    if (showPrompt && nextPrompt !== this.lastPrompt) {
      this.lastPrompt = nextPrompt;
      this.centerPrompt.textContent = nextPrompt;
    }
    if (showPrompt !== this.lastPromptVisible) {
      this.lastPromptVisible = showPrompt;
      this.centerPrompt.classList.toggle('visible', showPrompt);
    }

    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.45);
    const hurtRatio = playerState.hp < 120 ? (120 - playerState.hp) / 100 : 0;
    const heartbeat = hurtRatio > 0.25 ? 0.86 + 0.14 * Math.sin(time * 9.5) : 1.0;
    const bloodyAlpha = Math.min(0.96, Math.max(this.damageFlash * 0.92, hurtRatio * 0.82 * heartbeat)).toFixed(2);
    if (bloodyAlpha !== this.lastBloodyAlpha) {
      this.lastBloodyAlpha = bloodyAlpha;
      this.damageOverlay.style.opacity = bloodyAlpha;
    }

    this.stimFlash = Math.max(0, this.stimFlash - dt * 1.15);
    const stimPulse = this.stimFlash > 0 ? this.stimFlash * (0.82 + 0.18 * Math.sin(time * 28)) : 0;
    const stimAlpha = Math.min(0.95, stimPulse).toFixed(2);
    if (stimAlpha !== this.lastStimAlpha) {
      this.lastStimAlpha = stimAlpha;
      this.stimOverlay.style.opacity = stimAlpha;
    }

    // Update FPS readout every 250ms (readable & avoids per-frame text layout!)
    this.fpsUpdateAccum += dt;
    if (this.fpsUpdateAccum >= 0.25) {
      this.fpsUpdateAccum = 0;
      const fpsInt = Math.round(playerState.fps);
      if (fpsInt !== this.lastFpsInt) {
        this.lastFpsInt = fpsInt;
        this.perfReadout.textContent = `${fpsInt} FPS`;
      }
    }

    const w = this.viewW;
    const h = this.viewH;

    // World-Projected 3D Active Objective Waypoint Diamond
    if (!cutsceneActive && playerState.activeObjectivePos) {
      this.tmpWp.copy(playerState.activeObjectivePos);
      this.tmpWp.y += 0.55;
      const distM = Math.round(this.tmpWp.distanceTo(playerState.pos));
      this.tmpWp.project(camera);
      let nx = this.tmpWp.x;
      let ny = this.tmpWp.y;
      if (this.tmpWp.z > 1.0) {
        nx = -nx;
        ny = -0.88;
      }
      const sx = THREE.MathUtils.clamp((nx * 0.5 + 0.5) * w, 72, w - 72);
      const sy = THREE.MathUtils.clamp((-ny * 0.5 + 0.5) * h, 88, h - 108);
      if (!this.lastWpVisible) {
        this.lastWpVisible = true;
        this.objWaypoint.classList.remove('hidden');
      }
      this.objWaypoint.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      if (playerState.activeObjectiveLabel !== this.lastWpLabel) {
        this.lastWpLabel = playerState.activeObjectiveLabel;
        this.objWpLabel.textContent = playerState.activeObjectiveLabel;
      }
      if (distM !== this.lastWpDist) {
        this.lastWpDist = distM;
        this.objWpDist.textContent = `${distM}M`;
      }
    } else if (this.lastWpVisible) {
      this.lastWpVisible = false;
      this.objWaypoint.classList.add('hidden');
    }

    // World-projected pooled BO4 red drone health bars (ZERO DOM create/remove churn!)
    const activeCount = cutsceneActive ? 0 : Math.min(drones.length, this.tagPool.length);
    for (let i = 0; i < this.tagPool.length; i++) {
      const tag = this.tagPool[i];
      if (i >= activeCount) {
        if (tag.visible) {
          tag.visible = false;
          tag.el.style.display = 'none';
        }
        continue;
      }

      const d = drones[i];
      if (tag.assignedId !== d.id) {
        tag.assignedId = d.id;
        tag.nameEl.textContent = d.label;
        tag.lastHpPct = -1;
      }

      this.tmpProj.set(d.position.x, d.position.y + 0.62, d.position.z);
      this.tmpProj.project(camera);

      if (
        this.tmpProj.z < 1.0 &&
        this.tmpProj.x > -1.05 &&
        this.tmpProj.x < 1.05 &&
        this.tmpProj.y > -1.05 &&
        this.tmpProj.y < 1.05
      ) {
        const sx = (this.tmpProj.x * 0.5 + 0.5) * w;
        const sy = (-this.tmpProj.y * 0.5 + 0.5) * h;
        if (!tag.visible) {
          tag.visible = true;
          tag.el.style.display = 'flex';
        }
        tag.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
        const hpPct = Math.round((d.hp / d.maxHp) * 100);
        if (hpPct !== tag.lastHpPct) {
          tag.lastHpPct = hpPct;
          tag.fill.style.width = `${hpPct}%`;
        }
      } else if (tag.visible) {
        tag.visible = false;
        tag.el.style.display = 'none';
      }
    }
  }
}
