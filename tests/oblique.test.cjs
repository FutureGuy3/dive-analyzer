// 斜めからの撮影(簡易分析)の自動テスト。node tests/oblique.test.cjs(Playwright と ffmpeg が要る)
// 斜め約30°のカメラで、放物線で飛ぶ点を写した動画を作り、画面を実際に操作して答えと比べる。ログインは外して動かす。
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'da-'));
const G = 9.8, DEP = 60, FIN = DEP + 130, L = 4, W = 2.5, LANE = 1.25;
const TRUE = { Vh: 4.5, v0: 0.4, h0: 1.25, off: 0.55 }, EDGE_X = 0.03;
const T = (-TRUE.v0 + Math.sqrt(TRUE.v0 ** 2 + 2 * G * TRUE.h0)) / G;
// カメラ: 壁から C[0]、手前の辺から C[1](負=プールサイド側)、高さ C[2]
const C = [L / 2 + 7 * Math.tan(Math.PI / 6), LANE - 7, 2.2], AIM = [1.8, LANE, 0.5], F = 1050;
const unit = (a) => a.map((v) => v / Math.hypot(...a));
const z = unit(AIM.map((v, i) => v - C[i])), x = unit([z[1], -z[0], 0]), y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
const cam = (...P) => { const q = [x, y, z].map((r) => r.reduce((s, v, i) => s + v * (P[i] - C[i]), 0)); return [640 + F * q[0] / q[2], 360 + F * q[1] / q[2]]; };
const swim = (frame) => { const t = (frame - DEP) / 480; return [EDGE_X + TRUE.off + TRUE.Vh * t, LANE, TRUE.h0 - TRUE.v0 * t - G * t * t / 2]; };
const at = (frame) => cam(...swim(frame));
const QUAD = [cam(0, W, 0), cam(0, 0, 0), cam(L, W, 0), cam(L, 0, 0)], EDGE = cam(EDGE_X, LANE, 0.75);

