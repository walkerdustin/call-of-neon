import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('public/assets/audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SR = 48000;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo = -1, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

function softClip(x, drive = 1.0) {
  return Math.tanh(x * drive) / Math.tanh(drive);
}

// Simple 1-pole filters
function lowpass(buf, cutoffHz) {
  const out = new Float32Array(buf.length);
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / SR;
  const alpha = dt / (rc + dt);
  let y = 0;
  for (let i = 0; i < buf.length; i++) {
    y += alpha * (buf[i] - y);
    out[i] = y;
  }
  return out;
}

function highpass(buf, cutoffHz) {
  const out = new Float32Array(buf.length);
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / SR;
  const alpha = rc / (rc + dt);
  let y = 0;
  let prev = 0;
  for (let i = 0; i < buf.length; i++) {
    y = alpha * (y + buf[i] - prev);
    prev = buf[i];
    out[i] = y;
  }
  return out;
}

function bandpass(buf, loHz, hiHz) {
  return lowpass(highpass(buf, loHz), hiHz);
}

// Concrete tactical bay stereo reverb (early reflections + diffused comb tail)
function addKillhouseReverb(mono, wet = 0.28, decay = 0.55) {
  const len = mono.length;
  const L = new Float32Array(len);
  const R = new Float32Array(len);

  // Early concrete wall reflections (in samples)
  const tapsL = [
    [Math.floor(SR * 0.011), 0.34],
    [Math.floor(SR * 0.023), -0.26],
    [Math.floor(SR * 0.039), 0.21],
    [Math.floor(SR * 0.061), -0.15],
    [Math.floor(SR * 0.089), 0.11],
  ];
  const tapsR = [
    [Math.floor(SR * 0.014), -0.32],
    [Math.floor(SR * 0.027), 0.24],
    [Math.floor(SR * 0.045), -0.19],
    [Math.floor(SR * 0.067), 0.14],
    [Math.floor(SR * 0.097), -0.10],
  ];

  // Feedback comb delays
  const combDelaysL = [1553, 1997, 2411, 2903];
  const combDelaysR = [1609, 2063, 2477, 2969];

  const wetL = new Float32Array(len);
  const wetR = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    let eL = 0;
    for (const [d, g] of tapsL) if (i >= d) eL += mono[i - d] * g;
    let eR = 0;
    for (const [d, g] of tapsR) if (i >= d) eR += mono[i - d] * g;
    wetL[i] = eL;
    wetR[i] = eR;
  }

  for (const d of combDelaysL) {
    let lp = 0;
    for (let i = d; i < len; i++) {
      lp = lp * 0.45 + (mono[i - d] + wetL[i - d] * decay) * 0.55;
      wetL[i] += lp * 0.22;
    }
  }
  for (const d of combDelaysR) {
    let lp = 0;
    for (let i = d; i < len; i++) {
      lp = lp * 0.45 + (mono[i - d] + wetR[i - d] * decay) * 0.55;
      wetR[i] += lp * 0.22;
    }
  }

  const filtL = lowpass(wetL, 4200);
  const filtR = lowpass(wetR, 4200);

  for (let i = 0; i < len; i++) {
    L[i] = mono[i] + filtL[i] * wet;
    R[i] = mono[i] + filtR[i] * wet;
  }
  return [L, R];
}

function normalizeStereo(L, R, targetPeak = 0.94) {
  let peak = 1e-6;
  for (let i = 0; i < L.length; i++) {
    const a = Math.abs(L[i]);
    const b = Math.abs(R[i]);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  const gain = targetPeak / peak;
  for (let i = 0; i < L.length; i++) {
    L[i] = clamp(L[i] * gain);
    R[i] = clamp(R[i] * gain);
  }
}

function writeWavStereo(filename, L, R) {
  const numSamples = L.length;
  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = SR * blockAlign;
  const dataSize = numSamples * blockAlign;

  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const sL = Math.round(clamp(L[i]) * 32767);
    const sR = Math.round(clamp(R[i]) * 32767);
    buf.writeInt16LE(sL, offset);
    buf.writeInt16LE(sR, offset + 2);
    offset += 4;
  }
  fs.writeFileSync(path.join(OUT_DIR, filename), buf);
  console.log('SFX:', filename, `(${(buf.length / 1024).toFixed(1)} KB)`);
}

