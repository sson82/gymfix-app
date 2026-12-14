// gymfix 다시보기 — 세트 영상(있으면) 위에 뼈대를 겹쳐 그리고, 옆에 내 동작을 입힌 3D 인형을 같이 돌린다.
//   영상이 없는 기록은 저장해 둔 관절 좌표(15fps)로 뼈대만 그린다.
//   반복을 고르면 그 반복만 되풀이하고, 걸린 부위를 그때의 색으로 칠한다.
import { getTrack, getVideo } from "./store.js";
import { drawMyPose, musclesOf, MUSCLE_KO } from "./man3d.js";
import { Engine, SIDE_IDX, SEG_OF } from "./engine.js";
import { kinematics, fmtValue, METRIC_UI, PHASE, REP_LEVEL } from "./analysis.js";
import { ic } from "./icons.js";
import { cleanTrack } from "./clean.js";
import { EXERCISES } from "./exercises.js";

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

// 녹화한 영상은 길이 정보가 없어 그대로는 원하는 곳으로 못 넘긴다 → 끝까지 한 번 넘겨 길이를 알아낸다
async function loadVideo(blob) {
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = URL.createObjectURL(blob);
  const ok = await new Promise((res) => { v.onloadeddata = () => res(true); v.onerror = () => res(false); setTimeout(() => res(v.readyState >= 2), 4000); });
  if (!ok) { URL.revokeObjectURL(v.src); return null; }
  if (!Number.isFinite(v.duration)) {
    await new Promise((res) => { v.ondurationchange = () => Number.isFinite(v.duration) && res(); v.currentTime = 1e7; setTimeout(res, 2500); });
    v.ondurationchange = null; v.currentTime = 0;
  }
  return v;
}

