// gymfix 공통 엔진 — exercises.js 의 운동 정의만 읽고 돈다. DOM 을 쓰지 않는다 (node 에서 시험 가능).
//   관절 좌표 ▶ 떨림 보정 ▶ 값 계산 ▶ 반복 세기 ▶ 결함 판정(실시간 · 반복 끝) ▶ 점수
import { EXERCISES, TAGS } from "./exercises.js";

export const VIS_MIN = 0.5;
const FOOT_VIS = 0.8;      // 발(뒤꿈치 · 발끝)은 이 이상 보일 때만 판정
const FOOT_MIN_LEN = 0.1;  // 발 길이가 화면 높이의 10% 미만이면 발 판정 안 함 ("더 가까이")
const OBLIQUE_MAX = 0.45;  // 어깨 가로 폭 ÷ 몸통 길이가 이보다 크면 옆모습이 아님

// BlazePose 관절 번호
const IDX = {
  L: { ear: 7, shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 },
  R: { ear: 8, shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 },
};
export const SIDE_IDX = IDX;

// 여러 문제가 겹치면 위에 있는 것부터 말한다
const PRIORITY = ["heel", "backRound", "valgus", "lean", "hipFirst", "sag", "pike", "hyperext", "barPath", "neck",
  "kneeFwd", "swing", "shift", "tilt", "asym", "elbow", "shrug", "depth", "lockout", "bounce", "fast", "partial"];
const prio = (tag) => { const i = PRIORITY.indexOf(tag); return i < 0 ? 99 : i; };

// 값 → 색을 바꿀 몸 부위
export const SEG_OF = {
  torsoLean: "torso", neckLine: "torso", hipSag: "torso", torsoSwing: "torso", hipRiseLead: "torso",
  shoulderTilt: "torso", hipShift: "torso", shrug: "torso", bodyLine: "torso",
  hipBelowKnee: "thigh", kneeValgus: "thigh", hipAngle: "thigh", kneeAngle: "thigh",
  heelLift: "shin", kneePastToe: "shin", shinLean: "shin",
  elbowAngle: "arm", upperArmLean: "arm", forearmLean: "arm", shoulderAngle: "arm", wristFromMidfoot: "arm",
  wristFromShoulder: "arm", armAsym: "arm", elbowAboveShoulder: "arm", elbowFlare: "arm", wristWidth: "arm",
};
const REP_LEVEL = new Set(["rom", "tempoDown", "tempoUp", "pauseBottom", "torsoSwing", "hipRiseLead"]);

// 반복 세기 기준 (p = 주 관절각을 0(시작 자세)~1(끝 지점)로 바꾼 값)
const P_START = 0.3, P_REST = 0.2, P_COUNT = 0.35, P_FULL = 0.6;
const SCORE_BAD = 20, SCORE_WARN = 8;

// ---------- 기하 ----------
const deg = (r) => (r * 180) / Math.PI;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });
function angle(a, b, c) { // b 에서의 각
  const u = sub(a, b), w = sub(c, b);
  const d = Math.hypot(u.x, u.y) * Math.hypot(w.x, w.y);
  if (!d) return NaN;
  return deg(Math.acos(Math.max(-1, Math.min(1, (u.x * w.x + u.y * w.y) / d))));
}
const ok = (...ps) => ps.every((p) => p && p.v >= VIS_MIN);
const median = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };

// ---------- 떨림 보정 (One Euro) ----------
class OneEuro {
  constructor(minCutoff = 1.2, beta = 2.0, dCutoff = 1.0) { Object.assign(this, { minCutoff, beta, dCutoff, x: null, dx: 0, t: 0 }); }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  next(x, t) {
    if (this.x === null) { this.x = x; this.t = t; return x; }
    const dt = Math.max(1e-3, t - this.t); this.t = t;
    const dx = (x - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (dx - this.dx);
    this.x += OneEuro.alpha(this.minCutoff + this.beta * Math.abs(this.dx), dt) * (x - this.x);
    return this.x;
  }
}

export function listExercises() { return EXERCISES; }

export class Engine {
  constructor(exerciseId = "back_squat") { this.setExercise(exerciseId); }

  setExercise(id) {
    this.ex = EXERCISES.find((e) => e.id === id) ?? EXERCISES[0];
    this.personal = {}; this.depthMode = "mine"; this.learn = {}; this.muted = new Set();
    this.reset();
  }

