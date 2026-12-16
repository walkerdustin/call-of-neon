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

    // Wait for asset pre-load + GPU shader warmup
    for (let i = 0; i < 160; i++) {
      const ready = await evalJs(`!document.getElementById('start-actions')?.classList.contains('hidden')`);
      if (ready) break;
      await sleep(250);
    }
    await sleep(450);

    // Jump into live combat for exhaustive 10-angle visual + functional audit!
    await evalJs(`window.__CALL_OF_NEON__.startCombat()`);
    await sleep(600);

    // 1. M4A1 Hipfire + Non-Square Matte Concrete Arena + EOTech Flush Mount Check
    await evalJs(`window.__CALL_OF_NEON__.teleport(0.0, 9.6, 0.0, 0.02)`);
    await sleep(250);
    await snap('v4_01_m4_hipfire.png');

    // 2. M4A1 MID-FIRE IN HIPFIRE -> PROVE GLOVED HAND DOES NOT DISAPPEAR ON FIRE!!
    await evalJs(`window.__CALL_OF_NEON__.fireOnce()`);
    await sleep(16);
    await snap('v4_02_m4_hipfire_firing.png');
    await sleep(140);
    await evalJs(`window.__CALL_OF_NEON__.fireOnce()`);
    await sleep(120);

    // 3. M4A1 ADS through Flush-Mounted EOTech XPS2-1
    await evalJs(`window.__CALL_OF_NEON__.setAds(true)`);
    await sleep(520);
    await snap('v4_03_m4_ads.png');

    // 4. M4A1 MID-RELOAD -> PROVE BOTH GLOVED HANDS STAY VISIBLE DURING RELOAD!!
    await evalJs(`window.__CALL_OF_NEON__.setAds(false)`);
    await sleep(260);
    await evalJs(`window.__CALL_OF_NEON__.triggerReload()`);
    await sleep(780);
    await snap('v4_04_m4_reload_mid.png');

    // 5. Switch to STRIFE-9 Tactical Pistol Sidearm (Hipfire)
    await evalJs(`window.__CALL_OF_NEON__.switchWeapon('pistol')`);
    await sleep(320);
    await snap('v4_05_pistol_hipfire.png');

    // 6. STRIFE-9 Pistol IRON SIGHTS ADS (3-dot glowing green tritium alignment check!)
    await evalJs(`window.__CALL_OF_NEON__.setAds(true)`);
    await sleep(480);
    await snap('v4_06_pistol_ads_ironsights.png');

    // 7. STRIFE-9 Pistol Mid-Shot (slide blowback + 9mm flash + hand locked!)
    await evalJs(`window.__CALL_OF_NEON__.fireOnce()`);
    await sleep(14);
    await snap('v4_07_pistol_firing.png');
    await evalJs(`window.__CALL_OF_NEON__.setAds(false)`);
    await sleep(240);

    // 8. Crouch Behind Concrete Barrier Cover -> Verify Low Eye Height & REAL Drone LOS Break!
    await evalJs(`window.__CALL_OF_NEON__.switchWeapon('rifle')`);
    await evalJs(`window.__CALL_OF_NEON__.teleport(0.4, 5.45, 0.0, 0.04)`);
    await evalJs(`window.__CALL_OF_NEON__.setCrouch(true)`);
    await sleep(550);
    const coverState = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);
    console.log('COVER STATE (behind barrier crouched):', coverState);
    await snap('v4_08_crouch_cover_los.png');
    await evalJs(`window.__CALL_OF_NEON__.setCrouch(false)`);

    // 9. West Covered Ammo Resupply Alcove -> Verify ZERO floating ammo boxes/crates & [E] Restock Prompt!
    await evalJs(`window.__CALL_OF_NEON__.teleport(-8.9, 4.4, 1.38, -0.14)`);
    await sleep(350);
    await snap('v4_09_ammo_resupply_bay.png');
    await evalJs(`window.__CALL_OF_NEON__.restockAmmo()`);
    const postRestock = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);
    console.log('POST-RESTOCK STATE:', postRestock);

    // 10. Wide Interior Audit (East Catwalk, Pillars, Center Ballistic Shield, Stacked Crates & Ammo Boxes!)
    await evalJs(`window.__CALL_OF_NEON__.teleport(-2.4, 1.2, -0.78, -0.05)`);
    await sleep(350);
    await snap('v4_10_east_catwalk_and_crates.png');

    const perf = await evalJs(`document.getElementById('perf-readout')?.textContent`);
    console.log('PERF:', perf);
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
