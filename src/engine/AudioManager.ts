import * as THREE from 'three';

const SFX_FILES = [
  'gunshot_01',
  'gunshot_02',
  'gunshot_03',
  'pistol_shot_01',
  'pistol_shot_02',
  'ammo_restock',
  'shell_01',
  'shell_02',
  'ads_in',
  'ads_out',
  'mag_out',
  'mag_in',
  'bolt_rack',
  'footstep_01',
  'footstep_02',
  'footstep_03',
  'footstep_04',
  'hitmarker',
  'hitmarker_crit',
  'kill_confirm',
  'drone_loop',
  'drone_lockon',
  'drone_fire',
  'drone_explode',
  'cutscene_lights',
  'cutscene_visor',
  'cutscene_riser',
  'c4_beep',
  'c4_breach_boom',
  'stim_inject',
  'victory_fanfare',
  'voice_hook',
  'ambient_bay',
] as const;

export type SfxKey = (typeof SFX_FILES)[number];

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<SfxKey, AudioBuffer>();
  private ambientSource: AudioBufferSourceNode | null = null;
  private ambientGain: GainNode | null = null;
  private activeCutsceneNodes: AudioBufferSourceNode[] = [];
  private loaded = false;
  private readonly tmpDelta = new THREE.Vector3();

  async initAndLoad(): Promise<void> {
    if (this.loaded) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: 'interactive' });

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 14;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.002;
    compressor.release.value = 0.14;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.88;

    this.masterGain.connect(compressor);
    compressor.connect(this.ctx.destination);

    await Promise.all(
      SFX_FILES.map(async (key) => {
        try {
          const res = await fetch(`/assets/audio/${key}.wav`);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const decoded = await this.ctx!.decodeAudioData(arr);
          this.buffers.set(key, decoded);
        } catch (err) {
          console.warn(`Audio load skipped for ${key}:`, err);
        }
      })
    );
    this.loaded = true;
  }

  async resume(): Promise<void> {
    if (!this.ctx) await this.initAndLoad();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  startAmbient(): void {
    if (!this.ctx || !this.masterGain || this.ambientSource) return;
    const buf = this.buffers.get('ambient_bay');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.34;
    src.connect(gain);
    gain.connect(this.masterGain);
    src.start();
    this.ambientSource = src;
    this.ambientGain = gain;
  }

  /** Smoothly ducks facility ambient hum while the creator victory broadcast plays */
  setAmbientDuck(ducked: boolean): void {
    if (!this.ctx || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    const target = ducked ? 0.06 : 0.34;
    this.ambientGain.gain.cancelScheduledValues(now);
    this.ambientGain.gain.setTargetAtTime(target, now, 0.25);
  }

  play(key: SfxKey, volume = 1.0, rate = 1.0, trackCutscene = false): AudioBufferSourceNode | null {
    if (!this.ctx || !this.masterGain) return null;
    const buf = this.buffers.get(key);
    if (!buf) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(this.masterGain);
    src.start();
    if (trackCutscene) {
      this.activeCutsceneNodes.push(src);
      src.onended = () => {
        this.activeCutsceneNodes = this.activeCutsceneNodes.filter((n) => n !== src);
      };
    }
    return src;
  }

  stopCutsceneAudio(): void {
    for (const n of this.activeCutsceneNodes) {
      try {
        n.stop();
      } catch {
        // already stopped
      }
    }
    this.activeCutsceneNodes = [];
  }

  playGunshot(): void {
    const idx = (Math.floor(Math.random() * 3) + 1) as 1 | 2 | 3;
    const rate = 0.96 + Math.random() * 0.08;
    this.play(`gunshot_0${idx}`, 0.92, rate);
    // Delayed brass shell clink on concrete
    const shellIdx = (Math.floor(Math.random() * 2) + 1) as 1 | 2;
    setTimeout(() => {
      this.play(`shell_0${shellIdx}`, 0.24, 0.94 + Math.random() * 0.14);
    }, 340 + Math.random() * 140);
  }

  playPistolShot(): void {
    const idx = (Math.floor(Math.random() * 2) + 1) as 1 | 2;
    const rate = 0.96 + Math.random() * 0.08;
    this.play(`pistol_shot_0${idx}`, 0.88, rate);
    const shellIdx = (Math.floor(Math.random() * 2) + 1) as 1 | 2;
    setTimeout(() => {
      this.play(`shell_0${shellIdx}`, 0.22, 1.12 + Math.random() * 0.14);
    }, 280 + Math.random() * 120);
  }

  playFootstep(sprinting: boolean): void {
    const idx = (Math.floor(Math.random() * 4) + 1) as 1 | 2 | 3 | 4;
    this.play(`footstep_0${idx}`, sprinting ? 0.42 : 0.26, 0.92 + Math.random() * 0.16);
  }

  playSpatial(
    key: SfxKey,
    sourcePos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    listenerRight: THREE.Vector3,
    baseVolume = 1.0,
    rate = 1.0
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const buf = this.buffers.get(key);
    if (!buf) return;

    this.tmpDelta.subVectors(sourcePos, listenerPos);
    const dist = Math.max(1.5, this.tmpDelta.length());
    const atten = Math.min(1, 7.5 / (dist * 0.65 + 2.5));
    const pan = THREE.MathUtils.clamp(this.tmpDelta.divideScalar(dist).dot(listenerRight), -0.9, 0.9);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    const gain = this.ctx.createGain();
    gain.gain.value = baseVolume * atten;

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = pan;

    src.connect(gain);
    gain.connect(panner);
    panner.connect(this.masterGain);
    src.start();
  }

  createDroneLoop(): {
    gain: GainNode;
    panner: StereoPannerNode;
    source: AudioBufferSourceNode;
  } | null {
    if (!this.ctx || !this.masterGain) return null;
    const buf = this.buffers.get('drone_loop');
    if (!buf) return null;
    const source = this.ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.playbackRate.value = 0.95 + Math.random() * 0.12;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.0;
    const panner = this.ctx.createStereoPanner();
    source.connect(gain);
    gain.connect(panner);
    panner.connect(this.masterGain);
    source.start();
    return { gain, panner, source };
  }
}
