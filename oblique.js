/* 斜めから撮った映像の校正と距離の計算。
   水面にある長方形の4点(スタート側の壁の上の2点と、そこから distance m 先の2点)の画素の位置から、
   カメラの位置・向き・焦点距離を求め、泳者のいる縦の面(壁からの距離 X、水面からの高さ Z)と画素を行き来する。
   前提: 1台のカメラで撮った、レンズのゆがみの小さい映像で、レンズの中心が画面の中央にあること。
   切り抜いた動画(o.crop)では中央にないので、台先端の高さが分かっていることを使って、中心の位置も求める。
   内部の座標は u=画面で右向き、v=カメラから遠ざかる向き(手前の辺が0)、z=上向き。 */
const Oblique = (()=>{
  const dot = (a,b)=> a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross = (a,b)=> [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const unit = (a)=>{ const l = Math.hypot(...a); return a.map(v=>v/l); };
  const sum2 = (a)=> a.reduce((s,v)=>s+v*v, 0);

  function solveLinear(A, b){
    const n = b.length, M = A.map((r,i)=>[...r, b[i]]);
    for(let c=0; c<n; c++){
      let p = c;
      for(let r=c+1; r<n; r++) if(Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if(!(Math.abs(M[p][c]) > 1e-14)) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for(let r=0; r<n; r++) if(r!==c){ const k = M[r][c]/M[c][c]; for(let j=c; j<=n; j++) M[r][j] -= k*M[c][j]; }
    }
    return M.map((r,i)=>r[n]/r[i]);
  }
  // 回転ベクトルの分だけ、回転行列 R(行ベクトル3つ)を回す
  function rotate(w, R){
    const a = Math.hypot(...w);
    if(a < 1e-15) return R;
    const k = w.map(v=>v/a), c = Math.cos(a), s = Math.sin(a);
    const cols = [0,1,2].map(j=>{
      const v = [R[0][j], R[1][j], R[2][j]], x = cross(k, v), d = dot(k, v);
      return v.map((q,i)=> q*c + x[i]*s + k[i]*d*(1-c));
    });
    return [0,1,2].map(i=>cols.map(q=>q[i]));
  }
  const toPixel = (cam, P)=>{ // 画面の中央を原点、画面の幅を1とした位置
    const q = cam.R.map((r,i)=>dot(r, P)+cam.t[i]);
    return q[2] > 1e-6 ? [cam.c[0]+cam.f*q[0]/q[2], cam.c[1]+cam.f*q[1]/q[2]] : null;
  };
  // 4点の画素の誤差が最小になるように、向き・位置・焦点距離を直す(LM法)
  // crop があれば、レンズの中心 c と、台先端の壁からの距離 x も求める。crop: { seen(台先端の画素), at(x)(台先端の位置) }
  const PX = 1/960; // 点の指定の誤差のめやす(1920pxの映像で2px)。中心と x の「ふつうの範囲」との重みづけに使う
  function refine(cam, world, seen, crop){
    const n = crop ? 10 : 7;
    const move = (c, d)=>({ R: rotate(d.slice(0,3), c.R), t: c.t.map((v,i)=>v+d[3+i]), f: c.f*Math.exp(d[6]), c: crop ? [c.c[0]+d[7], c.c[1]+d[8]] : c.c, x: crop ? c.x+d[9] : 0 });
    const errors = (c)=>{
      const e = []; for(let i=0; i<world.length; i++){ const p = toPixel(c, world[i]); if(!p) return null; e.push(p[0]-seen[i][0], p[1]-seen[i][1]); }
      if(crop){ const p = toPixel(c, crop.at(c.x)); if(!p) return null; e.push(p[0]-crop.seen[0], p[1]-crop.seen[1], c.x/0.1*PX, c.c[0]/1.5*PX, c.c[1]/1*PX); }
      return e;
    };
    let e = errors(cam), lam = 1e-3;
    if(!e) return null;
    for(let it=0; it<120; it++){
      const J = [];
      for(let k=0; k<n; k++){
        const h = 1e-6, d = Array(n).fill(0); d[k] = h; const a = errors(move(cam, d)); d[k] = -h; const b = errors(move(cam, d));
        if(!a || !b) return null;
        J.push(a.map((v,i)=>(v-b[i])/(2*h)));
      }
      const grad = J.map(r=>-r.reduce((s,v,i)=>s+v*e[i], 0));
      const N = J.map(a=>J.map(b=>a.reduce((s,v,i)=>s+v*b[i], 0)));
      let better = false;
      for(let tries=0; tries<12 && !better; tries++){
        const d = solveLinear(N.map((r,i)=>r.map((v,j)=> i===j ? v*(1+lam)+1e-15 : v)), grad);
        const next = d && d.every(v=>Math.abs(v) < 50) ? move(cam, d) : null, ne = next && errors(next);
        if(ne && sum2(ne) < sum2(e)){ const stop = sum2(e)-sum2(ne) < 1e-9*sum2(e); cam = next; e = ne; lam = Math.max(lam/8, 1e-12); better = true; if(stop) return {cam, e}; }
        else lam *= 6;
      }
      if(!better) break;
    }
    return { cam, e };
  }

  /* pts: [壁×奥, 壁×手前, 先×奥, 先×手前] の {x,y}(動画の画素)
     o: { distance, width, lane(手前の辺から泳者までの距離), vw, vh, direction('left'=左→右) }
     切り抜いた動画のときは crop: { edge(台先端の画素 {x,y}), height(台先端の高さm) } を付ける
     戻り値: { why } か、{ toMeters, toPixels, angle, residual, position } */
  function calibrate(pts, o){
    const { distance:L, width:W, lane, vw, vh } = o, dir = o.direction==='left' ? 1 : -1;
    if(![L, W, vw, vh].every(v=>v>0) || !isFinite(lane)) return { why:'四角形の距離と幅を確かめてください' };
    const turn = [0,2,3,1].map((k,i,a)=>{ const p = pts[k], q = pts[a[(i+1)%4]], r = pts[a[(i+2)%4]]; return Math.sign((q.x-p.x)*(r.y-q.y)-(q.y-p.y)*(r.x-q.x)); });
    if(turn.some(s=>s!==turn[0]) || !turn[0]) return { why:'4点を順につなぐと交差しています。「奥」と「手前」、「壁」と「先」の取り違えがないか確かめてください' };
    if(turn[0] !== dir) return { order:true, why:'4点の並びがスタート方向と合いません。スタート方向と、点の「壁」「先」「奥」「手前」を確かめてください' };
    const seen = pts.map(p=>[(p.x-vw/2)/vw, (p.y-vh/2)/vw]);
    const world = [[0,W,0], [0,0,0], [dir*L,W,0], [dir*L,0,0]];
    const A = [], b = [];
    world.forEach(([u,v],i)=>{ const [x,y] = seen[i]; A.push([u,v,1,0,0,0,-x*u,-x*v], [0,0,0,u,v,1,-y*u,-y*v]); b.push(x, y); });
    const g = solveLinear(A, b);
    if(!g) return { why:'4点が一直線に近いため計算できません' };
    // 焦点距離の出発点をいくつか試し、いちばんよく合うものを使う
    const a1 = g[0]*g[1]+g[3]*g[4], b1 = g[6]*g[7], a2 = g[0]**2+g[3]**2-g[1]**2-g[4]**2, b2 = g[6]**2-g[7]**2, q = -(a1*b1+a2*b2)/(a1*a1+a2*a2);
    const crop = o.crop ? { seen:[(o.crop.edge.x-vw/2)/vw, (o.crop.edge.y-vh/2)/vw], at:(x)=>[dir*x, lane, o.crop.height] } : null;
    let best = null;
    (crop ? [[0,0],[-1,0],[1,0],[0,-0.6],[0,0.6]] : [[0,0]]).forEach(center=>[...(q>0 ? [1/Math.sqrt(q)] : []), 0.5, 0.8, 1.3, 2.2, 4].forEach(f=>{
      const c = [0,1,2].map(j=>[((j<2 ? g[j] : g[2])-center[0]*(j<2 ? g[6+j] : 1))/f, ((j<2 ? g[3+j] : g[5])-center[1]*(j<2 ? g[6+j] : 1))/f, j<2 ? g[6+j] : 1]);
      const s = 2/(Math.hypot(...c[0])+Math.hypot(...c[1])), r1 = unit(c[0]), d = dot(r1, c[1]), r2 = unit(c[1].map((v,i)=>v-d*r1[i])), r3 = cross(r1, r2);
      const out = refine({ R:[0,1,2].map(i=>[r1[i], r2[i], r3[i]]), t:c[2].map(v=>v*s), f, c:center, x:0 }, world, seen, crop);
      if(!out) return;
      const { R, t } = out.cam, C = [0,1,2].map(j=>-(R[0][j]*t[0]+R[1][j]*t[1]+R[2][j]*t[2]));
      if(!(C[2] > 0 && C[1] < lane) || !(out.cam.f > 0.2 && out.cam.f < 40)) return;
      if(!best || sum2(out.e) < sum2(best.e)) best = { ...out, C };
    }));
    if(!best) return { noCamera:true, why:'4点からカメラの位置を計算できませんでした。点の位置と、四角形の距離・幅を確かめてください' };
    const { cam, C, e } = best;
    return {
      residual: Math.max(...e.slice(0,8).map(Math.abs))*vw,          // いちばん大きいずれ(画素)
      angle: Math.atan2(dir*C[0]-L/2, lane-C[1])*180/Math.PI, // 四角形の中央を真横から見る向きとの差。+は進行方向の側から
      center: cam.c, edgeX: cam.x,
      position: { X: dir*C[0], away: lane-C[1], Z: C[2] },
      toMeters(p){
        const c = [((p.x-vw/2)/vw-cam.c[0])/cam.f, ((p.y-vh/2)/vw-cam.c[1])/cam.f, 1], w = [0,1,2].map(j=>cam.R[0][j]*c[0]+cam.R[1][j]*c[1]+cam.R[2][j]*c[2]);
        const s = (lane-C[1])/w[1];
        return s > 0 ? { X: dir*(C[0]+s*w[0]), Z: C[2]+s*w[2] } : null;
      },
      toPixels(X, Z, away){ // away を省くと泳者の面
        const p = toPixel(cam, [dir*X, away==null ? lane : away, Z]);
        return p ? { x: p[0]*vw+vw/2, y: p[1]*vw+vh/2 } : null;
      }
    };
  }
  return { calibrate };
})();
if(typeof module !== 'undefined') module.exports = Oblique;
