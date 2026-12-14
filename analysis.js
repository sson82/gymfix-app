// gymfix 세트 분석 — 저장한 관절 좌표(15fps)와 반복별 측정값으로 분석 리포트의 숫자를 만든다. DOM 을 쓰지 않는다.
//   cm · m/s 는 "키 ÷ 화면에서 잰 몸 길이"로 환산한 추정값이다 (몸 비율은 Drillis & Contini 인체 분절 비율).
import { EXERCISES, TAGS } from "./exercises.js";
import { SIDE_IDX } from "./engine.js";
import { cleanTrack } from "./clean.js";

export const DEFAULT_HEIGHT = 170;
// 값의 짧은 이름 · 단위 · 곱할 수 · 소수 자리
export const METRIC_UI = {
  kneeAngle: ["무릎 각", "°", 1, 0], hipAngle: ["엉덩이 각", "°", 1, 0], elbowAngle: ["팔꿈치 각", "°", 1, 0],
  shoulderAngle: ["팔 올린 각", "°", 1, 0], torsoLean: ["상체 기울기", "°", 1, 0], shinLean: ["정강이 기울기", "°", 1, 0],
  bodyLine: ["몸 일직선", "°", 1, 0], neckLine: ["목 정렬", "°", 1, 0], upperArmLean: ["위팔 기울기", "°", 1, 0],
  forearmLean: ["아래팔 기울기", "°", 1, 0], hipBelowKnee: ["앉은 깊이 (선 자세 0% · 허벅지 수평 100%)", "%", 100, 0, 100],
  heelLift: ["뒤꿈치 뜬 정도 (발 길이 대비)", "%", 100, 0], kneePastToe: ["무릎이 발끝을 넘은 정도 (발 길이 대비)", "%", 100, 0],
  wristFromMidfoot: ["바가 발 중앙에서 벗어난 거리 (발 길이 대비)", "%", 100, 0],
  wristFromShoulder: ["손이 어깨 수직선에서 벗어난 거리 (팔 길이 대비)", "%", 100, 0],
  torsoSwing: ["상체 흔들림", "°", 1, 0], hipRiseLead: ["상체만 더 숙여진 정도", "°", 1, 0], hipSag: ["엉덩이 처짐", "°", 1, 0],
  rom: ["가동범위", "%", 1, 0], tempoDown: ["내리는 시간", "초", 1, 1], tempoUp: ["올리는 시간", "초", 1, 1], pauseBottom: ["끝 지점에서 멈춘 시간", "초", 1, 1],
  kneeValgus: ["무릎 간격 (발목 간격 대비)", "%", 100, 0], shoulderTilt: ["어깨 기울기", "°", 1, 0],
  hipShift: ["골반 쏠림 (골반 폭 대비)", "%", 100, 0], armAsym: ["좌우 손 높이 차 (어깨 폭 대비)", "%", 100, 0],
  elbowAboveShoulder: ["팔꿈치가 어깨 위로 올라간 정도 (위팔 길이 대비)", "%", 100, 0], shrug: ["어깨 으쓱", "%", 100, 0],
  elbowFlare: ["팔꿈치 벌어진 각", "°", 1, 0], wristWidth: ["그립 너비 (어깨 폭 대비)", "%", 100, 0],
};
export const REP_LEVEL = new Set(["rom", "tempoDown", "tempoUp", "pauseBottom", "torsoSwing", "hipRiseLead"]);
export const PHASE = { down: "내릴 때", bottom: "끝 지점", up: "올릴 때", top: "시작 지점", any: "" };
const SEV_RANK = { na: -1, ok: 0, warn: 1, bad: 2 };
// 무게를 '아래로' 움직일 때 힘을 쓰는 운동 (나머지는 위로 올릴 때의 속도를 본다)
const WORK_DOWN = new Set(["lat_pulldown", "triceps_pushdown", "cable_crunch", "cable_crossover"]);
// 몸 분절 길이 ÷ 키
const SEG_RATIO = [["knee", "ankle", 0.246], ["hip", "knee", 0.245], ["shoulder", "hip", 0.288], ["shoulder", "elbow", 0.186], ["elbow", "wrist", 0.146]];
const JOINT_LABEL = { wrist: "손(바)", shoulder: "어깨", hip: "엉덩이", ankle: "발목" };
// 바가 어깨 · 등에 얹히는 운동: 손목은 원판에 가려 흔들리므로 어깨를 바 위치로 본다
const BAR_ON_SHOULDER = new Set(["back_squat", "front_squat", "smith_squat", "good_morning", "lunge", "bulgarian_split_squat", "calf_raise", "box_squat", "pause_squat"]);