  // ---------- 내 가동범위 ----------
  // 깊이(가동범위)는 뼈 길이 · 관절 유연성에 따라 사람마다 다르다. "평행까지" 같은 절대 기준 대신
  // 이 사람이 실제로 낸 가장 깊은 값(personal)을 기준으로, 그보다 얕아질 때만 알린다. mode "std" 면 표준 기준 그대로.
  setPersonal(p = {}, mode = "mine") { this.personal = { ...p }; this.depthMode = mode === "std" ? "std" : "mine"; this.learn = {}; }
  depthRule(f) {
    if (f.tag !== "depth" || this.depthMode !== "mine") return f;
    const deeper = f.op === "<" ? Math.max : Math.min, seen = this.learn[f.metric] ?? [];
    let ref = this.personal[f.metric];
    if (seen.length >= 2) { const best = seen.reduce((a, v) => deeper(a, v)); ref = Number.isFinite(ref) ? deeper(ref, best) : best; }
    if (!Number.isFinite(ref)) return null; // 아직 이 사람의 깊이를 모른다 → 처음 두 번은 재기만 한다
    const gap = Math.abs(f.warn - f.bad) || 1, s = f.op === "<" ? -1 : 1, lim = f.op === "<" ? Math.min : Math.max;
    // 내 최대에서 조금(gap 의 절반) 얕아지면 경계, 많이(1.5배) 얕아지면 수정 필요. 표준 기준보다 엄격해지지는 않는다.
    return { ...f, warn: lim(ref + s * gap * 0.5, f.warn), bad: lim(ref + s * gap * 1.5, f.bad), ref, personal: true };
  }
  // 부분 반복으로 볼 선: 내 최대 진행도의 70% (표준 0.6 보다 높아지지는 않고, 0.4 아래로 내려가지도 않는다)
  pFull() { const m = this.personal.__maxP; return this.depthMode === "mine" && Number.isFinite(m) ? Math.max(0.4, Math.min(P_FULL, m * 0.7)) : P_FULL; }
  // 세트가 끝난 뒤 저장할 내 가동범위: 이번 세트에서 깊은 쪽 25% 지점. 더 깊어졌으면 바로 올리고, 얕아졌으면 천천히(20%) 따라간다.
  personalOut() {
    const out = { ...this.personal };
    for (const [m, vals] of Object.entries(this.learn)) {
      if (vals.length < 2) continue;
      const f = this.ex.faults.find((x) => x.tag === "depth" && x.metric === m), up = !f || f.op === "<";
      const s = [...vals].sort((a, b) => a - b), cand = s[Math.round((s.length - 1) * (up ? 0.75 : 0.25))], old = out[m];
      out[m] = round(!Number.isFinite(old) ? cand : (up ? cand > old : cand < old) ? cand : old * 0.8 + cand * 0.2);
    }
    return out;
  }

  reset() {
    this.filters = Array.from({ length: 33 }, () => [new OneEuro(), new OneEuro()]);
    this.side = null;
    this.len = {};            // 몸 길이 (본 것 중 최댓값)
    this.base = {};           // 기준값 (처음 서 있을 때)
    this.baseBuf = { heel: [], shrug: [] };
    this.facing = 1;
    this.state = "idle";      // idle(쉬는 자세) · moving(반복 중)
    this.frames = [];         // 진행 중인 반복의 프레임
    this.pending = null;      // 끝났지만 '시작 자세' 값을 더 모으는 반복
    this.reps = [];
    this.count = 0; this.partials = 0;
    this.holdTime = 0; this.lastT = null;
    this.badSince = {};       // 실시간 결함이 이어진 시작 시각
    this.pHist = []; this.oblique = undefined;
    this.idleBuf = [];        // 쉬는 동안의 최근 프레임 (반복 시작 시점을 앞으로 당겨 잡는 데 씀)
    this.sawRest = false;
  }