function noiseBuf(len, rng) {
  const a = new Float32Array(len);
  for (let i = 0; i < len; i++) a[i] = rng() * 2 - 1;
  return a;
}

// 1. PUNCHY BLACK OPS 4 TACTICAL AR GUNSHOTS (3 variations)
function makeGunshot(variant) {
  const rng = mulberry32(1000 + variant * 137);
  const dur = 0.72;
  const N = Math.floor(SR * dur);
  const rawNoise = noiseBuf(N, rng);
  const crackNoise = bandpass(rawNoise, 1200 + variant * 140, 7600);
  const bodyNoise = bandpass(rawNoise, 240, 1950 + variant * 120);
  const tailNoise = lowpass(rawNoise, 1100);

  const mono = new Float32Array(N);
  const subStart = 115 + variant * 7;
  const subEnd = 36;

  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Supersonic initial transient spike (0 - 8ms)
    const transient = t < 0.009 ? Math.exp(-t * 420) * (crackNoise[i] * 2.2 + Math.sin(2 * Math.PI * (2400 + variant * 180) * t) * 0.7) : 0;

    // Punchy chest-thump sub-bass pitch drop
    const subFreq = subEnd + (subStart - subEnd) * Math.exp(-t * 36);
    const subEnv = Math.exp(-t * 22) * (1 - Math.exp(-t * 1400));
    const sub = Math.sin(2 * Math.PI * subFreq * t) * subEnv * 1.35;

    // Explosive propellant bark
    const barkEnv = Math.exp(-t * 19) * (1 - Math.exp(-t * 900));
    const bark = bodyNoise[i] * barkEnv * 1.9;

    // Crisp mechanical bolt carrier clack (18ms after ignition)
    const tb = t - 0.017;
    let bolt = 0;
    if (tb > 0 && tb < 0.06) {
      const bEnv = Math.exp(-tb * 95);
      bolt =
        (Math.sin(2 * Math.PI * (1920 + variant * 65) * tb) * 0.55 +
          Math.sin(2 * Math.PI * (3680 - variant * 90) * tb) * 0.45 +
          Math.sin(2 * Math.PI * 5420 * tb) * 0.25) *
        bEnv *
        0.55;
    }

    // Room pressure tail
    const tail = tailNoise[i] * Math.exp(-t * 6.5) * 0.34;

    mono[i] = softClip(transient * 1.4 + sub + bark + bolt + tail, 2.3);
  }

  const [L, R] = addKillhouseReverb(mono, 0.38, 0.58);
  normalizeStereo(L, R, 0.96);
  writeWavStereo(`gunshot_0${variant}.wav`, L, R);
}

// 2. BRASS SHELL CASING BOUNCE ON CONCRETE
function makeShellBounce(variant) {
  const rng = mulberry32(2200 + variant * 91);
  const dur = 0.55;
  const N = Math.floor(SR * dur);
  const mono = new Float32Array(N);
  const bounces = [
    [0.01, 1.0],
    [0.14 + variant * 0.015, 0.62],
    [0.24 + variant * 0.02, 0.36],
    [0.31 + variant * 0.02, 0.18],
  ];
  const baseF = 4150 + variant * 280;
  for (const [t0, amp] of bounces) {
    const start = Math.floor(t0 * SR);
    for (let i = start; i < N; i++) {
      const t = (i - start) / SR;
      if (t > 0.12) break;
      const env = Math.exp(-t * 48) * amp;
      const ring =
        Math.sin(2 * Math.PI * baseF * t) * 0.5 +
        Math.sin(2 * Math.PI * (baseF * 1.63) * t) * 0.4 +
        Math.sin(2 * Math.PI * (baseF * 2.31) * t) * 0.3 +
        (rng() * 2 - 1) * Math.exp(-t * 320) * 0.4;
      mono[i] += ring * env * 0.5;
    }
  }
  const [L, R] = addKillhouseReverb(mono, 0.22, 0.35);
  normalizeStereo(L, R, 0.72);
  writeWavStereo(`shell_0${variant}.wav`, L, R);
}

