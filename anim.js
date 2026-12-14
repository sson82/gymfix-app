// gymfix 운동 애니메이션 — 운동마다 시작 자세(a) · 끝 자세(b)를 각도로 적어 두고 사람 그림을 그 사이로 움직인다.
// 그림은 전부 여기서 직접 그린다 (외부 이미지 없음 · 오프라인). 자극 부위는 빨간색.
//
// 옆모습 각도 약속 (오른쪽을 보고 선 사람, 화면 y 는 아래로):
//   T  몸통: 0 = 곧게 섬, 90 = 앞으로 수평(엎드림), -90 = 뒤로 수평(누움)
//   H  허벅지 · S 정강이 · U 위팔 · F 아래팔: 0 = 아래, 90 = 앞, 180 = 위, -90 = 뒤
//   far: 카메라 반대쪽 팔다리가 다를 때만 적는다. rel: 팔 각도를 몸통 기준으로 (누운 자세용)
// 정면 각도 약속: A 위팔 · FA 아래팔: 0 = 아래, 90 = 옆, 180 = 위 (음수 = 몸 안쪽). squat 0~1, shrug 0~1

const LEN = { torso: 0.52, head: 0.17, headR: 0.095, upper: 0.28, fore: 0.26, thigh: 0.42, shin: 0.42, foot: 0.2 };
const C = { body: "#d6d6d6", far: "#8a8a8a", hot: "#ef4444", hotFar: "#a83232", prop: "#737b88", plate: "#2f3136", line: "#565b66" };
const rad = (d) => (d * Math.PI) / 180;
const dir = (a) => ({ x: Math.sin(rad(a)), y: Math.cos(rad(a)) });
const add = (p, d, l) => ({ x: p.x + d.x * l, y: p.y + d.y * l });
const lerp = (a, b, t) => a + (b - a) * t;

const S = (T, H, Sh, U, F, o = {}) => ({ T, H, S: Sh, U, F, ...o });
const stand = (U = 3, F = 6, o = {}) => S(2, 0, 0, U, F, o);

// 근육 → 색칠할 부위
const HOT = { 하체: ["thigh", "glute"], 후면: ["glute", "thigh"], 등: ["torso", "upper"], 가슴: ["torso", "upper"],
  어깨: ["shoulder"], 팔: ["upper"], 코어: ["torso"], 복합: ["thigh", "shoulder"] };