  // lm: MediaPipe 관절 33개(정규화 좌표), tMs: 시각, aspect: 영상 가로÷세로
  update(lm, tMs, aspect = 1) {
    const t = tMs / 1000;
    const out = { ok: false, side: this.side, metrics: {}, p: NaN, phase: "none", live: [], seg: {}, repDone: null,
      count: this.count, partials: this.partials, holdTime: this.holdTime };
    if (!lm) { this.lastT = t; return out; }

    // 1) 보정 + 가로세로 비율 맞춤 (정규화 좌표 그대로면 각도가 틀어진다)
    const P = lm.map((q, i) => ({
      x: this.filters[i][0].next(q.x * aspect, t), y: this.filters[i][1].next(q.y, t), v: q.visibility ?? 1,
    }));

    // 2) 값 계산
    const m = this.ex.view === "side" ? this.sideMetrics(P) : this.frontMetrics(P);
    out.metrics = m; out.side = this.side;
    out.viewWarn = this.ex.view === "side" && (this.oblique ?? 0) >= OBLIQUE_MAX; // "옆으로 서 주세요"

    // 3) 버티기 운동 (플랭크)
    if (this.ex.rep.metric === "hold") {
      const live = this.liveFaults(m, "any", t);
      const dt = this.lastT === null ? 0 : Math.min(0.2, t - this.lastT);
      const valid = Number.isFinite(m.hipSag);
      if (valid && !live.some((x) => x.sev === "bad")) this.holdTime += dt;
      this.lastT = t;
      Object.assign(out, { ok: valid, live, seg: segColors(live), phase: "hold", holdTime: this.holdTime });
      return out;
    }

    // 4) 반복 세기
    const { rest, peak, metric } = this.ex.rep;
    const v = m[metric];
    this.lastT = t;
    if (!Number.isFinite(v)) { out.phase = "none"; return out; }
    const p = (v - rest) / (peak - rest);
    out.ok = true; out.p = p;
    // 뒤꿈치 기준: 시작 자세로 서 있는 동안의 최근 값 (물건을 집는 동안 잡힌 값이 기준이 되지 않게)
    if (Number.isFinite(m._heelRel)) {
      if (p < 0.1) {
        this.baseBuf.heel.push(m._heelRel); if (this.baseBuf.heel.length > 30) this.baseBuf.heel.shift();
        if (this.baseBuf.heel.length >= 10) this.base.heel = median(this.baseBuf.heel);
      }
      if (this.base.heel !== undefined) m.heelLift = m._heelRel - this.base.heel;
    }

    this.pHist.push({ t, p });
    while (this.pHist.length > 2 && t - this.pHist[0].t > 0.15) this.pHist.shift();
    const dp = (p - this.pHist[0].p) / Math.max(0.03, t - this.pHist[0].t);
    const phase = p < P_REST ? "top" : dp > 0.25 ? "down" : dp < -0.25 ? "up" : p > 0.6 ? "bottom" : "any";
    out.phase = phase;

    const frame = { t, p, m };
    if (this.pending) { // 방금 끝난 반복: 시작 자세로 얼마나 돌아왔는지 조금 더 본다
      this.pending.topFrames.push(frame);
      if (p > P_START || t - this.pending.tEnd > 0.6) out.repDone = this.finalize();
    }
    if (p < P_REST) this.sawRest = true;
    if (this.state === "idle") {
      if (p > P_START) {
        // 움직이기 시작한 실제 시점(p 가 0.1 을 넘은 때)부터 담는다 — 템포를 짧게 재지 않게
        let k = this.idleBuf.length;
        while (k > 0 && this.idleBuf[k - 1].p >= 0.1) k--;
        this.frames = [...this.idleBuf.slice(k), frame];
        this.fromRest = this.sawRest;
        this.state = "moving"; this.maxP = p; this.minAfter = Infinity; this.idleBuf = [];
      } else { this.idleBuf.push(frame); if (this.idleBuf.length > 45) this.idleBuf.shift(); }
    } else {
      this.frames.push(frame);
      if (p > this.maxP) { this.maxP = p; this.minAfter = Infinity; }
      else if (p < this.minAfter) this.minAfter = p;
      // 끝: 시작 자세로 돌아옴 · 또는 덜 돌아온 채 다시 내려가기 시작
      const reversed = this.maxP >= this.pFull() && this.minAfter < 0.45 && p > this.minAfter + 0.15;
      if (p < P_REST || reversed) {
        const rep = { frames: this.frames, maxP: this.maxP, tEnd: t, topFrames: [frame], fromRest: this.fromRest };
        if (out.repDone === null && this.pending) out.repDone = this.finalize();
        this.state = "idle"; this.frames = [];
        if (rep.maxP >= P_COUNT && rep.frames.length >= 4 && t - rep.frames[0].t >= 0.4) this.pending = rep;
        if (reversed) { this.state = "moving"; this.frames = [frame]; this.maxP = p; this.minAfter = Infinity; this.fromRest = true; }
      }
    }

    // 5) 실시간 결함 (움직이는 중에만 색 · 지시어)
    const live = this.state === "moving" ? this.liveFaults(m, phase, t) : [];
    out.live = live; out.seg = segColors(live);
    out.count = this.count; out.partials = this.partials;
    return out;
  }