// 3. ADS IN & OUT TACTICAL HANDLING
function makeAds(isIn) {
  const rng = mulberry32(isIn ? 3010 : 3020);
  const dur = 0.24;
  const N = Math.floor(SR * dur);
  const n = noiseBuf(N, rng);
  const cloth = bandpass(n, 600, 3200);
  const thud = lowpass(n, 280);
  const mono = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const env = Math.sin(Math.PI * Math.min(1, t / 0.18)) * Math.exp(-t * 9);
    const optic = isIn
      ? Math.sin(2 * Math.PI * (740 + t * 1400) * t) * Math.exp(-t * 28) * 0.12
      : Math.sin(2 * Math.PI * (920 - t * 1100) * t) * Math.exp(-t * 30) * 0.08;
    const clickT = t - (isIn ? 0.075 : 0.04);
    const click =
      clickT > 0 && clickT < 0.03
        ? Math.sin(2 * Math.PI * (isIn ? 1850 : 1280) * clickT) * Math.exp(-clickT * 140) * 0.38
        : 0;
    mono[i] = cloth[i] * env * 0.75 + thud[i] * Math.exp(-t * 24) * 1.1 + optic + click;
  }
  const [L, R] = addKillhouseReverb(mono, 0.1, 0.2);
  normalizeStereo(L, R, 0.65);
  writeWavStereo(isIn ? 'ads_in.wav' : 'ads_out.wav', L, R);
}

// 4. RELOAD FOLEY (MAG OUT, MAG IN, CHARGING HANDLE RACK!)
function makeMagOut() {
  const rng = mulberry32(4100);
  const dur = 0.36;
  const N = Math.floor(SR * dur);
  const n = bandpass(noiseBuf(N, rng), 500, 4200);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Mag release click at 0.02s
    const c1 = t > 0.015 ? Math.sin(2 * Math.PI * 2600 * (t - 0.015)) * Math.exp(-(t - 0.015) * 160) * 0.7 : 0;
    // Polymer slide out 0.05s - 0.25s
    const slide = t > 0.04 ? n[i] * Math.exp(-Math.pow((t - 0.14) / 0.07, 2)) * 0.9 : 0;
    const thump = t > 0.02 ? Math.sin(2 * Math.PI * 190 * (t - 0.02)) * Math.exp(-(t - 0.02) * 35) * 0.45 : 0;
    mono[i] = softClip(c1 + slide + thump, 1.5);
  }
  const [L, R] = addKillhouseReverb(mono, 0.18, 0.3);
  normalizeStereo(L, R, 0.82);
  writeWavStereo('mag_out.wav', L, R);
}

function makeMagIn() {
  const rng = mulberry32(4200);
  const dur = 0.4;
  const N = Math.floor(SR * dur);
  const n = bandpass(noiseBuf(N, rng), 350, 3600);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const scrape = t < 0.14 ? n[i] * Math.exp(-Math.pow((t - 0.06) / 0.04, 2)) * 0.55 : 0;
    // Heavy seat thunk at 0.11s
    const t2 = t - 0.11;
    let slam = 0;
    if (t2 > 0) {
      slam =
        Math.sin(2 * Math.PI * (155 - Math.min(80, t2 * 700)) * t2) * Math.exp(-t2 * 38) * 1.15 +
        Math.sin(2 * Math.PI * 2240 * t2) * Math.exp(-t2 * 130) * 0.65 +
        n[i] * Math.exp(-t2 * 70) * 0.7;
    }
    mono[i] = softClip(scrape + slam, 1.8);
  }
  const [L, R] = addKillhouseReverb(mono, 0.2, 0.35);
  normalizeStereo(L, R, 0.88);
  writeWavStereo('mag_in.wav', L, R);
}