// ---------- 운동별 자세 ----------
const lying = { anchor: "hip", at: [0, 0.48] };
const bench = S(-90, 80, 8, 180, 180, lying), benchLow = S(-90, 80, 8, 62, 180, lying);
export const ANIM = {
  back_squat: { a: S(2, 0, 0, -25, 165, { rel: 1 }), b: S(38, 100, -32, -25, 165, { rel: 1 }), prop: "plate" },
  front_squat: { a: stand(80, 150), b: S(22, 105, -35, 95, 160), prop: "plate" },
  goblet_squat: { a: stand(30, 150), b: S(25, 105, -33, 50, 160), prop: "kb" },
  bulgarian_split_squat: { a: S(8, 15, -5, 3, 6, { far: { H: -35, S: -80 } }), b: S(18, 85, -10, 3, 6, { far: { H: -10, S: -100 } }), prop: "db", gear: "benchBack" },
  lunge: { a: S(3, 22, 0, 3, 6, { far: { H: -22, S: -10 } }), b: S(5, 85, 0, 3, 6, { far: { H: -5, S: -90 } }), prop: "db" },
  step_up: { a: S(20, 85, -5, 3, 6, { far: { H: -5, S: -5 }, anchor: "ankle", at: [0, 0.4] }), b: S(3, 0, 0, 3, 6, { far: { H: 20, S: -40 }, anchor: "ankle", at: [0, 0.4] }), prop: "db", gear: "box" },
  leg_press: { a: S(-50, 165, 75, 10, 40, { anchor: "hip", at: [0, 0.35] }), b: S(-50, 130, 130, 10, 40, { anchor: "hip", at: [0, 0.35] }), gear: "sled" },
  leg_extension: { a: S(-10, 90, -5, 20, 20, { anchor: "hip", at: [0, 0.55] }), b: S(-10, 90, 80, 20, 20, { anchor: "hip", at: [0, 0.55] }), gear: "seat" },
  leg_curl: { a: S(-15, 90, 85, 20, 20, { anchor: "hip", at: [0, 0.55] }), b: S(-15, 90, -25, 20, 20, { anchor: "hip", at: [0, 0.55] }), gear: "seat", hot: ["thigh"] },
  calf_raise: { a: stand(), b: stand(3, 6, { toe: 1 }), prop: "db", hot: ["shin"] },

  deadlift: { a: S(55, 70, -15, 0, 0), b: stand(0, 0), prop: "plate" },
  sumo_deadlift: { a: S(42, 78, -8, 0, 0), b: stand(0, 0), prop: "plate" },
  romanian_deadlift: { a: stand(0, 0), b: S(72, 18, 3, 0, 0), prop: "plate" },
  good_morning: { a: S(2, 0, 0, -25, 165, { rel: 1 }), b: S(75, 15, 3, -25, 165, { rel: 1 }), prop: "plate" },
  hip_thrust: { a: S(-55, 125, -10, 60, 20, { rel: 1 }), b: S(-88, 92, 0, 60, 20, { rel: 1 }), prop: "plateHip", gear: "benchShoulder", hot: ["glute"] },
  glute_bridge: { a: S(-90, 140, 35, 0, 0, { rel: 1 }), b: S(-112, 115, 10, 0, 0, { rel: 1 }), hot: ["glute"] },
  back_extension: { a: S(115, -35, -35, 150, 30, { rel: 1, anchor: "hip", at: [0, 0.8] }), b: S(35, -35, -35, 150, 30, { rel: 1, anchor: "hip", at: [0, 0.8] }), gear: "pad", hot: ["glute", "torso"] },
  kettlebell_swing: { a: S(55, 45, -10, -25, -25), b: S(-3, 0, 0, 85, 85), prop: "kb" },

  barbell_row: { a: S(55, 35, -12, 0, 0), b: S(55, 35, -12, -50, 20), prop: "plate" },
  dumbbell_row: { a: S(70, 20, 0, 0, 0, { far: { U: 0, F: 0, H: 20, S: 0 } }), b: S(70, 20, 0, -55, 10, { far: { U: 0, F: 0, H: 20, S: 0 } }), prop: "db", gear: "benchFront" },
  tbar_row: { a: S(45, 40, -12, 0, 0), b: S(45, 40, -12, -45, 25), prop: "plate" },
  seated_cable_row: { a: S(-3, 80, 60, 75, 85, { anchor: "hip", at: [0, 0.3] }), b: S(-8, 80, 60, -30, 80, { anchor: "hip", at: [0, 0.3] }), gear: "cableFront" },
  pull_up: { front: 1, a: { A: 165, FA: 168, hang: 1 }, b: { A: 118, FA: 185, hang: 1 }, gear: "bar" },
  lat_pulldown: { front: 1, a: { A: 160, FA: 165, seated: 1 }, b: { A: 62, FA: 172, seated: 1 }, gear: "barHands" },
  face_pull: { a: S(-5, 5, 0, 85, 85), b: S(-5, 5, 0, 95, 170), gear: "cableFront", hot: ["shoulder", "torso"] },
  shrug: { front: 1, a: { A: 8, FA: 8 }, b: { A: 8, FA: 8, shrug: 1 }, prop: "db", hot: ["shoulder"] },

  push_up: { a: S(68, -68, -68, 0, 0, { toe: 1 }), b: S(80, -80, -80, -80, 0, { toe: 1 }) },
  bench_press: { a: benchLow, b: bench, prop: "plate", gear: "bench" },
  incline_bench_press: { a: S(-50, 85, 5, 55, 180, lying), b: S(-50, 85, 5, 180, 180, lying), prop: "plate", gear: "benchIncline" },
  dumbbell_bench_press: { a: benchLow, b: bench, prop: "db", gear: "bench" },
  dips: { a: S(10, 10, -60, 0, 0, { anchor: "wrist", at: [0, 1.0] }), b: S(28, 10, -60, -65, 0, { anchor: "wrist", at: [0, 1.0] }), gear: "bars" },
  dumbbell_fly: { front: 1, a: { A: 95, FA: 100 }, b: { A: 172, FA: 176 }, prop: "db", hot: ["torso"] },
  cable_crossover: { front: 1, a: { A: 110, FA: 115 }, b: { A: 28, FA: 5 }, gear: "cablesTop", hot: ["torso"] },

  overhead_press: { a: stand(30, 165), b: stand(175, 178), prop: "plate" },
  dumbbell_shoulder_press: { front: 1, a: { A: 82, FA: 180 }, b: { A: 165, FA: 175 }, prop: "db" },
  lateral_raise: { front: 1, a: { A: 8, FA: 8 }, b: { A: 88, FA: 85 }, prop: "db" },
  front_raise: { a: stand(5, 5), b: stand(88, 88), prop: "db" },
  rear_delt_fly: { front: 1, a: { A: 10, FA: 10, bent: 1 }, b: { A: 85, FA: 85, bent: 1 }, prop: "db" },
  upright_row: { front: 1, a: { A: 10, FA: -8 }, b: { A: 85, FA: -75 }, gear: "barHands" },

  barbell_curl: { a: stand(3, 8), b: stand(8, 150), prop: "plateS" },
  dumbbell_curl: { a: stand(3, 8), b: stand(8, 150), prop: "db" },
  hammer_curl: { a: stand(3, 8), b: stand(8, 145), prop: "db" },
  preacher_curl: { a: S(20, 85, -5, 50, 55, { anchor: "hip", at: [0, 0.55] }), b: S(20, 85, -5, 50, 190, { anchor: "hip", at: [0, 0.55] }), prop: "plateS", gear: "seat" },
  triceps_pushdown: { a: S(10, 3, 0, 5, 120), b: S(10, 3, 0, 5, 5), gear: "cableTop" },
  overhead_triceps_extension: { a: stand(175, -20), b: stand(175, 178), prop: "db" },
  skull_crusher: { a: S(-90, 80, 8, 175, -100, lying), b: S(-90, 80, 8, 175, 180, lying), prop: "plateS", gear: "bench" },
  close_grip_bench_press: { a: benchLow, b: bench, prop: "plate", gear: "bench" },

  plank: { a: S(77, -77, -77, 0, 90, { toe: 1 }), b: S(78, -78, -78, 0, 90, { toe: 1 }) },
  hanging_leg_raise: { a: S(0, 0, 0, 180, 180, { anchor: "wrist", at: [0, 2.05] }), b: S(-5, 90, 90, 180, 180, { anchor: "wrist", at: [0, 2.05] }), gear: "barSide" },
  ab_wheel: { a: S(35, 15, -90, 20, 20, { anchor: "knee", at: [-0.2, 0.06] }), b: S(80, -50, -90, 100, 100, { anchor: "knee", at: [-0.2, 0.06] }), prop: "wheel" },
  cable_crunch: { a: S(10, 10, -90, 160, 10, { anchor: "knee", at: [0, 0.06] }), b: S(75, 20, -90, 110, -40, { anchor: "knee", at: [0, 0.06] }), gear: "cableTop" },
  sit_up: { a: S(-90, 130, 30, 150, 30, { rel: 1, anchor: "hip", at: [0, 0.1] }), b: S(-25, 130, 30, 150, 30, { rel: 1, anchor: "hip", at: [0, 0.1] }) },

  thruster: { a: S(22, 105, -35, 95, 160), b: stand(175, 178), prop: "plate" },
  squat_front_view: { front: 1, a: { A: 60, FA: 170 }, b: { A: 60, FA: 170, squat: 1 }, gear: "barShoulders" },
};