  // 세트 끝: 아직 마무리 안 된 반복을 닫는다
  flush() { return this.pending ? this.finalize() : null; }

  // 세트가 끝난 뒤 보정한 좌표로 처음부터 다시 채점한다. 기준 측정값 · 보는 쪽은 그대로 쓴다.
  // 센 횟수가 운동 중과 같을 때만 받아들이고(true), 다르면 운동 중 결과로 되돌린다(false).
  rescore(frames, t0Ms, aspect, dropTail = false) {
    const keep = { state: this.state, frames: this.frames, pending: this.pending, idleBuf: this.idleBuf, reps: this.reps, count: this.count, partials: this.partials, holdTime: this.holdTime, badSince: this.badSince, learn: this.learn };
    try {
      this.clearReps();
      for (const f of frames) this.update(f.lm, t0Ms + f.t * 1000, aspect);
      this.flush(); if (dropTail) this.dropTrailingPartial(); this.dropLeadingPartials();
      if (this.count === keep.count && this.count > 0) return true;
    } catch (e) { console.warn("다시 채점 실패", e); }
    Object.assign(this, keep);
    return false;
  }

  // 기준 측정이 끝났을 때: 몸 길이 · 기준값 · 보는 쪽은 두고 반복 기록만 비운다
  clearReps() {
    this.state = "idle"; this.frames = []; this.pending = null; this.idleBuf = [];
    this.reps = []; this.count = 0; this.partials = 0; this.holdTime = 0; this.badSince = {}; this.learn = {};
  }

  // 세트가 자동으로 끝났을 때: 마지막이 부분 반복이면 버린다 (바를 내려놓는 동작이 잡힌 것)
  dropTrailingPartial() {
    const last = this.reps[this.reps.length - 1];
    if (!last?.partial) return false;
    this.reps.pop(); this.partials--;
    return true;
  }

  // 첫 완전 반복 앞의 부분 반복 = 랙에서 바를 빼고 뒤로 걸어 나오는 동작 · 자세 잡기. 기록에서 뺀다.
  dropLeadingPartials() {
    const first = this.reps.findIndex((r) => !r.partial);
    if (first <= 0) return 0;
    this.reps.splice(0, first); this.partials -= first;
    this.reps.forEach((r, i) => { r.n = i + 1; });
    return first;
  }

  get resting() { return this.state === "idle" && !this.pending; }