const pct = (xs, q) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : NaN; };
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
export function fmtValue(metric, v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  const [, unit, mul, dg, off = 0] = METRIC_UI[metric] ?? [metric, "", 1, 1];
  return `${(v * mul + off).toFixed(dg)}${unit === "°" || unit === "%" ? unit : ` ${unit}`}`.trim();
}
export const checkName = (c) => {
  const name = (METRIC_UI[c.metric] ?? [c.metric])[0], ph = REP_LEVEL.has(c.metric) ? "" : PHASE[c.phase] ?? "";
  return ph ? `${ph} ${name}` : name;
};

// ---------- 움직임 (높이 · 속도 · 지침) ----------
export function kinematics(rec, buffer, heightCm) {
  const ex = EXERCISES.find((e) => e.id === rec.exerciseId), aspect = rec.aspect || 9 / 16;
  const rows = buffer ? new Int16Array(cleanTrack(buffer, aspect, ex?.view, ex?.variantOf ?? ex?.id).buffer) : null, n = rows ? Math.floor(rows.length / 100) : 0;
  if (n < 8) return null;
  const T = Array.from({ length: n }, (_, i) => rows[i * 100] / 100);
  const P = (i, j) => { const o = i * 100 + 1 + j * 3; return { x: (rows[o] / 10000) * aspect, y: rows[o + 1] / 10000, v: rows[o + 2] }; };
  const seen = (p) => p.v >= 50;
  const visOf = (s) => { let a = 0; for (let i = 0; i < n; i += 3) for (const j of Object.values(SIDE_IDX[s])) a += rows[i * 100 + 3 + j * 3]; return a; };
  const sides = ex?.view === "side" ? [visOf("L") >= visOf("R") ? "L" : "R"] : ["L", "R"];

  // 화면 속 몸 길이 → 키 1cm 가 화면에서 얼마인지. 다리 · 몸통이 다 보이면 그것만 쓴다 (팔은 앞뒤로 접혀 짧게 보인다)
  const segLen = SEG_RATIO.map(([a, b, ratio]) => {
    const ds = [];
    for (const s of sides) for (let i = 0; i < n; i++) { const p = P(i, SIDE_IDX[s][a]), q = P(i, SIDE_IDX[s][b]); if (seen(p) && seen(q)) ds.push(Math.hypot(p.x - q.x, p.y - q.y)); }
    return ds.length >= 8 ? { len: pct(ds, 0.9), ratio } : null;
  });
  const use = segLen.slice(0, 3).every(Boolean) ? segLen.slice(0, 3) : segLen.filter(Boolean);
  if (!use.length) return null;
  const bodyUnits = use.reduce((a, s) => a + s.len, 0) / use.reduce((a, s) => a + s.ratio, 0); // 화면 높이를 1로 본 키
  const assumed = !(heightCm > 0), H = assumed ? DEFAULT_HEIGHT : heightCm, cmPerUnit = H / bodyUnits;

  // 반복이 있었던 구간
  const off = Number.isFinite(rec.trackT0) ? rec.trackT0 : null;
  const spans = off === null ? [] : (rec.reps ?? []).filter((r) => Number.isFinite(r.t0) && Number.isFinite(r.t1)).map((r) => ({ n: r.n, partial: r.partial, a: r.t0 - off, b: r.t1 - off }));
  const lo = spans.length ? spans[0].a - 0.3 : T[0], hi = spans.length ? spans[spans.length - 1].b + 0.3 : T[n - 1];

  // 가장 많이 움직인 점을 따라간다 (바를 쥔 손이 비슷하게 움직였으면 손)
  const track = (joint) => {
    const xs = new Array(n), ys = new Array(n);
    for (let i = 0; i < n; i++) {
      const ps = sides.map((s) => P(i, SIDE_IDX[s][joint])).filter(seen);
      xs[i] = ps.length ? ps.reduce((a, p) => a + p.x, 0) / ps.length : NaN; ys[i] = ps.length ? ps.reduce((a, p) => a + p.y, 0) / ps.length : NaN;
    }
    const inSpan = (arr) => arr.filter((_, i) => T[i] >= lo && T[i] <= hi);
    const rng = (arr) => pct(inSpan(arr), 0.97) - pct(inSpan(arr), 0.03);
    const miss = xs.filter((v) => !Number.isFinite(v)).length / n;
    return { joint, xs, ys, rx: rng(xs), ry: rng(ys), miss };
  };
  const cands = ["wrist", "shoulder", "hip", "ankle"].map(track).filter((c) => c.miss < 0.4 && Number.isFinite(c.rx) && Number.isFinite(c.ry));
  // 원판 중심(바 끝)을 직접 따라간 값이 있으면 그것이 바다. 0.4초 넘게 끊긴 곳은 비운다.
  const pl = plateTrack(rec, T, aspect, lo, hi);
  if (pl) cands.push({ joint: "plate", ...pl });
  if (!cands.length) return null;
  const travel = (c) => Math.max(c.rx, c.ry);
  let best = cands.reduce((a, c) => (travel(c) > travel(a) ? c : a));
  const wrist = cands.find((c) => c.joint === "wrist"); if (wrist && travel(wrist) >= travel(best) * 0.7) best = wrist;
  const onBack = BAR_ON_SHOULDER.has(ex?.variantOf ?? rec.exerciseId) ? cands.find((c) => c.joint === "shoulder") : null; if (onBack) best = onBack;
  const plateC = cands.find((c) => c.joint === "plate"); if (plateC) best = plateC;
  const axis = best.ry >= best.rx * 0.8 ? "y" : "x";
  // 높이(cm): 위로 갈수록 커지게. 옆으로 움직이는 운동은 이동 거리.
  const raw = (axis === "y" ? best.ys.map((v) => -v) : best.xs).slice();
  for (let i = 0; i < n; i++) if (!Number.isFinite(raw[i])) { // 잠깐 안 보인 곳은 앞뒤 값으로 잇는다
    let a = i - 1, b = i + 1; while (b < n && !Number.isFinite(raw[b])) b++;
    raw[i] = a >= 0 && b < n ? raw[a] + ((raw[b] - raw[a]) * (T[i] - T[a])) / (T[b] - T[a] || 1) : a >= 0 ? raw[a] : b < n ? raw[b] : 0;
  }
  const W = [1, 2, 3, 2, 1], sm = raw.map((_, i) => { let s = 0, w = 0; for (let k = -2; k <= 2; k++) { const j = i + k; if (j >= 0 && j < n) { s += raw[j] * W[k + 2]; w += W[k + 2]; } } return s / w; });
  const base = pct(sm.filter((_, i) => T[i] >= lo && T[i] <= hi), 0.02);
  const h = sm.map((v) => (v - base) * cmPerUnit);                                   // cm
  const v = h.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); return (h[b] - h[a]) / 100 / (T[b] - T[a] || 1); }); // m/s (+ = 위로)

  const down = WORK_DOWN.has(rec.exerciseId);
  const reps = spans.map((s) => {
    const idx = []; for (let i = 0; i < n; i++) if (T[i] >= s.a - 0.1 && T[i] <= s.b + 0.1) idx.push(i);
    if (idx.length < 3) return { n: s.n, partial: s.partial, a: s.a, b: s.b };
    const hs = idx.map((i) => h[i]), vs = idx.map((i) => v[i]);
    const peakUp = Math.max(0, ...vs), peakDown = Math.max(0, ...vs.map((x) => -x));
    const work = axis === "x" ? Math.max(peakUp, peakDown) : down ? peakDown : peakUp;
    return { n: s.n, partial: s.partial, a: s.a, b: s.b, range: r2(Math.max(...hs) - Math.min(...hs)), peak: r2(work), peakUp: r2(peakUp), peakDown: r2(peakDown), dur: r2(s.b - s.a) };
  });
  const full = reps.filter((r) => !r.partial && r.peak > 0);
  const fatigue = full.length >= 2 ? Math.round(((full[full.length - 1].peak - full[0].peak) / full[0].peak) * 100) : null;
  const step = Math.max(1, Math.ceil(n / 300)), series = [];
  for (let i = 0; i < n; i += step) series.push({ t: T[i], h: r2(h[i]), v: r2(v[i]) });
  return { joint: best.joint, label: plateC ? "바(원판 중심)" : onBack ? "바(어깨 위)" : JOINT_LABEL[best.joint], axis, plate: !!plateC, down, assumed, heightCm: H, cmPerUnit: r2(cmPerUnit), bodyPct: Math.round(bodyUnits * 100),
    series, reps, avgPeak: full.length ? r2(full.reduce((a, r) => a + r.peak, 0) / full.length) : null, fatigue,
    avgRange: full.length ? r2(full.reduce((a, r) => a + r.range, 0) / full.length) : null };
}

