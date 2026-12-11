// gymfix 뼈대 다시보기 — 저장해 둔 관절 좌표(15fps)로 세트를 다시 그린다. 영상은 없다.
//   반복을 고르면 그 반복만 되풀이하고, 걸린 부위를 그때의 색으로 칠한다.
import { getTrack } from "./store.js";
import { Engine, SIDE_IDX, SEG_OF } from "./engine.js";
import { kinematics, fmtValue, METRIC_UI, PHASE, REP_LEVEL } from "./analysis.js";
import { ic } from "./icons.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const COLOR = { ok: "#22c55e", warn: "#facc15", bad: "#ef4444" };
const SEGMENTS = {
  torso: [["shoulder", "hip"]], thigh: [["hip", "knee"]],
  shin: [["knee", "ankle"], ["ankle", "heel"], ["heel", "toe"], ["ankle", "toe"]],
  arm: [["shoulder", "elbow"], ["elbow", "wrist"]],
};
// 몸 전체의 가는 선 (MediaPipe 33점 중 얼굴 · 손가락 제외)
const BODY = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32]];
const SPEEDS = [1, 0.5, 0.25], PAD = 0.35; // 반복 앞뒤로 조금 더 보여 준다 (초)

// 값마다 번호를 붙일 관절 (두 개면 그 사이)
const ANCHOR = {
  torsoLean: ["shoulder", "hip"], hipBelowKnee: ["hip"], kneeAngle: ["knee"], hipAngle: ["hip"], elbowAngle: ["elbow"], shoulderAngle: ["shoulder"],
  shinLean: ["knee", "ankle"], bodyLine: ["hip"], hipSag: ["hip"], neckLine: ["ear"], upperArmLean: ["elbow"], forearmLean: ["wrist"],
  heelLift: ["heel"], kneePastToe: ["knee"], wristFromMidfoot: ["wrist"], wristFromShoulder: ["wrist"],
  kneeValgus: ["knee"], shoulderTilt: ["shoulder"], hipShift: ["hip"], armAsym: ["wrist"], elbowAboveShoulder: ["elbow"], shrug: ["shoulder"], elbowFlare: ["elbow"], wristWidth: ["wrist"],
};
const heightCm = () => { try { return Number(JSON.parse(localStorage.getItem("gymfix.config"))?.heightCm) || 0; } catch { return 0; } };

let S = null; // 열려 있는 다시보기의 상태

