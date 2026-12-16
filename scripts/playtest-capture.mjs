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

    // Test Pause & TRUE Resume Live Combat (Big Yellow Button) vs Replay Trailer (Small Grey Button)!
    await evalJs(`window.__CALL_OF_NEON__.startCombat()`);
    await sleep(300);
    await evalJs(`window.__CALL_OF_NEON__.teleport(3.2, -2.5, 0.4, 0.0, 0.0)`);
    await evalJs(`window.__CALL_OF_NEON__.fireOnce()`);
    await evalJs(`window.__CALL_OF_NEON__.activateObjective()`);
    await sleep(120);
    const beforePause = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);

    await evalJs(`window.__CALL_OF_NEON__.pauseForTest()`);
    await sleep(180);
    await snap('v8c_pause_menu.png');

    // Click BIG YELLOW BUTTON ("RESUME LIVE COMBAT") and verify ZERO state reset!
    await evalJs(`document.getElementById('btn-deploy').click()`);
    await sleep(220);
    const screenHidden = await evalJs(`document.getElementById('start-screen').classList.contains('hidden')`);
    const afterResume = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);
    console.log('BEFORE PAUSE:', beforePause);
    console.log('AFTER RESUME (must match pos/ammo/missionStage!):', afterResume, 'screenHidden=', screenHidden);

    // Pause again and click SMALL GREY BUTTON ("REPLAY 5S TRAILER") and verify cutscene starts!
    await evalJs(`window.__CALL_OF_NEON__.pauseForTest()`);
    await sleep(120);
    await evalJs(`document.getElementById('btn-skip-intro').click()`);
    await sleep(250);
    const cutsceneT = await evalJs(`window.__CALL_OF_NEON__.getCutsceneTime()`);
    console.log('AFTER REPLAY TRAILER CLICK cutsceneT (> 0):', cutsceneT);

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
