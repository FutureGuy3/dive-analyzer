// 動画のドラッグ＆ドロップの自動テスト。node tests/drop.test.cjs(Playwright と ffmpeg が要る)
// ブラウザの入力の仕組み(CDP)で、実際のファイルを画面に落とす。ログインは外して動かす。
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'da-'));
const make = (name) => { const f = path.join(TMP, name); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f]); return f; };
const A = make('a.mp4'), B = make('b.mov'), BAD = path.join(TMP, 'memo.txt'), HTML = path.join(TMP, 'DAs_x.html');
fs.writeFileSync(BAD, 'memo');

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', ico: 'image/x-icon' };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
  const file = path.join(ROOT, p);
  if (p.startsWith('auth/')) return res.writeHead(200, { 'content-type': TYPES[p.split('.').pop()] }).end(p.endsWith('gate.js') ? 'export function startGate(){}' : '');
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  let body = fs.readFileSync(file);
  if (p === 'index.html') body = body.toString().replace('<body style="display:none">', '<body>');
  return res.writeHead(200, { 'content-type': TYPES[p.split('.').pop()] || 'text/plain' }).end(body);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch(), url = `http://localhost:${server.address().port}/`;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await context.newPage(), dialogs = [];
    page.on('pageerror', (e) => { throw e; }); page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
    const js = (code) => page.evaluate((c) => (0, eval)(c), code), cdp = await context.newCDPSession(page);
    const screen = (n) => page.waitForFunction((s) => (0, eval)('screens[screenIdx]') === s && !(0, eval)('state.video.seeking'), n);
    const shown = () => page.locator('#dropOverlay').isVisible();
    const drag = (type, files) => cdp.send('Input.dispatchDragEvent', { type, x: 640, y: 450, data: { items: [], files, dragOperationsMask: 1 } });
    const drop = async (...files) => { await drag('dragEnter', files); await drag('dragOver', files); const seen = await shown(); await drag('drop', files); await page.waitForTimeout(300); assert(!await shown()); return seen; };
    await page.goto(url); await page.waitForTimeout(800); assert(await page.locator('#dropHint').isVisible());

    // ログイン前は受け付けない
    await js("document.body.style.display='none'"); await drop(A); assert.equal(await js('state.videoFileName'), null); await js("document.body.style.display=''");
    // 重ねている間だけ枠が出る。やめると消える
    await drag('dragEnter', [A]); await drag('dragOver', [A]); assert(await shown()); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/drop.png` });
    await page.waitForTimeout(900); assert(!await shown()); await drag('dragCancel', [A]);
    // 複数・動画でないもの
    await drop(A, B); assert.match(dialogs.pop(), /1つずつ/); assert.equal(await js('state.videoFileName'), null);
    await drop(BAD); await page.locator('#uploadError.show').waitFor(); assert.equal(await js('screens[screenIdx]'), 'upload');
    // 動画。画面の設定がそのまま使われる
    await js("document.getElementById('fpsInput').value='240'"); assert(await drop(A)); await screen('calib');
    assert.deepEqual(await js('[state.videoFileName,state.fps,state.frameCount]'), ['a.mp4', 240, 60]); assert(!await page.locator('#uploadError.show').count());
    // 分析中は受け付けず、ページも移動しない
    assert.equal(await drop(B), false); assert.equal(await js('state.videoFileName'), 'a.mp4'); assert.equal(await js('screens[screenIdx]'), 'calib'); assert.equal(page.url(), url);
    // 次の動画も、同じ動画も落とせる
    await js('resetStateForNewVideo()'); await screen('upload'); await drop(B); await screen('calib'); assert.equal(await js('state.videoFileName'), 'b.mov');
    await js('resetStateForNewVideo()'); await screen('upload'); await drop(B); await screen('calib');
    // 斜めで四角形の寸法が無いときは、ボタンと同じく止まる
    await js("resetStateForNewVideo(); setAnalysisMode('simple'); setCameraMode('oblique')"); await page.fill('#quadLInput', ''); await drop(A); assert.match(dialogs.pop(), /距離と幅/); assert.equal(await js('screens[screenIdx]'), 'upload');

    // html を落とし、続けて動画を落とす
    await js("setCameraMode('side'); setAnalysisMode('simple')");
    const state = { simpleMode: true, fps: 480, playbackFps: 30, direction: 'left', duration: await js('state.duration') || 2, videoFileName: 'a.mp4', vw: 640, vh: 360, canvasW: 640, canvasH: 360, transform: { angle: 0, dx: 0, dy: 0 }, departureFrame: 5, fingerFrame: 50, markStage: 3, fingerStage: 4, markerPt: { x: 200, y: 120 }, edgePt: { x: 150, y: 180 }, fingerHipPt: { x: 260, y: 160 } };
    fs.writeFileSync(HTML, `<!DOCTYPE html><script type="application/json" id="da-export-data">${JSON.stringify({ analysisMode: 'simple', state, blockHeightInputValue: 0.75, lineDistInputValue: 1, playbackFpsInputValue: 30 })}</script>`);
    await js("setHtmlCoordMode('saved')"); await drop(HTML); await page.waitForFunction(() => (0, eval)('importingForResultResume')); assert.match(await page.locator('#importedVideoName').textContent(), /a\.mp4/);
    await drop(A); await screen('result'); assert(await js('state.lastResult.Vh > 0')); assert.equal(await js('state.departureFrame'), 5);
    console.log('ok   ドラッグ＆ドロップ(動画、html、受け付けない場合)');
  } finally { await browser.close(); server.close(); fs.rmSync(TMP, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
