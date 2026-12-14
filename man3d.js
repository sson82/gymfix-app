// gymfix 3D 마네킹 — 운동마다 시작 자세(a) · 끝 자세(b)를 관절 각도로 적고, 입체 인형이 그 사이를 움직인다.
// 그림 · 기구는 전부 여기서 도형으로 만든다 (외부 모델 · 이미지 없음 · 오프라인). 자극 부위는 빨강.
//
// 좌표: 인형은 +x 를 보고 선다. y 는 위, z 는 인형의 왼쪽(near, k=+1) / 오른쪽(far, k=-1). 바닥 y = 0.
// 팔다리 한 마디의 방향 = D(앞뒤각, 벌림각):
//   앞뒤각  0 = 아래, 90 = 앞, 180 = 위, -90 = 뒤        (T 몸통 · H 허벅지 · S 정강이 · U 위팔 · F 아래팔)
//   벌림각  0 = 몸 옆에 붙임, 90 = 옆으로 수평, 음수 = 몸 안쪽  (hA · sA · uA · fA)
//   rel: 팔 각도를 몸통 기준으로 (엎드리거나 누운 자세). far: 오른쪽 팔다리가 다를 때만.
//   anchor/at: 어느 관절을 어디(x, y)에 고정할지 (기본은 발목을 바닥에).
import * as THREE from "./vendor/three/three.module.js";
import { ANIM as ANIM2, drawExercise as draw2d } from "./anim.js";
import { EXERCISES, infoOf } from "./exercises.js";
const EXM = new Map(EXERCISES.map((e) => [e.id, e]));

const V3 = THREE.Vector3;
const L = { torso: 0.52, head: 0.17, upper: 0.28, fore: 0.26, thigh: 0.42, shin: 0.42, hipW: 0.1, shW: 0.19 };
const rad = (d) => (d * Math.PI) / 180;
const lerp = (a, b, t) => a + (b - a) * t;
const D = (a, b, k) => new V3(Math.sin(rad(a)) * Math.cos(rad(b)), -Math.cos(rad(a)) * Math.cos(rad(b)), k * Math.sin(rad(b)));
const X = new V3(1, 0, 0), Y = new V3(0, 1, 0), Z = new V3(0, 0, 1);
const v = (x, y, z = 0) => new V3(x, y, z);
const mid = (a, b) => a.clone().add(b).multiplyScalar(0.5);
const along = (a, d, l) => a.clone().addScaledVector(d, l);

const S = (T, H, Sh, U, F, o = {}) => ({ T, H, S: Sh, U, F, ...o });
const stand = (U = 3, F = 6, o = {}) => S(2, 0, 0, U, F, o);
const lying = { anchor: "hip", at: [0, 0.48] };
const seated = { anchor: "hip", at: [0, 0.5] };

// ---------- 운동별 자세 (anim.js 의 옆모습 자세를 그대로 쓰고, 여기 적은 것이 우선) ----------
const benchLow = (T = -90, o = {}) => S(T, 80, 8, 180, 180, { ...lying, uA: 100, fA: 0, ...o });
const benchTop = (T = -90, o = {}) => S(T, 80, 8, 180, 180, { ...lying, uA: 8, fA: 0, ...o });
const P3 = {
  squat_front_view: { a: S(2, 0, 0, -25, 165, { rel: 1 }), b: S(30, 95, -28, -25, 165, { rel: 1, hA: 30, sA: -12 }), prop: "plate", cam: [72, 8] },
  sumo_deadlift: { a: S(42, 78, -8, 0, 0, { hA: 36, sA: -6, uA: 2 }), b: S(2, 0, 0, 0, 0, { hA: 22, sA: 0, uA: 2 }), prop: "plate", cam: [55, 10] },
  pull_up: { a: S(0, 0, -70, 0, 0, { uA: 165, fA: 178, hA: 3, sA: 0, anchor: "wrist", at: [0, 2.0] }), b: S(-8, 0, -70, 0, 0, { uA: 22, fA: 166, hA: 3, sA: 0 }), gear: "pullbar", cam: [60, 4] },
  lat_pulldown: { a: S(-5, 90, 0, 0, 0, { uA: 160, fA: 176, hA: 8, sA: 0, ...seated }), b: S(-14, 90, 0, 0, 0, { uA: 55, fA: 170, hA: 8, sA: 0 }), gear: "latpull", cam: [58, 8] },
  shrug: { a: stand(0, 0, { uA: 6, fA: 2 }), b: stand(0, 0, { uA: 6, fA: 2, shrug: 1 }), prop: "db", cam: [60, 8] },
  bench_press: { a: benchLow(), b: benchTop(), prop: "plate", gear: ["bench", "rack"], cam: [32, 20] },
  close_grip_bench_press: { a: benchLow(-90, { U: 150, uA: 40 }), b: benchTop(-90, { uA: 4 }), prop: "plate", gear: ["bench", "rack"], cam: [32, 20] },
  incline_bench_press: { a: benchLow(-50, { H: 85, S: 5 }), b: benchTop(-50, { H: 85, S: 5 }), prop: "plate", gear: "benchIncline", cam: [34, 16] },
  dumbbell_bench_press: { a: benchLow(), b: benchTop(), prop: "db", gear: "bench", cam: [32, 20] },
  dumbbell_fly: { a: benchLow(-90, { uA: 95, fA: 80, F: 180 }), b: benchTop(-90, { uA: 6, fA: 4 }), prop: "db", dbAxis: "x", gear: "bench", cam: [30, 24] },
  cable_crossover: { a: S(8, 8, 0, 0, 0, { uA: 105, fA: 112 }), b: S(8, 8, 0, 25, 25, { uA: 10, fA: -25 }), gear: "cablesTop", cam: [62, 8] },
  dumbbell_shoulder_press: { a: stand(0, 0, { uA: 88, fA: 178 }), b: stand(0, 0, { uA: 168, fA: 179 }), prop: "db", cam: [58, 8] },
  lateral_raise: { a: stand(0, 0, { uA: 8, fA: 6 }), b: stand(0, 0, { uA: 86, fA: 84 }), prop: "db", dbAxis: "x", cam: [58, 8] },
  rear_delt_fly: { a: S(70, 20, 3, 90, 90, { rel: 1, uA: 4, fA: 4 }), b: S(70, 20, 3, 90, 90, { rel: 1, uA: 84, fA: 82 }), prop: "db", dbAxis: "x", cam: [48, 14] },
  upright_row: { a: stand(0, 0, { uA: 8, fA: -6 }), b: stand(0, 0, { uA: 80, fA: -30 }), prop: "plateS", cam: [58, 8] },
  leg_press: { a: S(-50, 135, 135, 10, 40, { anchor: "hip", at: [0, 0.35], hA: 6, sA: 0 }), b: S(-50, 170, 100, 10, 40, { hA: 14, sA: -6 }), gear: "sled", cam: [34, 14] },
  // 머신 · 케이블
  leg_curl: { a: S(90, -90, -95, 35, 80, { anchor: "hip", at: [0, 0.6], hA: 4, sA: 0, uA: 14 }), b: S(90, -90, -200, 35, 80, { hA: 4, sA: 0, uA: 14 }), gear: "legcurl", cam: [34, 16] },
  chest_press_machine: { a: S(-8, 90, 0, 90, 90, { uA: 100, fA: 0, ...seated }), b: S(-8, 90, 0, 90, 90, { uA: 12, fA: -4 }), gear: ["seat", "handles", "stack"], cam: [42, 10] },
  shoulder_press_machine: { a: S(-4, 90, 0, 0, 0, { uA: 85, fA: 178, ...seated }), b: S(-4, 90, 0, 0, 0, { uA: 166, fA: 179 }), gear: ["seat", "handles", "stack"], cam: [52, 8] },
  pec_deck: { a: S(-6, 90, 0, 90, 180, { uA: 96, fA: 0, ...seated }), b: S(-6, 90, 0, 90, 180, { uA: 10, fA: 0 }), gear: ["seat", "handles", "stack"], cam: [50, 10] },
  reverse_pec_deck: { a: S(4, 90, 0, 90, 90, { uA: 6, fA: 4, ...seated }), b: S(4, 90, 0, 90, 90, { uA: 100, fA: 98 }), gear: ["seat", "handles", "stack"], cam: [50, 10] },
  seated_row_machine: { a: S(6, 90, 0, 75, 88, { ...seated }), b: S(-4, 90, 0, -32, 82, { uA: 14 }), gear: ["seat", "handles", "stack"], cam: [40, 10] },
  cable_curl: { a: stand(3, 8), b: stand(8, 150), gear: "cableFront" },
  // 스미스머신
  smith_incline_bench_press: { a: benchLow(-50, { H: 85, S: 5 }), b: benchTop(-50, { H: 85, S: 5 }), prop: "plate", gear: ["benchIncline", "smith"], cam: [34, 16] },
  smith_row: { ...ANIM2.barbell_row, gear: "smith", cam: [48, 10] },
  smith_squat: { a: S(2, 0, 0, -25, 165, { rel: 1 }), b: S(32, 100, -28, -25, 165, { rel: 1 }), prop: "plate", gear: "smith", cam: [50, 8] },
  smith_bench_press: { a: benchLow(), b: benchTop(), prop: "plate", gear: ["bench", "smith"], cam: [32, 20] },
  smith_shoulder_press: { a: S(-4, 90, 0, 0, 0, { uA: 85, fA: 178, ...seated }), b: S(-4, 90, 0, 0, 0, { uA: 166, fA: 179 }), prop: "plate", gear: ["seat", "smith"], cam: [52, 8] },
};
export const ANIM = { ...ANIM2, ...P3 };

