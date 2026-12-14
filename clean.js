// gymfix 뼈대 보정 — 자세 모델이 낸 관절 점을 "몸이 지킬 수밖에 없는 조건"으로 바로잡는다.
//   랙 기둥 · 안전바 · 원판이 다리를 가리면 모델이 발목 · 무릎을 엉뚱한 곳(가로 봉 등)에 찍는다. 옆모습 운동에서:
//   1) 발은 바닥에 붙어 있다  — 발 위치가 세트 대부분에서 한곳에 모여 있으면, 거기서 벗어난 프레임의 발은 그 자리로 되돌린다.
//   2) 뼈 길이는 변하지 않는다 — 정강이 · 허벅지 · 몸통 길이를 세트 중앙값으로 고정하고 발목에서부터 방향만 살려 다시 잇는다.
//   3) 한두 프레임 튄 값은 버린다 — 3프레임 중앙값 + 가벼운 평활.
// 저장한 좌표는 원본 그대로 두고, 읽을 때마다 이 보정을 거친다 (보정 방식이 바뀌면 지난 세트도 같이 좋아진다).
import { SIDE_IDX } from "./engine.js";

const med = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const NEAR = 0.2;   // 발이 "제자리"라고 볼 반경 (몸통 길이 대비)
const PLANTED = 0.25; // 발 자리로 볼 무리의 최소 크기 (프레임 비율)
// 발이 움직이는 운동 — 발을 한곳에 붙이지 않는다
const FEET_MOVE = new Set(["step_up", "leg_press", "leg_extension", "leg_curl", "dips", "hanging_leg_raise", "ab_wheel", "pull_up"]);
const LEN_TOL = 0.18, LEN_OK = 0.5; // 뼈 길이가 ±18% 안인 프레임이 절반 이상이면 길이 고정

