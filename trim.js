// 動画の切り出し(MP4・MOV)。映像のデータを写すだけで、圧縮し直さないので、コマも fps も変わらない。
// 音声・撮影場所などの付加情報は写さない。使い方:DATrim.cut(file, 開始秒, 終了秒) → { blob, startTime }
// 圧縮の都合で途中のコマからは始められないため、開始は指定より少し前のキーフレームになる(startTime が実際の開始)。
(function (root) {
  'use strict';
  const fail = (msg) => { throw new Error(msg); };
  const type = (v, p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
  const u64 = (v, p) => v.getUint32(p) * 4294967296 + v.getUint32(p + 4);

  /** data(Uint8Array)の中の箱を並べる。body は中身 */
  function boxes(data) {
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const out = [];
    for (let p = 0; p + 8 <= data.length;) {
      let size = v.getUint32(p); let head = 8;
      if (size === 1) { size = u64(v, p + 8); head = 16; }
      if (size === 0) size = data.length - p;
      if (size < head || p + size > data.length) break;
      out.push({ type: type(v, p + 4), all: data.subarray(p, p + size), body: data.subarray(p + head, p + size) });
      p += size;
    }
    return out;
  }
  const find = (list, t) => list.find((b) => b.type === t);
  const need = (list, t) => find(list, t) || fail('動画の情報(' + t + ')が見つかりません');
  const view = (b) => new DataView(b.body.buffer, b.body.byteOffset, b.body.byteLength);

  function box(t, ...parts) {
    const size = 8 + parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(size);
    new DataView(out.buffer).setUint32(0, size);
    for (let i = 0; i < 4; i++) out[4 + i] = t.charCodeAt(i);
    let p = 8;
    parts.forEach((x) => { out.set(x, p); p += x.length; });
    return out;
  }
  function words(list) {
    const v = new DataView(new ArrayBuffer(list.length * 4));
    list.forEach((n, i) => v.setUint32(i * 4, n >>> 0));
    return new Uint8Array(v.buffer);
  }
  /** 長さの欄だけを書き換えた写し。pos は [版0のときの位置, 版1のときの位置] */
  function withDuration(b, pos, duration) {
    const body = b.body.slice();
    const v = new DataView(body.buffer);
    if (v.getUint8(0) === 1) { v.setUint32(pos[1], Math.floor(duration / 4294967296)); v.setUint32(pos[1] + 4, duration >>> 0); }
    else v.setUint32(pos[0], duration);
    return box(b.type, body);
  }

  async function topBoxes(file) {
    const out = {};
    for (let p = 0; p + 8 <= file.size;) {
      const v = new DataView(await file.slice(p, p + 16).arrayBuffer());
      let size = v.getUint32(0); const t = type(v, 4);
      if (size === 1) size = u64(v, 8);
      if (size === 0) size = file.size - p;
      if (size < 8) break;
      if (!out[t]) out[t] = { start: p, end: p + size };
      p += size;
    }
    return out;
  }

  /** 1コマずつの位置・大きさ・時刻(圧縮された順) */
  function readSamples(stbl) {
    if (find(stbl, 'stz2')) fail('この動画の形式には対応していません(stz2)');
    const sz = view(need(stbl, 'stsz')); const fixed = sz.getUint32(4); const n = sz.getUint32(8);
    if (!n) fail('この動画の形式には対応していません(分割形式)');
    const size = Array.from({ length: n }, (_, i) => fixed || sz.getUint32(12 + i * 4));

    const co = find(stbl, 'stco') || need(stbl, 'co64'); const cv = view(co);
    const chunk = Array.from({ length: cv.getUint32(4) }, (_, i) => (co.type === 'stco' ? cv.getUint32(8 + i * 4) : u64(cv, 8 + i * 8)));
    const sc = view(need(stbl, 'stsc')); const runs = sc.getUint32(4);
    const offset = [];
    for (let r = 0; r < runs; r++) {
      const from = sc.getUint32(8 + r * 12) - 1; const per = sc.getUint32(12 + r * 12);
      const to = r + 1 < runs ? sc.getUint32(8 + (r + 1) * 12) - 1 : chunk.length;
      for (let c = from; c < to; c++) for (let k = 0, p = chunk[c]; k < per && offset.length < n; k++) { offset.push(p); p += size[offset.length - 1]; }
    }
    if (offset.length !== n) fail('動画の情報が壊れています');

    const expand = (b, get) => {
      const v = view(b); const out = [];
      for (let i = 0, m = v.getUint32(4); i < m; i++) for (let k = v.getUint32(8 + i * 8); k > 0; k--) out.push(get(v, 12 + i * 8));
      return out;
    };
    const duration = expand(need(stbl, 'stts'), (v, p) => v.getUint32(p));
    const ctts = find(stbl, 'ctts');
    const shift = ctts ? expand(ctts, (v, p) => v.getInt32(p)) : null;
    if (duration.length < n || (shift && shift.length < n)) fail('動画の情報が壊れています');
    const dts = []; for (let i = 0, t = 0; i < n; i++) { dts.push(t); t += duration[i]; }
    const ss = find(stbl, 'stss'); let key = null;
    if (ss) { const v = view(ss); key = Array.from({ length: v.getUint32(4) }, (_, i) => v.getUint32(8 + i * 4) - 1); }
    return { n, size, offset, duration, shift, dts, key };
  }

  /** 表示が始まる時刻(編集リスト)。1つの連続した範囲だけに対応する */
  function editStart(trak) {
    const edts = find(trak, 'edts'); const elst = edts && find(boxes(edts.body), 'elst');
    if (!elst) return 0;
    const v = view(elst); const long = v.getUint8(0) === 1; const n = v.getUint32(4);
    if (n === 0) return 0;
    const p = 8 + (long ? 8 : 4);
    const start = long ? v.getInt32(p) * 4294967296 + v.getUint32(p + 4) : v.getInt32(p);
    if (n > 1 || start < 0 || v.getInt16(p + (long ? 8 : 4)) !== 1) fail('再生のしかたが編集されている動画には対応していません');
    return start;
  }

  const runLength = (list) => list.reduce((out, x) => { const last = out[out.length - 1]; if (last && last[1] === x) last[0]++; else out.push([1, x]); return out; }, []);

  async function cut(file, from, to) {
    const top = await topBoxes(file);
    if (!top.moov || !top.ftyp) fail('MP4・MOV の動画ではありません');
    const read = async (b) => new Uint8Array(await file.slice(b.start, b.end).arrayBuffer());
    const moov = boxes(boxes(await read(top.moov))[0].body);
    const trak = moov.filter((b) => b.type === 'trak').map((b) => boxes(b.body))
      .find((t) => type(view(need(boxes(need(t, 'mdia').body), 'hdlr')), 8) === 'vide') || fail('映像が見つかりません');
    const mdia = boxes(need(trak, 'mdia').body); const minf = boxes(need(mdia, 'minf').body); const stbl = boxes(need(minf, 'stbl').body);
    const mdhd = need(mdia, 'mdhd'); const mvhd = need(moov, 'mvhd');
    const scaleOf = (b) => view(b).getUint32(view(b).getUint8(0) === 1 ? 20 : 12);
    const scale = scaleOf(mdhd); const movieScale = scaleOf(mvhd);
    const s = readSamples(stbl); const edit = editStart(trak);
    const time = (i) => (s.dts[i] + (s.shift ? s.shift[i] : 0) - edit) / scale; // 再生画面での時刻
    const isKey = s.key ? new Set(s.key) : null;

    const EPS = 1e-6;
    let a = 0; for (let i = 0; i < s.n; i++) if ((!isKey || isKey.has(i)) && time(i) <= from + EPS) a = i;
    let b = a + 1; while (b < s.n && (s.dts[b] - edit) / scale <= to + EPS) b++;
    if (s.shift) while (b < s.n && isKey && !isKey.has(b)) b++; // 表示順が入れ替わる動画は、次のキーフレームまで含める

    const pick = (list) => list.slice(a, b); const count = b - a;
    const sizes = pick(s.size); const durations = pick(s.duration);
    const first = s.shift ? s.shift[a] : 0; const shifts = s.shift && pick(s.shift).map((x) => x - Math.min(0, first));
    const start = Math.max(0, first); const total = durations.reduce((x, y) => x + y, 0);
    const movieTotal = Math.round(total * movieScale / scale);

    const PER = 30; const chunks = Math.ceil(count / PER); const rest = count - (chunks - 1) * PER;
    const stsc = rest === PER || chunks === 1 ? [[1, chunks === 1 ? count : PER, 1]] : [[1, PER, 1], [chunks, rest, 1]];
    const relative = []; for (let i = 0, p = 0; i < count; i++) { if (i % PER === 0) relative.push(p); p += sizes[i]; }
    const table = (t, rows, version = 0) => box(t, words([version << 24, rows.length, ...rows.flat()]));
    const build = (base) => {
      const newStbl = box('stbl', need(stbl, 'stsd').all, table('stts', runLength(durations)),
        ...(shifts ? [table('ctts', runLength(shifts), 1)] : []),
        ...(isKey ? [table('stss', s.key.filter((k) => k >= a && k < b).map((k) => k - a + 1))] : []),
        table('stsc', stsc), box('stsz', words([0, 0, count, ...sizes])), table('stco', relative.map((p) => p + base)));
      const newMinf = box('minf', ...minf.filter((x) => x.type !== 'stbl').map((x) => x.all), newStbl);
      const newMdia = box('mdia', withDuration(mdhd, [16, 24], total), need(mdia, 'hdlr').all, newMinf);
      const edts = start ? [box('edts', box('elst', words([0, 1, movieTotal, start, 65536])))] : [];
      return box('moov', withDuration(mvhd, [16, 24], movieTotal), box('trak', withDuration(need(trak, 'tkhd'), [20, 28], movieTotal), ...edts, newMdia));
    };
    const ftyp = await read(top.ftyp);
    const base = ftyp.length + build(0).length + 8;
    const bytes = sizes.reduce((x, y) => x + y, 0);
    if (base + bytes > 4294967295) fail('切り出す範囲が大きすぎます');

    const parts = []; // 続いている部分はまとめて、file から直接写す(全体をメモリーに読まない)
    for (let i = a; i < b; i++) {
      const last = parts[parts.length - 1];
      if (last && last[1] === s.offset[i]) last[1] += s.size[i]; else parts.push([s.offset[i], s.offset[i] + s.size[i]]);
    }
    const mdatHead = words([bytes + 8, 0x6d646174]);
    const blob = new Blob([ftyp, build(base), mdatHead, ...parts.map(([x, y]) => file.slice(x, y))], { type: 'video/mp4' });
    return { blob, startTime: time(a), frames: count };
  }
  root.DATrim = { cut };
})(typeof window === 'undefined' ? globalThis : window);