export async function openReplay(rec) {
  const tr = rec.id === undefined ? null : await getTrack(rec.id).catch(() => null);
  const exDef = EXERCISES.find((e) => e.id === rec.exerciseId);
  const cleaned = tr ? cleanTrack(tr.data, rec.aspect || 9 / 16, exDef?.view ?? "side", exDef?.variantOf ?? rec.exerciseId) : null; // 랙 · 원판에 가려 튄 점을 바로잡은 좌표
  const rows = cleaned ? new Int16Array(cleaned.buffer) : null, n = rows ? rows.length / 100 : 0;
  if (n < 2) { alert("이 세트는 뼈대 기록이 없습니다."); return false; }
  const T = new Float32Array(n); for (let i = 0; i < n; i++) T[i] = rows[i * 100] / 100;
  const aspect = rec.aspect || 9 / 16;
  // 더 잘 보인 쪽을 판정한 쪽으로 본다
  const visOf = (J) => { let a = 0; for (let i = 0; i < n; i += 3) for (const j of Object.values(J)) a += rows[i * 100 + 3 + j * 3]; return a; };
  const side = visOf(SIDE_IDX.L) >= visOf(SIDE_IDX.R) ? "L" : "R";
  const off = Number.isFinite(rec.trackT0) ? rec.trackT0 : null; // 엔진 시각 → 기록 시각
  const reps = off === null ? [] : (rec.reps ?? []).filter((r) => Number.isFinite(r.t0) && Number.isFinite(r.t1))
    .map((r) => ({ ...r, a: Math.max(0, r.t0 - off - PAD), b: Math.min(T[n - 1], r.t1 - off + PAD) })).filter((r) => r.b - r.a > 0.2);
  // 화면에 맞출 범위: 운동한 구간에서 또렷이 보인 몸통 · 팔다리 점의 2~98% 지점 (잘못 잡힌 점 하나가 화면을 넓혀 몸이 작아지지 않게)
  const xs = [], ys = [], inRep = (t) => !reps.length || reps.some((r) => t >= r.a && t <= r.b);
  for (let i = 0; i < n; i++) { if (!inRep(T[i])) continue; for (let j = 11; j < 33; j++) {
    if ((j >= 17 && j <= 22) || rows[i * 100 + 3 + j * 3] < 60) continue; // 손가락 점은 뺀다
    xs.push((rows[i * 100 + 1 + j * 3] / 10000) * aspect); ys.push(rows[i * 100 + 2 + j * 3] / 10000);
  } }
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  const qt = (s, q) => s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * q)))];
  let x0 = 0, x1 = aspect, y0 = 0, y1 = 1;
  if (rec.plate?.t?.length && xs.length > 20) { // 원판(바)도 화면 안에 들어오게
    const pr = (rec.plate.r || 0) * aspect;
    rec.plate.t.forEach((t, k) => { if (inRep(t / 100)) { xs.push((rec.plate.x[k] / 10000) * aspect); ys.push(rec.plate.y[k] / 10000 - pr, rec.plate.y[k] / 10000 + pr); } });
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  }
  if (xs.length > 20) { x0 = qt(xs, 0.02); x1 = qt(xs, 0.98); y0 = qt(ys, 0.02); y1 = qt(ys, 0.98); const mx = (x1 - x0) * 0.12 + 0.02, my = (y1 - y0) * 0.06 + 0.01; x0 -= mx; x1 += mx; y1 += my; y0 -= my + (y1 - y0) * 0.16; } // 위쪽은 머리 자리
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
    const cks = (rec.reps ?? []).map((r) => r.checks?.find((c) => c.tag === f.tag && c.metric === f.metric)).filter(Boolean);
    live.push({ metric: f.metric, f, name: (METRIC_UI[f.metric]?.[0] ?? f.metric).replace(/ \(.*\)$/, ""), own: [...cks].reverse().find((c) => c.personal), learning: cks.length > 0 && cks.every((c) => c.learning) });
    if (live.length === 4) break;
  }
  const kin = kinematics(rec, tr.data, heightCm());
  // 보는 방향: 발끝이 뒤꿈치보다 화면 오른쪽이면 오른쪽을 본다 (없으면 코와 어깨)
  const Jn = SIDE_IDX[side]; let face = 0;
  for (let i = 0; i < n; i += 2) { const q = (j) => rows[i * 100 + 1 + j * 3], vv = (j) => rows[i * 100 + 3 + j * 3]; if (vv(Jn.toe) >= 40 && vv(Jn.heel) >= 40) face += q(Jn.toe) - q(Jn.heel); else if (vv(0) >= 40 && vv(Jn.shoulder) >= 40) face += (q(0) - q(Jn.shoulder)) * 0.5; }
  const vid = await getVideo(rec.id).catch(() => null), video = vid?.blob ? await loadVideo(vid.blob).catch(() => null) : null;
  if (S) closeReplay();
  S = { rec, rows, n, T, aspect, side, box: { x0, x1, y0, y1 }, reps, sel: -1, a: 0, b: T[n - 1], pos: 0, playing: true, speed: 0, last: 0, raf: 0, M, live, kin, front: eng.ex.view !== "side",
    face: face >= 0 ? 1 : -1, video, blob: vid?.blob ?? null, lead: vid?.lead ?? 0, ex: eng.ex, muscles: musclesOf(eng.ex.id, eng.ex.group), last3d: 0, heatKey: "" };
  $("replayStage").className = aspect < 1 ? "row" : "col";
  $("replay3d").style.transform = S.face < 0 ? "scaleX(-1)" : ""; // 영상 속 내가 보는 쪽과 같은 쪽을 보게
  $("replayShare").hidden = !S.blob;
  $("replayNote").textContent = (cleaned.info.fixed >= 0.2 ? `이 세트는 프레임의 ${Math.round(cleaned.info.fixed * 100)}%에서 다리 인식이 튀어 보정했습니다(랙 · 원판에 가려진 것으로 보임). 숫자의 믿을 만한 정도가 낮습니다. ` : "") + (video ? "" : "영상이 없는 기록이라 뼈대만 보여 줍니다. ") + (S.front ? "정면 촬영 운동은 인형이 동작 진행도만 따라갑니다. " : "") + "빨간 부위는 관절 움직임으로 추정한 값입니다(근육을 직접 잰 것이 아님).";
  $("replayLive").innerHTML = (kin ? `<div class="spd"><b id="rlSpeed">0.00</b><span>m/s<small>${esc(kin.label)} 속도</small></span><i id="rlH"></i></div>` : "")
    + live.map((x, i) => `<div class="lv" data-i="${i}"><em>${i + 1}</em><span>${esc(x.name)}<small>${PHASE[x.f.phase] ? `${PHASE[x.f.phase]} ` : ""}${x.own ? `내 최대 ${fmtValue(x.metric, x.own.ref)} 기준` : x.learning ? "내 가동범위 재는 중" : `목표 ${fmtValue(x.metric, x.f.warn)} ${x.f.op === ">" ? "이하" : "이상"}`}</small></span><b>–</b></div>`).join("");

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
  cancelAnimationFrame(S.raf);
  if (S.video) { S.video.pause(); URL.revokeObjectURL(S.video.src); S.video.removeAttribute("src"); S.video.load(); }
  S = null; $("replay").hidden = true;
}