function makeBoltRack() {
  const rng = mulberry32(4300);
  const dur = 0.56;
  const N = Math.floor(SR * dur);
  const n = bandpass(noiseBuf(N, rng), 1100, 6800);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Pull back: SHICK! (0.02s - 0.14s)
    let pull = 0;
    if (t > 0.02 && t < 0.18) {
      const tp = t - 0.02;
      pull =
        (n[i] * 0.85 + Math.sin(2 * Math.PI * 2950 * tp) * 0.45 + Math.sin(2 * Math.PI * 4420 * tp) * 0.3) *
        Math.exp(-tp * 26) *
        (1 - Math.exp(-tp * 400));
    }
    // Spring slam forward: CHACK! (0.19s)
    let slam = 0;
    if (t > 0.19) {
      const ts = t - 0.19;
      slam =
        (Math.sin(2 * Math.PI * 220 * ts) * Math.exp(-ts * 42) * 0.95 +
          Math.sin(2 * Math.PI * 1980 * ts) * Math.exp(-ts * 72) * 0.78 +
          Math.sin(2 * Math.PI * 3740 * ts) * Math.exp(-ts * 95) * 0.62 +
          Math.sin(2 * Math.PI * 5890 * ts) * Math.exp(-ts * 120) * 0.4 +
          n[i] * Math.exp(-ts * 65) * 0.95) *
        1.25;
    }
    mono[i] = softClip(pull + slam, 2.0);
  }
  const [L, R] = addKillhouseReverb(mono, 0.25, 0.42);
  normalizeStereo(L, R, 0.92);
  writeWavStereo('bolt_rack.wav', L, R);
}

// 5. TACTICAL FOOTSTEPS ON CONCRETE (4 variations)
function makeFootstep(variant) {
  const rng = mulberry32(5000 + variant * 73);
  const dur = 0.26;
  const N = Math.floor(SR * dur);
  const n = noiseBuf(N, rng);
  const grit = bandpass(n, 700, 3400);
  const low = lowpass(n, 240);
  const mono = new Float32Array(N);
  const f0 = 84 + variant * 8;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Heel strike
    const heel =
      (Math.sin(2 * Math.PI * f0 * t) * Math.exp(-t * 36) * 0.95 +
        low[i] * Math.exp(-t * 32) * 1.4 +
        grit[i] * Math.exp(-t * 48) * 0.55) *
      (1 - Math.exp(-t * 500));
    // Toe slap 55ms later
    const t2 = t - 0.055;
    const toe = t2 > 0 ? (low[i] * 0.8 + grit[i] * 0.45) * Math.exp(-t2 * 45) : 0;
    mono[i] = softClip(heel + toe, 1.4);
  }
  const [L, R] = addKillhouseReverb(mono, 0.24, 0.34);
  normalizeStereo(L, R, 0.72);
  writeWavStereo(`footstep_0${variant}.wav`, L, R);
}

// 6. ICONIC COD HITMARKER, CRIT MARKER & BO4 KILL CONFIRM
function makeHitmarker(crit) {
  const rng = mulberry32(crit ? 6100 : 6000);
  const dur = crit ? 0.14 : 0.09;
  const N = Math.floor(SR * dur);
  const n = bandpass(noiseBuf(N, rng), 1800, 9000);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const tick =
      (Math.sin(2 * Math.PI * 2650 * t) * 0.65 +
        Math.sin(2 * Math.PI * 4400 * t) * 0.55 +
        n[i] * 0.9) *
      Math.exp(-t * 115);
    let extra = 0;
    if (crit && t > 0.018) {
      const tc = t - 0.018;
      extra =
        (Math.sin(2 * Math.PI * 3600 * tc) * 0.6 + Math.sin(2 * Math.PI * 6200 * tc) * 0.5) *
        Math.exp(-tc * 65);
    }
    mono[i] = softClip(tick + extra, 1.8);
  }
  const L = new Float32Array(mono);
  const R = new Float32Array(mono);
  normalizeStereo(L, R, crit ? 0.92 : 0.85);
  writeWavStereo(crit ? 'hitmarker_crit.wav' : 'hitmarker.wav', L, R);
}

function makeKillConfirm() {
  const dur = 0.55;
  const N = Math.floor(SR * dur);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Deep satisfying thump
    const sub = Math.sin(2 * Math.PI * (95 * Math.exp(-t * 8) + 42) * t) * Math.exp(-t * 14) * 0.8;
    // Crisp BO4 dual-chime metallic confirmation
    const c1 = Math.sin(2 * Math.PI * 880 * t) * Math.exp(-t * 16) * 0.45;
    const c2 = t > 0.045 ? Math.sin(2 * Math.PI * 1318.5 * (t - 0.045)) * Math.exp(-(t - 0.045) * 11) * 0.55 : 0;
    const c3 = t > 0.045 ? Math.sin(2 * Math.PI * 2637 * (t - 0.045)) * Math.exp(-(t - 0.045) * 18) * 0.25 : 0;
    mono[i] = softClip(sub + c1 + c2 + c3, 1.4);
  }
  const [L, R] = addKillhouseReverb(mono, 0.25, 0.4);
  normalizeStereo(L, R, 0.9);
  writeWavStereo('kill_confirm.wav', L, R);
}

