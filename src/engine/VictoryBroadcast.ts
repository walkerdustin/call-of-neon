import * as THREE from 'three';
import type { AudioManager } from './AudioManager';
import type { KillhouseData } from '../world/KillhouseLevel';

export type BroadcastState = 'idle' | 'pending' | 'deploying' | 'playing' | 'ended';

/**
 * Manages the post-victory motorized drop-down projector screen (Leinwand) & creator video transmission.
 * Loads `/assets/video/creator_victory.mp4` lazily during combat so initial page load & VRAM warmup pay ZERO cost!
 */
export class VictoryBroadcast {
  private readonly video: HTMLVideoElement;
  private readonly texture: THREE.VideoTexture;
  private readonly level: KillhouseData;
  private readonly audio: AudioManager;

  state: BroadcastState = 'idle';
  private preloaded = false;
  private delayTimer = 0;
  private deployProgress = 0;
  private videoFade = 0;
  private playElapsed = 0;

  onLinkedInPromptReady?: () => void;
  onBroadcastEnded?: () => void;
  private promptNotified = false;

  constructor(level: KillhouseData, audio: AudioManager) {
    this.level = level;
    this.audio = audio;

    this.video = document.createElement('video');
    this.video.crossOrigin = 'anonymous';
    this.video.playsInline = true;
    this.video.preload = 'none';
    this.video.loop = false;
    this.video.muted = false;
    this.video.volume = 1.0;

    this.texture = new THREE.VideoTexture(this.video);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;

    this.level.setBroadcastVideoTexture(this.texture);

    this.video.addEventListener('ended', () => {
      if (this.state === 'playing') {
        this.state = 'ended';
        this.audio.setAmbientDuck(false);
        this.onBroadcastEnded?.();
      }
    });
  }

  /** Starts silently buffering the compact MP4 in the background once gameplay begins (zero startup cost!) */
  preloadInBackground(): void {
    if (this.preloaded) return;
    this.preloaded = true;
    this.video.src = '/assets/video/creator_victory.mp4';
    this.video.preload = 'auto';
    this.video.load();
  }

  /** Schedules the drop-down screen + creator broadcast a few seconds after the player wins! */
  scheduleAfterVictory(delaySeconds = 2.2): void {
    this.preloadInBackground();
    this.state = 'pending';
    this.delayTimer = delaySeconds;
    this.deployProgress = 0;
    this.videoFade = 0;
    this.playElapsed = 0;
    this.promptNotified = false;
  }

  /** Immediately deploys and starts/replays the broadcast (used by Replay button or testing) */
  replay(): void {
    this.preloadInBackground();
    try {
      this.video.pause();
      this.video.currentTime = 0;
    } catch {
      // ignore if not yet seekable
    }
    this.videoFade = 0;
    this.playElapsed = 0;
    if (this.deployProgress >= 0.98) {
      this.startVideoPlayback();
    } else {
      this.state = 'deploying';
      this.audio.play('cutscene_lights', 0.55, 1.35);
      this.audio.play('cutscene_visor', 0.65, 1.08);
    }
  }

  private startVideoPlayback(): void {
    this.state = 'playing';
    this.playElapsed = 0;
    this.audio.setAmbientDuck(true);
    this.audio.play('cutscene_visor', 0.55, 1.22);

    const attempt = this.video.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(() => {
        // Fallback if browser policy blocks unmuted playback (e.g. headless test without gesture)
        this.video.muted = true;
        this.video.play().catch(() => {});
      });
    }
  }

  setPaused(paused: boolean): void {
    if (this.state !== 'playing') return;
    if (paused) {
      this.video.pause();
    } else {
      this.video.play().catch(() => {});
    }
  }

  reset(): void {
    this.state = 'idle';
    this.delayTimer = 0;
    this.playElapsed = 0;
    this.promptNotified = false;
    this.videoFade = 0;
    try {
      this.video.pause();
      this.video.currentTime = 0;
    } catch {
      // ignore
    }
    this.audio.setAmbientDuck(false);
    this.level.updateBroadcastScreen(0, 0, false);
  }

  getVideoTime(): number {
    return this.video.currentTime || 0;
  }

  update(dt: number): void {
    if (this.state === 'idle') {
      if (this.deployProgress > 0.001) {
        this.deployProgress = Math.max(0, this.deployProgress - dt * 1.6);
        this.level.updateBroadcastScreen(this.deployProgress, 0, false);
      }
      return;
    }

    if (this.state === 'pending') {
      this.delayTimer -= dt;
      if (this.delayTimer <= 0) {
        this.state = 'deploying';
        // Subtle mechanical drop-down servo + tactical transmission chime
        this.audio.play('cutscene_lights', 0.55, 1.35);
        this.audio.play('cutscene_visor', 0.72, 1.05);
      }
      return;
    }

    if (this.state === 'deploying') {
      this.deployProgress = Math.min(1, this.deployProgress + dt / 0.85);
      const eased = 1 - Math.pow(1 - this.deployProgress, 3);
      this.level.updateBroadcastScreen(eased, 0, true);
      if (this.deployProgress >= 1) {
        this.startVideoPlayback();
      }
      return;
    }

    if (this.state === 'playing') {
      this.playElapsed += dt;
      this.videoFade = Math.min(1, this.videoFade + dt * 3.5);
      this.level.updateBroadcastScreen(1, this.videoFade, true);

      // Show the blinking LinkedIn prompt once Dustin mentions LinkedIn (~18s in) or keep it ready
      if (!this.promptNotified && (this.video.currentTime >= 18.0 || this.playElapsed >= 19.0)) {
        this.promptNotified = true;
        this.onLinkedInPromptReady?.();
      }
      return;
    }

    if (this.state === 'ended') {
      // Keep screen lowered at soft idle glow so player can replay or explore
      this.level.updateBroadcastScreen(1, 0.25, true);
    }
  }
}