// 시각 t 의 내 자세 각도 (옆모습): 0 = 아래 · 90 = 앞 · 180 = 위. 앞뒤 프레임과 평균해 떨림을 줄인다.
function anglesAt(t) {
  const a = poseAt(Math.max(0, t - 0.07)), b = poseAt(t), c = poseAt(Math.min(S.T[S.n - 1], t + 0.07));
  const p = (j) => ({ x: (a[j].x + b[j].x + c[j].x) / 3, y: (a[j].y + b[j].y + c[j].y) / 3, v: Math.min(a[j].v, b[j].v, c[j].v) });
  const deg = (x, y) => (Math.atan2(x, y) * 180) / Math.PI;
  const seg = (i, j) => { const u = p(i), w = p(j); return u.v >= 35 && w.v >= 35 ? deg(S.face * (w.x - u.x), w.y - u.y) : NaN; };
  const sideOf = (J) => ({ H: seg(J.hip, J.knee), S: seg(J.knee, J.ankle), U: seg(J.shoulder, J.elbow), F: seg(J.elbow, J.wrist) });
  const J = SIDE_IDX[S.side], O = SIDE_IDX[S.side === "L" ? "R" : "L"], hp = p(J.hip), sh = p(J.shoulder);
  return { T: hp.v >= 35 && sh.v >= 35 ? deg(S.face * (sh.x - hp.x), -(sh.y - hp.y)) : NaN, near: sideOf(J), far: sideOf(O) };
}
// 반복 진행도 (0 = 시작 자세 · 1 = 끝 지점): 횟수를 세는 값이 어디까지 갔는지
function progressAt(t) {
  const r = S.ex.rep; if (r.metric === "hold") return 1;
  const [m1, m2] = metricsAt(t), v = Number.isFinite(m1[r.metric]) ? m1[r.metric] : m2[r.metric];
  return Number.isFinite(v) ? Math.min(1, Math.max(0, (v - r.rest) / (r.peak - r.rest))) : 0;
}
function draw3d(now) {
  if (now - S.last3d < 33) return; S.last3d = now;
  const cv = $("replay3d"), dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (!w || !h) return;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const k = progressAt(S.pos), lv = Math.round(k * 2);
  // 주로 쓰는 부위는 1~3 단계, 돕는 부위는 0~2 단계. 가동범위가 모자란 반복은 한 단계 낮춘다.
  const short = S.sel >= 0 && (S.reps[S.sel].partial || (S.reps[S.sel].faults ?? []).some((f) => f.tag === "depth" || f.tag === "partial"));
  const heat = new Map(S.muscles.map((m, i) => [m, Math.max(0, (i ? lv : lv + 1) - (short && lv ? 1 : 0))]));
  drawMyPose(cv, S.ex.id, S.ex.group, k, S.front ? null : anglesAt(S.pos), heat, /elbow|shoulder|arm|wrist/i.test(S.ex.rep.metric), !S.front);
  const key = [...heat].join("|") + short;
  if (key !== S.heatKey) {
    S.heatKey = key;
    $("replayStim").innerHTML = S.muscles.map((m) => `<span><u class="lv${heat.get(m)}"></u>${MUSCLE_KO[m]}</span>`).join("") + (short ? `<em>가동범위가 짧아 자극이 덜 걸린 반복</em>` : "");
  }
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
// 원판 중심(바 끝) — 기록한 시각 사이는 잇고, 0.4초 넘게 끊긴 곳은 없음
function plateAt(t) {
  const p = S.rec.plate; if (!p?.t?.length) return null;
  const tt = t * 100; let lo = 0, hi = p.t.length - 1;
  if (tt < p.t[0] - 20 || tt > p.t[hi] + 20) return null;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p.t[m] <= tt) lo = m; else hi = m; }
  if (p.t[hi] - p.t[lo] > 40) return null;
  const k = p.t[hi] > p.t[lo] ? Math.min(1, Math.max(0, (tt - p.t[lo]) / (p.t[hi] - p.t[lo]))) : 0;
  return { x: ((p.x[lo] + (p.x[hi] - p.x[lo]) * k) / 10000) * S.aspect, y: (p.y[lo] + (p.y[hi] - p.y[lo]) * k) / 10000 };
}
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
    const v = S.video, p = v && !v.paused && !v.seeking && v.readyState >= 2 ? v.currentTime - S.lead : NaN;
    if (Number.isFinite(p) && Math.abs(p - S.pos) < 0.4) S.pos = p; // 영상이 돌고 있으면 영상 시각을 따른다
    else if (S.last) S.pos += ((now - S.last) / 1000) * SPEEDS[S.speed];
    S.last = now;
    if (S.pos > S.b) S.pos = S.a;
  }
  if (S.video) { // 영상을 지금 위치에 맞춘다
    const v = S.video, want = Math.max(0, S.pos + S.lead);
    if (S.playing) { v.playbackRate = SPEEDS[S.speed]; if (v.paused) v.play().catch(() => {}); if (Math.abs(v.currentTime - want) > 0.4 && !v.seeking) v.currentTime = want; }
    else { if (!v.paused) v.pause(); if (Math.abs(v.currentTime - want) > 0.04 && !v.seeking) v.currentTime = want; }
  }
  draw(); draw3d(now); updateLive();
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
  if (S.video && S.video.readyState >= 2) { // 영상: 뼈대와 같은 자리 · 같은 크기로 (몸 둘레만 잘라 보여 준다)
    c.drawImage(S.video, X({ x: 0 }), Y({ y: 0 }), S.aspect * sc, sc);
    c.fillStyle = "rgba(0,0,0,.18)"; c.fillRect(0, 0, cv.width, cv.height);
  } else { // 바닥선
    c.strokeStyle = "rgba(255,255,255,.12)"; c.lineWidth = 2 * dpr; c.beginPath(); c.moveTo(m / 2, cv.height - m + 6 * dpr); c.lineTo(cv.width - m / 2, cv.height - m + 6 * dpr); c.stroke();
  }
  const J = SIDE_IDX[S.side];
  // 따라가는 점(손 = 바, 없으면 엉덩이)이 지나간 길 (지금 구간의 처음부터 현재까지)
  const usePlate = S.kin?.joint === "plate", pj = J[usePlate ? "hip" : S.kin?.joint ?? "hip"];
  const at = (t) => (usePlate ? plateAt(t) : poseAt(t)[pj]);
  c.strokeStyle = usePlate ? "rgba(244,63,94,.55)" : "rgba(255,255,255,.28)"; c.lineWidth = 2 * dpr; c.setLineDash([4 * dpr, 6 * dpr]); c.beginPath();
  for (let t = S.a, first = true; t <= S.pos; t += 1 / 15) { const p = at(t); if (!p) { first = true; continue; } if (first) { c.moveTo(X(p), Y(p)); first = false; } else c.lineTo(X(p), Y(p)); }
  c.stroke(); c.setLineDash([]);
  if (usePlate) { const p = plateAt(S.pos); if (p) { // 원판 테두리와 중심(= 바 끝)
    c.strokeStyle = "#f43f5e"; c.lineWidth = 3 * dpr; c.beginPath(); c.arc(X(p), Y(p), (S.rec.plate.r || 0) * S.aspect * sc, 0, Math.PI * 2); c.stroke();
    c.fillStyle = "#f43f5e"; c.beginPath(); c.arc(X(p), Y(p), 5 * dpr, 0, Math.PI * 2); c.fill();
  } }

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
  // 세트 영상을 파일로 내보낸다 (공유 시트가 있으면 공유, 없으면 내려받기)
  $("replayShare").onclick = async () => {
    if (!S?.blob) return;
    const ext = /mp4/.test(S.blob.type) ? "mp4" : "webm", name = `gymfix-${S.rec.exerciseId}-${S.rec.day ?? ""}-set${S.rec.setNo ?? ""}.${ext}`;
    const file = new File([S.blob], name, { type: S.blob.type || "video/webm" });
    try { if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; } } catch (e) { if (e?.name === "AbortError") return; }
    const a = document.createElement("a"); a.href = URL.createObjectURL(S.blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $("replayReps").onclick = (ev) => { const b = ev.target.closest("button"); if (b && S) { select(Number(b.dataset.rep)); setPlaying(true); } };
  $("replayPlay").onclick = () => S && setPlaying(!S.playing);
  $("replaySpeed").onclick = () => S && setSpeed((S.speed + 1) % SPEEDS.length);
  $("replayBar").oninput = (ev) => { if (!S) return; setPlaying(false); S.pos = S.a + (Number(ev.target.value) / 1000) * (S.b - S.a); };
}