// ---------- 옆모습 뼈대 계산 ----------
export function sideJoints(p) {
  const hip = { x: 0, y: 0 };
  const sh = add(hip, { x: Math.sin(rad(p.T)), y: -Math.cos(rad(p.T)) }, LEN.torso);
  const headDir = { x: Math.sin(rad(p.T * 0.85)), y: -Math.cos(rad(p.T * 0.85)) };
  const head = add(sh, headDir, LEN.head);
  const leg = (H, Sh) => { const kn = add(hip, dir(H), LEN.thigh), an = add(kn, dir(Sh), LEN.shin); return { kn, an }; };
  const arm = (U, F) => {
    const off = p.rel ? -p.T : 0;
    const el = add(sh, dir(U + off), LEN.upper), wr = add(el, dir(F + off), LEN.fore); return { el, wr };
  };
  const f = p.far ?? {};
  const J = { hip, sh, head, near: { ...leg(p.H, p.S), ...arm(p.U, p.F) }, far: { ...leg(f.H ?? p.H, f.S ?? p.S), ...arm(f.U ?? p.U, f.F ?? p.F) } };
  // 기준점을 바닥(또는 지정한 곳)에 맞춘다. 세계 좌표: y 는 위로 (바닥 = 0)
  const anchor = p.anchor ?? "ankle", at = p.at ?? [0, 0.06 + (p.toe ? 0.07 * p.toe : 0)];
  const ref = anchor === "hip" ? hip : anchor === "wrist" ? J.near.wr : anchor === "knee" ? J.near.kn : J.near.an;
  const dx = at[0] - ref.x, dy = -at[1] - ref.y;
  const mv = (q) => ({ x: q.x + dx, y: q.y + dy });
  return { hip: mv(hip), sh: mv(sh), head: mv(head), toe: p.toe ?? 0, T: p.T,
    near: { kn: mv(J.near.kn), an: mv(J.near.an), el: mv(J.near.el), wr: mv(J.near.wr) },
    far: { kn: mv(J.far.kn), an: mv(J.far.an), el: mv(J.far.el), wr: mv(J.far.wr) } };
}
export const mixPose = (a, b, t) => {
  const o = { ...a };
  for (const k of ["T", "H", "S", "U", "F", "toe"]) if (a[k] !== undefined || b[k] !== undefined) o[k] = lerp(a[k] ?? 0, b[k] ?? 0, t);
  if (a.far || b.far) { o.far = {}; for (const k of ["H", "S", "U", "F"]) { const x = a.far?.[k] ?? a[k], y = b.far?.[k] ?? b[k]; o.far[k] = lerp(x, y, t); } }
  return o;
};