// 자극 부위 (없으면 부위 묶음의 기본값)
const GROUP_MUS = { 하체: ["quads", "glutes"], 후면: ["hams", "glutes"], 등: ["lats"], 가슴: ["pecs"], 어깨: ["delts"], 팔: ["biceps"], 코어: ["abs"], 복합: ["quads", "delts"] };
const MUS = {
  leg_extension: ["quads"], leg_curl: ["hams"], calf_raise: ["calves"],
  deadlift: ["hams", "glutes", "lowback"], sumo_deadlift: ["hams", "glutes", "quads"], good_morning: ["hams", "lowback"],
  back_extension: ["lowback", "glutes"], hip_thrust: ["glutes"], glute_bridge: ["glutes"],
  face_pull: ["delts", "traps"], shrug: ["traps"], barbell_row: ["lats", "traps"], tbar_row: ["lats", "traps"],
  push_up: ["pecs", "triceps"], dips: ["pecs", "triceps"], bench_press: ["pecs", "triceps"], smith_bench_press: ["pecs", "triceps"],
  triceps_pushdown: ["triceps"], overhead_triceps_extension: ["triceps"], skull_crusher: ["triceps"], close_grip_bench_press: ["triceps", "pecs"],
  chest_press_machine: ["pecs", "triceps"], shoulder_press_machine: ["delts", "triceps"], pec_deck: ["pecs"], reverse_pec_deck: ["delts", "traps"], seated_row_machine: ["lats", "traps"],
  smith_incline_bench_press: ["pecs", "delts"], smith_row: ["lats", "traps"], cable_curl: ["biceps"],
  hammer_curl: ["biceps", "forearms"], upright_row: ["delts", "traps"], pull_up: ["lats", "biceps"],
};
export const MUSCLE_KO = { quads: "허벅지 앞", hams: "허벅지 뒤", glutes: "엉덩이", calves: "종아리", pecs: "가슴", abs: "복근", lowback: "허리", lats: "등", traps: "승모", delts: "어깨", biceps: "이두", triceps: "삼두", forearms: "전완" };
// 쓰는 근육: 손으로 정한 값 → 운동 사전의 주동근 → 빌려 온 운동의 값 → 부위 기본값
export const musclesOf = (id, group) => {
  if (MUS[id]) return MUS[id];
  const p = infoOf(id)?.primary; if (p?.length) return p;
  const b = EXM.get(id)?.variantOf; return (b && MUS[b]) || GROUP_MUS[group] || [];
};

// ---------- 자세 → 관절 위치 ----------
const autoHA = (H) => Math.min(16, 4 + 0.13 * Math.max(0, H));
function resolve(p) {
  const side = (o) => {
    const q = { H: o.H ?? p.H, S: o.S ?? p.S, U: o.U ?? p.U, F: o.F ?? p.F };
    q.hA = o.hA ?? p.hA ?? autoHA(q.H); q.sA = o.sA ?? p.sA ?? -q.hA * 0.5;
    q.uA = o.uA ?? p.uA ?? 10; q.fA = o.fA ?? p.fA ?? 0;
    return q;
  };
  return { T: p.T, toe: p.toe ?? 0, shrug: p.shrug ?? 0, neck: p.neck ?? 0, tilt: p.tilt ?? 0, near: side({}), far: side(p.far ?? {}) };
}
function mix(def, t) {
  const A = resolve(def.a), B = resolve(def.b), P = { T: lerp(A.T, B.T, t), toe: lerp(A.toe, B.toe, t), shrug: lerp(A.shrug, B.shrug, t), neck: lerp(A.neck, B.neck, t), tilt: lerp(A.tilt, B.tilt, t), near: {}, far: {} };
  for (const s of ["near", "far"]) for (const k of Object.keys(A[s])) P[s][k] = lerp(A[s][k], B[s][k], t);
  P.rel = def.a.rel; P.anchor = def.a.anchor ?? "ankle"; P.at = def.a.at ?? [0, 0.06 + P.toe * 0.07];
  return P;
}
function joints(P) {
  const T = rad(P.T), up = v(Math.sin(T), Math.cos(T)), fw = v(Math.cos(T), -Math.sin(T));
  const hip = v(0, 0), sh = up.clone().multiplyScalar(L.torso), hT = rad(P.T * 0.85 + (P.neck ?? 0));
  const head = along(sh, v(Math.sin(hT), Math.cos(hT)), L.head);
  const J = { hip, sh, head, up, fw, toe: P.toe, near: null, far: null };
  const off = P.rel ? -P.T : 0;
  for (const [s, k] of [["near", 1], ["far", -1]]) {
    const q = P[s], hp = v(0, 0, k * L.hipW), sp = along(sh, up, P.shrug * 0.05 + k * (P.tilt ?? 0) * 0.045); sp.z = k * L.shW;
    const kn = along(hp, D(q.H, q.hA, k), L.thigh), an = along(kn, D(q.S, q.sA, k), L.shin);
    const el = along(sp, D(q.U + off, q.uA, k), L.upper), dF = D(q.F + off, q.fA, k), wr = along(el, dF, L.fore);
    J[s] = { k, hp, sp, kn, an, el, wr, dF, gp: along(wr, dF, 0.075) };
  }
  const ref = P.anchor === "hip" ? hip : P.anchor === "wrist" ? J.near.wr : P.anchor === "knee" ? J.near.kn : J.near.an;
  const dx = P.at[0] - ref.x, dy = P.at[1] - ref.y;
  const pts = [hip, sh, head];
  for (const s of ["near", "far"]) for (const key of ["hp", "sp", "kn", "an", "el", "wr", "gp"]) pts.push(J[s][key]);
  for (const p of pts) { p.x += dx; p.y += dy; }
  J.gm = mid(J.near.gp, J.far.gp); // 두 손 사이 (바가 지나는 곳)
  return J;
}