export async function openReplay(rec) {
  const tr = rec.id === undefined ? null : await getTrack(rec.id).catch(() => null);
  const rows = tr ? new Int16Array(tr.data) : null, n = rows ? rows.length / 100 : 0;
  if (n < 2) { alert("이 세트는 뼈대 기록이 없습니다."); return false; }
  const T = new Float32Array(n); for (let i = 0; i < n; i++) T[i] = rows[i * 100] / 100;
  const aspect = rec.aspect || 9 / 16;
  // 더 잘 보인 쪽을 판정한 쪽으로 본다
  const visOf = (J) => { let a = 0; for (let i = 0; i < n; i += 3) for (const j of Object.values(J)) a += rows[i * 100 + 3 + j * 3]; return a; };
  const side = visOf(SIDE_IDX.L) >= visOf(SIDE_IDX.R) ? "L" : "R";
  // 화면에 맞출 범위 (보인 점만 · 가로는 영상 비율을 곱한다)
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) for (let j = 11; j < 33; j++) {
    if (rows[i * 100 + 3 + j * 3] < 40) continue;
    const x = (rows[i * 100 + 1 + j * 3] / 10000) * aspect, y = rows[i * 100 + 2 + j * 3] / 10000;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!Number.isFinite(x0)) { x0 = 0; x1 = aspect; y0 = 0; y1 = 1; }
  y0 -= 0.09; // 머리 자리
  const off = Number.isFinite(rec.trackT0) ? rec.trackT0 : null; // 엔진 시각 → 기록 시각
  const reps = off === null ? [] : (rec.reps ?? []).filter((r) => Number.isFinite(r.t0) && Number.isFinite(r.t1))
    .map((r) => ({ ...r, a: Math.max(0, r.t0 - off - PAD), b: Math.min(T[n - 1], r.t1 - off + PAD) })).filter((r) => r.b - r.a > 0.2);
  // 프레임마다 잰 값: 저장한 좌표를 엔진에 다시 흘려 넣는다 (운동 중 화면과 같은 계산)
  const eng = new Engine(rec.exerciseId), M = new Array(n);
  for (let i = 0; i < n; i++) {
    const lm = Array.from({ length: 33 }, (_, j) => ({ x: rows[i * 100 + 1 + j * 3] / 10000, y: rows[i * 100 + 2 + j * 3] / 10000, visibility: rows[i * 100 + 3 + j * 3] / 100 }));
    M[i] = eng.update(lm, T[i] * 1000, aspect).metrics;
  }
  const live = [];
  for (const f of eng.ex.faults) {
    if (REP_LEVEL.has(f.metric) || !ANCHOR[f.metric] || live.some((x) => x.metric === f.metric)) continue;
    if (M.filter((m) => Number.isFinite(m[f.metric])).length < n * 0.2) continue; // 거의 못 잰 값은 뺀다
    live.push({ metric: f.metric, f, name: (METRIC_UI[f.metric]?.[0] ?? f.metric).replace(/ \(.*\)$/, "") });
    if (live.length === 4) break;
  }
  const kin = kinematics(rec, tr.data, heightCm());
  S = { rec, rows, n, T, aspect, side, box: { x0, x1, y0, y1 }, reps, sel: -1, a: 0, b: T[n - 1], pos: 0, playing: true, speed: 0, last: 0, raf: 0, M, live, kin, front: eng.ex.view !== "side" };
  $("replayLive").innerHTML = (kin ? `<div class="spd"><b id="rlSpeed">0.00</b><span>m/s<small>${esc(kin.label)} 속도</small></span><i id="rlH"></i></div>` : "")
    + live.map((x, i) => `<div class="lv" data-i="${i}"><em>${i + 1}</em><span>${esc(x.name)}<small>${PHASE[x.f.phase] ? `${PHASE[x.f.phase]} ` : ""}목표 ${fmtValue(x.metric, x.f.warn)} ${x.f.op === ">" ? "이하" : "이상"}</small></span><b>–</b></div>`).join("");

  $("replayTitle").textContent = `${rec.name ?? "세트"}${rec.weight ? ` · ${rec.weight}kg` : ""}`;
  $("replayReps").innerHTML = `<button data-rep="-1">전체</button>` + reps.map((r, i) =>
    `<button data-rep="${i}" class="sev-${r.faults?.length ? (r.faults.some((f) => f.sev === "bad") ? "bad" : "warn") : "ok"}">${r.n}${r.partial ? "<small>부분</small>" : ""}</button>`).join("");
  $("replay").hidden = false;
  // 가장 점수가 낮은 반복부터 보여 준다 (볼 이유가 가장 큰 곳)
  const worst = reps.reduce((w, r, i) => (w < 0 || r.score < reps[w].score ? i : w), -1);
  select(worst >= 0 && reps[worst].score < 100 ? worst : -1);
  setPlaying(true); setSpeed(0);
  cancelAnimationFrame(S.raf); S.raf = requestAnimationFrame(tick);
  return true;
}

export function closeReplay() {
  if (!S) return;
  cancelAnimationFrame(S.raf); S = null; $("replay").hidden = true;
}

function select(i) {
  S.sel = i;
  const r = S.reps[i];
  S.a = r ? r.a : 0; S.b = r ? r.b : S.T[S.n - 1]; S.pos = S.a;
  for (const b of $("replayReps").children) { const on = Number(b.dataset.rep) === i; b.classList.toggle("on", on); if (on) b.scrollIntoView({ inline: "center", block: "nearest" }); }
  const hold = S.rec.holdTime && !S.rec.count;
  $("replayInfo").innerHTML = r
    ? `<b>${r.n}회째${r.partial ? " (부분)" : ""} · ${r.score}점</b>` + (r.faults?.length
      ? r.faults.map((f) => `<span class="sev-${f.sev}">${esc(f.label)}</span>`).join("")
      : `<span class="sev-ok">문제 없음</span>`)
    : `<b>세트 전체</b><span>${hold ? `${Math.round(S.rec.holdTime)}초` : `${S.rec.count ?? 0}회`}${S.rec.avg === null || S.rec.avg === undefined ? "" : ` · 평균 ${Math.round(S.rec.avg)}점`}</span>`
      + (S.reps.length ? "" : `<span>반복별 구간 정보가 없는 기록입니다</span>`);
  // 번호 색: 고른 반복에서 그 값이 받은 판정 (가장 나쁜 것)
  const rank = { ok: 0, warn: 1, bad: 2 };
  S.live.forEach((x, k) => {
    const cs = (r?.checks ?? []).filter((c) => c.metric === x.metric && c.sev !== "na");
    x.sev = cs.length ? cs.reduce((w, c) => (rank[c.sev] > rank[w] ? c.sev : w), "ok") : null;
    const el = $("replayLive").querySelector(`.lv[data-i="${k}"]`); if (el) el.className = `lv${x.sev ? ` sev-${x.sev}` : ""}`;
  });
  // 걸린 부위 색
  S.seg = {};
  if (r) for (const f of r.faults ?? []) { const k = SEG_OF[f.metric] ?? "torso"; if (S.seg[k] !== "bad") S.seg[k] = f.sev; }
}
function setPlaying(p) { S.playing = p; S.last = 0; $("replayPlay").innerHTML = ic(p ? "pause" : "play"); $("replayPlay").setAttribute("aria-label", p ? "멈춤" : "재생"); }
function setSpeed(k) { S.speed = k; $("replaySpeed").textContent = SPEEDS[k] === 1 ? "1배속" : `${SPEEDS[k]}배속`; }

