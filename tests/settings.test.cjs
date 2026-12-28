// 動画を読み込んだ後の「設定を変更」の自動テスト。node tests/settings.test.cjs(Playwright と ffmpeg が要る)
// わざと間違えた設定で分析し、結果などの画面から直して、正しい値になるかを確かめる。ログインは外して動かす。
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

// 真横: 1m = 240px、台先端は x=400
const PX = 240, SIDE_EDGE = 400, side = (frame) => { const t = (frame - DEP) / 480; return [SIDE_EDGE + (TRUE.off + TRUE.Vh * t) * PX, 360 - (TRUE.h0 - 0.75 - TRUE.v0 * t - G * t * t / 2) * PX]; };
const sideVideo = path.join(TMP, 'side.mp4');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=9', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', sideVideo]);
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


async function open(browser, name, viewport, touch) {
  const page = await (await browser.newContext({ viewport, acceptDownloads: true, ...(touch ? { hasTouch: true, isMobile: true } : {}) })).newPage(), dialogs = [];
  page.on('pageerror', (e) => { throw e; }); page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const js = (code) => page.evaluate((c) => (0, eval)(c), code);
  const u = {
    page, js, dialogs,
    screen: (n) => page.waitForFunction((s) => (0, eval)('screens[screenIdx]') === s && !(0, eval)('state.video.seeking'), n),
    button: (n) => page.getByRole('button', { name: n, exact: true }),
    go: async (f) => { await js(`scrubToFrame(${f})`); await page.waitForFunction((x) => (0, eval)('state.currentFrame') === x && !(0, eval)('state.video.seeking'), f); await page.waitForTimeout(100); },
    tap: async ([a, b]) => { const r = await page.locator('#overlayCanvas:visible').boundingBox(); await page.mouse.click(r.x + a * r.width / 1280, r.y + b * r.height / 720); await page.waitForTimeout(250); },
    shot: async (n) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/settings-${name}-${n}.png` }); },
    save: async () => { const [d] = await Promise.all([page.waitForEvent('download'), u.button('エクスポート').click()]); const file = path.join(TMP, `${name}-${d.suggestedFilename()}`); await d.saveAs(file); return file; },
    // 設定を開いて直す。values は {名前: 値}。戻り値は案内の文
    set: async (values, end = '適用') => {
      await page.locator('#settingsBtn').click(); const box = page.locator('#settingsDialog');
      for (const [k, v] of Object.entries(values)) { const el = box.locator('#set_' + k); if (typeof v === 'boolean') await el.setChecked(v); else if (await el.evaluate((e) => e.tagName) === 'SELECT') await el.selectOption(String(v)); else await el.fill(String(v)); }
      const note = await box.locator('.note').textContent() + await box.locator('.err').textContent();
      if (end) { await box.getByRole('button', { name: end, exact: true }).click(); assert.equal(await box.count(), 0); await page.waitForTimeout(400); }
      return note;
    },
    result: () => js('state.lastResult'),
  };
  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForTimeout(1000); assert(!await page.locator('#settingsBtn').isVisible());
  return u;
}
const right = (r, what) => { near(r.Vh, TRUE.Vh, 0.06, `${what} 水平速度`); near(r.v0, TRUE.v0, 0.06, `${what} 落下速度`); near(r.h0_ref, TRUE.h0, 0.02, `${what} 高さ`); near(r.totalDist, TRUE.Vh * T + TRUE.off, 0.04, `${what} 飛距離`); };
const NEXT = '次へ：離台フレーム決定 ▶';

// 真横: 簡易 → 書き出しと読み込み → フル
async function sideCase(browser) {
  const u = await open(browser, 'phone', { width: 360, height: 720 }, true), { page, js, screen, button, go, tap, shot, set, result } = u;
  await button('簡易').click(); await button('右→左').click(); await page.fill('#lineDistInput', '1.5'); await page.fill('#blockHeightInput', '0.6');
  await js("document.getElementById('fpsInput').value='240';document.getElementById('playbackFpsInput').value='60'");
  await page.setInputFiles('#fileInput', sideVideo); await screen('calib'); assert(await page.locator('#settingsBtn').isVisible());
  await tap([SIDE_EDGE, 360]); await page.locator('#calibNextRow').getByRole('button', { name: NEXT }).click(); await screen('departure');
  await go(DEP * 2); await button('離台').click(); await screen('markpoints'); await tap(side(DEP)); await button('確定').click();
  await screen('fingerentry'); await go(FIN * 2); await button('指先着水').click(); await tap(side(FIN)); await button('確定').click(); await screen('result'); await page.waitForTimeout(500);
  const wrong = await result(), before = await js('JSON.stringify([state,lineDistM(),localStorage.diveAnalyzerLastSettings_v1])');
  assert(Math.abs(wrong.Vh - TRUE.Vh) > 0.5);
  // やめる・間違った値・変更なしでは、何も変わらない
  await set({ fps: 480, blockHeight: 0.75, direction: 'left' }, 'やめる'); assert.equal(await js('JSON.stringify([state,lineDistM(),localStorage.diveAnalyzerLastSettings_v1])'), before);
  assert.match(await set({ blockHeight: 9 }, null), /0\.3〜1\.2/); assert(await page.locator('#settingsDialog').getByRole('button', { name: '適用', exact: true }).isDisabled()); await page.keyboard.press('Escape'); assert.equal(await page.locator('#settingsDialog').count(), 0);
  assert.match(await set({}), /残ります/); assert.equal(await js('JSON.stringify([state,lineDistM()])'), JSON.stringify(JSON.parse(before).slice(0, 2)));
  // 撮影fpsだけ: その場で数値が変わる
  assert.match(await set({ fps: 480 }), /計算し直します/); assert.equal(await js('screens[screenIdx]'), 'result'); near((await result()).Vh, wrong.Vh * 2, 0.001, '撮影fpsの2倍'); assert.deepEqual(await js('[state.departureFrame,state.fingerFrame]'), [DEP * 2, FIN * 2]);
  // やり直しの「設定」からも開ける。再生fpsを変えると、離台の画面で確かめる
  await button('やり直し▲').click(); await button('設定').click(); await shot('1-dialog'); await button('やめる').click();
  assert.match(await set({ playbackFps: 30, direction: 'left', lineDist: 1, blockHeight: 0.75 }), /再生fps: フレーム番号を換算/);
  await screen('markpoints'); assert.deepEqual(await js('[state.departureFrame,state.fingerFrame,state.currentFrame,state.frameCount]'), [DEP, FIN, DEP, 270]); near(await js('state.video.currentTime'), DEP / 30, 0.001, '離台の時刻');
  await button('確定').click(); await screen('result'); await page.waitForTimeout(500); right(await result(), '真横'); assert(await js('state.lastResult.comEntryPred.x > state.markerPt.x')); await shot('2-result');
  assert.deepEqual(await js("(({direction,lineDist,blockHeight,fps,playbackFps})=>[direction,lineDist,blockHeight,fps,playbackFps])(loadSavedSettings().upload)"), ['left', '1', '0.75', '480', '30']);
  // 等速動画にすると、撮影fps = 再生fps。戻せる
  await set({ slowMo: false }); assert.equal(await js('state.fps'), 30); await set({ slowMo: true, fps: 480 }); right(await result(), '戻した後');
  // 離台の選び直しの途中で再生fpsを変えて、戻っても合っている
  await button('離台').click(); await screen('markpoints'); await button('フレーム選び直し').click(); await screen('departure'); await set({ playbackFps: 60 }); await set({ playbackFps: 30 }); await page.locator('#backBtn').click(); await screen('result'); await page.waitForTimeout(400); right(await result(), '途中で変更'); assert.equal(await js('state.departureFrame'), DEP);

  // 書き出した html を読み込んで直す。次回以降の既定値は変えない
  await set({ lineDist: 1.2 }); const html = await u.save(); const saved = await js('JSON.stringify(loadSavedSettings().upload)');
  await js('resetStateForNewVideo()'); await screen('upload'); assert(!await page.locator('#settingsBtn').isVisible());
  const chooser = page.waitForEvent('filechooser'); await page.setInputFiles('#htmlResumeFileInput', html); await (await chooser).setFiles(sideVideo); await screen('result'); await page.waitForTimeout(500);
  near((await result()).Vh, TRUE.Vh * 1.2, 0.08, '直す前'); await set({ lineDist: 1 }); right(await result(), '読み込み後'); assert.equal(await js('JSON.stringify(loadSavedSettings().upload)'), saved);
  const text = fs.readFileSync(await u.save(), 'utf8'); assert.match(text, /基準距離 \/ 台高さ: 1m \/ 0\.75m/); assert(!text.includes('settingsDialog'));

  // フル分析
  await button('詳しく分析する ▶').click(); await screen('markpoints'); await tap([700, 200]); await button('確定').click(); await screen('tracking');
  await set({ fps: 240 }); assert.equal(await js('screens[screenIdx]'), 'tracking');
  await go(DEP + 107); await page.locator('#ctrlBar .btn.primary').click(); await tap(side(DEP + 107)); await button('確定').click(); await screen('fingerentry');
  const f = side(FIN); await tap([f[0] + 150, f[1] + 60]); await tap([f[0] + 80, f[1] + 30]); await button('確定').click(); await screen('headentry');
  await go(FIN + 20); await button('頭頂着水').click(); const h = side(FIN + 20); await tap([h[0] + 70, h[1] + 40]); await tap(h); await button('確定').click(); await screen('toeentry');
  await go(FIN + 60); await button('つま先入水').click(); await tap([1180, 540]); await button('確定').click(); await screen('result'); await page.waitForTimeout(1000);
  near((await result()).Vh, TRUE.Vh / 2, 0.06, 'フル 直す前'); await set({ fps: 480 }); await page.waitForTimeout(800); right(await result(), 'フル'); assert.equal(await js('screens[screenIdx]'), 'result');
  assert.match(await set({ direction: 'right' }, 'やめる'), /1m通過/); await shot('3-full');
  console.log('ok   真横: 簡易・読み込んだhtml・フル');
}

// 斜め: スタート方向・四角形の寸法
async function obliqueCase(browser) {
  const u = await open(browser, 'PC', { width: 1280, height: 900 }), { page, js, screen, button, go, tap, shot, set, result } = u;
  await button('簡易').click(); await button('斜め').click(); await button('右→左').click(); await page.fill('#quadLInput', '5'); await page.fill('#quadWInput', '2.5');
  await page.setInputFiles('#fileInput', video); await screen('calib');
  for (const p of [...QUAD, EDGE]) await tap(p);
  // 点は正しく、方向が違う: 点を残して方向だけ直る
  assert.match(await page.locator('#quadStatus').textContent(), /スタート方向/); await set({ direction: 'left', L: 4.2 }); const q = await js('state.quad.pts[0]'); near(Math.hypot(q.x - QUAD[0][0], q.y - QUAD[0][1]), 0, 2, '壁×奥'); assert.doesNotMatch(await page.locator('#quadStatus').textContent(), /スタート方向/);
  assert.equal(await page.locator('#set_lineDist').count(), 0); await page.locator('#calibNextRow').getByRole('button', { name: NEXT }).click(); await screen('departure');
  await go(DEP); await button('離台').click(); await screen('markpoints'); await tap(at(DEP)); await button('確定').click(); await screen('fingerentry'); await go(FIN); await button('指先着水').click(); await tap(at(FIN)); await button('確定').click(); await screen('result'); await page.waitForTimeout(500);
  await set({ L: 4, W: 2.5, Y: 1.25, D1: 4.72 }); assert.equal(await js('screens[screenIdx]'), 'result'); right(await result(), '斜め'); assert.equal((await result()).quadL, 4); await shot('1-result');
  assert.match(await set({ Y: 3 }, null), /幅以下/); await shot('2-error'); await button('やめる').click();
  // 逆にすると「壁」と「先」が入れ替わり、四角形の画面へ。元に戻せば結果も戻る
  assert.match(await set({ direction: 'right' }), /入れ替わります/); await screen('calib'); near(await js('state.quad.pts[2].x'), QUAD[0][0], 2, '入れ替え'); await shot('3-flipped');
  await set({ direction: 'left' }); near(await js('state.quad.pts[0].x'), QUAD[0][0], 2, '元に戻す'); await page.locator('#backBtn').click(); await screen('result'); await page.waitForTimeout(400); right(await result(), '戻した後');
  // 四角形を直す途中で寸法を変えて、やめても寸法は変わらない
  await button('やり直し▲').click(); await button('四角形').click(); await screen('calib'); await set({ L: 4.4 }); await page.locator('#backBtn').click(); await screen('result'); await page.waitForTimeout(400); assert.equal((await result()).quadL, 4.4); assert.equal(await js("document.getElementById('quadLInput').value"), '4.4');
  // 画像の表示の大きさが違う画面へ移って戻っても、控えた点がずれない
  await button('離台').click(); await screen('markpoints'); const cw = await js('state.canvasW'); await button('フレーム選び直し').click(); await screen('departure'); assert.notEqual(await js('state.canvasW'), cw); await page.locator('#backBtn').click(); await screen('result'); await page.waitForTimeout(300); near((await result()).Vh, TRUE.Vh * 1.1, 0.1, '選び直しをやめる');
  // 調整の途中(離台の選び直し)で方向を変えても、点は残る
  await set({ L: 4 }); await button('離台').click(); await screen('markpoints'); await button('フレーム選び直し').click(); await screen('departure'); await set({ direction: 'right' }); await screen('calib'); await set({ direction: 'left' }); await page.locator('#backBtn').click(); await screen('result'); await page.waitForTimeout(400); right(await result(), '選び直しの途中');
  console.log('ok   斜め: スタート方向・四角形の寸法');
}
// 斜め: 切り抜いた動画(レンズの中心が画面の右外)。読み込んだ後に「切り抜き・拡大した動画」をオンにする
async function cropCase(browser) {
  const u = await open(browser, 'crop', { width: 820, height: 1180 }), { page, js, dialogs, screen, button, go, tap, shot, set, result } = u;
  const CX = 1450, yaw = Math.atan((CX - 640) / F), turn = ([a, b, c]) => [a * Math.cos(yaw) + b * Math.sin(yaw), b * Math.cos(yaw) - a * Math.sin(yaw), c];
  const z2 = unit(turn([AIM[0] - C[0], AIM[1] - C[1], AIM[2] - C[2]])), x2 = unit([z2[1], -z2[0], 0]), y2 = [z2[1] * x2[2] - z2[2] * x2[1], z2[2] * x2[0] - z2[0] * x2[2], z2[0] * x2[1] - z2[1] * x2[0]];
  const cut = (...P) => { const q = [x2, y2, z2].map((v) => v.reduce((t, w, i) => t + w * (P[i] - C[i]), 0)); return [CX + F * q[0] / q[2], 360 + F * q[1] / q[2]]; };
  const points = [cut(0, W, 0), cut(0, 0, 0), cut(L, W, 0), cut(L, 0, 0), cut(0, LANE, 0.75)], body = (f) => { const p = swim(f); return cut(p[0] - EDGE_X, p[1], p[2]); };
  assert([...points, body(DEP), body(FIN)].every(([a, b]) => a > 0 && a < 1280 && b > 0 && b < 720), JSON.stringify(points));
  await button('簡易').click(); await button('斜め').click(); await page.fill('#quadLInput', String(L)); await page.fill('#quadWInput', String(W)); assert(!await page.locator('#quadCropInput').isChecked());
  await page.setInputFiles('#fileInput', sideVideo); await screen('calib'); for (const p of points) await tap(p);
  // オフ: 4点が合わないことと、直し方だけを出す(台の高さの警告は、点では直らないので出さない)
  const status = () => page.locator('#quadStatus').textContent(); assert.match(await status(), /長方形として合いません.*「切り抜き・拡大した動画」をオン/); assert.doesNotMatch(await status(), /入力の|検算/); await shot('1-off');
  await page.locator('#calibNextRow').getByRole('button', { name: NEXT }).click(); await screen('departure'); assert.match(dialogs.pop(), /長方形として/);
  await go(DEP); await button('離台').click(); await screen('markpoints'); await tap(body(DEP)); await button('確定').click(); await screen('fingerentry'); await go(FIN); await button('指先着水').click(); await tap(body(FIN)); await button('確定').click(); await screen('result'); await page.waitForTimeout(400);
  const off = await result(); assert(Math.abs(off.Vh - TRUE.Vh) > 0.3, `オフの速度 ${off.Vh}`); assert(!('quadCrop' in off));
  // オン: 結果だけが計算し直される
  await set({ crop: true }); assert.equal(await js('screens[screenIdx]'), 'result'); const on = await result();
  near(on.Vh, TRUE.Vh, 0.25, '切り抜き 水平速度'); near(on.v0, TRUE.v0, 0.15, '切り抜き 落下速度'); near(on.h0_ref, TRUE.h0, 0.04, '切り抜き 高さ'); near(on.totalDist, TRUE.Vh * T + TRUE.off, 0.1, '切り抜き 飛距離'); assert.deepEqual(on.quadWarn, []); await shot('2-on');
  const html = await u.save(), p = JSON.parse(fs.readFileSync(html, 'utf8').match(/id="da-export-data">([\s\S]*?)<\/script>/)[1]);
  assert(p.resultCopyLines.includes('切り抜き動画として校正: はい')); assert(!p.resultCopyLines.some((l) => l.includes('検算')));
  await button('やり直し▲').click(); await button('四角形').click(); await screen('calib'); assert.match(await status(), /切り抜きした動画として計算/); await shot('3-calib');
  // 台の高さは計算に使うので、変えると結果も変わる。やめて戻っても設定は残る
  await page.locator('#backBtn').click(); await screen('result'); await page.waitForTimeout(300); near((await result()).Vh, on.Vh, 1e-6, '戻る');
  // オフの設定から読み込んでも、html の設定で計算する
  await js("saveSettingsPatch({quadDims:{L:4,W:2.5}}); resetStateForNewVideo()"); await screen('upload'); await js("setHtmlCoordMode('saved')");
  const chooser = page.waitForEvent('filechooser'); await page.setInputFiles('#htmlResumeFileInput', html); await (await chooser).setFiles(sideVideo); await screen('result'); await page.waitForTimeout(400); near((await result()).Vh, on.Vh, 0.001, '読み込み後');
  await set({ crop: false }); near((await result()).Vh, off.Vh, 0.001, 'オフに戻す');
  // 動画読込画面で先にオンにする。次の動画にも引き継ぐ。台先端を置くまでは警告しない
  await js("resetStateForNewVideo(); setAnalysisMode('simple'); setCameraMode('oblique')"); await page.locator('#quadCropInput').check(); await shot('4-upload'); await page.setInputFiles('#fileInput', sideVideo); await screen('calib');
  await js('state.quad.pts=[null,null,null,null]; state.edgeRawPt=null; quadActive=0; redrawCalibScreen()'); for (const q of points.slice(0, 4)) await tap(q); assert.doesNotMatch(await status(), /⚠/); await tap(points[4]); assert.match(await status(), /切り抜きした動画として計算/); assert.doesNotMatch(await status(), /⚠/);
  await js('resetStateForNewVideo()'); assert(await page.locator('#quadCropInput').isChecked());
  console.log(`ok   切り抜き: 水平速度 オフ ${off.Vh.toFixed(2)} → オン ${on.Vh.toFixed(2)}(正解 ${TRUE.Vh})`);
}
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  try { await Promise.all([sideCase(browser), obliqueCase(browser), cropCase(browser)]); }
  finally { await browser.close(); server.close(); fs.rmSync(TMP, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