// ---------- 도형 찍어내기 (프레임마다 다시 배치) ----------
const GEO = {};
const geo = (key, mk) => (GEO[key] ??= mk());
class Kit {
  constructor(scene) { this.scene = scene; this.pools = {}; this.used = {}; }
  begin() { for (const k in this.used) this.used[k] = 0; }
  end() { for (const k in this.pools) for (let i = this.used[k] ?? 0; i < this.pools[k].length; i++) this.pools[k][i].visible = false; }
  get(key, mk, material) {
    const p = (this.pools[key] ??= []), i = this.used[key] ?? 0; this.used[key] = i + 1;
    if (!p[i]) { p[i] = new THREE.Mesh(geo(key, mk)); p[i].castShadow = true; this.scene.add(p[i]); }
    const m = p[i]; m.visible = true; m.material = material; m.quaternion.identity(); m.scale.set(1, 1, 1); return m;
  }
  blob(pos, quat, rx, ry, rz, material) { const m = this.get("sph", () => new THREE.SphereGeometry(1, 20, 14), material); m.position.copy(pos); if (quat) m.quaternion.copy(quat); m.scale.set(rx, ry, rz); return m; }
  ball(pos, r, material) { return this.blob(pos, null, r, r, r, material); }
  rod(a, b, r, material, r1 = r) {
    const ratio = Math.round((r1 / r) * 20) / 20, d = new V3().subVectors(b, a), len = d.length() || 1e-4;
    const m = this.get("cyl" + ratio, () => new THREE.CylinderGeometry(ratio, 1, 1, 16), material);
    m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(Y, d.normalize()); m.scale.set(r, len, r); return m;
  }
  limb(a, b, r0, r1, material) { this.rod(a, b, r0, material, r1); this.ball(a, r0, material); this.ball(b, r1, material); }
  box(c, sx, sy, sz, material, quat) { const m = this.get("box", () => new THREE.BoxGeometry(1, 1, 1), material); m.position.copy(c); if (quat) m.quaternion.copy(quat); m.scale.set(sx, sy, sz); return m; }
  disc(c, r, th, material) { return this.rod(v(c.x, c.y, c.z - th / 2), v(c.x, c.y, c.z + th / 2), r, material); }
}

const mk = (color, rough = 0.55, metal = 0.05) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
const M = { skin: mk(0xd2d4da), heat: [null, mk(0xe8b4ae, 0.55), mk(0xe6736d, 0.5), mk(0xe5383b, 0.5)], hot: mk(0xe5383b, 0.5), steel: mk(0x9aa0ac, 0.35, 0.4), plate: mk(0x23252a, 0.7), ghost: Object.assign(mk(0x23252a, 0.7), { transparent: true, opacity: 0.22, depthWrite: false }), pad: mk(0x34373f, 0.8), frame: mk(0x596070, 0.5, 0.2), cable: mk(0x7b8291, 0.6) };
const basisQ = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));

// ---------- 몸 ----------
function drawBody(kit, J, hot) {
  const m = hot instanceof Map ? (part) => M.heat[hot.get(part) ?? 0] ?? M.skin : (part) => (hot.has(part) ? M.hot : M.skin);
  const tq = basisQ(J.fw, J.up, Z);
  const tb = (lx, ly, lz, rx, ry, rz, part) => kit.blob(J.hip.clone().addScaledVector(J.fw, lx).addScaledVector(J.up, ly).addScaledVector(Z, lz), tq, rx, ry, rz, part ? m(part) : M.skin);
  tb(0, 0.02, 0, 0.105, 0.12, 0.165); tb(0.0, 0.2, 0, 0.088, 0.15, 0.13); tb(0.0, 0.4, 0, 0.11, 0.16, 0.18);
  tb(0.052, 0.2, 0, 0.05, 0.125, 0.085, "abs"); tb(-0.05, 0.17, 0, 0.055, 0.11, 0.095, "lowback"); tb(-0.04, 0.505, 0, 0.065, 0.06, 0.125, "traps");
  // 가슴 · 엉덩이 · 어깨는 납작하게 (둥글게 튀어나오면 인형이 어색해 보인다)
  for (const k of [1, -1]) { tb(-0.055, 0.0, k * 0.072, 0.07, 0.095, 0.08, "glutes"); tb(0.058, 0.43, k * 0.078, 0.03, 0.062, 0.085, "pecs"); tb(-0.058, 0.33, k * 0.105, 0.06, 0.14, 0.075, "lats"); }
  kit.rod(along(J.sh, J.up, -0.02), along(J.sh, J.up, 0.09), 0.05, M.skin, 0.043);
  kit.blob(J.head, basisQ(J.fw, J.up, Z), 0.093, 0.112, 0.088, M.skin);
  // 팔다리에 붙는 근육: 앞쪽 = Z × (마디 방향)
  const lb = (a, b, frac, offF, rx, ry, rz, part) => {
    const d = new V3().subVectors(b, a).normalize(); let f = new V3().crossVectors(Z, d);
    if (f.length() < 0.3) f = X.clone().addScaledVector(d, -X.dot(d));
    f.normalize();
    kit.blob(a.clone().lerp(b, frac).addScaledVector(f, offF), basisQ(f, d, new V3().crossVectors(f, d)), rx, ry, rz, m(part));
  };
  for (const s of ["far", "near"]) {
    const q = J[s];
    kit.limb(q.hp, q.kn, 0.08, 0.056, M.skin); lb(q.hp, q.kn, 0.45, 0.03, 0.058, 0.165, 0.066, "quads"); lb(q.hp, q.kn, 0.45, -0.032, 0.055, 0.16, 0.064, "hams");
    kit.limb(q.kn, q.an, 0.054, 0.038, M.skin); lb(q.kn, q.an, 0.32, -0.022, 0.044, 0.125, 0.048, "calves");
    const fd = D(90 - 55 * J.toe, 0, q.k); fd.z = q.k * 0.12; fd.normalize();
    kit.limb(v(q.an.x - 0.045 * fd.x, q.an.y - 0.022, q.an.z), along(q.an, fd, 0.16).setY(Math.max(0.03, q.an.y - 0.03 + fd.y * 0.16)), 0.038, 0.032, M.skin);
    kit.ball(q.sp, 0.058, m("delts"));
    kit.limb(q.sp, q.el, 0.05, 0.041, M.skin); lb(q.sp, q.el, 0.5, 0.02, 0.038, 0.105, 0.042, "biceps"); lb(q.sp, q.el, 0.5, -0.022, 0.038, 0.11, 0.042, "triceps");
    kit.limb(q.el, q.wr, 0.04, 0.03, m("forearms"));
  }
}
// 손: 쥘 것이 있으면 손가락이 감아 쥔다. axis = 쥐는 봉의 방향
function drawHand(kit, q, axis) {
  const d = q.dF;
  if (!axis) { kit.blob(along(q.wr, d, 0.05), basisQ(...frame(d)), 0.03, 0.055, 0.04, M.skin); return; }
  const n = new V3().crossVectors(d, axis).normalize(), bc = q.gp;
  kit.blob(along(q.wr, d, 0.035).addScaledVector(n, -0.012), basisQ(n, d, new V3().crossVectors(n, d)), 0.02, 0.045, 0.045, M.skin);
  for (let i = 0; i < 4; i++) {
    const o = axis.clone().multiplyScalar((i - 1.5) * 0.021);
    const p0 = along(q.wr, d, 0.055).addScaledVector(n, -0.03).add(o), p1 = along(bc, d, 0.03).addScaledVector(n, -0.012).add(o);
    const p2 = along(bc, d, 0.012).addScaledVector(n, 0.03).add(o), p3 = along(bc, d, -0.022).addScaledVector(n, 0.024).add(o);
    kit.limb(p0, p1, 0.0105, 0.01, M.skin); kit.limb(p1, p2, 0.01, 0.0095, M.skin); kit.limb(p2, p3, 0.0095, 0.009, M.skin);
  }
  const side = axis.clone().multiplyScalar(-0.05 * Math.sign(axis.dot(Z) * q.k || 1));
  kit.limb(along(q.wr, d, 0.03).add(side), along(bc, d, -0.03).addScaledVector(n, -0.005).add(side.multiplyScalar(0.8)), 0.0125, 0.011, M.skin);
}
function frame(d) { let f = new V3().crossVectors(Z, d); if (f.length() < 0.3) f = X.clone().addScaledVector(d, -X.dot(d)); f.normalize(); return [f, d, new V3().crossVectors(f, d)]; }

