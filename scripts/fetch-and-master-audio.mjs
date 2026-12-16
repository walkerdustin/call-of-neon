import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FFMPEG = path.join(process.env.USERPROFILE || '', 'scoop', 'shims', 'ffmpeg.exe');
const RAW_DIR = path.resolve('scripts/_raw_sfx');
const OUT_DIR = path.resolve('public/assets/audio');
fs.mkdirSync(RAW_DIR, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

// Curated REAL studio-recorded royalty-free Mixkit SFX (zero 8-bit synth bleeps!)
const SOURCES = {
  gun_sharp: 'https://assets.mixkit.co/active_storage/sfx/1662/1662-preview.mp3',
  gun_echo: 'https://assets.mixkit.co/active_storage/sfx/1700/1700-preview.mp3',
  gun_shatter: 'https://assets.mixkit.co/active_storage/sfx/1693/1693-preview.mp3',
  gun_click: 'https://assets.mixkit.co/active_storage/sfx/1660/1660-preview.mp3',
  gun_rack: 'https://assets.mixkit.co/active_storage/sfx/1666/1666-preview.mp3',
  gear_lock: 'https://assets.mixkit.co/active_storage/sfx/2858/2858-preview.mp3',
  gear_tap: 'https://assets.mixkit.co/active_storage/sfx/2857/2857-preview.mp3',
  metal_drop: 'https://assets.mixkit.co/active_storage/sfx/835/835-preview.mp3',
  metal_door: 'https://assets.mixkit.co/active_storage/sfx/201/201-preview.mp3',
  metal_hard: 'https://assets.mixkit.co/active_storage/sfx/2980/2980-preview.mp3',
  glass_metal: 'https://assets.mixkit.co/active_storage/sfx/2183/2183-preview.mp3',
  footsteps_tunnel: 'https://assets.mixkit.co/active_storage/sfx/543/543-preview.mp3',
  explode_metal: 'https://assets.mixkit.co/active_storage/sfx/1687/1687-preview.mp3',
  explode_elec: 'https://assets.mixkit.co/active_storage/sfx/2599/2599-preview.mp3',
  trailer_riser: 'https://assets.mixkit.co/active_storage/sfx/790/790-preview.mp3',
  trailer_horn: 'https://assets.mixkit.co/active_storage/sfx/3111/3111-preview.mp3',
  trailer_impact: 'https://assets.mixkit.co/active_storage/sfx/788/788-preview.mp3',
  visor_boot: 'https://assets.mixkit.co/active_storage/sfx/3116/3116-preview.mp3',
  scifi_click: 'https://assets.mixkit.co/active_storage/sfx/900/900-preview.mp3',
  scifi_confirm: 'https://assets.mixkit.co/active_storage/sfx/914/914-preview.mp3',
  laser_swoosh: 'https://assets.mixkit.co/active_storage/sfx/1467/1467-preview.mp3',
  laser_shot: 'https://assets.mixkit.co/active_storage/sfx/1681/1681-preview.mp3',
  drone_hum: 'https://assets.mixkit.co/active_storage/sfx/2297/2297-preview.mp3',
  facility_amb: 'https://assets.mixkit.co/active_storage/sfx/2507/2507-preview.mp3',
};

async function downloadAll() {
  await Promise.all(
    Object.entries(SOURCES).map(async ([key, url]) => {
      const dest = path.join(RAW_DIR, `${key}.mp3`);
      if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return;
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${key} (${url})`);
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      console.log(`DL: ${key}.mp3`);
    })
  );
}

function ff(args, label) {
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  console.log(`MASTERED: ${label}`);
}

const raw = (k) => path.join(RAW_DIR, `${k}.mp3`);
const out = (name) => path.join(OUT_DIR, name);

async function main() {
  console.log('Downloading real studio-recorded Mixkit SFX...');
  await downloadAll();

  // 1. PUNCHY MODERN WARFARE / BLACK OPS 4 RIFLE GUNSHOTS (3 layered variations!)
  // Trim leading silence -> layer crisp crack (gun_sharp) + booming indoor tail (gun_echo) + punch EQ + limiter!
  const gunConfigs = [
    { file: 'gunshot_01.wav', rate: 1.04, bass: 5, crack: 4 },
    { file: 'gunshot_02.wav', rate: 0.99, bass: 6, crack: 3 },
    { file: 'gunshot_03.wav', rate: 1.08, bass: 4, crack: 5 },
  ];
  for (const cfg of gunConfigs) {
    ff(
      [
        '-i', raw('gun_sharp'),
        '-i', raw('gun_echo'),
        '-i', raw('gear_tap'),
        '-filter_complex',
        `[0:a]silenceremove=start_periods=1:start_threshold=-38dB,atrim=0:0.42,asetrate=48000*${cfg.rate},aresample=48000,equalizer=f=95:t=q:w=1.1:g=${cfg.bass},equalizer=f=2800:t=q:w=1.4:g=${cfg.crack},volume=1.35[a0];` +
          `[1:a]silenceremove=start_periods=1:start_threshold=-36dB,atrim=0:0.78,asetrate=48000*${(cfg.rate * 0.96).toFixed(2)},aresample=48000,lowpass=f=4800,volume=0.72[a1];` +
          `[2:a]silenceremove=start_periods=1:start_threshold=-40dB,atrim=0:0.09,adelay=16|16,highpass=f=1200,volume=0.55[a2];` +
          `[a0][a1][a2]amix=inputs=3:duration=longest:normalize=0,acompressor=threshold=-10dB:ratio=4:attack=1:release=45,alimiter=limit=0.95,afade=t=out:st=0.55:d=0.22[out]`,
        '-map', '[out]',
        '-ar', '48000',
        '-ac', '2',
        out(cfg.file),
      ],
      cfg.file
    );
  }

  // 2. REAL METALLIC BRASS SHELL CASING BOUNCE ON CONCRETE
  ff(
    [
      '-i', raw('metal_drop'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:0.45,asetrate=48000*1.65,aresample=48000,highpass=f=2400,volume=1.1,afade=t=out:st=0.28:d=0.17',
      '-ar', '48000', '-ac', '2', out('shell_01.wav'),
    ],
    'shell_01.wav'
  );
  ff(
    [
      '-i', raw('metal_drop'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:0.45,asetrate=48000*1.82,aresample=48000,highpass=f=2600,volume=1.05,afade=t=out:st=0.28:d=0.17',
      '-ar', '48000', '-ac', '2', out('shell_02.wav'),
    ],
    'shell_02.wav'
  );

  // 3. REAL MECHANICAL RELOAD & CHARGING HANDLE FOLEY!
  ff(
    [
      '-i', raw('gun_click'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:0.35,equalizer=f=300:t=q:w=1:g=4,volume=1.4',
      '-ar', '48000', '-ac', '2', out('mag_out.wav'),
    ],
    'mag_out.wav'
  );
  ff(
    [
      '-i', raw('gear_lock'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:0.42,equalizer=f=180:t=q:w=1:g=6,volume=1.45',
      '-ar', '48000', '-ac', '2', out('mag_in.wav'),
    ],
    'mag_in.wav'
  );
  ff(
    [
      '-i', raw('gun_rack'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:0.62,asetrate=48000*1.12,aresample=48000,equalizer=f=2200:t=q:w=1.2:g=4,acompressor=threshold=-14dB:ratio=4,volume=1.35,afade=t=out:st=0.45:d=0.16',
      '-ar', '48000', '-ac', '2', out('bolt_rack.wav'),
    ],
    'bolt_rack.wav'
  );

  // 4. REAL TACTICAL ADS HANDLING (Subtle mechanical cheek-weld & polymer rustle — ZERO synth!)
  ff(
    [
      '-i', raw('gear_tap'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:0.18,lowpass=f=1400,volume=0.75,afade=t=in:st=0:d=0.02,afade=t=out:st=0.10:d=0.08',
      '-ar', '48000', '-ac', '2', out('ads_in.wav'),
    ],
    'ads_in.wav'
  );
  ff(
    [
      '-i', raw('gear_tap'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:0.16,asetrate=48000*0.86,aresample=48000,lowpass=f=1100,volume=0.65,afade=t=in:st=0:d=0.02,afade=t=out:st=0.09:d=0.07',
      '-ar', '48000', '-ac', '2', out('ads_out.wav'),
    ],
    'ads_out.wav'
  );

  // 5. REAL CONCRETE TUNNEL FOOTSTEPS (4 distinct individual steps sliced from real recording!)
  const stepOffsets = [0.05, 0.55, 1.05, 1.55];
  for (let i = 0; i < 4; i++) {
    const st = stepOffsets[i];
    ff(
      [
        '-i', raw('footsteps_tunnel'),
        '-filter_complex',
        `atrim=${st}:${(st + 0.34).toFixed(2)},asetpts=PTS-STARTPTS,equalizer=f=120:t=q:w=1.2:g=4,volume=1.35,afade=t=in:st=0:d=0.015,afade=t=out:st=0.22:d=0.12`,
        '-ar', '48000', '-ac', '2', out(`footstep_0${i + 1}.wav`),
      ],
      `footstep_0${i + 1}.wav`
    );
  }

  // 6. ICONIC DRY COD HITMARKER, CRIT MARKER & BO4 KILL CONFIRMATION
  ff(
    [
      '-i', raw('scifi_click'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:0.065,highpass=f=900,volume=1.3,afade=t=out:st=0.035:d=0.03',
      '-ar', '48000', '-ac', '2', out('hitmarker.wav'),
    ],
    'hitmarker.wav'
  );
  ff(
    [
      '-i', raw('glass_metal'),
      '-i', raw('scifi_click'),
      '-filter_complex',
      '[0:a]silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:0.11,highpass=f=1600,volume=0.85,afade=t=out:st=0.05:d=0.06[a0];' +
        '[1:a]silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:0.07,volume=1.2[a1];' +
        '[a0][a1]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[out]',
      '-map', '[out]', '-ar', '48000', '-ac', '2', out('hitmarker_crit.wav'),
    ],
    'hitmarker_crit.wav'
  );
  ff(
    [
      '-i', raw('scifi_confirm'),
      '-i', raw('metal_hard'),
      '-filter_complex',
      '[0:a]silenceremove=start_periods=1:start_threshold=-40dB,atrim=0:0.42,volume=0.9,afade=t=out:st=0.26:d=0.16[a0];' +
        '[1:a]silenceremove=start_periods=1:start_threshold=-40dB,atrim=0:0.25,lowpass=f=450,volume=0.75,afade=t=out:st=0.12:d=0.13[a1];' +
        '[a0][a1]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[out]',
      '-map', '[out]', '-ar', '48000', '-ac', '2', out('kill_confirm.wav'),
    ],
    'kill_confirm.wav'
  );

  // 7. REAL DRONE TURBINE LOOP, LASER LOCK-ON, LASER FIRE & SHATTERING METAL EXPLOSION!
  ff(
    [
      '-i', raw('drone_hum'),
      '-filter_complex',
      'atrim=0.2:2.4,asetpts=PTS-STARTPTS,bandpass=f=220:width_type=h:w=360,volume=1.1,afade=t=in:st=0:d=0.12,afade=t=out:st=2.05:d=0.15',
      '-ar', '48000', '-ac', '2', out('drone_loop.wav'),
    ],
    'drone_loop.wav'
  );
  ff(
    [
      '-i', raw('laser_swoosh'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:0.75,volume=1.1,afade=t=out:st=0.55:d=0.2',
      '-ar', '48000', '-ac', '2', out('drone_lockon.wav'),
    ],
    'drone_lockon.wav'
  );
  ff(
    [
      '-i', raw('laser_shot'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:0.42,equalizer=f=120:t=q:w=1.2:g=5,volume=1.15,afade=t=out:st=0.28:d=0.14',
      '-ar', '48000', '-ac', '2', out('drone_fire.wav'),
    ],
    'drone_fire.wav'
  );
  ff(
    [
      '-i', raw('explode_metal'),
      '-i', raw('explode_elec'),
      '-filter_complex',
      '[0:a]silenceremove=start_periods=1:start_threshold=-40dB,atrim=0:1.65,equalizer=f=70:t=q:w=1.1:g=6,volume=1.25[a0];' +
        '[1:a]silenceremove=start_periods=1:start_threshold=-40dB,atrim=0:1.4,adelay=45|45,volume=0.85[a1];' +
        '[a0][a1]amix=inputs=2:duration=longest:normalize=0,acompressor=threshold=-12dB:ratio=4,alimiter=limit=0.96,afade=t=out:st=1.25:d=0.4[out]',
      '-map', '[out]', '-ar', '48000', '-ac', '2', out('drone_explode.wav'),
    ],
    'drone_explode.wav'
  );

  // 8. HOLLYWOOD 5-SECOND TRAILER HOOK AUDIO (BREAKER SLAM, VISOR BOOT, RISER -> WARFARE HORN BRAAAM DROP!)
  ff(
    [
      '-i', raw('metal_door'),
      '-i', raw('metal_hard'),
      '-filter_complex',
      '[0:a]silenceremove=start_periods=1:start_threshold=-40dB,atrim=0:0.95,volume=1.15[a0];' +
        '[1:a]silenceremove=start_periods=1:start_threshold=-40dB,atrim=0:0.8,volume=0.95[a1];' +
        '[a0][a1]amix=inputs=2:duration=longest:normalize=0,equalizer=f=85:t=q:w=1:g=5,alimiter=limit=0.95,afade=t=out:st=0.65:d=0.3[out]',
      '-map', '[out]', '-ar', '48000', '-ac', '2', out('cutscene_lights.wav'),
    ],
    'cutscene_lights.wav'
  );
  ff(
    [
      '-i', raw('visor_boot'),
      '-filter_complex',
      'silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:1.15,volume=1.0,afade=t=out:st=0.85:d=0.3',
      '-ar', '48000', '-ac', '2', out('cutscene_visor.wav'),
    ],
    'cutscene_visor.wav'
  );
  // Exact 5.5s cinema trailer arc: riser (0.0s -> 3.45s) slamming into Warfare Horn BRAAAM + Big Cinematic Impact at 3.45s!
  ff(
    [
      '-i', raw('trailer_riser'),
      '-i', raw('trailer_horn'),
      '-i', raw('trailer_impact'),
      '-filter_complex',
      '[0:a]silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:3.55,volume=1.1,afade=t=in:st=0:d=0.25,afade=t=out:st=3.35:d=0.2[a0];' +
        '[1:a]silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:2.2,adelay=3420|3420,volume=1.25[a1];' +
        '[2:a]silenceremove=start_periods=1:start_threshold=-42dB,atrim=0:2.1,adelay=3440|3440,equalizer=f=60:t=q:w=1.0:g=6,volume=1.2[a2];' +
        '[a0][a1][a2]amix=inputs=3:duration=longest:normalize=0,acompressor=threshold=-10dB:ratio=4,alimiter=limit=0.96,afade=t=out:st=4.95:d=0.65[out]',
      '-map', '[out]', '-ar', '48000', '-ac', '2', out('cutscene_riser.wav'),
    ],
    'cutscene_riser.wav'
  );

  // 9. REAL ATMOSPHERIC FACILITY ROOM TONE
  ff(
    [
      '-i', raw('facility_amb'),
      '-filter_complex',
      'atrim=0.5:8.5,asetpts=PTS-STARTPTS,lowpass=f=1800,volume=0.72,afade=t=in:st=0:d=0.4,afade=t=out:st=7.5:d=0.5',
      '-ar', '48000', '-ac', '2', out('ambient_bay.wav'),
    ],
    'ambient_bay.wav'
  );

  console.log('ALL REAL STUDIO AUDIO ASSETS MASTERED SUCCESSFULLY!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