  // ---------- 옆모습 값 ----------
  sideMetrics(P) {
    // 잘 보이는 쪽 (한 번 정하면 쉽게 안 바꿈)
    const score = (s) => Object.values(IDX[s]).reduce((a, i) => a + P[i].v, 0);
    const l = score("L"), r = score("R");
    if (!this.side || Math.abs(l - r) > 1.0) this.side = l >= r ? "L" : "R";
    const J = Object.fromEntries(Object.entries(IDX[this.side]).map(([k, i]) => [k, P[i]]));
    const { ear, shoulder: sh, elbow: el, wrist: wr, hip, knee: kn, ankle: an, heel: he, toe } = J;
    const m = {};

    if (ok(he, toe)) this.facing += 0.1 * (Math.sign(toe.x - he.x) - this.facing);
    else if (ok(P[0], sh)) this.facing += 0.05 * (Math.sign(P[0].x - sh.x) - this.facing);
    const fwd = this.facing >= 0 ? 1 : -1;
    const grow = (k, a, b) => { if (ok(a, b)) this.len[k] = Math.max(this.len[k] ?? 0, dist(a, b)); return this.len[k]; };
    const thigh = grow("thigh", hip, kn), foot = grow("foot", he, toe);
    // 옆모습이 맞나: 양 어깨가 가로로 벌어져 보이면 비스듬히 찍힌 것 → 앞뒤 거리로 재는 값은 믿지 않는다
    const shL = P[IDX.L.shoulder], shR = P[IDX.R.shoulder];
    if (ok(shL, shR, sh, hip)) {
      const o = Math.abs(shL.x - shR.x) / (dist(sh, hip) || 1);
      this.oblique = this.oblique === undefined ? o : this.oblique * 0.9 + 0.1 * o;
    }
    const sideOn = (this.oblique ?? 0) < OBLIQUE_MAX;
    m._oblique = this.oblique;
    // 발은 가려지기 쉽고 작다: 또렷이 보이고, 화면에서 충분히 클 때만 판정 (멀리 찍히면 몇 픽셀 떨림이 그대로 오탐이 된다)
    const footSeen = he.v >= FOOT_VIS && toe.v >= FOOT_VIS && (foot ?? 0) >= FOOT_MIN_LEN;
    m._footSmall = ok(he, toe) && (foot ?? 0) < FOOT_MIN_LEN;
    const arm = (grow("upperArm", sh, el) ?? 0) + (grow("forearm", el, wr) ?? 0);

    if (ok(hip, kn, an)) m.kneeAngle = angle(hip, kn, an);
    if (ok(sh, hip, kn)) m.hipAngle = angle(sh, hip, kn);
    if (ok(sh, el, wr)) m.elbowAngle = angle(sh, el, wr);
    if (ok(hip, sh, el)) m.shoulderAngle = angle(hip, sh, el);
    if (ok(sh, hip)) { const u = sub(sh, hip); m.torsoLean = deg(Math.atan2(Math.abs(u.x), -u.y)) * (Math.sign(u.x * fwd) || 1); }
    if (ok(kn, an)) { const u = sub(kn, an); m.shinLean = deg(Math.atan2(Math.abs(u.x), -u.y)); }
    if (ok(sh, hip, an)) {
      m.bodyLine = angle(sh, hip, an);
      const d = sub(an, sh); let n = { x: -d.y, y: d.x }; if (n.y < 0) n = { x: -n.x, y: -n.y };
      const side = (hip.x - sh.x) * n.x + (hip.y - sh.y) * n.y; // + = 엉덩이가 선보다 아래
      m.hipSag = (180 - m.bodyLine) * (Math.sign(side) || 1);
    }
    if (ok(ear, sh, hip)) m.neckLine = angle(ear, sh, hip);
    if (ok(sh, el)) { const u = sub(el, sh); m.upperArmLean = deg(Math.atan2(Math.abs(u.x), u.y)); }
    if (ok(el, wr)) { const u = sub(wr, el); m.forearmLean = deg(Math.atan2(Math.abs(u.x), Math.abs(u.y))); }
    if (ok(hip, kn) && thigh) m.hipBelowKnee = (hip.y - kn.y) / thigh;
    if (footSeen && foot) {
      m._heelRel = (toe.y - he.y) / foot; // 뒤꿈치가 뜨면 커진다. 기준은 update() 에서 '서 있는 동안'의 값으로 잡는다
      if (ok(kn) && sideOn) m.kneePastToe = ((kn.x - toe.x) * fwd) / foot;
      if (ok(wr) && sideOn) m.wristFromMidfoot = Math.abs(wr.x - (he.x + toe.x) / 2) / foot;
    }
    if (ok(wr, sh) && arm && sideOn) m.wristFromShoulder = Math.abs(wr.x - sh.x) / arm;
    return m;
  }