// 저장한 원판 경로(rec.plate)를 뼈대 시각(T)에 맞춰 옮긴다. 반복 구간의 60% 이상을 잡았을 때만 쓴다.
export function plateTrack(rec, T, aspect, lo, hi) {
  const p = rec.plate; if (!p?.t?.length) return null;
  const n = T.length, xs = new Array(n).fill(NaN), ys = new Array(n).fill(NaN), pt = p.t.map((t) => t / 100);
  let k = 0, inSpan = 0, got = 0;
  for (let i = 0; i < n; i++) {
    while (k < pt.length - 1 && pt[k + 1] <= T[i]) k++;
    const a = k, b = Math.min(pt.length - 1, k + 1), span = T[i] >= lo && T[i] <= hi; if (span) inSpan++;
    if (T[i] < pt[a] - 0.2 || T[i] > pt[b] + 0.2 || pt[b] - pt[a] > 0.4) continue;
    const f = pt[b] > pt[a] ? Math.min(1, Math.max(0, (T[i] - pt[a]) / (pt[b] - pt[a]))) : 0;
    xs[i] = ((p.x[a] + (p.x[b] - p.x[a]) * f) / 10000) * aspect; ys[i] = (p.y[a] + (p.y[b] - p.y[a]) * f) / 10000; if (span) got++;
  }
  if (!inSpan || got / inSpan < 0.6) return null;
  const inS = (arr) => arr.filter((v, i) => Number.isFinite(v) && T[i] >= lo && T[i] <= hi);
  const rng = (arr) => pct(inS(arr), 0.97) - pct(inS(arr), 0.03);
  return { xs, ys, rx: rng(xs), ry: rng(ys), miss: 1 - got / inSpan };
}