export function cleanTrack(buffer, aspect = 9 / 16, view = "side", exerciseId = "") {
  const rows = new Int16Array(new Int16Array(buffer)), n = Math.floor(rows.length / 100);
  const info = { frames: n, planted: false, fixed: 0, lengths: false };
  if (n < 12 || view !== "side") return { buffer: rows.buffer, info };
  const o = (i, j) => i * 100 + 1 + j * 3;
  const X = (i, j) => (rows[o(i, j)] / 10000) * aspect, Y = (i, j) => rows[o(i, j) + 1] / 10000, V = (i, j) => rows[o(i, j) + 2];
  const put = (i, j, x, y) => { rows[o(i, j)] = Math.max(-32768, Math.min(32767, Math.round((x / aspect) * 10000))); rows[o(i, j) + 1] = Math.max(-32768, Math.min(32767, Math.round(y * 10000))); };
  const dist = (i, a, b) => Math.hypot(X(i, a) - X(i, b), Y(i, a) - Y(i, b));
  const all = Array.from({ length: n }, (_, i) => i);

  // 3) 먼저 튄 값 제거: 5프레임 중앙값 → [1 4 6 4 1] 평활 (몸 · 팔다리 점만). 30fps 에서 약 0.15초 — 반복 동작(1초 이상)은 그대로 남는다.
  for (let j = 11; j < 33; j++) for (const k of [0, 1]) {
    const v = all.map((i) => rows[o(i, j) + k]), at = (a, i) => a[Math.max(0, Math.min(n - 1, i))];
    const m = v.map((_, i) => [-2, -1, 0, 1, 2].map((d) => at(v, i + d)).sort((a, b) => a - b)[2]);
    for (let i = 0; i < n; i++) rows[o(i, j) + k] = Math.round((at(m, i - 2) + 4 * at(m, i - 1) + 6 * m[i] + 4 * at(m, i + 1) + at(m, i + 2)) / 16);
  }

  let worst = 0;
  for (const s of ["L", "R"]) {
    const J = SIDE_IDX[s];
    const torso = med(all.filter((i) => V(i, J.shoulder) >= 50 && V(i, J.hip) >= 50).map((i) => dist(i, J.shoulder, J.hip)));
    if (!(torso > 0.03)) continue;
    if (FEET_MOVE.has(exerciseId)) continue;
    // 1) 발: 발목 점이 모여 있는 무리를 찾는다. 무리가 둘이면(진짜 발 + 랙 가로 봉 등) 더 아래쪽이 바닥에 붙은 발이다.
    const r = NEAR * torso, px = all.map((i) => X(i, J.ankle)), py = all.map((i) => Y(i, J.ankle));
    const step = Math.max(1, Math.floor(n / 400)); let seed = -1;
    for (let i = 0; i < n; i += step) {
      let c = 0; for (let k = 0; k < n; k += step) if (Math.hypot(px[i] - px[k], py[i] - py[k]) < r) c++;
      if (c * step >= n * PLANTED && (seed < 0 || py[i] > py[seed] + r * 0.5)) seed = i;
    }
    if (seed < 0) continue; // 발이 한곳에 모여 있지 않다
    const first = all.filter((i) => Math.hypot(px[i] - px[seed], py[i] - py[seed]) < r), ax = med(first.map((i) => px[i])), ay = med(first.map((i) => py[i]));
    const near = all.filter((i) => Math.hypot(px[i] - ax, py[i] - ay) < r);
    if (near.length < n * PLANTED) continue;
    info.planted = true;
    const home = Object.fromEntries(["ankle", "heel", "toe"].map((k) => [k, [med(near.map((i) => X(i, J[k]))), med(near.map((i) => Y(i, J[k])))]]));
    const isNear = new Uint8Array(n); for (const i of near) isNear[i] = 1;
    let fixed = 0;
    // 발은 세트 내내 한 자리에 둔다. 발 점은 무릎을 굽히면 같이 떠서(뒤꿈치 들림 오탐과 같은 원인) 잰 값을 쓰면 발이 떨린다.
    for (let i = 0; i < n; i++) {
      if (!isNear[i]) fixed++;
      for (const k of ["ankle", "heel", "toe"]) put(i, J[k], home[k][0], home[k][1]);
    }
    worst = Math.max(worst, fixed / n);
    // 2) 뼈 길이: 발목 → 무릎 → 엉덩이 → 어깨 순으로 길이를 고정한다 (방향은 잰 값)
    const chain = [[J.ankle, J.knee], [J.knee, J.hip], [J.hip, J.shoulder]];
    const L = chain.map(([a, b]) => med(near.map((i) => dist(i, a, b))));
    const steady = chain.every(([a, b], c) => L[c] > 0.02 && near.filter((i) => Math.abs(dist(i, a, b) - L[c]) < LEN_TOL * L[c]).length >= near.length * LEN_OK);
    if (!steady) continue;
    info.lengths = true;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < chain.length; c++) {
        const [a, b] = chain[c], dx = X(i, b) - X(i, a), dy = Y(i, b) - Y(i, a), d = Math.hypot(dx, dy);
        if (!(d > 1e-4)) continue;
        const nx = X(i, a) + (dx / d) * L[c], ny = Y(i, a) + (dy / d) * L[c], mx = nx - X(i, b), my = ny - Y(i, b);
        put(i, b, nx, ny);
        if (b === J.shoulder) for (const k of ["elbow", "wrist", "ear"]) put(i, J[k], X(i, J[k]) + mx, Y(i, J[k]) + my); // 팔 · 머리는 어깨를 따라간다
      }
    }
  }
  info.fixed = Math.round(worst * 100) / 100;
  return { buffer: rows.buffer, info };
}

// 보정한 좌표를 프레임 단위 관절 목록으로 (엔진에 다시 넣을 때)
export function framesOf(buffer) {
  const rows = new Int16Array(buffer), n = Math.floor(rows.length / 100), out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = { t: rows[i * 100] / 100,
    lm: Array.from({ length: 33 }, (_, j) => ({ x: rows[i * 100 + 1 + j * 3] / 10000, y: rows[i * 100 + 2 + j * 3] / 10000, visibility: rows[i * 100 + 3 + j * 3] / 100 })) };
  return out;
}
