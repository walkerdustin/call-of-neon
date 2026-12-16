import * as THREE from 'three';
import type { DroneUnit } from '../entities/DroneManager';
import type { WeaponStateSnapshot } from '../weapon/WeaponSystem';

export class HudController {
  private readonly compassTrack = document.getElementById('compass-track')!;
  private readonly objectiveText = document.getElementById('objective-text')!;
  private readonly droneCounter = document.getElementById('drone-counter')!;
  private readonly crosshair = document.getElementById('crosshair')!;
  private readonly hitmarker = document.getElementById('hitmarker')!;
  private readonly scorePopup = document.getElementById('score-popup')!;
  private readonly killFeed = document.getElementById('kill-feed')!;
  private readonly worldMarkers = document.getElementById('world-markers')!;

  private readonly healthVal = document.getElementById('health-value')!;
  private readonly healthFill = document.getElementById('health-bar-fill')!;
  private readonly healthLag = document.getElementById('health-bar-lag')!;
  private readonly stanceLabel = document.getElementById('stance-label')!;
  private readonly waveVal = document.getElementById('wave-value')!;
  private readonly scoreVal = document.getElementById('score-value')!;
  private readonly accVal = document.getElementById('acc-value')!;

  private readonly ammoMag = document.getElementById('ammo-mag')!;
  private readonly ammoReserve = document.getElementById('ammo-reserve')!;
  private readonly ammoPips = document.getElementById('ammo-pips')!;
  private readonly centerPrompt = document.getElementById('center-prompt')!;
  private readonly damageOverlay = document.getElementById('damage-overlay')!;
  private readonly perfReadout = document.getElementById('perf-readout')!;

  private hitmarkerTimeout = 0;
  private damageFlash = 0;
  private pipEls: HTMLSpanElement[] = [];
  private droneTags = new Map<number, { el: HTMLDivElement; fill: HTMLDivElement }>();

  constructor() {
    // Build 30 crisp BO4 magazine pips
    this.ammoPips.innerHTML = '';
    for (let i = 0; i < 30; i++) {
      const sp = document.createElement('span');
      sp.className = 'ammo-pip';
      this.ammoPips.appendChild(sp);
      this.pipEls.push(sp);
    }

    // Build repeating compass tape
    const tape = 'N · · 015 · · 030 · · NE · · 060 · · 075 · · E · · 105 · · 120 · · SE · · 150 · · 165 · · S · · 195 · · 210 · · SW · · 240 · · 255 · · W · · 285 · · 300 · · NW · · 330 · · 345 · · ';
    this.compassTrack.textContent = tape + tape + tape;
  }

  triggerHitmarker(crit: boolean, killed: boolean): void {
    this.hitmarker.classList.remove('active', 'crit', 'kill');
    // Force reflow for crisp pop animation
    void this.hitmarker.offsetWidth;
    this.hitmarker.classList.add('active');
    if (killed) this.hitmarker.classList.add('kill');
    else if (crit) this.hitmarker.classList.add('crit');

    window.clearTimeout(this.hitmarkerTimeout);
    this.hitmarkerTimeout = window.setTimeout(() => {
      this.hitmarker.classList.remove('active', 'crit', 'kill');
    }, killed ? 190 : 120);
  }

  showScorePopup(text: string): void {
    this.scorePopup.textContent = text;
    this.scorePopup.classList.remove('show');
    void this.scorePopup.offsetWidth;
    this.scorePopup.classList.add('show');
  }

  pushKillFeed(droneLabel: string, crit: boolean): void {
    const entry = document.createElement('div');
    entry.className = 'kf-entry';
    entry.innerHTML = `<span class="kf-actor">RECON-04</span><span class="kf-weapon">[SCAR-H${crit ? ' CRIT' : ''}]</span><span class="kf-victim">${droneLabel}</span>`;
    this.killFeed.appendChild(entry);
    setTimeout(() => entry.remove(), 3500);
  }

  triggerDamageFlash(): void {
    this.damageFlash = 1.0;
  }