// ---------- 리포트 내용 ----------
export function buildReport(rec, kin) {
  const ex = EXERCISES.find((e) => e.id === rec.exerciseId), reps = rec.reps ?? [];
  const hasChecks = reps.some((r) => r.checks?.length);
  // 확인 항목 한 줄 = (문제 종류 · 값 · 구간). 반복마다 잰 값과 판정을 옆으로 늘어놓는다.
  const rows = [];
  if (hasChecks) {
    for (const f of ex?.faults ?? []) {
      const cells = reps.map((r) => r.checks?.find((c) => c.tag === f.tag && c.metric === f.metric && c.phase === f.phase) ?? { value: null, sev: "na" });
      if (cells.every((c) => c.sev === "na")) continue;
      // 내 가동범위 기준으로 판정한 항목은 그때 쓴 기준(마지막 반복의 값)을 보여 준다
      const own = [...cells].reverse().find((c) => c.personal);
      rows.push(rowOf(own ? { ...f, warn: own.warn, bad: own.bad, personal: true, ref: own.ref } : f, cells, reps));
    }
  } else { // 예전 기록: 걸린 항목의 값만 남아 있다
    const keys = new Map();
    for (const r of reps) for (const f of r.faults ?? []) if (f.metric && f.tag !== "partial") keys.set(`${f.tag}|${f.metric}|${f.phase}`, f);
    for (const f of keys.values()) {
      const def = ex?.faults.find((d) => d.tag === f.tag && d.metric === f.metric && d.phase === f.phase) ?? f;
      rows.push(rowOf({ ...def, tag: f.tag, metric: f.metric, phase: f.phase }, reps.map((r) => r.faults?.find((x) => x.tag === f.tag && x.metric === f.metric && x.phase === f.phase) ?? { value: null, sev: "na" }), reps));
    }
  }
  const nFull = reps.filter((r) => !r.partial).length;
  const nBad = rows.filter((r) => r.verdict === "bad").length, nWarn = rows.filter((r) => r.verdict === "warn").length;
  const good = rows.filter((r) => r.verdict === "ok" && r.cells.every((c) => c.sev === "ok" || c.skip));
  const fixes = rows.filter((r) => r.verdict !== "ok" && r.verdict !== "na")
    .sort((a, b) => b.nBad - a.nBad || b.nWarn - a.nWarn).slice(0, 3)
    .map((r) => ({ tag: r.tag, metric: r.metric, phase: r.phase, cue: r.cue, label: r.label, sev: r.verdict, text: `${r.name} ${r.rangeText} → 목표 ${r.target}. ${nFull}회 중 ${r.nBad + r.nWarn}회에서 벗어났습니다.` }));

  // 평가 문장 (규칙으로 만든다 — 숫자만 말한다)
  const says = [], fullReps = reps.filter((r) => !r.partial);
  const avg = fullReps.length ? fullReps.reduce((x, r) => x + r.score, 0) / fullReps.length : rec.avg; // 부분 반복은 빼고 본다
  if (avg !== null && avg !== undefined) says.push(avg >= 90 ? "전반적으로 안정적인 자세입니다." : avg >= 75 ? "대체로 괜찮지만 고칠 점이 있습니다." : "여러 반복에서 자세가 기준을 벗어났습니다.");
  const worst = rows.filter((r) => r.verdict === "bad").sort((a, b) => b.nBad - a.nBad)[0];
  if (worst) says.push(`가장 큰 문제는 ${worst.label}입니다 — ${nFull}회 중 ${worst.nBad + worst.nWarn}회에서 기준을 벗어났습니다 (${worst.name} ${worst.rangeText}, 목표 ${worst.target}).`);
  const warns = rows.filter((r) => r.verdict === "warn");
  if (warns.length) says.push(`경계 항목: ${warns.map((r) => r.label).join(", ")}.`);
  if (hasChecks && rows.length) says.push(`확인한 ${rows.length}개 항목 중 ${good.length}개는 모든 반복에서 목표 범위였습니다.`);
  if (rec.partials) says.push(`끝까지 가지 못한 부분 반복이 ${rec.partials}회 있었습니다.`);
  if (kin?.avgPeak) {
    let s = `${kin.label}의 최고 속도는 평균 ${kin.avgPeak.toFixed(2)} m/s`;
    if (kin.fatigue !== null) s += kin.fatigue <= -20 ? `, 마지막 반복은 첫 반복보다 ${-kin.fatigue}% 느렸습니다 (지침이 뚜렷함).`
      : kin.fatigue <= -10 ? `, 마지막 반복은 첫 반복보다 ${-kin.fatigue}% 느렸습니다 (조금 지침).` : `, 마지막 반복까지 속도가 유지됐습니다 (${kin.fatigue > 0 ? "+" : ""}${kin.fatigue}%).`;
    else s += "입니다.";
    says.push(s);
  }
  const skipped = [...new Set(reps.flatMap((r) => r.skipped ?? []))].map((t) => TAGS[t] ?? t);
  return { ex, hasChecks, rows, good, fixes, nBad, nWarn, says, skipped, patterns: rec.patterns ?? [] };
}