  // ---------- 정면 · 뒤 값 ----------
  frontMetrics(P) {
    this.side = "양쪽";
    const g = (s, k) => P[IDX[s][k]];
    const both = (fn) => { const a = fn("L"), b = fn("R"); return Number.isFinite(a) && Number.isFinite(b) ? (a + b) / 2 : Number.isFinite(a) ? a : b; };
    const m = {};
    const shL = g("L", "shoulder"), shR = g("R", "shoulder"), hipL = g("L", "hip"), hipR = g("R", "hip");
    const sw = ok(shL, shR) ? (this.len.sw = Math.max(this.len.sw ?? 0, dist(shL, shR))) : this.len.sw;
    const hw = ok(hipL, hipR) ? (this.len.hw = Math.max(this.len.hw ?? 0, dist(hipL, hipR))) : this.len.hw;

    m.kneeAngle = both((s) => (ok(g(s, "hip"), g(s, "knee"), g(s, "ankle")) ? angle(g(s, "hip"), g(s, "knee"), g(s, "ankle")) : NaN));
    m.elbowAngle = both((s) => (ok(g(s, "shoulder"), g(s, "elbow"), g(s, "wrist")) ? angle(g(s, "shoulder"), g(s, "elbow"), g(s, "wrist")) : NaN));
    m.elbowFlare = both((s) => (ok(g(s, "hip"), g(s, "shoulder"), g(s, "elbow")) ? angle(g(s, "hip"), g(s, "shoulder"), g(s, "elbow")) : NaN));
    m.shoulderAngle = m.elbowFlare;
    const knL = g("L", "knee"), knR = g("R", "knee"), anL = g("L", "ankle"), anR = g("R", "ankle");
    if (ok(knL, knR, anL, anR) && Math.abs(anL.x - anR.x) > 1e-3) m.kneeValgus = Math.abs(knL.x - knR.x) / Math.abs(anL.x - anR.x);
    if (ok(shL, shR)) m.shoulderTilt = deg(Math.atan2(Math.abs(shL.y - shR.y), Math.abs(shL.x - shR.x)));
    if (ok(hipL, hipR, anL, anR) && hw) m.hipShift = Math.abs(mid(hipL, hipR).x - mid(anL, anR).x) / hw;
    const wrL = g("L", "wrist"), wrR = g("R", "wrist");
    if (ok(wrL, wrR) && sw) { m.armAsym = Math.abs(wrL.y - wrR.y) / sw; m.wristWidth = Math.abs(wrL.x - wrR.x) / sw; }
    const up = (s) => {
      const a = g(s, "shoulder"), b = g(s, "elbow");
      if (!ok(a, b)) return NaN;
      const k = "ua" + s; this.len[k] = Math.max(this.len[k] ?? 0, dist(a, b));
      return (a.y - b.y) / this.len[k];
    };
    const e = [up("L"), up("R")].filter(Number.isFinite);
    if (e.length) m.elbowAboveShoulder = Math.max(...e);
    const earL = g("L", "ear"), earR = g("R", "ear");
    if (ok(earL, earR, shL, shR) && sw) {
      const gap = (mid(shL, shR).y - mid(earL, earR).y) / sw;
      if (this.base.shrug === undefined) {
        this.baseBuf.shrug.push(gap);
        if (this.baseBuf.shrug.length >= 15) this.base.shrug = median(this.baseBuf.shrug);
      } else if (this.base.shrug > 0) m.shrug = (this.base.shrug - gap) / this.base.shrug;
    }
    return m;
  }

  // ---------- 결함 판정 ----------
  liveFaults(m, phase, t) {
    const res = [];
    for (const f of this.ex.faults) {
      if (REP_LEVEL.has(f.metric) || this.muted.has(f.tag)) continue;
      if (!(f.phase === "any" || f.phase === phase) || f.phase === "top" || f.phase === "bottom") continue;
      const sev = severity(f, m[f.metric]);
      const key = f.tag + f.metric;
      if (sev === "ok") { delete this.badSince[key]; continue; }
      this.badSince[key] ??= t;
      res.push({ tag: f.tag, label: TAGS[f.tag], sev, cue: f.cue, seg: SEG_OF[f.metric] ?? "torso",
        value: m[f.metric], heldFor: t - this.badSince[key] });
    }
    return res.sort((a, b) => prio(a.tag) - prio(b.tag));
  }

