// gymfix 원판 추적 — 옆에서 찍으면 원판은 화면에서 가장 크고 뚜렷한 원이고, 그 중심이 곧 바 끝이다.
//   손목 · 어깨는 원판에 가려 자세 모델이 자주 틀린다(앉은 자세에서 원판이 머리 · 어깨를 통째로 덮는다).
//   그래서 바벨 운동의 바 위치 · 수직 이동 · 속도 · 경로는 이 값을 쓴다.
//   방법: 화면을 작게 줄여 윤곽을 뽑고, 윤곽 점마다 "내가 원 둘레라면 중심은 여기"에 표를 던진다(원 허프 변환).
//   ① 찾기: 손목 근처에서 큰 원(화면 너비의 8~32% 반지름)을 찾는다. 여섯 번 중 네 번 같은 크기로 잡히면 그 크기로 고정한다.
//   ② 따라가기: 고정한 크기의 원을 바로 앞 위치 근처에서만 찾는다. 랙 기둥에 반쯤 가려도 남은 둘레로 잡는다.
//   ③ 갈아타기: 여덟 프레임마다 지금 원을 감싸는 더 큰 원(원판 안의 손잡이 구멍에 붙었을 때의 진짜 테두리)을 찾아 본다.
const TAU = Math.PI * 2;
export class PlateTracker {
  // fixedR: 영상 전체에서 미리 정한 원판 반지름(화면 너비 기준 0~1 · estimateRadius). 주면 ① ③ 을 건너뛰고 그 크기만 찾는다.
  constructor(width = 160, fixedR = 0) { this.W = width; this.H = 0; this.fixedR = fixedR; this.reset(); }
  reset() { this.last = null; this.r = this.fixedR ? Math.round(this.fixedR * this.W) : 0; this.lost = 0; this.hist = []; this.vx = 0; this.vy = 0; this.n = 0; }
  get locked() { return this.r > 0; }