// ---------- 기구 ----------
// 옆에서 볼 때 카메라 쪽 원판이 몸을 가리면(다시보기) 그쪽 원판만 반투명으로
let ghostNear = false;
function barbell(kit, c, rPlate, half, len) {
  kit.rod(v(c.x, c.y, -len / 2), v(c.x, c.y, len / 2), 0.014, M.steel);
  for (const k of [1, -1]) { const pm = ghostNear && k === 1 ? M.ghost : M.plate; kit.disc(v(c.x, c.y, k * half), rPlate, 0.045, pm); kit.disc(v(c.x, c.y, k * (half + 0.055)), rPlate * 0.86, 0.035, pm); kit.disc(v(c.x, c.y, k * (half - 0.04)), 0.03, 0.03, M.steel); }
}
function dumbbell(kit, c, ax) {
  kit.rod(along(c, ax, -0.1), along(c, ax, 0.1), 0.013, M.steel);
  for (const k of [1, -1]) kit.rod(along(c, ax, k * 0.065), along(c, ax, k * 0.125), 0.055, M.plate);
}
function benchPad(kit, xc, ytop, len, zc = 0, w = 0.3) {
  kit.box(v(xc, ytop - 0.04, zc), len, 0.08, w, M.pad);
  for (const k of [1, -1]) { kit.box(v(xc + k * len * 0.36, (ytop - 0.08) / 2, zc), 0.05, ytop - 0.08, w * 0.85, M.frame); }
  kit.box(v(xc, 0.02, zc), len * 0.8, 0.04, 0.06, M.frame);
}
function tower(kit, x, z, h) { kit.box(v(x, h / 2, z), 0.1, h, 0.1, M.frame); kit.box(v(x, 0.02, z), 0.5, 0.04, 0.4, M.frame); }
const GEAR = {
  bench(kit, J) { benchPad(kit, J.hip.x - 0.3, Math.min(J.hip.y, J.sh.y) - 0.1, 1.2); },
  rack(kit, J, J0) { for (const k of [1, -1]) { kit.box(v(J0.sh.x - 0.06, 0.5, k * 0.52), 0.05, 1.0, 0.05, M.frame); kit.box(v(J0.sh.x - 0.02, 0.98, k * 0.52), 0.1, 0.03, 0.05, M.frame); } },
  benchIncline(kit, J) {
    const tq = basisQ(J.fw, J.up, Z);
    kit.box(J.hip.clone().addScaledVector(J.up, 0.36).addScaledVector(J.fw, -0.14), 0.08, 0.9, 0.3, M.pad, tq);
    kit.box(v(J.hip.x + 0.14, J.hip.y - 0.13, 0), 0.4, 0.07, 0.3, M.pad);
    kit.box(v(J.hip.x + 0.1, (J.hip.y - 0.16) / 2, 0), 0.06, J.hip.y - 0.16, 0.26, M.frame);
    const top = J.hip.clone().addScaledVector(J.up, 0.7).addScaledVector(J.fw, -0.2); kit.box(v(top.x, top.y / 2, 0), 0.06, top.y, 0.26, M.frame);
    kit.box(v((top.x + J.hip.x) / 2, 0.02, 0), 1.0, 0.04, 0.06, M.frame);
  },
  benchShoulder(kit, J, J0) { kit.box(v(J0.sh.x - 0.14, 0.2, 0), 0.4, 0.4, 1.1, M.pad); },
  benchBack(kit, J, J0) { const h = Math.max(0.2, J0.far.an.y - 0.04); kit.box(v(J0.far.an.x - 0.04, h / 2, 0), 0.36, h, 1.0, M.pad); },
  benchFront(kit, J, J0) { benchPad(kit, J0.far.wr.x - 0.25, J0.far.wr.y - 0.04, 1.0, -0.2); },
  box(kit, J, J0) { const h = J0.near.an.y - 0.045; kit.box(v(J0.near.an.x + 0.06, h / 2, 0), 0.6, h, 0.75, M.pad); },
  seat(kit, J, J0, def) {
    kit.box(v(J.hip.x + 0.12, J.hip.y - 0.135, 0), 0.5, 0.07, 0.42, M.pad);
    kit.box(J.hip.clone().addScaledVector(J.up, 0.3).addScaledVector(J.fw, -0.135), 0.07, 0.6, 0.36, M.pad, basisQ(J.fw, J.up, Z));
    kit.box(v(J.hip.x + 0.1, (J.hip.y - 0.17) / 2, 0), 0.08, J.hip.y - 0.17, 0.08, M.frame); kit.box(v(J.hip.x + 0.1, 0.02, 0), 0.75, 0.04, 0.5, M.frame);
    if (def.roller) { // 레그 익스텐션 · 컬: 발목 패드와 팔
      const q = J.near, d = new V3().subVectors(q.an, q.kn).normalize(), f = new V3().crossVectors(Z, d).multiplyScalar(def.roller * 0.085), c = along(q.an, d, -0.06).add(f); c.z = 0;
      kit.rod(v(c.x, c.y, -0.24), v(c.x, c.y, 0.24), 0.05, M.pad); kit.rod(v(q.kn.x, q.kn.y, 0.26), v(c.x, c.y, 0.26), 0.018, M.frame);
    }
    if (def.armpad) { // 프리처 컬: 위팔 받침
      const q = J.near, d = new V3().subVectors(q.el, q.sp).normalize(), [f] = frame(d), c = mid(q.sp, q.el).addScaledVector(f, -0.085); c.z = 0;
      kit.box(c, 0.06, 0.36, 0.55, M.pad, basisQ(f, d, new V3().crossVectors(f, d))); kit.box(v(c.x + 0.05, c.y / 2, 0), 0.07, c.y, 0.07, M.frame);
    }
  },
  pad(kit, J) {
    const c = v(J.hip.x + 0.09, J.hip.y - 0.09, 0); kit.rod(v(c.x, c.y, -0.2), v(c.x, c.y, 0.2), 0.075, M.pad);
    for (const k of [1, -1]) { kit.rod(v(c.x, c.y, k * 0.22), v(c.x + 0.35, 0.02, k * 0.25), 0.02, M.frame); kit.rod(v(c.x, c.y, k * 0.22), v(J.near.an.x - 0.05, J.near.an.y, k * 0.25), 0.02, M.frame); kit.rod(v(J.near.an.x - 0.05, J.near.an.y, k * 0.25), v(J.near.an.x - 0.1, 0.02, k * 0.25), 0.02, M.frame); }
    kit.rod(v(J.near.an.x - 0.07, J.near.an.y + 0.02, -0.25), v(J.near.an.x - 0.07, J.near.an.y + 0.02, 0.25), 0.04, M.pad);
    kit.rod(v(J.near.an.x - 0.1, 0.02, -0.25), v(J.near.an.x - 0.1, 0.02, 0.25), 0.02, M.frame); kit.rod(v(c.x + 0.35, 0.02, -0.25), v(c.x + 0.35, 0.02, 0.25), 0.02, M.frame);
  },
  sled(kit, J, J0) {
    kit.box(J.hip.clone().addScaledVector(J.up, 0.3).addScaledVector(J.fw, -0.13), 0.08, 0.75, 0.42, M.pad, basisQ(J.fw, J.up, Z));
    kit.box(v(J.hip.x - 0.05, J.hip.y / 2 - 0.08, 0), 0.5, Math.max(0.05, J.hip.y - 0.16), 0.4, M.frame);
    const am = mid(J.near.an, J.far.an), n = new V3().subVectors(mid(J0.near.an, J0.far.an), J0.hip).setZ(0).normalize(), u = v(-n.y, n.x);
    kit.box(along(am, n, 0.06), 0.05, 0.55, 0.6, M.plate, basisQ(n, u, Z));
    const far = along(mid(J0.near.an, J0.far.an), n, 0.75);
    for (const k of [1, -1]) kit.rod(v(J.hip.x + 0.15, J.hip.y - 0.12, k * 0.33), v(far.x, far.y, k * 0.33), 0.025, M.frame);
    for (const k of [1, -1]) kit.rod(v(far.x, far.y, k * 0.33), v(far.x + 0.1, 0.02, k * 0.33), 0.025, M.frame);
  },
  bars(kit, J) { for (const q of [J.near, J.far]) { const y = q.gp.y; kit.rod(v(q.gp.x - 0.4, y, q.gp.z), v(q.gp.x + 0.3, y, q.gp.z), 0.02, M.steel); kit.rod(v(q.gp.x - 0.4, y, q.gp.z), v(q.gp.x - 0.4, 0, q.gp.z), 0.022, M.frame); } kit.box(v(J.near.gp.x - 0.4, 0.02, 0), 0.5, 0.04, 0.9, M.frame); },
  pullbar(kit, J) { const c = J.gm; kit.rod(v(c.x, c.y, -0.8), v(c.x, c.y, 0.8), 0.017, M.steel); for (const k of [1, -1]) { kit.rod(v(c.x, 0, k * 0.8), v(c.x, c.y, k * 0.8), 0.028, M.frame); kit.box(v(c.x, 0.02, k * 0.8), 0.7, 0.04, 0.08, M.frame); } },
  cableTop(kit, J) { const x = J.hip.x + 0.8, c = J.gm; tower(kit, x, 0, 2.25); kit.box(v(x - 0.2, 2.2, 0), 0.5, 0.06, 0.08, M.frame); kit.rod(v(x - 0.4, 2.17, 0), c, 0.006, M.cable); kit.rod(v(c.x, c.y, -0.2), v(c.x, c.y, 0.2), 0.013, M.steel); },
  cableFront(kit, J, J0) { const x = J.hip.x + 1.3, c = J.gm; tower(kit, x, 0, 2.0); kit.disc(v(x - 0.08, J0.gm.y, 0), 0.05, 0.03, M.steel); kit.rod(v(x - 0.08, J0.gm.y, 0), c, 0.006, M.cable); kit.rod(v(c.x, c.y, -0.2), v(c.x, c.y, 0.2), 0.013, M.steel); },
  cablesTop(kit, J) { for (const q of [J.near, J.far]) { tower(kit, J.hip.x, q.k * 1.05, 2.2); kit.rod(v(J.hip.x, 2.1, q.k * 0.98), q.gp, 0.006, M.cable); kit.rod(along(q.gp, X, -0.05), along(q.gp, X, 0.05), 0.013, M.steel); } kit.box(v(J.hip.x, 2.2, 0), 0.08, 0.06, 2.1, M.frame); },
  latpull(kit, J) {
    const c = J.gm, w = Math.abs(J.near.gp.z) + 0.16;
    kit.rod(v(c.x, c.y, -w), v(c.x, c.y, w), 0.014, M.steel); kit.rod(c, v(J.hip.x + 0.05, 2.3, 0), 0.006, M.cable);
    kit.box(v(J.hip.x + 0.12, J.hip.y - 0.135, 0), 0.45, 0.07, 0.4, M.pad); kit.box(v(J.hip.x + 0.1, (J.hip.y - 0.17) / 2, 0), 0.08, J.hip.y - 0.17, 0.08, M.frame);
    kit.rod(v(J.near.kn.x - 0.1, J.near.kn.y + 0.1, -0.25), v(J.near.kn.x - 0.1, J.near.kn.y + 0.1, 0.25), 0.05, M.pad);
    tower(kit, J.hip.x + 0.75, 0, 2.35); kit.box(v(J.hip.x + 0.4, 2.33, 0), 0.8, 0.06, 0.08, M.frame);
  },
  legcurl(kit, J) { // 엎드려 하는 레그 컬: 받침 + 발목 뒤 롤러
    benchPad(kit, J.hip.x + 0.1, J.hip.y - 0.1, 1.1);
    const q = J.near, d = new V3().subVectors(q.an, q.kn).normalize(), c = along(q.an, d, -0.06).add(new V3().crossVectors(Z, d).multiplyScalar(-0.09)); c.z = 0;
    kit.rod(v(c.x, c.y, -0.24), v(c.x, c.y, 0.24), 0.05, M.pad);
    for (const k of [1, -1]) kit.rod(v(q.kn.x, q.kn.y - 0.06, k * 0.26), v(c.x, c.y, k * 0.26), 0.018, M.frame);
    for (const g of [J.near.gp, J.far.gp]) kit.rod(along(g, Z, -0.06), along(g, Z, 0.06), 0.015, M.steel);
  },
  stack(kit, J) { const x = J.hip.x - 0.55; kit.box(v(x, 0.9, 0), 0.22, 1.8, 0.5, M.frame); kit.box(v(x + 0.115, 0.55, 0), 0.02, 0.9, 0.3, M.plate); kit.box(v(x, 0.02, 0), 0.6, 0.04, 0.7, M.frame); },
  handles(kit, J) { for (const q of [J.near, J.far]) { kit.rod(along(q.gp, Y, -0.07), along(q.gp, Y, 0.07), 0.016, M.steel); kit.rod(q.gp, v(J.hip.x - 0.45, Math.max(J.sh.y, q.gp.y) + 0.25, q.k * 0.3), 0.014, M.frame); } },
  smith(kit, J, J0) {
    const x = J0.gm.x, h = 2.25;
    for (const k of [1, -1]) {
      kit.rod(v(x, 0, k * 0.62), v(x, h, k * 0.62), 0.016, M.steel); kit.box(v(x - 0.3, h / 2, k * 0.7), 0.06, h, 0.06, M.frame);
      kit.box(v(x, 0.03, k * 0.7), 1.2, 0.06, 0.08, M.frame); kit.box(v(x - 0.15, h, k * 0.7), 0.36, 0.05, 0.06, M.frame);
      kit.box(v(x, J.gm.y, k * 0.62), 0.07, 0.09, 0.05, M.frame); // 레일을 타는 걸쇠
    }
    kit.box(v(x - 0.3, h, 0), 0.06, 0.05, 1.46, M.frame);
  },
};
// anim.js 의 옛 이름 → 여기 기구
const GEAR_ALIAS = { barSide: "pullbar", bar: "pullbar" };
const DEF_EXTRA = { leg_extension: { roller: 1 }, preacher_curl: { armpad: 1 }, bench_press: {}, };