// ---------- 정면 뼈대 계산 ----------
function frontJoints(p) {
  const sq = p.squat ?? 0, shr = p.shrug ?? 0;
  const phi = sq * 55, footX = 0.2 + sq * 0.08;
  const thigh = p.seated ? 0.16 : LEN.thigh, torso = p.bent ? 0.3 : LEN.torso;
  const J = { L: {}, R: {} };
  let hipY = 0;
  for (const [s, k] of [["L", -1], ["R", 1]]) {
    const hip = { x: k * 0.13, y: 0 };
    const kn = { x: hip.x + k * Math.sin(rad(phi)) * thigh, y: thigh * Math.cos(rad(phi)) };
    const dxk = k * footX - kn.x, shinY = Math.sqrt(Math.max(0.01, LEN.shin ** 2 - dxk ** 2));
    const an = { x: k * footX, y: kn.y + shinY };
    Object.assign(J[s], { hip, kn, an }); hipY = an.y;
    const sh = { x: k * 0.21, y: -torso - shr * 0.06 };
    const d = (a) => ({ x: k * Math.sin(rad(a)), y: Math.cos(rad(a)) });
    const el = add(sh, d(p.A), LEN.upper), wr = add(el, d(p.FA), LEN.fore);
    Object.assign(J[s], { sh, el, wr });
  }
  const head = { x: 0, y: -torso - LEN.head - 0.02 + (p.bent ? 0.1 : 0) };
  // 바닥(또는 손)에 맞춤
  const dy = p.hang ? -2.1 - J.L.wr.y : -0.06 - hipY;
  const mv = (q) => ({ x: q.x, y: q.y + dy });
  const out = { head: mv(head), L: {}, R: {} };
  for (const s of ["L", "R"]) for (const k of Object.keys(J[s])) out[s][k] = mv(J[s][k]);
  return out;
}
const mixFront = (a, b, t) => {
  const o = { ...a };
  for (const k of ["A", "FA", "squat", "shrug"]) o[k] = lerp(a[k] ?? 0, b[k] ?? 0, t);
  return o;
};