// 시각 t 의 관절 33점 (앞뒤 프레임 사이를 잇는다)
function poseAt(t) {
  const { T, n, rows, aspect } = S;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
  const k = T[hi] > T[lo] ? Math.min(1, Math.max(0, (t - T[lo]) / (T[hi] - T[lo]))) : 0;
  const out = new Array(33);
  for (let j = 0; j < 33; j++) {
    const a = lo * 100 + 1 + j * 3, b = hi * 100 + 1 + j * 3;
    out[j] = { x: ((rows[a] + (rows[b] - rows[a]) * k) / 10000) * aspect, y: (rows[a + 1] + (rows[b + 1] - rows[a + 1]) * k) / 10000, v: Math.min(rows[a + 2], rows[b + 2]) };
  }
  return out;
}

// 시각 t 에 가장 가까운 프레임의 값
function metricsAt(t) {
  const { T, n, M } = S; let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
  return t - T[lo] <= T[hi] - t ? [M[lo], M[hi]] : [M[hi], M[lo]];
}
function kinAt(t) {
  const s = S.kin.series; let lo = 0, hi = s.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m].t <= t) lo = m; else hi = m; }
  const k = s[hi].t > s[lo].t ? Math.min(1, Math.max(0, (t - s[lo].t) / (s[hi].t - s[lo].t))) : 0;
  return { h: s[lo].h + (s[hi].h - s[lo].h) * k, v: s[lo].v + (s[hi].v - s[lo].v) * k };
}
function updateLive() {
  const [a, b] = metricsAt(S.pos), box = $("replayLive");
  S.live.forEach((x, k) => {
    const v = Number.isFinite(a[x.metric]) ? a[x.metric] : b[x.metric];
    const el = box.querySelector(`.lv[data-i="${k}"] b`); if (el) el.textContent = fmtValue(x.metric, v).replace(" ", "");
  });
  if (S.kin) { const q = kinAt(S.pos); $("rlSpeed").textContent = `${q.v > 0.005 ? "+" : ""}${q.v.toFixed(2)}`; $("rlH").textContent = `${S.kin.axis === "y" ? "높이" : "위치"} ${Math.round(q.h)}cm`; }
}

function tick(now) {
  if (!S) return;
  if (S.playing) {
    if (S.last) S.pos += ((now - S.last) / 1000) * SPEEDS[S.speed];
    S.last = now;
    if (S.pos > S.b) S.pos = S.a;
  }
  draw(); updateLive();
  const bar = $("replayBar"); if (document.activeElement !== bar || S.playing) bar.value = String(Math.round(((S.pos - S.a) / (S.b - S.a || 1)) * 1000));
  $("replayTime").textContent = `${(S.pos - S.a).toFixed(1)} / ${(S.b - S.a).toFixed(1)}초`;
  S.raf = requestAnimationFrame(tick);
}