  finalize() {
    const rep = this.pending; this.pending = null;
    const fr = rep.frames, t0 = fr[0].t;
    const iMax = fr.reduce((bi, f, i) => (f.p > fr[bi].p ? i : bi), 0);
    const tMax = fr[iMax].t;
    const nearMax = fr.filter((f) => f.p >= rep.maxP - 0.05);
    const startedAtRest = rep.fromRest; // 데드리프트 첫 반복처럼 끝 지점에서 시작하면 내림 구간이 없다
    const lean = fr.map((f) => f.m.torsoLean).filter(Number.isFinite);
    const leanAtBottom = median(nearMax.map((f) => f.m.torsoLean));
    const upEarly = fr.filter((f) => f.t > tMax && f.p > rep.maxP * 0.5).map((f) => f.m.torsoLean).filter(Number.isFinite);
    const sum = {
      rom: Math.min(130, rep.maxP * 100),
      tempoDown: startedAtRest ? tMax - t0 : NaN,
      tempoUp: rep.tEnd - tMax,
      pauseBottom: nearMax.length > 1 ? nearMax[nearMax.length - 1].t - nearMax[0].t : 0,
      torsoSwing: lean.length ? Math.max(...lean) - Math.min(...lean) : NaN,
      hipRiseLead: upEarly.length && Number.isFinite(leanAtBottom) ? Math.max(0, Math.max(...upEarly) - leanAtBottom) : NaN,
    };
    const topFrame = rep.topFrames.reduce((b, f) => (f.p < b.p ? f : b), rep.topFrames[0]);
    const pick = (f) => {
      if (REP_LEVEL.has(f.metric)) return sum[f.metric];
      if (f.phase === "bottom") return median(nearMax.map((x) => x.m[f.metric]));
      if (f.phase === "top") return topFrame.m[f.metric];
      const set = f.phase === "down" ? fr.filter((x) => x.t < tMax) : f.phase === "up" ? fr.filter((x) => x.t > tMax) : fr;
      const vals = set.map((x) => x.m[f.metric]).filter(Number.isFinite);
      if (!vals.length) return NaN;
      // 한두 프레임 튄 값은 버린다 (나쁜 쪽에서 10% 지점)
      vals.sort((a, b) => a - b);
      const k = Math.floor(vals.length * 0.1);
      return f.op === ">" ? vals[vals.length - 1 - k] : vals[k];
    };

    const partial = rep.maxP < this.pFull();
    (this.learn.__maxP ??= []).push(rep.maxP);
    const faults = []; const skipped = [];
    const checks = []; // 분석 리포트용: 문제가 없던 항목까지 잰 값을 전부 남긴다
    for (const f0 of this.ex.faults) {
      if (this.muted.has(f0.tag)) continue; // 꺼 둔 항목 (내려가는 속도 · 바닥 반동은 기본으로 끔 — 수행 초점에 따라 다르다)
      const value = pick(f0), measured = Number.isFinite(value), f = this.depthRule(f0);
      if (f0.tag === "depth" && measured && !partial) (this.learn[f0.metric] ??= []).push(value);
      if (!f) { checks.push({ tag: f0.tag, metric: f0.metric, phase: f0.phase, op: f0.op, value: measured ? round(value) : null, sev: "na", learning: true }); continue; }
      checks.push({ tag: f.tag, metric: f.metric, phase: f.phase, op: f.op, warn: round(f.warn), bad: round(f.bad), ...(f.personal ? { personal: true, ref: round(f.ref) } : {}),
        value: measured ? round(value) : null, sev: measured ? severity(f, value) : "na" });
      if (partial && f.metric === "rom") continue; // 부분 반복이면 '가동범위' 대신 '부분 반복' 하나만
      if (!measured) { skipped.push(f.tag); continue; }
      const sev = severity(f, value);
      if (sev !== "ok") faults.push({ tag: f.tag, label: TAGS[f.tag], sev, cue: f.cue, phase: f.phase, metric: f.metric, value: round(value) });
    }
    if (partial) faults.push({ tag: "partial", label: TAGS.partial, sev: "bad", cue: "끝까지", phase: "bottom", metric: "rom", value: round(sum.rom) });
    faults.sort((a, b) => (a.sev === b.sev ? prio(a.tag) - prio(b.tag) : a.sev === "bad" ? -1 : 1));
    // 같은 태그가 여러 구간에서 걸리면 한 번만 감점
    const seen = new Set(); let score = 100;
    for (const x of faults) { if (seen.has(x.tag)) continue; seen.add(x.tag); score -= x.sev === "bad" ? SCORE_BAD : SCORE_WARN; }
    score = Math.max(0, partial ? Math.min(score, 50) : score);

    if (partial) this.partials++; else this.count++;
    const done = { n: this.reps.length + 1, partial, score, faults, checks, skipped: [...new Set(skipped)],
      rom: round(sum.rom), tempoDown: round(sum.tempoDown), tempoUp: round(sum.tempoUp), pause: round(sum.pauseBottom),
      t0: round(t0), t1: round(rep.tEnd) };
    this.reps.push(done);
    this.badSince = {};
    return done;
  }