const video = path.join(TMP, 'slant.mp4');
{ // 点の位置を、時刻の式にして動画に入れる
  const t = `((n-${DEP})/480)`, P = [`(${EDGE_X + TRUE.off}+${TRUE.Vh}*${t}-(${C[0]}))`, `(${LANE - C[1]})`, `(${TRUE.h0}-${TRUE.v0}*${t}-4.9*${t}*${t}-(${C[2]}))`];
  const q = (r) => `(${r.map((v, i) => `(${v})*${P[i]}`).join('+')})`;
  const marks = [...QUAD, EDGE].map(([a, b], i) => `drawbox=x=${Math.round(a) - 4}:y=${Math.round(b) - 4}:w=8:h=8:color=${i === 4 ? 'lime' : 'yellow'}:t=fill`).join(',');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=0x205070:s=1280x720:r=30:d=9', '-f', 'lavfi', '-i', 'color=red:s=16x16:r=30:d=9', '-filter_complex',
    `[0]${marks}[a];[a][1]overlay=eval=frame:x='640+${F}*${q(x)}/${q(z)}-8':y='360+${F}*${q(y)}/${q(z)}-8'`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
}
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html', file = path.join(ROOT, p), type = TYPES[p.split('.').pop()] || 'text/plain';
  if (p.startsWith('auth/')) return res.writeHead(200, { 'content-type': type }).end(p.endsWith('gate.js') ? 'export function startGate(){}' : '');
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  let body = fs.readFileSync(file);
  if (p === 'index.html') body = body.toString().replace('<body style="display:none">', '<body>');
  return res.writeHead(200, { 'content-type': type }).end(body);
});
const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what}: ${a} は ${b} から離れすぎ`);
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

async function run(browser, ipad) {
  const name = ipad ? 'iPad' : 'PC', dialogs = [];
  const page = await (await browser.newContext({ viewport: ipad ? { width: 820, height: 1180 } : { width: 1280, height: 900 }, acceptDownloads: true, ...(ipad ? { hasTouch: true, isMobile: true, userAgent: IPAD } : {}) })).newPage();
  page.on('pageerror', (e) => { throw e; }); page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const js = (code) => page.evaluate((c) => (0, eval)(c), code);
  const screen = (n) => page.waitForFunction((s) => (0, eval)('screens[screenIdx]') === s && !(0, eval)('state.video.seeking'), n);
  const button = (n) => page.getByRole('button', { name: n, exact: true });
  const go = async (frame) => { await js(`scrubToFrame(${frame})`); await page.waitForFunction((f) => (0, eval)('state.currentFrame') === f && !(0, eval)('state.video.seeking'), frame); await page.waitForTimeout(100); };
  const tap = async ([a, b]) => { const r = await page.locator('#overlayCanvas').boundingBox(), p = [r.x + a * r.width / 1280, r.y + b * r.height / 720]; await (ipad ? page.touchscreen.tap(...p) : page.mouse.click(...p)); await page.waitForTimeout(250); };
  const at2 = async ([a, b]) => { const r = await page.locator('#overlayCanvas').boundingBox(); return [r.x + a * r.width / 1280, r.y + b * r.height / 720]; };
  const cdp = await page.context().newCDPSession(page);
  const touch = async (type, ...pts) => { await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id, radiusX: 10, radiusY: 10 })) }); await page.waitForTimeout(60); };
  // つかんで動かす。grab は点の中心からずらしてつかむ量(画面上)
  const drag = async (from, to, grab = 0) => {
    const [a, b] = [await at2(from), await at2(to)].map(([x, y]) => [x + grab, y + grab]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (ipad) { await touch('touchStart', a); await touch('touchMove', mid); await touch('touchMove', b); assert.equal(await js("getComputedStyle(document.getElementById('loupe')).display"), 'block'); await touch('touchEnd'); assert.equal(await js("document.getElementById('loupe').style.display"), 'none'); }
    else { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...mid); await page.mouse.move(...b); await page.mouse.up(); }
    await page.waitForTimeout(100);
  };
  const isAt = async (i, [a, b], what) => { const q = await js(`quadPoint(${i})`); near(Math.hypot(q.x - a, q.y - b), 0, 2, `${name} ${what}`); };
  const shot = async (n) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/oblique-${name}-${n}.png` }); };
  const exportHtml = async () => { const [d] = await Promise.all([page.waitForEvent('download'), button('エクスポート').click()]); const file = path.join(TMP, `${name}-${d.suggestedFilename()}`); await d.saveAs(file); return file; };
  const payload = (file) => JSON.parse(fs.readFileSync(file, 'utf8').match(/id="da-export-data">([\s\S]*?)<\/script>/)[1]);
  const check = (r, what) => {
    near(r.Vh, TRUE.Vh, 0.06, `${name} ${what} 水平速度`); near(r.v0, TRUE.v0, 0.06, `${name} ${what} 落下速度`); near(r.h0_ref, TRUE.h0, 0.02, `${name} ${what} 高さ`);
    near(r.totalDist, TRUE.Vh * T + TRUE.off, 0.04, `${name} ${what} 飛距離`); near(r.angleEntry, Math.atan2(TRUE.v0 + G * T, TRUE.Vh) * 180 / Math.PI, 0.6, `${name} ${what} 入水角度`);
    near(r.cameraAngle, 30, 1.5, `${name} ${what} カメラの角度`); near(r.edgeHeightCheck, 0.75, 0.02, `${name} ${what} 台の高さ`);
  };
  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForTimeout(1000);
  await button('フル').click(); assert(!await page.locator('#cameraModeRow').isVisible());
  // 真横の設定を残しておき、斜めを使っても変わらないことを後で確かめる
  await js("saveSettingsPatch({calib:{angle:1.5,dx:12,dy:-7},calibSet:{angle:1.5,dxN:12,dyN:-7,edgeRawPt:{x:300,y:360},vw:1280,vh:720}})");
  await button('簡易').click(); await button('斜め').click(); assert(!await page.locator('#lineDistInput').isVisible());
  await page.fill('#quadWInput', ''); await page.setInputFiles('#fileInput', video); assert.match(dialogs.pop(), /距離と幅/);
  await page.fill('#quadLInput', String(L)); await page.fill('#quadWInput', String(W)); assert.match(await page.locator('#quadCheck').textContent(), /4\.72m なら正しい/);
  await page.fill('#quadD1Input', '4.80'); assert.match(await page.locator('#quadCheck').textContent(), /違います/); await page.fill('#quadD1Input', '4.72'); await shot('1-upload');
  await page.setInputFiles('#fileInput', video); await screen('calib');
  const next = page.locator('#calibNextRow').getByRole('button', { name: '次へ：離台フレーム決定 ▶' });
  await next.click(); assert.match(dialogs.pop(), /壁×奥/); await shot('2-empty');
  // 奥と手前を取り違えると、進めずに理由が出る
  for (const p of [QUAD[1], QUAD[0], QUAD[2], QUAD[3], EDGE]) await tap(p);
  assert.match(await page.locator('#quadStatus').textContent(), /交差|並び/); await next.click(); assert.match(dialogs.pop(), /交差|並び/);
  // 置いた点をつかんで直す。ずらしてつかんでも、その差は保たれる
  await drag(QUAD[1], [300, 300], 8); await isAt(0, [300, 300], 'つかんで移動'); await drag(QUAD[0], QUAD[1], 5); await isAt(1, QUAD[1], '手前'); await drag([300, 300], QUAD[0]); await isAt(0, QUAD[0], '奥');
  // すべて置いた後は、何もない所や点の上を軽く押しても変わらない
  const kept = await js('JSON.stringify([state.quad.pts,state.edgeRawPt])'); await tap([100, 100]); await tap(QUAD[2]); assert.equal(await js('JSON.stringify([state.quad.pts,state.edgeRawPt])'), kept);
  if (ipad) { // 動かしている途中で2本目の指が触れたら、拡大になり、点は元に戻る
    const a = await at2(QUAD[2]), b = [a[0] - 40, a[1] - 40], c = [a[0] - 250, a[1] - 40];
    await touch('touchStart', a); await touch('touchMove', b); await touch('touchStart', b, c); assert.equal(await js('JSON.stringify([state.quad.pts,state.edgeRawPt])'), kept);
    await touch('touchMove', [b[0] + 60, b[1]], [c[0] - 60, c[1]]); await touch('touchEnd'); assert(await js('zoomState.scale') > 1.2);
    // 拡大したままでも、つかんで動かせる
    await drag(QUAD[2], [QUAD[2][0] - 30, QUAD[2][1]]); await isAt(2, [QUAD[2][0] - 30, QUAD[2][1]], '拡大中'); await drag([QUAD[2][0] - 30, QUAD[2][1]], QUAD[2]); await js('resetZoomState()');
    await isAt(2, QUAD[2], '拡大中に戻す');
  }
  await page.locator('[data-quad="1"]').click(); if (await js('quadActive') !== 1) await page.locator('[data-quad="1"]').click();
  const before = await js('state.quad.pts[1].x'); await page.locator('#quadNudge button').nth(1).click(); await page.locator('#quadNudge button').nth(0).click(); near(await js('state.quad.pts[1].x'), before, 0.01, '微調整の往復');
  assert.match(await page.locator('#quadStatus').textContent(), /真横から(29|30|31)°\(進行方向の側から\)、台先端の高さ\(検算\) 0\.7[3-7]m/); await shot('3-quad');
  // 切り抜いた動画のように4点が長方形として合わないときは、理由を出す。線は照準どうしを結んだまま
  const good = await js('JSON.stringify(state.quad.pts)');
  for (const dy of [0, 45]) {
    await js(`state.quad.pts=${good}; state.quad.pts[0].y+=${dy}; redrawCalibScreen()`);
    const text = await page.locator('#quadStatus').textContent(); assert.equal(/切り抜き/.test(text), dy > 0, text);
    const alpha = await js(`(()=>{const m=(a,b)=>rawToCanvas({x:(a.x+b.x)/2,y:(a.y+b.y)/2}),P=state.quad.pts;return [[0,2],[2,3],[3,1],[1,0]].map(([i,j])=>{const p=m(P[i],P[j]),d=overlayCtx.getImageData(p.x*state.dpr-2,p.y*state.dpr-2,5,5).data;return Math.max(...d.filter((v,k)=>k%4===3))})})()`);
    assert(alpha.every((a) => a > 60), `${name} ${dy} 線: ${alpha}`); if (dy) await shot('3b-misfit');
  }
  await js(`state.quad.pts=${good}; redrawCalibScreen()`);
  await next.click(); await screen('departure'); assert.equal(dialogs.length, 0, dialogs.join());
  await go(DEP); await button('離台').click(); await screen('markpoints'); await tap(at(DEP)); await shot('4-com'); await button('確定').click();
  await screen('fingerentry'); await go(FIN); await button('指先着水').click(); await tap(at(FIN)); await button('確定').click(); await screen('result');
  await page.locator('#trajectoryCanvas').waitFor(); await page.waitForTimeout(600); await shot('5-result');
  const r = await js('state.lastResult'); check(r, '結果'); assert.equal(await button('詳しく分析する ▶').count(), 0);
  const water = cam(EDGE_X + TRUE.off + TRUE.Vh * T, LANE, 0), w = await js('canvasToRaw(state.lastResult.comEntryPred)'); near(Math.hypot(w.x - water[0], w.y - water[1]), 0, 10, '着水点の表示');
  if (process.env.SHOT) await page.locator('#trajectoryCanvas').screenshot({ path: `${process.env.SHOT}/oblique-${name}-6-image.png` });

  const html = await exportHtml(), p = payload(html); assert.equal(p.state.cameraMode, 'oblique');
  for (const line of [/^撮影方向: 斜め/, /^真横からの角度: 30°/, /^四角形の距離 \/ 幅: 4m \/ 2.5m$/, /^台先端の高さ\(検算\): 0\.7/, /^基準距離 \/ 台高さ: - \/ 0.75m$/]) assert(p.resultCopyLines.some((l) => line.test(l)), String(line));
  const alone = await (await browser.newContext()).newPage(); alone.on('pageerror', (e) => { throw e; });
  await alone.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (s) => { window.copied = s; } } }); });
  await alone.goto(`file://${html}`); await alone.getByRole('button', { name: '結果をコピー' }).click(); assert.match(await alone.evaluate(() => window.copied), /真横からの角度: 30°/);
  if (process.env.SHOT) await alone.screenshot({ path: `${process.env.SHOT}/oblique-${name}-7-export.png`, fullPage: true });

  // 結果から四角形を直す。やめれば元のまま
  await button('やり直し▲').click(); await button('四角形').click(); await screen('calib'); await drag(QUAD[3], [QUAD[3][0] - 60, QUAD[3][1]]); await isAt(3, [QUAD[3][0] - 60, QUAD[3][1]], '結果から移動'); await page.locator('#backBtn').click(); await screen('result'); check(await js('state.lastResult'), '取り消し後');
  await page.waitForTimeout(500); await button('次泳者分析').click(); await screen('departure'); dialogs.length = 0; assert(await js('isOblique() && !!state.quad.pts[3]'));

  // 真横に戻すと、真横の画像調整が残っている
  await js('resetStateForNewVideo()'); await screen('upload'); await button('真横').click(); await page.setInputFiles('#fileInput', video); await screen('calib');
  assert.equal(await js('state.transform.angle'), 1.5); near(await js('state.edgeRawPt.x'), 300, 0.01, '真横の台先端'); assert(await js("!('quad' in state) && !('cameraMode' in state)")); assert(await page.locator('#calibAdjustPanel .adjRow').count() > 3);

  // 真横を選んだまま、斜めの HTML と動画を読み込む
  await js('resetStateForNewVideo()'); await screen('upload'); await js("setHtmlCoordMode('stored')");
  const chooser = page.waitForEvent('filechooser'); await page.setInputFiles('#htmlResumeFileInput', html); await (await chooser).setFiles(video); await screen('result'); await page.waitForTimeout(600);
  check(await js('state.lastResult'), '読み込み後'); near(await js('state.lastResult.Vh'), r.Vh, 1e-6, '読み込みで変わらない');

  // 次の動画は、前回の四角形を引き継ぐ
  await js('resetStateForNewVideo()'); await screen('upload'); await button('斜め').click(); await page.setInputFiles('#fileInput', video); await screen('calib');
  assert(await js('nextQuadPoint()===null')); near(await js('state.quad.pts[2].x'), QUAD[2][0], 3, '引き継ぎ'); await next.click(); await screen('departure');
  console.log(`ok   ${name}: 水平速度 ${r.Vh.toFixed(2)} 飛距離 ${r.totalDist.toFixed(2)}(正解 ${TRUE.Vh} / ${(TRUE.Vh * T + TRUE.off).toFixed(2)})`);
}
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  try { await Promise.all([run(browser, false), run(browser, true)]); }
  finally { await browser.close(); server.close(); fs.rmSync(TMP, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
