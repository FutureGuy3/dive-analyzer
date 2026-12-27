// 簡易分析と動画の切り出しの自動テスト。node tests/simple.test.cjs(Playwright と ffmpeg が要る)
// 速度と高さが分かっている「点が放物線で飛ぶ動画」を作り、画面を実際に操作して答えと比べる。ログインは外して動かす。
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'da-'));
const TRUE = { Vh: 4.5, v0: -0.3, h0: 1.2, off: 0.9 };
const G = 9.8; const PX = 240; const EDGE = 400; const DEP = 2400; const FIN = DEP + 190; // 1m = 240px、480fps
const T = (-TRUE.v0 + Math.sqrt(TRUE.v0 ** 2 + 2 * G * TRUE.h0)) / G;
const at = (frame) => { const t = (frame - DEP) / 480; return [EDGE + (TRUE.off + TRUE.Vh * t) * PX, 360 - (TRUE.h0 - 0.75 - TRUE.v0 * t - G * t * t / 2) * PX]; };
const deg = (v) => Math.atan2(v, TRUE.Vh) * 180 / Math.PI;

const video = path.join(TMP, 'long.mp4');
const t = `((n-${DEP})/480)`;
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=120', '-f', 'lavfi', '-i', 'color=red:s=16x16:r=30:d=120', '-filter_complex',
  `[0][1]overlay=eval=frame:x='${EDGE}+(${TRUE.off}+${TRUE.Vh}*${t})*${PX}-8':y='360-(${TRUE.h0 - 0.75}-(${TRUE.v0})*${t}-4.9*${t}*${t})*${PX}-8'`,
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '240', video]);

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
const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what}: ${a} は ${b} から離れすぎ`);

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 820, height: 1180 }, acceptDownloads: true })).newPage();
    page.on('pageerror', (e) => { throw e; });
    page.on('dialog', (d) => d.accept());
    const js = (code) => page.evaluate((c) => (0, eval)(c), code);
    const screen = (name) => page.waitForFunction((n) => (0, eval)('screens[screenIdx]') === n && !(0, eval)('state.video.seeking'), name);
    const button = (name) => page.locator('#ctrlBar, #calibNextRow').getByRole('button', { name, exact: true });
    const go = async (frame) => { await js(`scrubToFrame(${frame})`); await page.waitForFunction((f) => (0, eval)('state.currentFrame') === f && !(0, eval)('state.video.seeking'), frame); await page.waitForTimeout(100); };
    const tap = async ([x, y]) => { // 動画の座標(1280×720)で押す
      const b = await page.locator('canvas').nth(1).boundingBox();
      await page.mouse.click(b.x + x * b.width / 1280, b.y + y * b.height / 720); await page.waitForTimeout(250);
    };
    const shot = async (name) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` }); };
    const save = async (name) => { const [d] = await Promise.all([page.waitForEvent('download'), button_(name).click()]); const file = path.join(TMP, d.suggestedFilename()); await d.saveAs(file); return file; };
    const button_ = (name) => page.getByRole('button', { name, exact: true });
    const payload = (file) => JSON.parse(fs.readFileSync(file, 'utf8').match(/<script type="application\/json" id="da-export-data">([\s\S]*?)<\/script>/)[1]);
    const check = (r, what) => {
      near(r.Vh, TRUE.Vh, 0.04, `${what} 水平速度`); near(r.v0, TRUE.v0, 0.04, `${what} 落下速度`); near(r.h0_ref, TRUE.h0, 0.01, `${what} 高さ`);
      near(r.angleDeparture, deg(TRUE.v0), 0.5, `${what} 飛び出し角度`); near(r.angleEntry, deg(TRUE.v0 + G * T), 0.4, `${what} 入水角度`);
      near(r.totalDist, TRUE.Vh * T + TRUE.off, 0.03, `${what} 飛距離`);
    };

    await page.goto(`http://localhost:${server.address().port}/`); await page.waitForTimeout(1500);
    await button_('簡易').click(); assert.match(await page.locator('#stepBadge').textContent(), /1 \/ 5/); await shot('1-upload');
    await page.setInputFiles('#fileInput', video); await screen('calib');
    await tap([EDGE, 360]); await button('次へ：離台フレーム決定 ▶').click(); await screen('departure');

    // 切り出し
    await go(DEP + 3); await shot('2-departure'); await button('✂ 切り出し').click(); await page.locator('#cutSaveDialog').waitFor(); await shot('3-cut');
    const cutFile = await save('ファイルに保存'); await button_('分析を続ける').click();
    const shift = DEP + 3 - await js('state.currentFrame'); assert.equal(shift, 960);
    assert(fs.statSync(cutFile).size < fs.statSync(video).size * 0.9); assert.equal(await js('state.videoFileName'), path.basename(cutFile));
    console.log('ok   切り出し', path.basename(cutFile), await js('state.frameCount'), 'コマ');

    // 簡易分析
    await go(DEP - shift); await button('離台').click(); await screen('markpoints'); await tap(at(DEP)); await shot('4-com'); await button('確定').click();
    await screen('fingerentry'); await go(FIN - shift); await button('指先着水').click(); await tap(at(FIN)); await button('確定').click(); await screen('result');
    await page.locator('#trajectoryCanvas').waitFor(); await page.waitForTimeout(600); await shot('5-result');
    check(await js('state.lastResult'), '簡易'); assert.equal(await js("Object.hasOwn(state,'cross1mFrame') && state.cross1mFrame"), null);
    const html = await save('エクスポート'); const p = payload(html);
    assert.match(path.basename(html), /^DAs_/); assert.equal(p.analysisMode, 'simple'); assert(p.resultCopyLines.includes('分析モード: 簡易')); assert(p.trajectoryImageDataUrl.length > 1000);
    console.log(p.resultCopyLines.map((l) => `       ${l}`).join('\n')); console.log('ok   簡易分析と書き出し');

    // 書き出したHTML単体
    const alone = await (await browser.newContext()).newPage(); alone.on('pageerror', (e) => { throw e; });
    await alone.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (x) => { window.copied = x; } } }); });
    await alone.goto(`file://${html}`); await alone.getByRole('button', { name: '結果をコピー' }).click();
    assert.match(await alone.evaluate(() => window.copied), /分析モード: 簡易/); assert.equal(await alone.getByText('詳しく分析する').count(), 0);
    if (process.env.SHOT) await alone.screenshot({ path: `${process.env.SHOT}/6-export.png`, fullPage: true });
    console.log('ok   書き出したHTML単体で開ける');

    // やり直し・戻る・詳しく分析するの取り消し
    await button('やり直し▲').click(); await button('指先着水').click(); await screen('fingerentry'); await button('確定').click(); await screen('result');
    await button('離台').click(); await screen('markpoints'); await button('フレーム選び直し').click(); await screen('departure'); await page.locator('#backBtn').click(); await screen('result');
    await button_('詳しく分析する ▶').click(); await screen('markpoints'); await page.locator('#backBtn').click(); await screen('result'); assert(await js('isSimple()')); check(await js('state.lastResult'), '取り消し後');
    await page.waitForTimeout(500); console.log('ok   やり直しと取り消し');

    // 別の日に、HTMLと切り出した動画を読み込んで、続きからフル分析にする
    await button('次の動画読み込み').click(); await screen('upload'); await button_('フル').click();
    let chooser = page.waitForEvent('filechooser'); await page.setInputFiles('#htmlResumeFileInput', html); await (await chooser).setFiles(cutFile);
    await screen('result'); await page.waitForTimeout(600); check(await js('state.lastResult'), '読み込み後'); assert.equal(await js('state.departureFrame'), DEP - shift);
    await button_('詳しく分析する ▶').click(); await screen('markpoints'); await tap([700, 200]); assert.equal(await js('state.markStage'), 3); await button('確定').click();
    await screen('tracking'); const ONE = DEP - shift + 107; await go(ONE); await page.locator('#ctrlBar .btn.primary').click(); await tap(at(ONE + shift)); await button('確定').click();
    await screen('fingerentry'); assert.equal(await js('state.currentFrame'), FIN - shift); const f = at(FIN); await tap([f[0] + 150, f[1] + 60]); await tap([f[0] + 80, f[1] + 30]); assert.equal(await js('state.fingerStage'), 4); await button('確定').click();
    await screen('headentry'); const HEAD = FIN - shift + 30; await go(HEAD); await button('頭頂着水').click(); const h = at(HEAD + shift); await tap([h[0] + 70, h[1] + 40]); await tap(h); await button('確定').click();
    await screen('toeentry'); await go(HEAD + 60); await button('つま先入水').click(); await tap([1180, 540]); await button('確定').click(); await screen('result');
    await page.waitForTimeout(1200); check(await js('state.lastResult'), 'フル'); assert.equal(await js('state.simpleMode'), undefined); await shot('7-full');
    const full = await save('エクスポート'); assert.match(path.basename(full), /^DA_/); assert(!('analysisMode' in payload(full))); assert(payload(full).resultCopyLines.length > 20);
    console.log('ok   保存した動画とHTMLから、続けてフル分析');

    // 次の泳者は、選んである種類で始まる
    await button_('簡易').count(); await js("setAnalysisMode('simple')"); await js("state.simpleMode=true"); await button_('次泳者分析').click(); await screen('departure'); assert(await js('isSimple()'));

    // 切り出した後の「次泳者分析」は、元の動画に戻る
    await js('resetStateForNewVideo()'); await screen('upload'); await page.setInputFiles('#fileInput', video); await screen('calib'); await button('次へ：離台フレーム決定 ▶').click(); await screen('departure');
    await go(DEP); await button('✂ 切り出し').click(); await page.locator('#cutSaveDialog').waitFor(); await button_('分析を続ける').click();
    const n = await js('state.frameCount'); await js('startNextSwimmerSameVideo()'); await page.waitForFunction((x) => (0, eval)('state.frameCount') > x, n); await screen('departure');
    assert.equal(await js('state.currentFrame'), DEP); assert.equal(await js('state.videoFileName'), 'long.mp4'); assert(await js('isSimple()')); console.log('ok   次の泳者は元の動画から');
    await js('state.departureFrame=null; resetStateForNewVideo()');
  } finally { await browser.close(); server.close(); fs.rmSync(TMP, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