  // 세트 요약: 평균 점수 · 많이 걸린 문제 · 패턴
  summary() {
    const reps = this.reps, full = reps.filter((r) => !r.partial);
    const tally = {};
    for (const r of reps) for (const tag of new Set(r.faults.map((f) => f.tag))) tally[tag] = (tally[tag] ?? 0) + 1;
    const top = Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([tag, n]) => ({ tag, label: TAGS[tag], n }));
    const patterns = [];
    for (const { tag, label, n } of top) {
      if (reps.length < 3) break;
      const hit = reps.map((r) => r.faults.some((f) => f.tag === tag));
      const half = Math.ceil(reps.length / 2);
      const first = hit.slice(0, half).filter(Boolean).length, last = hit.slice(half).filter(Boolean).length;
      if (n === reps.length) patterns.push(`${label}: 매 반복 (습관)`);
      else if (last >= 2 && first === 0) patterns.push(`${label}: 후반부에만 (지침)`);
      else if (hit[0] && n === 1) patterns.push(`${label}: 첫 반복만 (준비 부족)`);
    }
    const next = top[0] ? this.ex.faults.find((f) => f.tag === top[0].tag)?.cue ?? (top[0].tag === "partial" ? "끝까지" : null) : null;
    return { exercise: this.ex.name, count: this.count, partials: this.partials, holdTime: round(this.holdTime),
      avg: reps.length ? Math.round(reps.reduce((a, r) => a + r.score, 0) / reps.length) : null,
      best: full.length ? Math.max(...full.map((r) => r.score)) : null, top, patterns, next, reps };
  }
}

function severity(f, v) {
  if (!Number.isFinite(v)) return "ok";
  if (f.op === ">") return v > f.bad ? "bad" : v > f.warn ? "warn" : "ok";
  return v < f.bad ? "bad" : v < f.warn ? "warn" : "ok";
}
function segColors(live) {
  const seg = {};
  for (const x of live) if (seg[x.seg] !== "bad") seg[x.seg] = x.sev;
  return seg;
}
const round = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

// ---------- 자리 잡기 확인 (세트 시작 전) ----------
// 돌려주는 값: body(필요한 관절이 보이나) · size("ok" | "far" | "near") · view(방향이 맞나) · hint(고칠 것 한 마디)
export function checkSetup(ex, lm, aspect = 1) {
  if (!lm) return { body: false, size: null, view: null, ok: false, hint: "화면 안으로 들어오세요" };
  const vis = (i) => (lm[i].visibility ?? 1) >= VIS_MIN;
  const sum = (s) => Object.values(IDX[s]).reduce((a, i) => a + (lm[i].visibility ?? 1), 0);
  const best = sum("L") >= sum("R") ? "L" : "R";
  const upperOnly = ex.view !== "side" && ["어깨", "가슴", "등", "팔"].includes(ex.group);
  const names = upperOnly ? ["shoulder", "elbow", "wrist", "hip"] : ["shoulder", "hip", "knee", "ankle"];
  const need = (ex.view === "side" ? [best] : ["L", "R"]).flatMap((s) => names.map((k) => IDX[s][k]));
  const body = need.every(vis);

  const xs = need.map((i) => lm[i].x), ys = need.map((i) => lm[i].y);
  const span = Math.max(Math.max(...ys) - Math.min(...ys), (Math.max(...xs) - Math.min(...xs)) * aspect);
  const cut = need.some((i) => lm[i].x < 0.02 || lm[i].x > 0.98 || lm[i].y < 0.02 || lm[i].y > 0.98);
  const size = !body ? null : cut ? "near" : span < 0.4 ? "far" : "ok";

  const shL = lm[IDX.L.shoulder], shR = lm[IDX.R.shoulder], hipL = lm[IDX.L.hip], hipR = lm[IDX.R.hip];
  const torso = Math.hypot(((shL.x + shR.x) / 2 - (hipL.x + hipR.x) / 2) * aspect, (shL.y + shR.y) / 2 - (hipL.y + hipR.y) / 2) || 1;
  const ratio = (Math.abs(shL.x - shR.x) * aspect) / torso;
  const view = !body ? null : ex.view === "side" ? ratio < OBLIQUE_MAX : ratio > 0.6;

  const VIEW = { side: "옆으로 서 주세요", front: "카메라를 정면으로 봐 주세요", back: "카메라를 등지고 서 주세요" };
  const hint = !body ? (upperOnly ? "상체가 다 보이게 서 주세요" : "머리부터 발끝까지 보이게 서 주세요")
    : size === "far" ? "더 가까이 오세요" : size === "near" ? "조금 뒤로 가세요" : !view ? VIEW[ex.view] : "";
  return { body, size, view, ok: body && size === "ok" && view === true, hint };
}