// ---------- 그리기 ----------
function allPoints(def, t) {
  if (def.front) { const j = frontJoints(mixFront(def.a, def.b, t)); return [j.head, ...["L", "R"].flatMap((s) => Object.values(j[s]))]; }
  const j = sideJoints(mixPose(def.a, def.b, t)); return [j.hip, j.sh, j.head, ...Object.values(j.near), ...Object.values(j.far)];
}
const viewCache = new Map();
function viewOf(id, def) { // 두 자세가 다 들어오는 틀
  if (viewCache.has(id)) return viewCache.get(id);
  const pts = [0, 0.5, 1].flatMap((t) => allPoints(def, t));
  let x0 = Math.min(...pts.map((p) => p.x)) - 0.3, x1 = Math.max(...pts.map((p) => p.x)) + 0.3;
  let y0 = Math.min(...pts.map((p) => p.y)) - 0.25, y1 = Math.max(0.05, Math.max(...pts.map((p) => p.y)) + 0.1);
  const v = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, span: Math.max(x1 - x0, y1 - y0, 1.5) };
  viewCache.set(id, v); return v;
}

export function drawExercise(ctx, size, id, group, t) {
  const def = ANIM[id];
  ctx.clearRect(0, 0, size, size);
  if (!def) return;
  const v = viewOf(id, def), k = size / v.span;
  const X = (p) => (p.x - v.cx) * k + size / 2, Y = (p) => (p.y - v.cy) * k + size / 2;
  const hot = new Set(def.hot ?? HOT[group] ?? []);
  const w = Math.max(2, 0.1 * k);
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const seg = (a, b, color, width = w) => { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(X(a), Y(a)); ctx.lineTo(X(b), Y(b)); ctx.stroke(); };
  const dot = (p, r, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(X(p), Y(p), r * k, 0, Math.PI * 2); ctx.fill(); };
  const col = (part, far) => (hot.has(part) ? (far ? C.hotFar : C.hot) : far ? C.far : C.body);
  const rect = (x, y, wd, h, color) => { ctx.fillStyle = color; ctx.fillRect(X({ x }), Y({ y }), wd * k, h * k); };
  // 바닥
  seg({ x: v.cx - v.span, y: 0 }, { x: v.cx + v.span, y: 0 }, C.line, Math.max(1, 0.02 * k));

  const propAt = (p, kind) => {
    if (kind === "plate") { dot(p, 0.2, C.plate); ctx.strokeStyle = C.prop; ctx.lineWidth = 0.03 * k; ctx.stroke(); dot(p, 0.035, C.prop); }
    else if (kind === "plateS" || kind === "plateHip") { dot(p, 0.12, C.plate); ctx.strokeStyle = C.prop; ctx.lineWidth = 0.025 * k; ctx.stroke(); dot(p, 0.03, C.prop); }
    else if (kind === "db") { rect(p.x - 0.09, p.y - 0.05, 0.18, 0.1, C.prop); }
    else if (kind === "kb") { dot({ x: p.x, y: p.y + 0.09 }, 0.1, C.prop); }
    else if (kind === "wheel") { dot(p, 0.1, C.plate); ctx.strokeStyle = C.prop; ctx.lineWidth = 0.03 * k; ctx.stroke(); }
  };

  if (def.front) {
    const j = frontJoints(mixFront(def.a, def.b, t));
    const g = def.gear;
    if (g === "bar") seg({ x: -0.7, y: -2.1 }, { x: 0.7, y: -2.1 }, C.prop, 0.05 * k);
    if (g === "cablesTop") for (const s of ["L", "R"]) seg({ x: (s === "L" ? -1 : 1) * 0.95, y: -1.9 }, j[s].wr, C.line, 0.02 * k);
    for (const s of ["L", "R"]) { seg(j[s].hip, j[s].kn, col("thigh")); seg(j[s].kn, j[s].an, col("shin")); seg(j[s].an, { x: j[s].an.x + (s === "L" ? -0.1 : 0.1), y: j[s].an.y + 0.02 }, C.body, w * 0.8); }
    const midSh = { x: 0, y: j.L.sh.y }, midHip = { x: 0, y: j.L.hip.y };
    seg(midSh, midHip, col("torso"), w * 2.6);
    seg(j.L.sh, j.R.sh, col("torso"), w * 1.2); seg(j.L.hip, j.R.hip, col("glute"), w * 1.3);
    dot(j.head, LEN.headR, C.body);
    if (g === "barShoulders") seg({ x: -0.75, y: j.L.sh.y - 0.05 }, { x: 0.75, y: j.L.sh.y - 0.05 }, C.prop, 0.05 * k);
    for (const s of ["L", "R"]) { seg(j[s].sh, j[s].el, col("upper")); seg(j[s].el, j[s].wr, col("fore")); dot(j[s].sh, 0.075, col("shoulder")); if (def.prop) propAt(j[s].wr, def.prop); }
    if (g === "barHands") seg({ x: j.L.wr.x - 0.2, y: j.L.wr.y }, { x: j.R.wr.x + 0.2, y: j.R.wr.y }, C.prop, 0.05 * k);
    return;
  }

  const j = sideJoints(mixPose(def.a, def.b, t));
  const g = def.gear;
  // 기구 (몸 뒤에 그린다)
  if (g === "bench") { rect(j.sh.x - 0.25, j.hip.y + 0.07, 1.0, 0.07, C.prop); rect(j.sh.x - 0.1, j.hip.y + 0.14, 0.05, -j.hip.y - 0.14, C.line); rect(j.hip.x + 0.15, j.hip.y + 0.14, 0.05, -j.hip.y - 0.14, C.line); }
  if (g === "benchIncline") { seg({ x: j.hip.x + 0.1, y: j.hip.y + 0.1 }, { x: j.sh.x - 0.2, y: j.sh.y + 0.02 }, C.prop, 0.08 * k); rect(j.hip.x - 0.05, j.hip.y + 0.12, 0.05, -j.hip.y - 0.12, C.line); }
  if (g === "benchShoulder") rect(j.sh.x - 0.45, j.sh.y + 0.05, 0.5, -j.sh.y - 0.05, C.prop);
  if (g === "benchBack") rect(j.far.an.x - 0.3, -0.42, 0.5, 0.42, C.prop);
  if (g === "benchFront") { rect(j.far.wr.x - 0.2, j.far.wr.y + 0.02, 0.6, 0.07, C.prop); rect(j.far.wr.x + 0.05, j.far.wr.y + 0.09, 0.05, -j.far.wr.y - 0.09, C.line); }
  if (g === "box") rect(j.near.an.x - 0.25, -0.34, 0.6, 0.34, C.prop);
  if (g === "seat") { rect(j.hip.x - 0.2, j.hip.y + 0.08, 0.45, 0.07, C.prop); rect(j.hip.x - 0.05, j.hip.y + 0.15, 0.06, -j.hip.y - 0.15, C.line); seg({ x: j.hip.x - 0.17, y: j.hip.y + 0.05 }, { x: j.hip.x - 0.3, y: j.hip.y - 0.55 }, C.prop, 0.07 * k); }
  if (g === "pad") { seg({ x: j.hip.x + 0.25, y: 0 }, { x: j.hip.x + 0.05, y: j.hip.y + 0.1 }, C.line, 0.06 * k); dot({ x: j.hip.x + 0.06, y: j.hip.y + 0.1 }, 0.09, C.prop); }
  if (g === "sled") { seg({ x: j.hip.x - 0.3, y: j.hip.y - 0.45 }, { x: j.hip.x + 0.05, y: j.hip.y + 0.1 }, C.prop, 0.08 * k); const d = dir(130); seg(add(j.near.an, { x: d.y, y: -d.x }, 0.25), add(j.near.an, { x: -d.y, y: d.x }, 0.25), C.plate, 0.09 * k); }
  if (g === "bars") rect(j.near.wr.x - 0.3, j.near.wr.y + 0.03, 0.6, 0.05, C.prop);
  if (g === "barSide") dot({ x: j.near.wr.x, y: j.near.wr.y - 0.04 }, 0.045, C.prop);
  if (g === "cableTop") seg({ x: j.hip.x + 0.75, y: -2.1 }, j.near.wr, C.line, 0.02 * k);
  if (g === "cableFront") seg({ x: j.hip.x + 1.3, y: j.sh.y + 0.1 }, j.near.wr, C.line, 0.02 * k);

  const foot = (an, far) => { const a = 90 - j.toe * 55; seg(an, add(an, dir(a), LEN.foot * 0.8), far ? C.far : C.body, w * 0.8); };
  const limbs = (L, far) => {
    seg(j.hip, L.kn, col("thigh", far)); seg(L.kn, L.an, col("shin", far)); foot(L.an, far);
  };
  const arms = (L, far) => { seg(j.sh, L.el, col("upper", far)); seg(L.el, L.wr, col("fore", far)); };
  limbs(j.far, true); arms(j.far, true);
  if (def.prop && def.prop !== "plateHip") propAt(j.far.wr, def.prop === "plate" || def.prop === "plateS" ? null : def.prop);
  seg(j.hip, j.sh, col("torso"), w * 2.2);
  dot(j.hip, 0.12, col("glute"));
  dot(j.head, LEN.headR, C.body);
  limbs(j.near, false);
  dot(j.sh, 0.075, col("shoulder"));
  if (def.prop === "plateHip") propAt({ x: j.hip.x + 0.05, y: j.hip.y - 0.16 }, "plateHip");
  arms(j.near, false);
  if (def.prop && def.prop !== "plateHip") propAt(j.near.wr, def.prop);
}