  update(
    dt: number,
    weapon: WeaponStateSnapshot,
    playerState: {
      hp: number;
      maxHp: number;
      yaw: number;
      sprinting: boolean;
      score: number;
      shotsFired: number;
      shotsHit: number;
      wave: number;
      killsInWave: number;
      waveTarget: number;
      fps: number;
    },
    drones: DroneUnit[],
    camera: THREE.PerspectiveCamera,
    cutsceneActive: boolean
  ): void {
    // Compass tape smooth scroll
    const deg = (((-playerState.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const tapePx = 1120;
    const offset = -(deg / 360) * tapePx - tapePx * 0.85;
    this.compassTrack.style.transform = `translateX(${offset.toFixed(1)}px)`;

    // Dynamic crosshair spread & ADS fade-out (so the Parallax Holographic Optic takes over cleanly!)
    const chGap = Math.round(7 + weapon.spread * 12);
    this.crosshair.style.setProperty('--ch-gap', `${chGap}px`);
    this.crosshair.style.opacity = cutsceneActive
      ? '0'
      : String(Math.max(0, 1 - weapon.adsAmount * 1.45));

    // Health bar (BO4 150 HP style!)
    const hpPct = Math.max(0, (playerState.hp / playerState.maxHp) * 100);
    this.healthVal.textContent = String(Math.ceil(playerState.hp));
    this.healthFill.style.width = `${hpPct}%`;
    this.healthLag.style.width = `${hpPct}%`;

    this.stanceLabel.textContent =
      weapon.adsAmount > 0.5 ? 'ADS LOCK' : playerState.sprinting ? 'SPRINT' : 'COMBAT';

    // Telemetry
    this.waveVal.textContent = String(playerState.wave).padStart(2, '0');
    this.scoreVal.textContent = String(playerState.score).padStart(4, '0');
    const acc =
      playerState.shotsFired > 0
        ? Math.round((playerState.shotsHit / playerState.shotsFired) * 100)
        : 100;
    this.accVal.textContent = `${acc}%`;

    this.objectiveText.textContent =
      playerState.killsInWave >= playerState.waveTarget
        ? `WAVE ${playerState.wave} CLEARED // REARMING`
        : `ELIMINATE TALON-X DRONES`;
    this.droneCounter.textContent = `${playerState.killsInWave} / ${playerState.waveTarget}`;

    // Ammo counter & 30 pips
    this.ammoMag.textContent = String(weapon.ammo);
    this.ammoMag.classList.toggle('low', weapon.ammo > 0 && weapon.ammo <= 8);
    this.ammoMag.classList.toggle('empty', weapon.ammo === 0);
    this.ammoReserve.textContent = String(weapon.reserve);

    const lowMag = weapon.ammo <= 8;
    for (let i = 0; i < this.pipEls.length; i++) {
      const spent = i >= weapon.ammo;
      this.pipEls[i].classList.toggle('spent', spent);
      this.pipEls[i].classList.toggle('low-pip', !spent && lowMag);
    }

    // Reload / low ammo prompt
    if (weapon.isReloading) {
      this.centerPrompt.textContent = 'RELOADING...';
      this.centerPrompt.classList.add('visible');
    } else if (weapon.ammo <= 6 && weapon.reserve > 0 && !cutsceneActive) {
      this.centerPrompt.textContent = '[R] RELOAD';
      this.centerPrompt.classList.add('visible');
    } else {
      this.centerPrompt.classList.remove('visible');
    }

    // Damage vignette decay
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
    const lowHpTint = playerState.hp < 55 ? (55 - playerState.hp) / 90 : 0;
    this.damageOverlay.style.opacity = String(Math.min(0.95, Math.max(this.damageFlash * 0.78, lowHpTint)));

    // Perf readout
    this.perfReadout.textContent = `${Math.round(playerState.fps)} FPS // WEBGL2 PBR + N8AO`;

    // 3D -> 2D Projected BO4 Floating Drone Health Bars!
    const activeIds = new Set<number>();
    const w = window.innerWidth;
    const h = window.innerHeight;
    const proj = new THREE.Vector3();

    if (!cutsceneActive) {
      for (const d of drones) {
        activeIds.add(d.id);
        let tag = this.droneTags.get(d.id);
        if (!tag) {
          const el = document.createElement('div');
          el.className = 'drone-tag';
          el.innerHTML = `<div class="drone-tag-name">${d.label}</div><div class="drone-hp-track"><div class="drone-hp-fill"></div></div>`;
          this.worldMarkers.appendChild(el);
          tag = { el, fill: el.querySelector('.drone-hp-fill') as HTMLDivElement };
          this.droneTags.set(d.id, tag);
        }

        proj.copy(d.position);
        proj.y += 0.56;
        proj.project(camera);

        if (proj.z < 1.0 && proj.x > -1.05 && proj.x < 1.05 && proj.y > -1.05 && proj.y < 1.05) {
          const sx = (proj.x * 0.5 + 0.5) * w;
          const sy = (-proj.y * 0.5 + 0.5) * h;
          tag.el.style.display = 'flex';
          tag.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)`;
          tag.fill.style.width = `${(d.hp / d.maxHp) * 100}%`;
        } else {
          tag.el.style.display = 'none';
        }
      }
    }

    // Remove stale tags
    for (const [id, tag] of this.droneTags.entries()) {
      if (!activeIds.has(id)) {
        tag.el.remove();
        this.droneTags.delete(id);
      }
    }
  }
}
