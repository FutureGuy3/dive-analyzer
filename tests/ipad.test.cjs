// iPad での点の指定の自動テスト。node tests/ipad.test.cjs(Playwright と ffmpeg が要る)
// iPad を名乗る画面で、指・手のひら・Pencil の動きを送り、点の付く場所と画像の位置を確かめる。ログインは外して動かす。
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'da-'));
const video = path.join(TMP, 'v.mp4');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
  const file = path.join(ROOT, p);
  const type = TYPES[p.split('.').pop()] || 'text/plain';
  if (p.startsWith('auth/')) return res.writeHead(200, { 'content-type': type }).end(p.endsWith('gate.js') ? 'export function startGate(){}' : '');
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  let body = fs.readFileSync(file);
  if (p === 'index.html') body = body.toString().replace('<body style="display:none">', '<body>');
  return res.writeHead(200, { 'content-type': type }).end(body);
});
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36';

async function open(browser, userAgent, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, userAgent });
  const page = await context.newPage();
  page.on('pageerror', (e) => { throw e; });
  page.on('dialog', (d) => d.accept());
  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForTimeout(1200);
  const js = (code) => page.evaluate((c) => (0, eval)(c), code);
  const wait = (ms) => page.waitForTimeout(ms);
  const cdp = await context.newCDPSession(page);
  // 指: [x, y, id, 半径]。今触れているものをすべて渡す
  const touch = async (type, points) => { await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id = 0, r = 10]) => ({ x, y, id, radiusX: r, radiusY: r })) }); await wait(40); };
  const pen = async (type, x, y) => { await cdp.send('Input.dispatchMouseEvent', { type: `mouse${type}`, x, y, button: 'left', buttons: type === 'Released' ? 0 : 1, clickCount: 1, pointerType: 'pen' }); await wait(40); };
  const box = () => js('(()=>{const b=overlayCanvas.getBoundingClientRect();return {x:b.left,y:b.top,w:b.width,h:b.height}})()');
  const point = (code) => js(`(()=>{const m=${code};if(!m)return null;const b=overlayCanvas.getBoundingClientRect();return [b.left+m.x*b.width/state.canvasW,b.top+m.y*b.height/state.canvasH]})()`);
  await js("setAnalysisMode('simple')"); await page.setInputFiles('#fileInput', video);
  await page.waitForFunction(() => (0, eval)('screens[screenIdx]') === 'calib'); await wait(500);
  await js('setCalibEdgeFromCanvasX(state.canvasW*0.3); state.departureFrame=50; state.edgePt=edgeCanvasFromRaw()');
  const reset = async () => { await js("state.markerPt=null;state.markStage=1;resetZoomState();showScreen('markpoints')"); await wait(350); };
  const shot = async (name) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` }); };
  return { page, js, wait, touch, pen, box, point, reset, shot };
}
const near = (a, b, what, tol = 1.5) => assert(a && Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol, `${what}: ${JSON.stringify(a)} は ${JSON.stringify(b)} から離れすぎ`);

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  try {
    await Promise.all([[1180, 820], [820, 1180]].map(async ([W, H]) => {
      const t = await open(browser, IPAD, W, H); const { js, touch, pen, box, point, reset, shot, wait } = t; const n = `${W}x${H}`;
      const loupe = () => js("getComputedStyle(document.getElementById('loupe')||document.head).display");
      await shot(`calib-${W}`);
      assert(await js("[...document.querySelectorAll('#calibNextRow button')].every(x=>x.getBoundingClientRect().bottom<=document.getElementById('ctrlBar').getBoundingClientRect().top)"), '「次へ」が隠れている');
      // 台先端
      let b = await box(); await touch('touchStart', [[b.x + b.w * 0.4, b.y + b.h / 2]]); await touch('touchMove', [[b.x + b.w * 0.25, b.y + b.h / 2]]); await touch('touchEnd', []);
      near([(await js('edgeCanvasFromRaw().x')) / await js('state.canvasW'), 0], [0.25, 0], `${n} 台先端`, 0.005);

      await reset(); b = await box(); const tip = [b.x + b.w * 0.5, b.y + b.h * 0.45]; const palm = [b.x + b.w * 0.75, b.y + b.h * 0.8];
      // 触れて、ずらして、離した所に付く。画像は動かない
      await touch('touchStart', [[tip[0] - 60, tip[1] - 30]]); await touch('touchMove', [tip]); await wait(80); assert.equal(await loupe(), 'block'); assert.equal(await point('state.markerPt'), null); await shot(`place-${W}`);
      await touch('touchEnd', []); await wait(200); near(await point('state.markerPt'), tip, `${n} 指`); assert.deepEqual(await box(), b, '画像が動いた'); assert.equal(await loupe(), 'none'); await shot(`placed-${W}`);
      // なぞると1/4だけ動く
      await touch('touchStart', [palm]); await touch('touchMove', [[palm[0] - 80, palm[1] - 40]]); await wait(60); await shot(`drag-${W}`); await touch('touchEnd', []); near(await point('state.markerPt'), [tip[0] - 20, tip[1] - 10], `${n} なぞる`);
      const small = await js("[...document.querySelectorAll('#backBtn,#ctrlBar button')].map(x=>[x.textContent,x.getBoundingClientRect()]).filter(([,r])=>r.width<44||r.height<44||r.right>innerWidth||r.bottom>innerHeight).map(([x])=>x)"); assert.deepEqual(small, []);
      // 広い接触(手のひら)は無視。手のひらが先でも、後から触れたペン先に付く
      await reset(); await touch('touchStart', [[...palm, 1, 60]]); await touch('touchStart', [[...palm, 1, 60], [...tip, 2]]); await touch('touchEnd', [[...palm, 1, 60]]); await touch('touchEnd', []); near(await point('state.markerPt'), tip, `${n} 広い手のひら`);
      await reset(); await touch('touchStart', [[...palm, 1]]); await wait(350); await touch('touchStart', [[...palm, 1], [...tip, 2]]); await touch('touchEnd', [[...palm, 1]]); await touch('touchEnd', []); near(await point('state.markerPt'), tip, `${n} 手のひらが先`);
      // 2本指は拡大だけ。点は付かない
      await reset(); await touch('touchStart', [[...tip, 1], [tip[0] + 80, tip[1], 2]]); await touch('touchMove', [[tip[0] - 40, tip[1], 1], [tip[0] + 120, tip[1], 2]]); await touch('touchEnd', []); await wait(100);
      assert.equal(await point('state.markerPt'), null); assert(await js('zoomState.scale') > 1.5);
      // 太い親指、ずれて触れた指、ゆっくり置いた指でも拡大でき、点は付かない。Pencil を使った後も同じ
      const pinch = async (what, r, slide, gap) => {
        await js("resetZoomState();state.markerPt=null"); const a = [tip[0] + slide, tip[1], 1, r];
        await touch('touchStart', [[...tip, 1, r]]); if (slide) await touch('touchMove', [a]); await wait(gap);
        await touch('touchStart', [a, [tip[0] + 90, tip[1], 2, r]]); for (const d of [15, 40, 70]) await touch('touchMove', [a, [tip[0] + 90 + d, tip[1], 2, r]]);
        await touch('touchEnd', [a]); await touch('touchEnd', []); await wait(60);
        assert(await js('zoomState.scale') > 1.3, `${n} ${what}: 拡大できない`); assert.equal(await point('state.markerPt'), null, `${n} ${what}: 点が付いた`);
      };
      const pinches = async (who) => { for (const [what, ...v] of [['ふつうの指', 10, 0, 0], ['太い指', 50, 0, 0], ['ずれて触れた指', 10, 8, 0], ['ゆっくり置いた指', 10, 0, 400]]) { try { await pinch(`${who} ${what}`, ...v); } catch (e) { if (!process.env.ALL) throw e; console.log('NG  ', e.message); } } };
      await pinches('指だけ'); await reset(); await pen('Pressed', ...tip); await pen('Released', ...tip); await reset(); await pinches('Pencilの後');
      // Pencil を当てている間は、手のひらが動いても拡大しない。直前の手のひらによる拡大は元に戻す
      await reset(); await touch('touchStart', [[...palm, 1], [palm[0] + 60, palm[1], 2]]); await touch('touchMove', [[...palm, 1], [palm[0] + 100, palm[1], 2]]); assert(await js('zoomState.scale') > 1.1);
      await pen('Pressed', ...tip); await touch('touchMove', [[...palm, 1], [palm[0] + 140, palm[1], 2]]); assert.equal(await js('zoomState.scale'), 1, '手のひらで拡大した'); await pen('Released', ...tip); await touch('touchEnd', []); near(await point('state.markerPt'), tip, `${n} 手のひらが動いた`);
      await js('penUsedAt=-Infinity'); await reset(); await touch('touchStart', [[...tip, 1], [tip[0] + 80, tip[1], 2]]); await touch('touchMove', [[tip[0] - 40, tip[1], 1], [tip[0] + 120, tip[1], 2]]); await touch('touchEnd', []); await wait(100);
      // 拡大したままでも、触れた所に付く
      await touch('touchStart', [tip]); await touch('touchEnd', []); near(await point('state.markerPt'), tip, `${n} 拡大中`);
      // Pencil: 手のひらが先でも後でも、ペン先に付く。その後は指では付かず、解除すれば付く
      await reset(); await touch('touchStart', [[...palm, 1]]); await wait(50); await pen('Pressed', tip[0] - 30, tip[1]); await pen('Moved', ...tip); await touch('touchEnd', []); assert.equal(await loupe(), 'block'); await pen('Released', ...tip); near(await point('state.markerPt'), tip, `${n} Pencil`);
      await reset(); await pen('Pressed', ...tip); await touch('touchStart', [[...palm, 1]]); await pen('Moved', tip[0] + 10, tip[1]); await pen('Released', tip[0] + 10, tip[1]); await touch('touchEnd', []); near(await point('state.markerPt'), [tip[0] + 10, tip[1]], `${n} Pencilの後に手のひら`);
      await reset(); await wait(1500); await touch('touchStart', [palm]); await touch('touchEnd', []); assert.equal(await point('state.markerPt'), null, 'Pencil の後に指で付いた');
      await t.page.getByRole('button', { name: '指でも指定する' }).click(); await touch('touchStart', [tip]); await touch('touchEnd', []); near(await point('state.markerPt'), tip, `${n} 解除後の指`);
      // 確定から次の画面、結果まで
      await t.page.locator('#ctrlBar').getByRole('button', { name: '確定', exact: true }).click(); await wait(400); await js('scrubToFrame(180)'); await wait(500); await t.page.getByRole('button', { name: '指先着水', exact: true }).click(); await wait(400);
      b = await box(); const f = [b.x + b.w * 0.7, b.y + b.h * 0.6]; await touch('touchStart', [f]); await touch('touchEnd', []); await wait(200); near(await point('state.fingerHipPt'), f, `${n} 指先着水`); assert.deepEqual(await box(), b, '画像が動いた');
      await t.page.locator('#ctrlBar').getByRole('button', { name: '確定', exact: true }).click(); await wait(800); assert.equal(await js('screens[screenIdx]'), 'result'); await shot(`result-${W}`);
      // 点の多い画面でも、指定の前後で画像が動かず、ボタンが画面に収まる
      await js("state.departureFrame=150;state.blockSetFrame=20;state.blockSetStage=8;['Hip','Trochanter','FrontKnee','FrontAnkle','BackKnee','BackAnkle','BackToe'].forEach((k,i)=>{state['blockSet'+k+'Pt']={x:100+i*30,y:100+i*20}});state.blockSetPlateEdgePt=null;showScreen('blockset')"); await wait(500);
      b = await box(); await touch('touchStart', [[b.x + 90, b.y + 200]]); await touch('touchEnd', []); await wait(200); near(await point('state.blockSetPlateEdgePt'), [b.x + 90, b.y + 200], `${n} 始動前`); assert.deepEqual(await box(), b, '画像が動いた(始動前)'); await shot(`block-${W}`);
      console.log(`ok   iPad ${n}`);
    }));
    // Android: 指定は従来どおり(触れたら決まり、拡大鏡は出ない)。画像は動かない
    const t = await open(browser, ANDROID, 412, 915); await t.reset(); const b = await t.box(); const p = [b.x + b.w / 2, b.y + b.h / 2];
    await t.touch('touchStart', [p]); await t.wait(250); near(await t.point('state.markerPt'), p, 'Android'); await t.touch('touchEnd', []); assert.deepEqual(await t.box(), b, '画像が動いた');
    assert.equal(await t.js("document.documentElement.className + (document.getElementById('loupe')?'loupe':'')"), ''); await t.shot('android'); console.log('ok   Android は従来の指定のまま');
  } finally { await browser.close(); server.close(); fs.rmSync(TMP, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
