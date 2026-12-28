// 斜めの校正(oblique.js)の計算のテスト。node tests/oblique-math.test.cjs(ほかに要るものはない)
// 位置と向きが分かっているカメラで四角形と体の点を写し、元の距離に戻るかを確かめる。
const assert = require('assert');
const { calibrate } = require('../oblique.js');
const VW = 1280, VH = 720, W = 2.5;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((v) => v / Math.hypot(...a));
/** 世界: X=壁からの距離、v=手前の辺から奥へ、Z=高さ。C から aim を見る */
function camera(C, aim, f, dir) {
  const flip = (p) => [dir * p[0], p[1], p[2]], c = flip(C), z = unit(flip(aim).map((v, i) => v - c[i])), x = unit(cross(z, [0, 0, 1])), y = cross(z, x);
  return (X, v, Z) => { const d = flip([X, v, Z]).map((q, i) => q - c[i]), q = [x, y, z].map((r) => r[0] * d[0] + r[1] * d[1] + r[2] * d[2]); return { x: VW / 2 + f * q[0] / q[2], y: VH / 2 + f * q[1] / q[2] }; };
}
/** 切り抜いた映像: 大きな画面で写し、一部を画面全体に広げる。画面の中央がレンズの中心から cx, cy(画面の幅の割合)ずれる */
const cropped = (cam, cx, cy) => (...a) => { const p = cam(...a); return { x: p.x + cx * VW, y: p.y + cy * VW }; };
let n = 0, m = 0, seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
for (const direction of ['left', 'right']) for (const angle of [-55, -30, -10, 0, 10, 30, 55]) for (const height of [1.2, 4]) for (const L of [3, 4, 5]) for (const lane of [1.25, 0.8]) {
  const away = 8, C = [L / 2 + away * Math.tan(angle * Math.PI / 180), lane - away, height];
  const cam = camera(C, [2, lane, 0.5], 1000, direction === 'left' ? 1 : -1), what = `${direction} ${angle}° 高さ${height} L${L} 泳者${lane}`;
  const pts = [cam(0, W, 0), cam(0, 0, 0), cam(L, W, 0), cam(L, 0, 0)], o = { distance: L, width: W, lane, vw: VW, vh: VH, direction };
  const c = calibrate(pts, o); assert(!c.why, `${what}: ${c.why}`);
  assert(c.residual < 0.01, what); assert(Math.abs(c.angle - angle) < 0.1, `${what}: 角度 ${c.angle}`); assert(Math.abs(c.position.Z - height) < 0.01, what);
  for (const [X, Z] of [[0, 0.75], [0.6, 1.3], [3.4, 0.3]]) {
    const m = c.toMeters(cam(X, lane, Z)), p = c.toPixels(X, Z), q = cam(X, lane, Z);
    assert(Math.hypot(m.X - X, m.Z - Z) < 0.002, `${what}: ${JSON.stringify(m)}`); assert(Math.hypot(p.x - q.x, p.y - q.y) < 0.5, what);
  }
  const shaken = calibrate(pts.map((p) => ({ x: p.x + rnd() * 2, y: p.y + rnd() * 2 })), o); assert(!shaken.why, `${what} ゆらぎ: ${shaken.why}`);
  assert(calibrate([pts[1], pts[0], pts[2], pts[3]], o).why); assert(calibrate([pts[2], pts[3], pts[0], pts[1]], o).why); assert(calibrate(pts, { ...o, direction: direction === 'left' ? 'right' : 'left' }).why); assert(calibrate(pts, { ...o, distance: NaN }).why);
  n++;
  if (lane !== 1.25 || L < 4) continue;
  // 切り抜き: 台先端の高さを使うと、中心がずれていても元の距離に戻る。使わないと、合わないことが分かる
  for (const [cx, cy] of [[0, 0], [0.5, 0.1], [-0.5, 0], [1, -0.1]]) {
    const cut = cropped(cam, cx, cy), q = [cut(0, W, 0), cut(0, 0, 0), cut(L, W, 0), cut(L, 0, 0)], k = calibrate(q, { ...o, crop: { edge: cut(0, lane, 0.75), height: 0.75 } }), at = `${what} 切り抜き ${cx},${cy}`;
    assert(!k.why, `${at}: ${k.why}`); assert(k.residual < 0.5, `${at}: ${k.residual}`);
    for (const [X, Z] of [[0, 0.75], [0.6, 1.3], [3.4, 0.3]]) { const g = k.toMeters(cut(X, lane, Z)); assert(Math.hypot(g.X - X, g.Z - Z) < 0.06, `${at}: ${X},${Z} → ${JSON.stringify(g)}`); }
    m++;
  }
}
assert(calibrate([{ x: 400, y: 300 }, { x: 200, y: 500 }, { x: 900, y: 300 }, { x: 1000, y: 500 }], { distance: 4, width: W, lane: 1, vw: VW, vh: VH, direction: 'right' }).order);
console.log(`ok   ${n} とおりのカメラ、${m} とおりの切り抜き`);