// 7. TALON-X DRONE SOUNDS (LOOP, LOCK-ON, LASER FIRE, EXPLOSION)
function makeDroneLoop() {
  const dur = 2.0;
  const N = Math.floor(SR * dur);
  const rng = mulberry32(7000);
  const air = bandpass(noiseBuf(N, rng), 300, 2600);
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Exact integer cycles over 2.0s for seamless loop!
    const mod = 1 + 0.08 * Math.sin(2 * Math.PI * 3 * t);
    const turbine1 = Math.sin(2 * Math.PI * 132 * t + 0.4 * Math.sin(2 * Math.PI * 6 * t)) * 0.35;
    const turbine2 = Math.sin(2 * Math.PI * 264 * t) * 0.24;
    const whine = Math.sin(2 * Math.PI * 528 * t) * 0.12 + Math.sin(2 * Math.PI * 792 * t) * 0.06;
    const s = (turbine1 + turbine2 + whine) * mod + air[i] * 0.16;
    L[i] = s * (0.9 + 0.1 * Math.sin(2 * Math.PI * 1.5 * t));
    R[i] = s * (0.9 - 0.1 * Math.sin(2 * Math.PI * 1.5 * t));
  }
  normalizeStereo(L, R, 0.65);
  writeWavStereo('drone_loop.wav', L, R);
}

function makeDroneLockon() {
  const dur = 0.72;
  const N = Math.floor(SR * dur);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Sweeping laser whine
    const sweepF = 620 + t * 1450;
    const sweep = Math.sin(2 * Math.PI * sweepF * t) * 0.24 * Math.sin(Math.PI * Math.min(1, t / dur));
    // 3 rapid tactical lock-on chirps
    let chirp = 0;
    for (const ct of [0.1, 0.26, 0.42]) {
      if (t >= ct && t < ct + 0.09) {
        const dt = t - ct;
        const f = ct > 0.35 ? 2150 : 1580;
        chirp += Math.sin(2 * Math.PI * f * dt) * Math.exp(-dt * 28) * 0.65;
      }
    }
    mono[i] = softClip(sweep + chirp, 1.5);
  }
  const [L, R] = addKillhouseReverb(mono, 0.28, 0.42);
  normalizeStereo(L, R, 0.85);
  writeWavStereo('drone_lockon.wav', L, R);
}

function makeDroneFire() {
  const rng = mulberry32(7200);
  const dur = 0.34;
  const N = Math.floor(SR * dur);
  const n = bandpass(noiseBuf(N, rng), 800, 5200);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const f = 1480 * Math.exp(-t * 22) + 140;
    const zap = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 16) * 0.9;
    const snap = n[i] * Math.exp(-t * 34) * 0.8;
    mono[i] = softClip(zap + snap, 2.1);
  }
  const [L, R] = addKillhouseReverb(mono, 0.3, 0.42);
  normalizeStereo(L, R, 0.88);
  writeWavStereo('drone_fire.wav', L, R);
}

function makeDroneExplode() {
  const rng = mulberry32(7300);
  const dur = 1.45;
  const N = Math.floor(SR * dur);
  const raw = noiseBuf(N, rng);
  const subN = lowpass(raw, 260);
  const crunchN = bandpass(raw, 450, 3800);
  const sparkN = highpass(raw, 3600);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Concussive sub boom
    const boom = Math.sin(2 * Math.PI * (78 * Math.exp(-t * 7) + 26) * t) * Math.exp(-t * 4.5) * 1.45;
    const rumble = subN[i] * Math.exp(-t * 3.4) * 1.6;
    // Shattered chassis metal crunch
    const crunch = crunchN[i] * Math.exp(-t * 7.5) * 1.35;
    // Electrical short-circuit arcs
    const arcGate = Math.sin(2 * Math.PI * 29 * t) > 0.35 ? 1 : 0.15;
    const arc = sparkN[i] * arcGate * Math.exp(-t * 5.2) * 0.55;
    // Metallic debris ring
    const metal =
      (Math.sin(2 * Math.PI * 1120 * t) + Math.sin(2 * Math.PI * 1890 * t)) * Math.exp(-t * 14) * 0.3;
    mono[i] = softClip(boom + rumble + crunch + arc + metal, 2.2);
  }
  const [L, R] = addKillhouseReverb(mono, 0.44, 0.65);
  normalizeStereo(L, R, 0.96);
  writeWavStereo('drone_explode.wav', L, R);
}