function drawProps(kit, def, J) {
  const p = def.prop; let axes = [null, null];
  const dbAx = (q) => (def.dbAxis === "x" ? X : def.dbAxis === "z" ? Z : Math.abs(q.dF.z) > 0.6 ? X : Z);
  if (p === "plate") { barbell(kit, J.gm, def.mine ? 0.13 : 0.22, def.gear?.includes?.("smith") || def.gear === "smith" ? 0.5 : 0.62, 1.55); axes = [Z, Z]; }
  else if (p === "plateS") { barbell(kit, J.gm, 0.12, 0.42, 1.1); axes = [Z, Z]; }
  else if (p === "plateHip") barbell(kit, along(J.hip, J.fw, 0.15), 0.2, 0.55, 1.4);
  else if (p === "db") { axes = [dbAx(J.near), dbAx(J.far)]; dumbbell(kit, J.near.gp, axes[0]); dumbbell(kit, J.far.gp, axes[1]); }
  else if (p === "kb") { const d = J.near.dF; kit.ball(along(J.gm, d, 0.11), 0.095, M.plate); kit.rod(v(J.gm.x, J.gm.y, -0.07), v(J.gm.x, J.gm.y, 0.07), 0.014, M.plate); axes = [Z, Z]; }
  else if (p === "wheel") { kit.disc(J.gm, 0.1, 0.05, M.plate); kit.rod(v(J.gm.x, J.gm.y, -0.2), v(J.gm.x, J.gm.y, 0.2), 0.013, M.steel); axes = [Z, Z]; }
  const gears = [def.gear ?? []].flat().map((g) => GEAR_ALIAS[g] ?? g);
  if (gears.some((g) => ["pullbar", "latpull", "cableTop", "cableFront"].includes(g))) axes = [Z, Z];
  if (gears.includes("bars") || gears.includes("cablesTop")) axes = [X, X];
  if (gears.includes("handles")) axes = [Y, Y];
  return { axes, gears };
}