// 부분 반복(끝까지 안 간 반복 · 바를 내려놓는 동작)의 값은 보여 주기만 하고 판정에는 넣지 않는다
// Claude 앱 등에 붙여 넣어 물어볼 수 있는 글 (앱이 직접 호출하지 않는다 — 비용 없음)
export function reportText(rec, kin, R) {
  const reps = rec.reps ?? [], L = [];
  L.push(`아래는 근력운동 한 세트를 카메라 자세 추정(관절 33점 · 한 방향 2D)으로 잰 값입니다. 자세를 평가하고, 다음 세트에 고칠 점을 우선순위대로 3가지 이내로 알려 주세요. 값이 추정치라는 점을 감안해 주세요.`);
  L.push(`운동: ${rec.name}${rec.weight ? ` · ${rec.weight}kg` : " · 맨몸"} · ${rec.count ?? 0}회${rec.partials ? ` (+부분 반복 ${rec.partials})` : ""} · 촬영 방향 ${R.ex?.view ?? "?"}`);
  L.push(`반복별 점수(앱 규칙, 100점 만점): ${reps.map((r) => `${r.n}회 ${r.score}${r.partial ? "(부분)" : ""}`).join(", ")}`);
  if (R.rows.length) { L.push("확인 항목 | 목표 | 반복별 값 | 판정"); for (const r of R.rows) L.push(`- ${r.name} | ${r.target} | ${r.cells.map((c) => fmtValue(r.metric, c.value) + (c.skip ? "(부분)" : "")).join(", ")} | ${r.verdict === "ok" ? "목표 범위" : r.verdict === "warn" ? "경계" : r.verdict === "bad" ? "수정 필요" : "못 잼"}`); }
  if (kin) {
    L.push(`${kin.label} 움직임(키 ${kin.heightCm}cm${kin.assumed ? " 가정" : ""}으로 환산한 추정): ` + kin.reps.map((k) => `${k.n}회 이동 ${k.range ?? "–"}cm · 최고 ${k.peak ?? "–"}m/s · ${k.dur ?? "–"}초`).join(" / "));
    if (kin.fatigue !== null) L.push(`첫 반복 대비 마지막 반복 최고 속도: ${kin.fatigue > 0 ? "+" : ""}${kin.fatigue}%`);
  }
  if (R.skipped.length) L.push(`재지 못한 항목: ${R.skipped.join(", ")}`);
  return L.join("\n");
}

