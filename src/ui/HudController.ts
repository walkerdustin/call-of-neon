import * as THREE from 'three';
import type { DroneUnit } from '../entities/DroneManager';
import type { WeaponStateSnapshot } from '../weapon/WeaponSystem';

export class HudController {
  private readonly minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
  private readonly minimapCtx = this.minimapCanvas.getContext('2d')!;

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
  private readonly magBarEls = Array.from(document.querySelectorAll('#bo4-mag-bars .mag-bar')) as HTMLSpanElement[];
  private readonly centerPrompt = document.getElementById('center-prompt')!;
  private readonly damageOverlay = document.getElementById('damage-overlay')!;
  private readonly perfReadout = document.getElementById('perf-readout')!;

  private hitmarkerTimeout = 0;
  private ekiaTimeout = 0;
  private damageFlash = 0;
  private droneTags = new Map<number, { el: HTMLDivElement; fill: HTMLDivElement }>();

  triggerHitmarker(crit: boolean, killed: boolean): void {
    this.hitmarker.classList.remove('active', 'crit', 'kill');
    void this.hitmarker.offsetWidth;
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
    void this.scorePopup.offsetWidth;
    this.scorePopup.classList.add('show');

    if (ekiaDamage !== undefined) {
      this.ekiaDmg.textContent = `${ekiaDamage} DAMAGE DEALT`;
      this.ekiaBanner.classList.add('show');
      window.clearTimeout(this.ekiaTimeout);
      this.ekiaTimeout = window.setTimeout(() => {
        this.ekiaBanner.classList.remove('show');
      }, 1500);
    }
  }

  pushKillFeed(droneLabel: string, crit: boolean): void {
    const entry = document.createElement('div');
    entry.className = 'kf-entry';
    entry.innerHTML = `<span class="kf-actor">RECON-04</span><span class="kf-weapon">[M4A1${crit ? ' CRIT' : ''}]</span><span class="kf-victim">${droneLabel}</span>`;
    this.killFeed.appendChild(entry);
    setTimeout(() => entry.remove(), 3500);
  }

  triggerDamageFlash(): void {
    this.damageFlash = 1.0;
  }

  private drawMinimap(
    playerPos: THREE.Vector3,
    yaw: number,
    drones: DroneUnit[],
    time: number
  ): void {
    const ctx = this.minimapCtx;
    const W = this.minimapCanvas.width;
    const H = this.minimapCanvas.height;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const rad = W * 0.46;

    ctx.clearRect(0, 0, W, H);

    // Circular radar mask
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.clip();

    // Matte dark BO4 radar background
    ctx.fillStyle = 'rgba(11, 13, 16, 0.86)';
    ctx.fillRect(0, 0, W, H);

    // Rotate world map around player so "up" is always player's facing direction!
    const scale = 4.6; // pixels per meter
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(yaw);

    // Room floorplan outline (-9..9 X, -14..14 Z)
    const rx = (-9 - playerPos.x) * scale;
    const rz = (-14 - playerPos.z) * scale;
    ctx.fillStyle = 'rgba(42, 48, 56, 0.42)';
    ctx.fillRect(rx, rz, 18 * scale, 28 * scale);

    ctx.strokeStyle = 'rgba(210, 62, 82, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(rx, rz, 18 * scale, 28 * scale);

    // Asymmetric cover silhouettes on minimap
    ctx.fillStyle = 'rgba(135, 145, 155, 0.45)';
    const covers: Array<[number, number, number, number]> = [
      [-4.2, 3.2, 2.4, 0.8],
      [3.5, 1.2, 2.4, 0.8],
      [-0.8, -3.2, 2.6, 0.9],
      [-5.2, -7.2, 2.4, 0.8],
      [4.4, -6.4, 2.4, 0.8],
    ];
    for (const [bx, bz, bw, bd] of covers) {
      ctx.fillRect((bx - bw * 0.5 - playerPos.x) * scale, (bz - bd * 0.5 - playerPos.z) * scale, bw * scale, bd * scale);
    }

    // Live pulsing red enemy drone dots!
    const pulse = 0.7 + 0.3 * Math.sin(time * 8);
    for (const d of drones) {
      const dx = (d.position.x - playerPos.x) * scale;
      const dz = (d.position.z - playerPos.z) * scale;
      ctx.beginPath();
      ctx.arc(dx, dz, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(235, 42, 42, ${0.28 * pulse})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dx, dz, 3.0, 0, Math.PI * 2);
      ctx.fillStyle = '#ff3838';
      ctx.fill();
    }

    ctx.restore();

    // Player FOV cone (pointing straight up!)
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad * 0.72);
    grad.addColorStop(0, 'rgba(242, 192, 22, 0.22)');
    grad.addColorStop(1, 'rgba(242, 192, 22, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rad * 0.72, -Math.PI * 0.74, -Math.PI * 0.26);
    ctx.closePath();
    ctx.fill();

    // Yellow BO4 player arrow at center
    ctx.fillStyle = '#f2c016';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6.5);
    ctx.lineTo(cx + 4.8, cy + 4.5);
    ctx.lineTo(cx, cy + 2.0);
    ctx.lineTo(cx - 4.8, cy + 4.5);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    // Outer metallic bezel ring & rotating N/E/S/W ticks
    ctx.strokeStyle = 'rgba(220, 226, 232, 0.35)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();