// ---------- 장면 · 카메라 ----------
let R = null; // { renderer, scene, kit, cam, sun, floor } — 처음 그릴 때 만든다
const BUF = 1024;
function setup() {
  if (R !== null) return R;
  try {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = BUF;
    // 폰이 그래픽 메모리를 회수하면(다른 앱 · 영상 재생 등) 그림이 통째로 사라진다 → 다음 그리기 때 새로 만든다
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (R && R.canvas === canvas) R = null; });
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1); renderer.setSize(BUF, BUF, false); renderer.shadowMap.enabled = true; renderer.setScissorTest(true); renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x2c2e36, 1.15));
    const sun = new THREE.DirectionalLight(0xffffff, 2.3); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -2.2, right: 2.2, top: 2.6, bottom: -1.2, near: 0.5, far: 12 }); sun.shadow.bias = -0.0015; scene.add(sun, sun.target);
    const rim = new THREE.DirectionalLight(0x9db4ff, 0.9); rim.position.set(-3, 2, -2.5); scene.add(rim);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(2.4, 48), new THREE.MeshStandardMaterial({ color: 0x25272c, roughness: 0.95 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    R = { canvas, renderer, scene, kit: new Kit(scene), cam: new THREE.PerspectiveCamera(26, 1, 0.1, 40), sun, floor };
  } catch (e) { console.warn("3D 를 쓸 수 없어 2D 그림으로 대신합니다:", e); R = false; }
  return R;
}
const jointsAt = (def, t) => joints(def.P ?? mix(def, t));