  // 윤곽 → 표 던지기. byVotes: 표의 절대 수(큰 원)를 우선, 아니면 둘레 대비 표(온전함)를 우선.
  search(cx, cy, win, radii, byVotes, minScore) {
    const W = this.W, H = this.H, gray = this.gray, acc = this.acc;
    const rMax = radii[radii.length - 1];
    const x0 = Math.max(1, Math.floor(cx - win - rMax)), x1 = Math.min(W - 2, Math.ceil(cx + win + rMax)), y0 = Math.max(1, Math.floor(cy - win - rMax)), y1 = Math.min(H - 2, Math.ceil(cy + win + rMax));
    const ex = [], ey = [], ux = [], uy = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * W + x;
      const gx = gray[i - W + 1] + 2 * gray[i + 1] + gray[i + W + 1] - gray[i - W - 1] - 2 * gray[i - 1] - gray[i + W - 1];
      const gy = gray[i + W - 1] + 2 * gray[i + W] + gray[i + W + 1] - gray[i - W - 1] - 2 * gray[i - W] - gray[i - W + 1];
      const m = Math.hypot(gx, gy); if (m < 60) continue;
      ex.push(x); ey.push(y); ux.push(gx / m); uy.push(gy / m);
    }
    if (ex.length < 20) return null;
    const wx0 = Math.max(2, Math.floor(cx - win)), wx1 = Math.min(W - 3, Math.ceil(cx + win)), wy0 = Math.max(2, Math.floor(cy - win)), wy1 = Math.min(H - 3, Math.ceil(cy + win));
    let best = null;
    for (const r of radii) {
      if (r < 5) continue;
      acc.fill(0);
      for (let k = 0; k < ex.length; k++) for (let s = -1; s <= 1; s += 2) {
        const ax = Math.round(ex[k] + s * r * ux[k]), ay = Math.round(ey[k] + s * r * uy[k]);
        if (ax < wx0 - 2 || ay < wy0 - 2 || ax > wx1 + 2 || ay > wy1 + 2) continue;
        acc[ay * W + ax]++;
      }
      const need = Math.max(3, r * 0.12);
      for (let y = wy0; y <= wy1; y++) for (let x = wx0; x <= wx1; x++) {
        const i = y * W + x; if (acc[i] < need) continue;
        let v = 0, mx = 0, my = 0;
        for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const c = acc[i + b * W + a]; v += c; mx += c * a; my += c * b; }
        const score = v / (TAU * r); // 둘레 길이 대비 표 (온전한 원이면 1 안팎)
        if (score < minScore) continue;
        const rank = byVotes ? v : score;
        if (!best || rank > best.rank) best = { x: x + mx / v, y: y + my / v, r, score, v, rank };
      }
    }
    return best;
  }

  // src: video · canvas. hint: { x, y } (0~1 · 손목 근처) 또는 null.
  // 돌려주는 값: { x, y, r, score, held?, searching? } — x · r 은 화면 너비 기준, y 는 화면 높이 기준 0~1. 못 찾으면 null.
  load(src) {
    const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height; if (!sw || !sh) return false;
    const W = this.W, H = Math.round((W * sh) / sw);
    if (!this.cv || this.H !== H) {
      this.H = H;
      this.cv = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(W, H) : Object.assign(document.createElement("canvas"), { width: W, height: H });
      this.g = this.cv.getContext("2d", { willReadFrequently: true }); this.gray = new Float32Array(W * H); this.acc = new Uint16Array(W * H);
    }
    this.g.drawImage(src, 0, 0, W, H);
    const d = this.g.getImageData(0, 0, W, H).data, gray = this.gray;
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = (d[p] * 2 + d[p + 1] * 5 + d[p + 2]) / 8;
    return true;
  }

  // 한 장에서 반지름별로 가장 강한 원 — 원판 크기를 정하는 데 쓴다. 돌려주는 값: [{ r, v, score, x, y }] (r · x 는 화면 너비 기준 0~1, y 는 높이 기준)
  candidates(src) {
    if (!this.load(src)) return [];
    const W = this.W, H = this.H, out = [];
    for (let r = Math.round(W * 0.1); r <= Math.round(W * 0.32); r += 2) {
      const b = this.search(W / 2, H / 2, Math.max(W, H) / 2, [r], true, 0.45);
      if (b) out.push({ r: r / W, v: b.v, score: b.score, x: b.x / W, y: b.y / H });
    }
    return out;
  }

  update(src, hint) {
    if (!this.load(src)) return null;
    const W = this.W, H = this.H;
    this.n++;
    const rLo = Math.round(W * 0.08), rHi = Math.round(W * 0.32), range = (a, b) => { const o = []; for (let r = a; r <= b; r++) o.push(r); return o; };

    if (!this.locked || !this.last || this.lost >= 12) { // ① 찾기
      if (this.fixedR) { // 크기를 아니까 화면 전체에서 그 크기의 원만 찾는다
        this.lost = 0; this.vx = this.vy = 0;
        const R = this.r, b = this.search(W / 2, H / 2, Math.max(W, H) / 2, [R - 2, R - 1, R, R + 1, R + 2], false, 0.45);
        if (!b) return null;
        this.last = { x: b.x / W, y: b.y / H, r: R / W, score: Math.round(b.score * 100) / 100 };
        return this.last;
      }
      if (this.locked) this.reset();
      if (!hint) return null;
      const best = this.search(hint.x * W, hint.y * H, W * 0.42, range(rLo, rHi), true, 0.4);
      this.hist.push(best); if (this.hist.length > 6) this.hist.shift();
      if (!best) return null;
      const same = this.hist.filter((h) => h && Math.abs(h.r - best.r) <= 2 && Math.hypot(h.x - best.x, h.y - best.y) < W * 0.12);
      if (same.length >= 4) { this.r = Math.round(same.map((h) => h.r).sort((a, b) => a - b)[same.length >> 1]); this.lost = 0; this.vx = this.vy = 0; }
      this.last = { x: best.x / W, y: best.y / H, r: best.r / W, score: Math.round(best.score * 100) / 100 };
      return this.locked ? this.last : { ...this.last, searching: true };
    }

    const cx = this.last.x * W + this.vx, cy = this.last.y * H + this.vy; // ② 따라가기
    const rs = this.fixedR ? [this.r - 2, this.r - 1, this.r, this.r + 1, this.r + 2] : [this.r - 1, this.r, this.r + 1];
    let best = this.search(cx, cy, W * 0.09 + this.lost * 2, rs, false, 0.3);
    if (!this.fixedR && this.n % 8 === 0 && this.r * 1.4 < rHi) { // ③ 갈아타기: 지금 원을 감싸는 더 큰 원
      const big = this.search(cx, cy, this.r * 1.6, range(Math.round(this.r * 1.4), rHi), true, 0.5);
      if (big && Math.hypot(big.x - cx, big.y - cy) < big.r - this.r * 0.5 && big.v > (best?.v ?? 0) * 1.3) { best = big; this.r = big.r; this.vx = this.vy = 0; }
    }
    if (!best) {
      this.lost++; this.vx *= 0.5; this.vy *= 0.5;
      return this.lost >= 12 ? null : { ...this.last, score: 0, held: true };
    }
    const nx = best.x / W, ny = best.y / H;
    this.vx = (nx - this.last.x) * W * 0.6; this.vy = (ny - this.last.y) * H * 0.6; this.lost = 0;
    this.last = { x: nx, y: ny, r: best.r / W, score: Math.round(best.score * 100) / 100 };
    return this.last;
  }
}

// 여러 장의 candidates() 를 모아 원판 반지름을 정한다: 반지름별 "표 수 × 나온 장 수" 가 가장 큰 크기.
//   원판은 거의 모든 장면에 같은 크기로 크게 나오고, 머리 · 구멍 · 조명 같은 원은 작거나 가끔만 나온다.
export function estimateRadius(perFrame) {
  const bins = new Map();
  for (const cands of perFrame) for (const c of cands) { const k = Math.round(c.r * 100); bins.set(k, (bins.get(k) ?? 0) + c.v * c.score); }
  let bestK = 0, bestV = 0;
  for (const [k, v] of bins) { const s = v + (bins.get(k - 1) ?? 0) * 0.5 + (bins.get(k + 1) ?? 0) * 0.5; if (s > bestV) { bestV = s; bestK = k; } }
  return bestK / 100;
}
