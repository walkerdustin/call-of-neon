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

    // 1. Clean Start Screen (verify "CLEAN TRAILER CAPTURE MODE" button is gone & CTRL crouch shown!)
    await snap('v8_01_clean_start_screen.png');

    const waitForCutsceneTime = async (targetSec) => {
      for (let i = 0; i < 200; i++) {
        const t = await evalJs(`window.__CALL_OF_NEON__.getCutsceneTime()`);
        if (t >= targetSec || t < 0) return t;
        await sleep(25);
      }
      return -1;
    };

    // 2. Verify continuous zero-pause motion across the ENTIRE 5s intro!
    await evalJs(`window.__CALL_OF_NEON__.startWithCutscene()`);
    const samples = [];
    for (const mark of [0.75, 1.50, 1.92, 2.22, 2.48, 2.74, 3.35]) {
      const t = await waitForCutsceneTime(mark);
      const pose = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCameraPose())`);
      samples.push(`t=${Number(t).toFixed(2)}s pose=${pose}`);
      if (mark === 2.22) await snap('v8_02_intro_countdown_peek.png');
      if (mark === 2.48) await snap('v8_03_intro_blast_flinch.png');
    }
    console.log('INTRO MOTION SAMPLES:\n' + samples.join('\n'));

    // Wait for live combat handoff
    for (let i = 0; i < 120; i++) {
      const t = await evalJs(`window.__CALL_OF_NEON__.getCutsceneTime()`);
      if (t < 0) break;
      await sleep(50);
    }
    await sleep(200);

    // 3. LIVE CTRL + W & CTRL + S CROUCH-WALK & SHORTCUT-SUPPRESSION VERIFICATION!
    await evalJs(`window.__CALL_OF_NEON__.teleport(0.4, 6.2, 0.0, 0.02, 0.0)`);
    const beforeCtrl = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);
    const preventCheck = await evalJs(`(() => {
      const eCtrl = new KeyboardEvent('keydown', { code: 'ControlLeft', key: 'Control', ctrlKey: true, cancelable: true });
      const eW = new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', ctrlKey: true, cancelable: true });
      const eS = new KeyboardEvent('keydown', { code: 'KeyS', key: 's', ctrlKey: true, cancelable: true });
      window.dispatchEvent(eCtrl);
      window.dispatchEvent(eW);
      const sBlocked = !window.dispatchEvent(eS);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS', key: 's', ctrlKey: true }));
      return JSON.stringify({ ctrlPrevented: eCtrl.defaultPrevented, ctrlWPrevented: eW.defaultPrevented, ctrlSPrevented: eS.defaultPrevented || sBlocked });
    })()`);
    await sleep(450);
    const afterCtrlW = await evalJs(`JSON.stringify(window.__CALL_OF_NEON__.getCoverState())`);
    await snap('v8_04_ctrl_crouch_walk.png');
    await evalJs(`
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', ctrlKey: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ControlLeft', key: 'Control', ctrlKey: false }));
    `);
    console.log('CTRL SHORTCUT PREVENTION:', preventCheck);
    console.log('BEFORE Ctrl+W:', beforeCtrl);
    console.log('AFTER  Ctrl+W (Y ~ 0.92 & moved forward Z < 6.2!):', afterCtrlW);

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