// ---------- 틀린 자세 · 바른 자세: 결함 하나를 인형 두 개로 보여 준다 ----------
// 운동 정의(exercises.js)의 결함 한 줄(태그 · 값 · 구간)을 받아, 기본 자세에서 그 값만 틀어진 자세를 만든다.
// 그림용 과장이다 — 판정 기준값과 똑같은 각도는 아니다.
const VAR = new Map(), NOPAIR = new Set();
// 그림: 자기 동작 → 틀린 자세 변형 → 판정 규칙을 빌린 운동의 동작(근육 색은 자기 것) → 동작이 없으면 쓰는 근육을 칠한 인체 그림
const ALIAS = new Map();
function defOf(id) {
  const d = ANIM[id] ?? VAR.get(id); if (d) return d;
  if (ALIAS.has(id)) return ALIAS.get(id);
  const e = EXM.get(id); let out = null;
  if (e?.variantOf && ANIM[e.variantOf]) out = { ...ANIM[e.variantOf], base: ANIM[e.variantOf].base ?? e.variantOf, heat: new Set(musclesOf(id, e.group)) };
  else if (e) out = { map: true, heat: new Set(musclesOf(id, e.group)) };
  ALIAS.set(id, out); return out;
}
const ang3 = (a, b, c) => { const u = a.clone().sub(b), w = c.clone().sub(b); return (Math.acos(Math.max(-1, Math.min(1, u.dot(w) / (u.length() * w.length() || 1)))) * 180) / Math.PI; };
function measureAt(def, t, metric) {
  const P = mix(def, t), J = joints(P), q = J.near;
  if (metric === "kneeAngle") return ang3(q.hp, q.kn, q.an);
  if (metric === "hipAngle") return ang3(J.sh, J.hip, mid(J.near.kn, J.far.kn));
  if (metric === "elbowAngle") return ang3(q.sp, q.el, q.wr);
  if (metric === "shoulderAngle" || metric === "elbowFlare") return ang3(q.hp, q.sp, q.el);
  if (metric === "wristWidth") return Math.abs(J.near.wr.z - J.far.wr.z) / (2 * L.shW);
  if (metric === "heelLift") return P.toe * 0.3;
  if (metric === "shrug") return P.shrug * 0.2;
  return null;
}
function rawPose(def, t) { const P = mix(def, t); return { T: P.T, toe: P.toe, shrug: P.shrug, neck: P.neck, tilt: P.tilt, ...P.near, far: { ...P.far }, rel: def.a.rel, anchor: def.a.anchor, at: def.a.at }; }
const adj = (q, d) => { for (const [k, x] of Object.entries(d)) { if (k === "T") q.T += x; else { q[k] += x; q.far[k] += x; } } return q; };
const toward90 = (q, amt, keys = ["U", "F"]) => { for (const o of [q, q.far]) for (const k of keys) o[k] += o[k] < 90 ? amt : -amt; return q; };
const ez = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
const seg = (p, a, b) => ez((p - a) / (b - a));
// 시간 흐름 (0 = 쉬는 자세, 1 = 끝 지점). 틀어진 구간에서 잠깐 멈춰 보여 준다.
const FLOW = {
  peak: (p) => seg(p, 0.05, 0.3) - seg(p, 0.72, 0.97),
  rest: (p) => 1 - (seg(p, 0.05, 0.3) - seg(p, 0.72, 0.97)),
  fastW: (p) => seg(p, 0.3, 0.37) - seg(p, 0.55, 0.92), fastR: (p) => seg(p, 0.04, 0.52) - seg(p, 0.6, 0.95),
  bounceW: (p) => seg(p, 0.05, 0.42) - seg(p, 0.42, 0.55), bounceR: (p) => seg(p, 0.05, 0.38) - seg(p, 0.62, 0.95),
};
export function formPair(ex, f) {
  const base = ANIM[ex?.id]; if (!base || !f) return null;
  const key = `${ex.id}~${f.tag}.${f.metric}.${f.phase}`;
  if (VAR.has(key + "~w")) return { wrong: key + "~w", right: key + "~r" };
  if (NOPAIR.has(key)) return null;
  const m0 = measureAt(base, 0, ex.rep.metric), m1 = measureAt(base, 1, ex.rep.metric);
  const tp = m0 !== null && Math.abs(m0 - ex.rep.peak) < Math.abs(m1 - ex.rep.peak) ? 0 : 1; // 끝 지점이 a 인지 b 인지
  const at = (u) => rawPose(base, tp ? u : 1 - u);
  let wr = at(0), wp = at(1), rr = at(0), rp = at(1), wFlow = null, rFlow = null, direct = null, atRest = f.phase === "top";
  const T = f.tag, M = f.metric, top = f.phase === "top", hi = f.op === ">", tgt = top ? wr : wp, sg = (x) => (x < 0 ? -1 : 1);
  if (T === "fast") { wFlow = FLOW.fastW; rFlow = FLOW.fastR; }
  else if (T === "bounce") { wFlow = FLOW.bounceW; rFlow = FLOW.bounceR; }
  else if (T === "depth" || T === "partial") { if (top) wr = at(0.4); else wp = at(0.58); }
  else if (T === "lockout") { if (top) wr = at(0.26); else wp = at(0.74); }
  else if (T === "lean") tgt.T = (tgt.T < -3 ? -1 : 1) * Math.max(Math.abs(tgt.T) + 15, (M === "torsoLean" ? f.bad : 0) + 5);
  else if (T === "hyperext") { if (M === "torsoLean") tgt.T = -(Math.max(f.bad, 12) + 6); else if (Math.abs(tgt.T) > 70) adj(tgt, { H: -14, T: -8 }); else adj(tgt, { T: -16 }); }
  else if (T === "hipFirst") { const up = at(0.3); up.T = wp.T + 12; direct = [[up, wp], [at(0.45), rp]]; }
  else if (T === "heel") tgt.toe = 1;
  else if (T === "kneeFwd") adj(wp, M === "kneeAngle" ? { H: 22, S: -22 } : { S: -16, H: 8, T: -10 });
  else if (T === "barPath") { if (M === "wristFromMidfoot" && ex.rep.metric === "kneeAngle") wp.T += 15; else toward90(tgt, 18); }
  else if (T === "swing") { if (M === "kneeAngle") { adj(wr, { H: 22, S: -22 }); atRest = true; } else wp.T -= 17; }
  else if (T === "asym") { const o = at(top ? 0.3 : 0.6).far; Object.assign(tgt.far, { U: o.U, F: o.F, uA: o.uA, fA: o.fA }); }
  else if (T === "shrug") tgt.shrug = 1;
  else if (T === "tilt") { wr.tilt = 1; wp.tilt = 1; }
  else if (T === "valgus") adj(wp, { hA: -24, sA: 20 });
  else if (T === "shift") { wp.hA += 11; wp.far.hA -= 11; }
  else if (T === "sag" || T === "pike") { const s = T === "sag" ? 1 : -1.5; for (const q of [wr, wp]) { adj(q, { H: sg(q.H) * 7 * s, S: sg(q.S) * 7 * s }); q.T -= sg(q.T) * 11 * s; } }
  else if (T === "neck") { for (const q of [wr, wp]) q.neck = q.T > 45 ? -34 : 36; }
  else if (T === "elbow") {
    if (M === "upperArmLean") adj(wp, { U: 28 });
    else if (M === "shoulderAngle") adj(tgt, hi ? { U: 25, F: 25 } : { U: -25 });
    else if (M === "forearmLean") toward90(tgt, 22, ["F"]);
    else if (M === "elbowAboveShoulder" || M === "elbowFlare") adj(wp, { uA: 28, fA: 28 });
    else if (M === "kneeAngle") adj(wp, hi ? { S: 24 } : { H: 20, S: -20 });
    else if (M === "elbowAngle") { for (const q of [wr, wp]) adj(q, { fA: hi ? 30 : -30 }); }
    else { NOPAIR.add(key); return null; }
  } else { NOPAIR.add(key); return null; }
  const flow = atRest ? FLOW.rest : FLOW.peak;
  const mk = (rest, peak, fl, mate, dir) => dir
    ? { ...base, a: dir[0], b: dir[1], time: (p) => 1 - FLOW.peak(p), base: ex.id, mate }
    : { ...base, a: tp ? rest : peak, b: tp ? peak : rest, time: (p) => (tp ? fl(p) : 1 - fl(p)), base: ex.id, mate };
  VAR.set(key + "~w", mk(wr, wp, wFlow ?? flow, key + "~r", direct?.[0]));
  VAR.set(key + "~r", mk(rr, rp, rFlow ?? flow, key + "~w", direct?.[1]));
  return { wrong: key + "~w", right: key + "~r" };
}
// 내 동작을 인형에 입힌다: 운동의 기본 자세(기구 · 팔 벌림 · 몸 놓인 곳)에 영상에서 잰 각도(몸통 · 허벅지 · 정강이 · 위팔 · 아래팔)를 덮어쓴다.
//   k = 반복 진행도(0 시작 자세 ~ 1 끝 지점). ang 이 없으면(정면 촬영 등) 기본 동작을 진행도만큼만 움직인다.
//   heat = Map(근육 → 0~3): 지금 힘이 들어가는 부위(추정).
// arms: 팔이 일하는 운동일 때만 잰 팔 각도를 쓴다 (스쿼트처럼 바를 잡고 있는 팔은 원판에 가려 엉뚱하게 잡힌다)
export function drawMyPose(canvas, id, group, k, ang, heat, arms = true, side = false) {
  const base = ANIM[id], w = canvas.width, h = canvas.height, ctx = canvas.getContext("2d"); ctx.clearRect(0, 0, w, h);
  if (!base || !setup()) return false;
  const P = mix(base, Math.min(1, Math.max(0, k)));
  if (ang) {
    // 팔을 내 값으로 움직일 때만 절대 각도로 바꾼다. 하체 운동(바를 멘 스쿼트 등)은 팔을 몸통에 붙여 두어야 몸통이 숙여져도 바가 등에 남는다.
    if (P.rel && arms) { for (const s of ["near", "far"]) { P[s].U -= P.T; P[s].F -= P.T; } P.rel = 0; }
    const near = (a, ref) => { if (!Number.isFinite(a)) return ref; let d = a; while (d - ref > 180) d -= 360; while (d - ref < -180) d += 360; return d; };
    // 기본 동작의 양 끝(a · b) 범위에서 너무 벗어난 각도는 잘라 낸다 — 인식이 튄 프레임에 인형이 꺾이지 않게
    const abs = (Q) => { if (Q.rel) for (const s of ["near", "far"]) { Q[s].U -= Q.T; Q[s].F -= Q.T; } return Q; };
    const A = abs(mix(base, 0)), B = abs(mix(base, 1));
    const lim = (v, lo, hi) => Math.min(Math.max(v, Math.min(lo, hi) - 30), Math.max(lo, hi) + 30);
    const relFix = (Q, s, key) => Q[s][key];
    P.T = lim(near(ang.T, P.T), A.T, B.T);
    // 양쪽이 같이 움직이는 운동은 먼 쪽 팔다리도 가까운 쪽 값으로 (먼 쪽은 몸에 가려 믿기 어렵다)
    const sym = (key) => Math.abs(A.near[key] - A.far[key]) < 1 && Math.abs(B.near[key] - B.far[key]) < 1;
    for (const s of ["near", "far"]) for (const key of ["H", "S", "U", "F"]) {
      if (!arms && (key === "U" || key === "F")) continue;
      const src = s === "far" && sym(key) ? ang.near : ang[s];
      const val = Number.isFinite(src?.[key]) ? src[key] : ang.near?.[key];
      P[s][key] = lim(near(val, P[s][key]), relFix(A, s, key), relFix(B, s, key));
    }
  }
  // 세로를 꽉 채운다: 가로가 좁으면 양옆을 잘라 내고, 넓으면 가운데에 둔다
  const s = Math.min(h, BUF), f = s / h;
  const vw = viewFor(id); // 내 자세는 기본 동작보다 크게 움직일 수 있어 조금 물러서 본다
  // side: 영상과 같은 옆모습(약간 앞쪽에서)으로 본다 — 영상과 나란히 비교할 때
  render({ ...base, P, heat: heat ?? new Map(), base: id, mine: true }, id, group, 0, s, side ? { ...vw, r: vw.r * 1.16, az: 16, el: 6, side: true } : { ...vw, r: vw.r * 1.16 });
  if (w <= h) ctx.drawImage(R.canvas, (s - w * f) / 2, BUF - s, w * f, s, 0, 0, w, h);
  else ctx.drawImage(R.canvas, 0, BUF - s, s, s, (w - h) / 2, 0, h, h);
  return true;
}
// 근육 지도: 선 자세를 앞 · 뒤에서 그리고, 부위마다 단계(0~3)만큼 진하게 칠한다. 세로로 긴 캔버스(가로 = 세로 × 0.6)에 그린다.
const MAPPOSE = stand(0, 0, { uA: 17, fA: 15 });
export function drawMuscleMap(canvas, levels, back = false) {
  const h = canvas.height, w = canvas.width, ctx = canvas.getContext("2d"); ctx.clearRect(0, 0, w, h);
  if (!setup()) return false;
  const s = Math.min(h, BUF);
  render({ a: MAPPOSE, b: MAPPOSE, heat: levels, base: "_map" }, "_map", "", 0, s, { c: v(0, 0.93, 0), r: 0.93, az: back ? -90 : 90, el: 3, bare: true });
  const sw = (s * w) / h; ctx.drawImage(R.canvas, (s - sw) / 2, BUF - s, sw, s, 0, 0, w, h);
  return true;
}
export const animTime = (id, ph) => defOf(id)?.time?.(ph) ?? null;
const BADGE = { no: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg>', ok: '<svg viewBox="0 0 24 24"><path d="m5.5 12.5 4.5 4.5 8.5-9.5"/></svg>' };
// 화면에 넣을 한 쌍 (없으면 빈 글). 넣은 뒤 mountAnims 를 부른다.
export function formPairHtml(ex, f, size = 132, labels = ["틀린 자세", "바른 자세"]) {
  const p = formPair(ex, f); if (!p) return "";
  const cv = (id) => `<canvas class="tile" data-anim="${id}" data-group="${ex.group}" data-size="${size}" style="width:${size}px;height:${size}px"></canvas>`;
  return `<div class="formpair"><figure class="no">${cv(p.wrong)}<i>${BADGE.no}</i><figcaption>${labels[0]}</figcaption></figure><figure class="ok">${cv(p.right)}<i>${BADGE.ok}</i><figcaption>${labels[1]}</figcaption></figure></div>`;
}
const viewCache = new Map();
// 보는 곳: focus = all(전신) · hand(손) · upper(상체) · legs(하체)
export function viewFor(id, focus = "all", t = 0) {
  const def = defOf(id); if (!def) return null;
  const lyingPose = Math.abs(def.a.T) > 60;
  const [az, el] = def.cam ?? (lyingPose ? [30, 18] : [38, 10]);
  if (focus === "hand") { const J = jointsAt(def, t); return { c: J.near.gp.clone(), r: 0.2, az: az - 18, el: el + 4 }; }
  if (focus === "upper") { const J = jointsAt(def, t); return { c: mid(J.sh, J.gm).lerp(J.sh, 0.3), r: 0.62, az, el }; }
  if (focus === "legs") { const J = jointsAt(def, t); return { c: mid(J.hip, mid(J.near.an, J.far.an)), r: 0.7, az, el }; }
  if (!viewCache.has(id)) {
    const box = new THREE.Box3();
    for (const dd of def.mate ? [def, VAR.get(def.mate) ?? def] : [def]) for (const tt of [0, 0.5, 1]) { const J = jointsAt(dd, tt); for (const p of [J.hip, J.sh, J.head, along(J.head, J.up, 0.12), J.gm]) box.expandByPoint(p); for (const s of ["near", "far"]) for (const key of ["kn", "an", "el", "gp"]) box.expandByPoint(J[s][key]); }
    box.expandByPoint(v(box.min.x, 0, 0));
    const sph = box.getBoundingSphere(new THREE.Sphere());
    viewCache.set(id, { c: sph.center, r: sph.radius * 0.86 + 0.06, az, el });
  }
  return viewCache.get(id);
}
function render(def, id, group, t, size, view) {
  const { renderer, scene, kit, cam, sun, floor } = R;
  const J = jointsAt(def, t), J0 = joints(mix(def, 0)), d = { ...def, ...(DEF_EXTRA[id] ?? {}) };
  kit.begin();
  ghostNear = !!(def.mine && view.side);
  const { axes, gears } = drawProps(kit, d, J);
  ghostNear = false;
  for (const g of gears) GEAR[g]?.(kit, J, J0, d);
  drawBody(kit, J, def.heat ?? new Set(def.base ? [] : musclesOf(id, group)));
  drawHand(kit, J.near, axes[0]); drawHand(kit, J.far, axes[1]);
  kit.end();
  const dist = view.r / Math.sin(rad(13)), a = rad(view.az), e = rad(view.el);
  cam.position.set(view.c.x + dist * Math.sin(a) * Math.cos(e), view.c.y + dist * Math.sin(e), view.c.z + dist * Math.cos(a) * Math.cos(e)); cam.lookAt(view.c.x, view.c.y, view.c.z);
  floor.position.x = J0.hip.x; floor.visible = !view.bare; sun.target.position.set(J0.hip.x, 0.8, 0); sun.position.set(J0.hip.x + (view.az < 0 ? -1.6 : 1.6), 4.2, view.bare ? 1.2 : 2.6);
  renderer.setViewport(0, 0, size, size); renderer.setScissor(0, 0, size, size); renderer.clear(); renderer.render(scene, cam);
}
// 2D 캔버스에 운동 한 장면을 그린다. view 를 안 주면 전신.
export function drawExercise(ctx, size, id, group, t, view) {
  const def = defOf(id); ctx.clearRect(0, 0, size, size);
  if (!def) return;
  if (def.map) { // 동작 그림이 없는 운동: 쓰는 근육을 칠한 인체(앞모습 반쯤 돌린 것)
    if (!setup()) return;
    const s = Math.min(size, BUF);
    render({ a: MAPPOSE, b: MAPPOSE, heat: def.heat, base: "_map" }, "_map", "", 0, s, { c: v(0, 0.93, 0), r: 0.93, az: 35, el: 3, bare: true });
    ctx.drawImage(R.canvas, 0, BUF - s, s, s, 0, 0, size, size);
    return;
  }
  const bid = def.base ?? id;
  if (!setup()) { if (ANIM2[bid]) draw2d(ctx, size, bid, group, t); return; }
  const s = Math.min(size, BUF);
  render(def, bid, group, t, s, view ?? viewFor(id));
  ctx.drawImage(R.canvas, 0, BUF - s, s, s, 0, 0, size, size);
}

// ---------- 화면에 붙이기: <canvas data-anim="운동 id" data-group="부위"> ----------
const live = new Set();
const io = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver((es) => { for (const e of es) e.isIntersecting ? live.add(e.target) : live.delete(e.target); }) : null;
export function mountAnims(root = document) {
  for (const c of root.querySelectorAll("canvas[data-anim]")) {
    if (c.__mounted) continue; c.__mounted = true;
    const css = Number(c.dataset.size ?? c.clientWidth ?? 64) || 64, dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.height = Math.round(css * dpr);
    io ? io.observe(c) : live.add(c);
  }
}
export const stats = { ms: 0, n: 0 };
let last = 0;
function tick(now) {
  requestAnimationFrame(tick);
  if (now - last < 50) return;
  last = now;
  const ph = (now / 2600) % 1, t = 0.5 - 0.5 * Math.cos(Math.PI * 2 * ph), t0 = performance.now(); let n = 0;
  for (const c of live) {
    if (!c.isConnected) { live.delete(c); continue; }
    const tm = defOf(c.dataset.anim)?.time;
    drawExercise(c.getContext("2d"), c.width, c.dataset.anim, c.dataset.group, c.dataset.t !== undefined ? Number(c.dataset.t) : tm ? tm(ph) : t); n++;
  }
  stats.ms = performance.now() - t0; stats.n = n;
}
if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(tick);
