import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT_DIR = path.resolve(
  'C:\\Users\\du-wa\\.t3\\userdata\\providers\\antigravity\\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\\antigravity-acp\\brain\\e734e109-7911-49ff-b3a3-4c8fbb763b20\\scratch'
);
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const userDataDir = path.join(OUT_DIR, 'chrome-profile');
  fs.mkdirSync(userDataDir, { recursive: true });

  const chrome = spawn(
    CHROME,
    [
      '--remote-debugging-port=9229',
      `--user-data-dir=${userDataDir}`,
      '--window-size=1600,900',
      '--headless=new',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      'http://localhost:5173/',
    ],
    { stdio: 'ignore' }
  );

  try {
    // Wait for DevTools JSON endpoint
    let wsUrl = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const list = await (await fetch('http://127.0.0.1:9229/json')).json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {
        // retry
      }
    }
    if (!wsUrl) throw new Error('Chrome DevTools failed to start');

    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });

    let seq = 1;
    const pending = new Map();
    const logs = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        logs.push(`[${msg.params.type}] ${text}`);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        logs.push(`[EXCEPTION] ${msg.params.exceptionDetails?.text} ${msg.params.exceptionDetails?.exception?.description || ''}`);
      }
    });

    const send = (method, params = {}) =>
      new Promise((res, rej) => {
        const id = seq++;
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1600,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      return r?.result?.value;
    };

    const snap = async (filename) => {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      const out = path.join(OUT_DIR, filename);
      fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
      console.log('CAPTURED:', filename);
    };

    // Wait until all 4K PBR assets, 12 photoscanned props & GPU shader warmup finish!
    for (let i = 0; i < 160; i++) {
      const ready = await evalJs(`!document.getElementById('start-actions')?.classList.contains('hidden')`);
      if (ready) break;
      await sleep(250);
    }
    await sleep(600);
    await snap('v3_01_start_screen.png');

    // Attach real frame-hitch tracker to verify ZERO 3-second freezes during cutscene & firing!
    await evalJs(`
      window.__HITCH_STATS__ = { maxMs: 0, frames: 0, last: performance.now() };
      function trackFrame(now) {
        const dt = now - window.__HITCH_STATS__.last;
        window.__HITCH_STATS__.last = now;
        window.__HITCH_STATS__.frames++;
        if (window.__HITCH_STATS__.frames > 4 && dt > window.__HITCH_STATS__.maxMs) {
          window.__HITCH_STATS__.maxMs = dt;
        }
        requestAnimationFrame(trackFrame);
      }
      requestAnimationFrame(trackFrame);
    `);

    // Trigger 5-second Trailer Hook Cutscene!
    await evalJs(`window.__CALL_OF_NEON__.startWithCutscene()`);
    await sleep(1450);
    await snap('v3_02_cutscene_visor_boot.png');

    await sleep(900); // ~2.35s: Hero M4 skeletal Draw animation!
    await snap('v3_03_cutscene_draw.png');

    await sleep(1300); // ~3.65s: Hero Talon drone crimson laser sweep!
    await snap('v3_04_cutscene_drone_laser.png');

    await sleep(1950); // ~5.60s: Seamless handoff into live combat!
    await snap('v3_05_gameplay_hipfire.png');

    // Aim Down Sights through EOTech XPS2-1 Holographic Sight!
    await evalJs(`window.__CALL_OF_NEON__.setAds(true)`);
    await sleep(650);
    await snap('v3_06_gameplay_ads.png');

    // Fire rapid 5-round burst in ADS to verify BO4 twin-port muzzle flame, recoil climb & zero stutter!
    for (let b = 0; b < 5; b++) {
      await evalJs(`window.__CALL_OF_NEON__.fireOnce()`);
      if (b === 1) {
        await sleep(10);
        await snap('v3_07_gameplay_firing.png');
      } else {
        await sleep(95);
      }
    }

    // Return to hipfire & capture real skeletal gloved-hand reload animation!
    await evalJs(`window.__CALL_OF_NEON__.setAds(false)`);
    await sleep(380);
    await evalJs(`window.__CALL_OF_NEON__.triggerReload()`);
    await sleep(750);
    await snap('v3_08_reload_anim.png');

    // Wait for 2.34s reload to complete cleanly, then trigger BO4 Weapon Inspect!
    await sleep(2200);
    await evalJs(`window.__CALL_OF_NEON__.triggerInspect()`);
    await sleep(950);
    await snap('v3_09_weapon_inspect.png');

    const perf = await evalJs(`document.getElementById('perf-readout')?.textContent`);
    const hitch = await evalJs(`JSON.stringify(window.__HITCH_STATS__)`);
    console.log('PERF:', perf);
    console.log('HITCH STATS:', hitch);
    console.log('CONSOLE LOGS:', logs.length ? logs.join('\n') : '(clean - zero errors!)');
    ws.close();
  } finally {
    chrome.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