// 8. 5-SECOND TRAILER HOOK CINEMATIC AUDIO BED & STINGS
function makeLightsSlam() {
  const rng = mulberry32(8100);
  const dur = 1.25;
  const N = Math.floor(SR * dur);
  const raw = noiseBuf(N, rng);
  const clank = bandpass(raw, 400, 3200);
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Heavy industrial circuit breaker KA-CHUNK
    const impact =
      Math.sin(2 * Math.PI * (110 * Math.exp(-t * 18) + 36) * t) * Math.exp(-t * 11) * 1.2 +
      clank[i] * Math.exp(-t * 28) * 1.1 +
      Math.sin(2 * Math.PI * 920 * t) * Math.exp(-t * 34) * 0.45;
    // Ballast fluorescent/HID electrical hum fade-in
    const hum =
      (Math.sin(2 * Math.PI * 120 * t) * 0.25 + Math.sin(2 * Math.PI * 240 * t) * 0.14) *
      (1 - Math.exp(-t * 10)) *
      Math.exp(-t * 1.6);
    mono[i] = softClip(impact + hum, 1.9);
  }
  const [L, R] = addKillhouseReverb(mono, 0.48, 0.68);
  normalizeStereo(L, R, 0.94);
  writeWavStereo('cutscene_lights.wav', L, R);
}

function makeVisorBoot() {
  const dur = 1.1;
  const N = Math.floor(SR * dur);
  const mono = new Float32Array(N);
  const notes = [
    [0.0, 440, 0.16],
    [0.08, 659.25, 0.16],
    [0.16, 880, 0.22],
    [0.27, 1318.5, 0.42],
  ];
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Rising glass-sweep shimmer
    const sweepF = 320 + Math.pow(t, 1.4) * 2400;
    let s = Math.sin(2 * Math.PI * sweepF * t) * Math.exp(-t * 3.8) * 0.22;
    for (const [t0, freq, len] of notes) {
      if (t >= t0) {
        const dt = t - t0;
        s +=
          (Math.sin(2 * Math.PI * freq * dt) * 0.45 + Math.sin(2 * Math.PI * freq * 2 * dt) * 0.14) *
          Math.exp(-dt / len) *
          (1 - Math.exp(-dt * 450));
      }
    }
    mono[i] = softClip(s, 1.3);
  }
  const [L, R] = addKillhouseReverb(mono, 0.32, 0.48);
  normalizeStereo(L, R, 0.86);
  writeWavStereo('cutscene_visor.wav', L, R);
}