function rowOf(f, raw, reps) {
  const cells = raw.map((c, i) => ({ value: c.value ?? null, sev: c.sev ?? "na", skip: !!reps[i]?.partial }));
  const live = cells.filter((c) => !c.skip);
  const vals = live.map((c) => c.value).filter((v) => v !== null && Number.isFinite(v));
  const nBad = live.filter((c) => c.sev === "bad").length, nWarn = live.filter((c) => c.sev === "warn").length;
  const verdict = live.reduce((w, c) => (SEV_RANK[c.sev] > SEV_RANK[w] ? c.sev : w), "na");
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const rangeText = !vals.length ? "–" : fmtValue(f.metric, lo) === fmtValue(f.metric, hi) ? fmtValue(f.metric, lo) : `${fmtValue(f.metric, lo).replace(/[^\d.\-–]+$/, "")}~${fmtValue(f.metric, hi)}`;
  const target = f.warn === undefined ? "–" : `${fmtValue(f.metric, f.warn)} ${f.op === ">" ? "이하" : "이상"}${f.personal ? ` (내 최대 ${fmtValue(f.metric, f.ref)} 기준)` : ""}`;
  return { tag: f.tag, label: TAGS[f.tag] ?? f.tag, metric: f.metric, phase: f.phase, name: checkName(f), cue: f.cue ?? "", cells, verdict, nBad, nWarn, rangeText, target };
}