// ---------- 화면에 붙이기 ----------
// <canvas data-anim="운동 id" data-group="부위"> 를 찾아 보이는 것만 움직인다.
const live = new Set();
const io = typeof IntersectionObserver !== "undefined"
  ? new IntersectionObserver((es) => { for (const e of es) e.isIntersecting ? live.add(e.target) : live.delete(e.target); }) : null;
export function mountAnims(root = document) {
  for (const c of root.querySelectorAll("canvas[data-anim]")) {
    if (c.__mounted) continue; c.__mounted = true;
    const css = Number(c.dataset.size ?? c.clientWidth ?? 56) || 56, dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.height = Math.round(css * dpr);
    io ? io.observe(c) : live.add(c);
  }
}
let lastFrame = 0;
function tick(now) {
  requestAnimationFrame(tick);
  if (now - lastFrame < 50) return; // 20fps 면 충분
  lastFrame = now;
  // 내려가고(1.1초) 잠깐 멈추고 올라오는 반복
  const ph = (now / 2600) % 1, t = 0.5 - 0.5 * Math.cos(Math.PI * 2 * ph);
  for (const c of live) {
    if (!c.isConnected) { live.delete(c); continue; }
    drawExercise(c.getContext("2d"), c.width, c.dataset.anim, c.dataset.group, t);
  }
}
if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(tick);