function draw() {
  const cv = $("replayCanvas"), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const c = cv.getContext("2d"), { box } = S;
  c.clearRect(0, 0, cv.width, cv.height);
  const m = 28 * dpr, sc = Math.min((cv.width - m * 2) / (box.x1 - box.x0 || 1), (cv.height - m * 2) / (box.y1 - box.y0 || 1));
  const ox = (cv.width - (box.x1 - box.x0) * sc) / 2, oy = cv.height - m - (box.y1 - box.y0) * sc;
  const X = (p) => ox + (p.x - box.x0) * sc, Y = (p) => oy + (p.y - box.y0) * sc;
  // 바닥선
  c.strokeStyle = "rgba(255,255,255,.12)"; c.lineWidth = 2 * dpr; c.beginPath(); c.moveTo(m / 2, cv.height - m + 6 * dpr); c.lineTo(cv.width - m / 2, cv.height - m + 6 * dpr); c.stroke();
  const J = SIDE_IDX[S.side];
  // 따라가는 점(손 = 바, 없으면 엉덩이)이 지나간 길 (지금 구간의 처음부터 현재까지)
  const pj = J[S.kin?.joint ?? "hip"];
  c.strokeStyle = "rgba(255,255,255,.28)"; c.lineWidth = 2 * dpr; c.setLineDash([4 * dpr, 6 * dpr]); c.beginPath();
  for (let t = S.a, first = true; t <= S.pos; t += 1 / 15) { const p = poseAt(t)[pj]; if (first) { c.moveTo(X(p), Y(p)); first = false; } else c.lineTo(X(p), Y(p)); }
  c.stroke(); c.setLineDash([]);

  const lm = poseAt(S.pos), seen = (p) => p.v >= 40;
  const line = (a, b) => { c.beginPath(); c.moveTo(X(a), Y(a)); c.lineTo(X(b), Y(b)); c.stroke(); };
  c.lineCap = "round"; c.lineWidth = 3 * dpr;
  for (const [a, b] of BODY) { c.strokeStyle = seen(lm[a]) && seen(lm[b]) ? "rgba(255,255,255,.4)" : "rgba(160,160,160,.16)"; line(lm[a], lm[b]); }
  // 머리
  const ear = lm[S.side === "L" ? 7 : 8], sh = lm[J.shoulder], hr = Math.max(10 * dpr, Math.hypot(X(sh) - X(lm[J.hip]), Y(sh) - Y(lm[J.hip])) * 0.15);
  if (seen(ear)) { c.strokeStyle = "rgba(255,255,255,.4)"; c.beginPath(); c.arc(X(ear), Y(ear), hr, 0, Math.PI * 2); c.stroke(); }
  // 판정한 쪽: 굵게 · 걸린 부위는 그 색
  const inRep = S.sel >= 0;
  for (const [seg, pairs] of Object.entries(SEGMENTS)) {
    const sev = S.seg[seg];
    c.strokeStyle = sev ? COLOR[sev] : inRep ? COLOR.ok : "#f5f5f5";
    c.lineWidth = (sev === "bad" ? 10 : 8) * dpr;
    for (const [a, b] of pairs) if (seen(lm[J[a]]) && seen(lm[J[b]])) line(lm[J[a]], lm[J[b]]);
  }
  c.fillStyle = "#ffffff";
  for (const i of Object.values(J)) if (seen(lm[i])) { c.beginPath(); c.arc(X(lm[i]), Y(lm[i]), 5.5 * dpr, 0, Math.PI * 2); c.fill(); }
  // 번호 붙은 측정점: 아래 숫자 패널의 번호와 같다. 몸 바깥쪽으로 빼서 그린다.
  const core = [lm[J.shoulder], lm[J.hip]].filter(seen); if (!core.length) return;
  const cx = core.reduce((a, p) => a + X(p), 0) / core.length, cy = core.reduce((a, p) => a + Y(p), 0) / core.length;
  const placed = [];
  S.live.forEach((x, k) => {
    const ps = ANCHOR[x.metric].map((name) => lm[J[name]]).filter(seen); if (!ps.length) return;
    const ax = ps.reduce((a, p) => a + X(p), 0) / ps.length, ay = ps.reduce((a, p) => a + Y(p), 0) / ps.length;
    let dx = ax - cx, dy = ay - cy; const d = Math.hypot(dx, dy);
    if (d < 12 * dpr) { dx = 1; dy = 0; } else { dx /= d; dy /= d; }
    if (Math.abs(dx) < 0.5) { dx = (dx >= 0 ? 1 : -1) * 0.8; dy *= 0.6; } // 위아래로만 빠지면 뼈대와 겹친다 → 옆으로
    let bx = ax + dx * 34 * dpr, by = ay + dy * 34 * dpr;
    for (const q of placed) if (Math.hypot(bx - q.x, by - q.y) < 26 * dpr) by += 26 * dpr; // 번호끼리 겹치면 아래로
    placed.push({ x: bx, y: by });
    const col = x.sev ? COLOR[x.sev] : "#f5f5f5", r = 11 * dpr;
    c.strokeStyle = col; c.lineWidth = 2 * dpr; c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
    c.fillStyle = col; c.beginPath(); c.arc(bx, by, r, 0, Math.PI * 2); c.fill();
    c.fillStyle = "#121212"; c.font = `800 ${13 * dpr}px system-ui, sans-serif`; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(String(k + 1), bx, by + dpr * 0.5);
  });
}

// 버튼은 한 번만 건다
export function initReplay() {
  $("replayBack").onclick = closeReplay;
  $("replayReps").onclick = (ev) => { const b = ev.target.closest("button"); if (b && S) { select(Number(b.dataset.rep)); setPlaying(true); } };
  $("replayPlay").onclick = () => S && setPlaying(!S.playing);
  $("replaySpeed").onclick = () => S && setSpeed((S.speed + 1) % SPEEDS.length);
  $("replayBar").oninput = (ev) => { if (!S) return; setPlaying(false); S.pos = S.a + (Number(ev.target.value) / 1000) * (S.b - S.a); };
}