    const cardinals: Array<[string, number]> = [
      ['N', 0],
      ['E', Math.PI * 0.5],
      ['S', Math.PI],
      ['W', -Math.PI * 0.5],
    ];
    ctx.font = 'bold 10px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [label, baseAng] of cardinals) {
      const a = baseAng + yaw - Math.PI * 0.5;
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
    // Live circular BO4 radar minimap
    if (!cutsceneActive) {
      this.drawMinimap(playerState.pos, playerState.yaw, drones, time);
    }

    // Dynamic crisp white crosshair (hides smoothly in ADS)
    const chGap = Math.round(8 + weapon.spread * 12);
    this.crosshair.style.setProperty('--ch-gap', `${chGap}px`);
    this.crosshair.style.opacity = cutsceneActive
      ? '0'
      : String(Math.max(0, 1 - weapon.adsAmount * 1.55));

    // BO4 compact 6-bar white health strip
    const hpPct = Math.max(0, (playerState.hp / playerState.maxHp) * 100);
    this.healthVal.textContent = String(Math.ceil(playerState.hp));
    this.healthFill.style.width = `${hpPct}%`;
    this.healthLag.style.width = `${hpPct}%`;

    this.waveVal.textContent = String(playerState.wave);
    this.scoreVal.textContent = String(playerState.score);

    this.objectiveText.textContent =
      playerState.killsInWave >= playerState.waveTarget
        ? `Wave ${playerState.wave} cleared — rearming`
        : `Eliminate hostile drones`;
    this.droneCounter.textContent = `${playerState.killsInWave} / ${playerState.waveTarget}`;

    // Compact BO4 ammo readout & vertical reserve magazine bars
    this.ammoMag.textContent = String(weapon.ammo);
    this.ammoMag.classList.toggle('low', weapon.ammo > 0 && weapon.ammo <= 8);
    this.ammoMag.classList.toggle('empty', weapon.ammo === 0);
    this.ammoReserve.textContent = String(weapon.reserve);

    const magsLeft = Math.ceil(weapon.reserve / weapon.maxAmmo);
    for (let i = 0; i < this.magBarEls.length; i++) {
      this.magBarEls[i].classList.toggle('active', i < magsLeft);
    }

    if (weapon.isReloading) {
      this.centerPrompt.textContent = 'RELOADING';
      this.centerPrompt.classList.add('visible');
    } else if (weapon.ammo <= 6 && weapon.reserve > 0 && !cutsceneActive) {
      this.centerPrompt.textContent = '[R] RELOAD';
      this.centerPrompt.classList.add('visible');
    } else {
      this.centerPrompt.classList.remove('visible');
    }

    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
    const lowHpTint = playerState.hp < 55 ? (55 - playerState.hp) / 90 : 0;
    this.damageOverlay.style.opacity = String(Math.min(0.92, Math.max(this.damageFlash * 0.78, lowHpTint)));

    this.perfReadout.textContent = `${Math.round(playerState.fps)} FPS`;

    // World-projected BO4 red drone health bars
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
          el.innerHTML = `<div class="drone-hp-track"><div class="drone-hp-fill"></div></div><div class="drone-tag-name">${d.label}</div>`;
          this.worldMarkers.appendChild(el);
          tag = { el, fill: el.querySelector('.drone-hp-fill') as HTMLDivElement };
          this.droneTags.set(d.id, tag);
        }

        proj.copy(d.position);
        proj.y += 0.62;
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

    for (const [id, tag] of this.droneTags.entries()) {
      if (!activeIds.has(id)) {
        tag.el.remove();
        this.droneTags.delete(id);
      }
    }
  }
}
