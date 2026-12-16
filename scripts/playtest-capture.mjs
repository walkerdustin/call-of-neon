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

    for (let i = 0; i < 160; i++) {
      const ready = await evalJs(`!document.getElementById('start-actions')?.classList.contains('hidden')`);
      if (ready) break;
      await sleep(250);
    }
    await sleep(400);

    // 1. Trigger explosive 5-second Trailer Hook Cutscene & capture right on the 3-drone near-miss barrier explosion (t ~ 3.48s)!
    await evalJs(`window.__CALL_OF_NEON__.startWithCutscene()`);
    await sleep(3480);
    await snap('v5_01_cutscene_swarm_explosion.png');

    // 2. Wait for zero-cut transition into live 6-drone combat!
    await sleep(1900);
    const liveState = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);
    console.log('LIVE 6-DRONE STATE:', liveState);
    await snap('v5_02_live_6_drones_objective.png');

    // 3. Fire 2 rounds & trigger M4 Reload -> VERIFY FIXED RIGHT HAND (zero clipping through receiver!)
    await evalJs(`window.__CALL_OF_NEON__.fireOnce()`);
    await sleep(120);
    await evalJs(`window.__CALL_OF_NEON__.triggerReload()`);
    await sleep(680);
    await snap('v5_03_m4_reload_fixed_hands.png');

    // 4. Switch to new sculpted AAA STRIFE-9 Pistol Sidearm (Hipfire)
    await evalJs(`window.__CALL_OF_NEON__.switchWeapon('pistol')`);
    await sleep(280);
    await snap('v5_04_pistol_v5_hipfire.png');

    // 5. STRIFE-9 Iron Sights ADS + crisp rapid 3-shot fire test
    await evalJs(`window.__CALL_OF_NEON__.setAds(true)`);
    await sleep(460);
    await snap('v5_05_pistol_v5_ads.png');
    await evalJs(`window.__CALL_OF_NEON__.fireOnce()`);
    await sleep(130);
    await evalJs(`window.__CALL_OF_NEON__.fireOnce()`);
    await sleep(130);
    const pistolState = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);
    console.log('PISTOL POST-SPAM STATE:', pistolState);
    await evalJs(`window.__CALL_OF_NEON__.setAds(false)`);
    await evalJs(`window.__CALL_OF_NEON__.switchWeapon('rifle')`);

    // 6. Inspect new South-East Climbable Steel Stairs leading onto the Catwalk!
    await evalJs(`window.__CALL_OF_NEON__.teleport(4.6, 8.6, -0.78, 0.06, 0.0)`);
    await sleep(280);
    await snap('v5_06_east_stairs_view.png');

    // 7. Stand UP ON THE EAST CATWALK (Y = 3.25m) overlooking the whole multi-level arena + Catwalk Relay Terminal!
    await evalJs(`window.__CALL_OF_NEON__.activateObjective()`); // Advance to Stage 1 so Catwalk Relay glows ACTIVE!
    await evalJs(`window.__CALL_OF_NEON__.teleport(8.35, 1.2, 0.72, -0.22, 3.25)`);
    await sleep(280);
    await snap('v5_07_on_top_catwalk_relay.png');

    // 8. Stand at North Security Override Terminal looking back across the dense finished Breach Bay!
    await evalJs(`window.__CALL_OF_NEON__.teleport(0.0, -10.8, 3.14, 0.0, 0.0)`);
    await sleep(280);
    await snap('v5_08_north_override_view.png');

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
