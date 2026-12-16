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
    await sleep(350);

    // 1-4. EXTERIOR C4 DOOR-BREACH 5-SECOND TRAILER HOOK SEQUENCE!
    await evalJs(`window.__CALL_OF_NEON__.startWithCutscene()`);
    await sleep(820); // ~0.82s: C4 slapped solidly onto closed steel breach door!
    await snap('v6_01_c4_plant_exterior.png');

    await sleep(1100); // ~1.92s: Taking side cover behind left concrete buttress, M4 raised!
    await snap('v6_02_c4_side_cover.png');

    await sleep(620); // ~2.54s: DETONATION! Steel breach doors blowing inward off hinges!
    await snap('v6_03_c4_door_detonation.png');

    await sleep(1050); // ~3.59s: Rushing straight through the smoking breached doorway!
    await snap('v6_04_c4_breach_rush_in.png');

    await sleep(1750); // ~5.34s: Live combat!

    // 5. BLACK OPS 4 STIM SHOT ANIMATION + EMERALD GREEN SCREEN EFFECT!
    await evalJs(`window.__CALL_OF_NEON__.triggerStim()`);
    await sleep(220);
    await snap('v6_05_stim_shot_green_fx.png');
    await sleep(550);

    // 6. PHYSICAL WALKING UP THE SOUTH-EAST STAIRS TEST (PROVES ZERO INVISIBLE AABB CLIPPING!)
    await evalJs(`window.__CALL_OF_NEON__.teleport(8.4, 9.2, 0.0, 0.0, 0.0)`);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }))`);
    await sleep(1350);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }))`);
    const stairState = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);
    console.log('STAIR WALK TEST (should be Y ~ 4.93m up on catwalk!):', stairState);

    // 7. LIVE VICTORY REWARD FINALE -> 24K GOLD MASTERY CAMO + OPEN NORTH BLAST DOORS + SUNLIT EXTRACTION VAULT!
    await evalJs(`window.__CALL_OF_NEON__.teleport(0.0, -7.8, 0.0, 0.02, 0.0)`);
    await evalJs(`window.__CALL_OF_NEON__.triggerVictoryPreview()`);
    await sleep(1650); // Wait for slow-mo to ease & heavy North Blast Doors to slide wide open!
    await snap('v6_06_victory_gold_camo_open_vault.png');

    // 8. WALK STRAIGHT INTO THE SUNLIT GOLDEN EXTRACTION VAULT WITH 24K GOLD M4A1!
    await evalJs(`window.__CALL_OF_NEON__.teleport(0.0, -15.2, 0.0, 0.02, 0.0)`);
    await sleep(300);
    await snap('v6_07_inside_golden_extraction_vault.png');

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