function makeTrailerRiserAndDrop() {
  const rng = mulberry32(8300);
  const dur = 5.4;
  const N = Math.floor(SR * dur);
  const raw = noiseBuf(N, rng);
  const whoosh = bandpass(raw, 180, 2600);
  const L = new Float32Array(N);
  const R = new Float32Array(N);

  const dropT = 3.45; // Synchronized to drone crimson laser lock!

  for (let i = 0; i < N; i++) {
    const t = i / SR;
    let sL = 0;
    let sR = 0;

    // 0.0 -> 3.45s: Cinematic tension pulse + dark rising sawtooth brass + sweeping air
    if (t < dropT + 0.05) {
      const p = Math.min(1, t / dropT);
      const env = Math.pow(p, 1.65) * (t > dropT - 0.06 ? Math.max(0, (dropT + 0.05 - t) / 0.11) : 1);
      // Dark sub pulse (Black Ops tension heartbeat)
      const pulse = Math.sin(2 * Math.PI * 46 * t) * (0.4 + 0.6 * Math.pow(Math.sin(Math.PI * t * 1.4), 2)) * 0.45;
      // Rising cinematic tension synth (slight stereo detune for huge width!)
      const fRise = 68 + Math.pow(p, 2.3) * 340;
      const sawL = Math.sin(2 * Math.PI * fRise * t) + 0.45 * Math.sin(2 * Math.PI * fRise * 2.005 * t) + 0.25 * Math.sin(2 * Math.PI * fRise * 3.01 * t);
      const sawR = Math.sin(2 * Math.PI * (fRise * 1.006) * t) + 0.45 * Math.sin(2 * Math.PI * fRise * 1.995 * t) + 0.25 * Math.sin(2 * Math.PI * fRise * 2.99 * t);
      const airSweep = whoosh[i] * Math.pow(p, 2.6) * 0.85;
      sL += pulse + (sawL * 0.34 + airSweep) * env;
      sR += pulse + (sawR * 0.34 + airSweep * 0.92) * env;
    }

    // 3.45s -> 5.4s: MASSIVE TRAILER SUB-DROP & BRAAAM!
    if (t >= dropT) {
      const td = t - dropT;
      const dropFreq = 32 + 64 * Math.exp(-td * 4.5);
      const subBoom = Math.sin(2 * Math.PI * dropFreq * td) * Math.exp(-td * 1.35) * 1.45;
      // Brass-like gritty Black Ops BRAAAM chord (D1 + A1 + D2)
      const braamEnv = (1 - Math.exp(-td * 65)) * Math.exp(-td * 1.25);
      const bL =
        softClip(
          Math.sin(2 * Math.PI * 55 * td) * 0.7 +
            Math.sin(2 * Math.PI * 82.4 * td) * 0.45 +
            Math.sin(2 * Math.PI * 110.4 * td) * 0.4 +
            Math.sin(2 * Math.PI * 221.2 * td) * 0.2,
          2.6
        ) * braamEnv * 0.72;
      const bR =
        softClip(
          Math.sin(2 * Math.PI * 55.3 * td) * 0.7 +
            Math.sin(2 * Math.PI * 82.1 * td) * 0.45 +
            Math.sin(2 * Math.PI * 109.7 * td) * 0.4 +
            Math.sin(2 * Math.PI * 219.8 * td) * 0.2,
          2.6
        ) * braamEnv * 0.72;
      const hitCrack = whoosh[i] * Math.exp(-td * 18) * 1.1;
      sL += softClip(subBoom + bL + hitCrack, 1.8);
      sR += softClip(subBoom + bR + hitCrack, 1.8);
    }

    // Smooth fade out at end
    const fadeOut = t > 4.7 ? Math.max(0, (5.4 - t) / 0.7) : 1;
    L[i] = sL * fadeOut;
    R[i] = sR * fadeOut;
  }

  normalizeStereo(L, R, 0.94);
  writeWavStereo('cutscene_riser.wav', L, R);
}

// 9. FACILITY AMBIENT ROOM TONE (Seamless 8s loop)
function makeAmbientBay() {
  const dur = 8.0;
  const N = Math.floor(SR * dur);
  const rng = mulberry32(9000);
  const raw = noiseBuf(N, rng);
  const hvac = lowpass(raw, 280);
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    // Seamless integer frequencies over 8.0s
    const hum =
      Math.sin(2 * Math.PI * 55 * t) * 0.26 +
      Math.sin(2 * Math.PI * 110 * t) * 0.12 +
      Math.sin(2 * Math.PI * 165 * t) * 0.05;
    const swell = 0.8 + 0.2 * Math.sin(2 * Math.PI * 0.25 * t);
    L[i] = (hvac[i] * 0.65 + hum) * swell;
    R[i] = (hvac[(i + 1200) % N] * 0.65 + hum * 0.96) * swell;
  }
  normalizeStereo(L, R, 0.42);
  writeWavStereo('ambient_bay.wav', L, R);
}

// Generate all assets!
for (let v = 1; v <= 3; v++) makeGunshot(v);
for (let v = 1; v <= 2; v++) makeShellBounce(v);
makeAds(true);
makeAds(false);
makeMagOut();
makeMagIn();
makeBoltRack();
for (let v = 1; v <= 4; v++) makeFootstep(v);
makeHitmarker(false);
makeHitmarker(true);
makeKillConfirm();
makeDroneLoop();
makeDroneLockon();
makeDroneFire();
makeDroneExplode();
makeLightsSlam();
makeVisorBoot();
makeTrailerRiserAndDrop();
makeAmbientBay();
console.log('All studio tactical SFX generated!');
