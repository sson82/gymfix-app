import { INFO, EXTRA, CARDIO, EQUIPMENT, BRANDS } from "./catalog.js";
import { EXTRA2 } from "./catalog2.js";
// gymfix 운동 정의 — 판정 규칙은 전부 여기(데이터)에 둔다. 엔진은 이 파일만 읽고 돈다.
//
// 기준값의 출처: 일반적인 근력운동 코칭 기준(스쿼트 평행 깊이, 데드리프트 중립 척추, 푸시업 일직선 등)을
// 관절 각도로 옮긴 "처음 값"이다. 실제 영상으로 운동마다 맞춰야 한다 → 각 운동의 validated 가 그 표시.
//
// tier  A: 카메라 한 대(지정 방향)로 믿을 만하게 판정
//       B: 판정 가능하지만 가림 · 방향 때문에 일부 항목만
//       C: 제한적 — 누운 자세 · 기구 가림. 횟수 · 가동범위 · 템포 위주
// view  side(옆) · front(정면) · back(뒤)
//
// 스쿼트류의 끝 지점 무릎각은 70 안팎이다 (정강이가 30~35도 기울어 평행에서 무릎각이 55~70 이 된다 — 90 이 아님).
// 각도 약속: 관절각 180 = 완전히 폄. torsoLean 0 = 수직, 90 = 수평. shoulderAngle 0 = 팔 내림, 180 = 머리 위.

// ---------- 잴 수 있는 값 (엔진이 구현할 목록) ----------
export const METRICS = {
  // 옆모습
  kneeAngle: "엉덩이–무릎–발목 각",
  hipAngle: "어깨–엉덩이–무릎 각",
  elbowAngle: "어깨–팔꿈치–손목 각",
  shoulderAngle: "엉덩이–어깨–팔꿈치 각 (팔 올린 정도)",
  torsoLean: "어깨→엉덩이 선과 수직선 사이 각",
  shinLean: "무릎→발목 선과 수직선 사이 각",
  bodyLine: "어깨–엉덩이–발목 각 (180 = 일직선)",
  neckLine: "귀–어깨–엉덩이 각 (180 = 중립)",
  upperArmLean: "어깨→팔꿈치 선과 수직선 사이 각 (팔꿈치가 앞뒤로 빠진 정도)",
  forearmLean: "팔꿈치→손목 선과 수직선 사이 각",
  hipBelowKnee: "엉덩이가 무릎보다 내려간 정도 (허벅지 길이 대비, 0 = 평행, + = 더 깊음)",
  heelLift: "뒤꿈치가 선 자세 기준보다 뜬 정도 (발 길이 대비)",
  kneePastToe: "무릎이 발끝보다 앞으로 나간 정도 (발 길이 대비)",
  wristFromMidfoot: "손목(=바)이 발 중앙에서 앞뒤로 벗어난 정도 (발 길이 대비)",
  wristFromShoulder: "손목이 어깨 수직선에서 벗어난 정도 (팔 길이 대비)",
  torsoSwing: "반복 중 상체 기울기 변화폭 (반동)",
  hipRiseLead: "올라올 때 무릎은 안 펴지는데 상체만 더 숙여진 정도",
  hipSag: "bodyLine 이 180 아래로 꺾인 정도 (엉덩이 처짐, + = 처짐 / − = 들림)",
  rom: "주 관절각의 실제 가동범위 (목표 대비 %)",
  tempoDown: "내리는 시간(초)",
  tempoUp: "올리는 시간(초)",
  pauseBottom: "바닥에서 멈춘 시간(초)",
  // 정면 · 뒤
  kneeValgus: "무릎 사이 거리 ÷ 발목 사이 거리 (1 미만 = 무릎이 안으로)",
  shoulderTilt: "양 어깨 선의 수평 대비 기울기",
  hipShift: "골반 중앙이 양발 중앙에서 옆으로 벗어난 정도 (골반 폭 대비)",
  armAsym: "좌우 손목 높이 차 (어깨 폭 대비)",
  elbowAboveShoulder: "팔꿈치가 어깨보다 올라간 정도 (팔 길이 대비)",
  shrug: "어깨–귀 거리가 기준보다 줄어든 정도 (으쓱)",
  elbowFlare: "정면에서 위팔과 몸통 사이 각",
  wristWidth: "손목 사이 거리 ÷ 어깨 폭",
};

// 공통 태그 (기록 · 추세에서 운동을 가로질러 묶는 이름)
export const TAGS = {
  depth: "가동범위 부족", lean: "상체 숙임", hipFirst: "엉덩이 먼저", heel: "뒤꿈치 들림",
  kneeFwd: "무릎 과하게 앞으로", valgus: "무릎 안으로 모임", backRound: "등 말림(의심)",
  barPath: "바 경로 벗어남", swing: "반동 사용", elbow: "팔꿈치 위치", lockout: "끝까지 안 폄",
  sag: "엉덩이 처짐", pike: "엉덩이 들림", neck: "목 꺾임", asym: "좌우 불균형",
  shrug: "어깨 으쓱", fast: "너무 빠름", bounce: "바닥에서 튕김", hyperext: "허리 과하게 젖힘",
  shift: "한쪽으로 쏠림", tilt: "어깨 기울어짐", partial: "부분 반복",
};

// 결함 한 줄: [태그, 값, 구간, 비교, 주의, 심함, 지시어]
// 구간: down(내림) · bottom(끝 지점) · up(올림) · top(시작 지점) · any
const f = (tag, metric, phase, op, warn, bad, cue) => ({ tag, metric, phase, op, warn, bad, cue });
// 반복: 주 관절각이 rest 쪽에서 peak 쪽까지 갔다가 돌아오면 1회
const rep = (metric, rest, peak) => ({ metric, rest, peak });

// 여러 운동이 같이 쓰는 결함
const FAST = f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히");
const SWING = (w, b) => f("swing", "torsoSwing", "any", ">", w, b, "반동 없이");
const ROM = f("depth", "rom", "bottom", "<", 85, 65, "끝까지");

const ex = (id, name, group, equip, view, tier, r, faults, note = "") =>
  ({ id, name, group, equip, view, tier, rep: r, faults, note, validated: false });

export const EXERCISES = [
  // ================= 하체 =================
  ex("back_squat", "백 스쿼트", "하체", "바벨", "side", "A", rep("kneeAngle", 160, 70), [
    f("depth", "hipBelowKnee", "bottom", "<", 0, -0.15, "더 앉아"),
    f("lean", "torsoLean", "any", ">", 45, 55, "가슴 들어"),
    f("hipFirst", "hipRiseLead", "up", ">", 8, 15, "가슴부터"),
    f("heel", "heelLift", "any", ">", 0.08, 0.15, "뒤꿈치"),
    f("kneeFwd", "kneePastToe", "bottom", ">", 0.35, 0.6, "엉덩이 뒤로"),
    f("barPath", "wristFromMidfoot", "any", ">", 0.5, 0.8, "바를 발 위로"),
    f("bounce", "pauseBottom", "bottom", "<", 0.05, 0, "튕기지 마"), FAST,
  ], "정면 모드를 추가로 찍으면 무릎 모임(kneeValgus) 판정"),
  ex("front_squat", "프론트 스쿼트", "하체", "바벨", "side", "A", rep("kneeAngle", 160, 65), [
    f("depth", "hipBelowKnee", "bottom", "<", 0, -0.15, "더 앉아"),
    f("lean", "torsoLean", "any", ">", 30, 40, "팔꿈치 들어"),
    f("elbow", "shoulderAngle", "bottom", "<", 70, 55, "팔꿈치 들어"),
    f("heel", "heelLift", "any", ">", 0.08, 0.15, "뒤꿈치"), FAST,
  ]),
  ex("goblet_squat", "고블릿 스쿼트", "하체", "덤벨 · 케틀벨", "side", "A", rep("kneeAngle", 160, 65), [
    f("depth", "hipBelowKnee", "bottom", "<", 0, -0.15, "더 앉아"),
    f("lean", "torsoLean", "any", ">", 35, 45, "가슴 들어"),
    f("heel", "heelLift", "any", ">", 0.08, 0.15, "뒤꿈치"), FAST,
  ]),
  ex("squat_front_view", "스쿼트 (정면 점검)", "하체", "바벨 · 맨몸", "front", "A", rep("kneeAngle", 160, 110), [
    f("valgus", "kneeValgus", "any", "<", 0.9, 0.75, "무릎 밖으로"),
    f("shift", "hipShift", "any", ">", 0.12, 0.2, "가운데로"),
    f("tilt", "shoulderTilt", "any", ">", 4, 8, "바 수평"),
  ], "정면에서는 깊이를 믿기 어렵다 — 무릎 · 쏠림만 본다"),
  ex("bulgarian_split_squat", "불가리안 스플릿 스쿼트", "하체", "덤벨", "side", "B", rep("kneeAngle", 160, 95), [
    f("depth", "rom", "bottom", "<", 85, 65, "더 내려가"),
    f("lean", "torsoLean", "any", ">", 35, 50, "상체 세워"),
    f("heel", "heelLift", "any", ">", 0.1, 0.18, "앞발 뒤꿈치"),
    f("kneeFwd", "kneePastToe", "bottom", ">", 0.4, 0.7, "엉덩이 뒤로"),
  ], "앞다리만 판정 (카메라 쪽에 앞다리)"),
  ex("lunge", "런지", "하체", "덤벨 · 바벨 · 맨몸", "side", "B", rep("kneeAngle", 160, 95), [
    f("depth", "rom", "bottom", "<", 85, 65, "더 내려가"),
    f("lean", "torsoLean", "any", ">", 25, 40, "상체 세워"),
    f("heel", "heelLift", "bottom", ">", 0.1, 0.18, "앞발 뒤꿈치"),
    f("kneeFwd", "kneePastToe", "bottom", ">", 0.4, 0.7, "보폭 넓게"),
  ], "걸어가는 런지는 화면 밖으로 나가므로 제자리 · 리버스 런지 기준"),
  ex("step_up", "스텝업", "하체", "덤벨 · 박스", "side", "B", rep("kneeAngle", 165, 100), [
    f("lockout", "kneeAngle", "top", "<", 165, 155, "끝까지 서"),
    f("lean", "torsoLean", "up", ">", 30, 45, "상체 세워"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려와"),
  ]),
  ex("leg_press", "레그 프레스", "하체", "머신", "side", "C", rep("kneeAngle", 160, 90), [
    ROM, f("lockout", "kneeAngle", "top", ">", 175, 179, "무릎 잠그지 마"), FAST,
  ], "기구가 골반 · 발을 가림. 무릎 각 · 템포만"),
  ex("leg_extension", "레그 익스텐션", "하체", "머신", "side", "B", rep("kneeAngle", 95, 165), [
    f("lockout", "kneeAngle", "bottom", "<", 160, 145, "끝까지 펴"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려"), SWING(10, 18),
  ]),
  ex("leg_curl", "레그 컬", "하체", "머신", "side", "C", rep("kneeAngle", 165, 80), [
    ROM, f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히"),
  ], "엎드린 자세는 인식이 흔들린다. 앉아서 하는 기구가 더 잘 됨"),
  ex("calf_raise", "카프 레이즈", "하체", "머신 · 덤벨", "side", "B", rep("heelLift", 0.03, 0.3), [
    ROM, f("bounce", "pauseBottom", "bottom", "<", 0.1, 0, "위에서 멈춰"),
    f("elbow", "kneeAngle", "any", "<", 165, 150, "무릎 펴"),
  ], "움직임이 작아 가까이(1.5m) 찍어야 함"),

  // ================= 힙 · 후면 사슬 =================
  ex("deadlift", "컨벤셔널 데드리프트", "후면", "바벨", "side", "A", rep("hipAngle", 165, 100), [
    f("hipFirst", "hipRiseLead", "up", ">", 8, 15, "가슴부터"),
    f("barPath", "wristFromMidfoot", "any", ">", 0.4, 0.7, "바 몸에 붙여"),
    f("lockout", "hipAngle", "top", "<", 170, 160, "엉덩이 끝까지"),
    f("hyperext", "torsoLean", "top", "<", -8, -15, "허리 젖히지 마"),
    f("fast", "tempoDown", "down", "<", 0.6, 0.3, "던지지 마"),
  ], "등 말림은 판정하지 않는다 — 어깨와 엉덩이 사이에 관절 점이 없고, 목 선으로 대신 재 보니 정상 자세도 걸렸다 (2026-12-11 시험)"),
  ex("sumo_deadlift", "스모 데드리프트", "후면", "바벨", "side", "B", rep("hipAngle", 165, 110), [
    f("hipFirst", "hipRiseLead", "up", ">", 8, 15, "가슴부터"),
    f("barPath", "wristFromMidfoot", "any", ">", 0.4, 0.7, "바 몸에 붙여"),
    f("lockout", "hipAngle", "top", "<", 170, 160, "엉덩이 끝까지"),
  ], "정면에서 찍으면 무릎 모임 판정 가능"),
  ex("romanian_deadlift", "루마니안 데드리프트", "후면", "바벨 · 덤벨", "side", "A", rep("hipAngle", 165, 105), [
    f("kneeFwd", "kneeAngle", "bottom", "<", 140, 125, "무릎 덜 굽혀"),
    f("barPath", "wristFromMidfoot", "any", ">", 0.4, 0.7, "바 다리에 붙여"),
    f("depth", "rom", "bottom", "<", 80, 60, "엉덩이 더 뒤로"),
    f("lockout", "hipAngle", "top", "<", 170, 160, "엉덩이 끝까지"),
  ]),
  ex("good_morning", "굿모닝", "후면", "바벨", "side", "A", rep("hipAngle", 165, 110), [
    f("kneeFwd", "kneeAngle", "bottom", "<", 145, 130, "무릎 덜 굽혀"),
    f("fast", "tempoDown", "down", "<", 1.0, 0.5, "천천히"),
  ]),
  ex("hip_thrust", "힙 쓰러스트", "후면", "바벨", "side", "B", rep("hipAngle", 110, 170), [
    f("lockout", "hipAngle", "bottom", "<", 170, 155, "엉덩이 끝까지"),
    f("hyperext", "hipAngle", "bottom", ">", 190, 200, "허리 꺾지 마"),
    f("elbow", "kneeAngle", "bottom", ">", 105, 120, "발 당겨"),
    f("bounce", "pauseBottom", "bottom", "<", 0.2, 0, "위에서 멈춰"),
  ], "주 관절각이 커지는 쪽이 끝 지점. 바 · 원판이 골반을 가릴 수 있음"),
  ex("glute_bridge", "글루트 브리지", "후면", "맨몸 · 바벨", "side", "B", rep("hipAngle", 120, 170), [
    f("lockout", "hipAngle", "bottom", "<", 170, 155, "엉덩이 끝까지"),
    f("hyperext", "hipAngle", "bottom", ">", 190, 200, "허리 꺾지 마"),
  ], "누운 자세 — 인식이 흔들릴 수 있음"),
  ex("back_extension", "백 익스텐션", "후면", "머신", "side", "B", rep("hipAngle", 175, 110), [
    f("hyperext", "hipAngle", "top", ">", 185, 195, "일직선까지만"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히"),
  ]),
  ex("kettlebell_swing", "케틀벨 스윙", "후면", "케틀벨", "side", "B", rep("hipAngle", 170, 110), [
    f("kneeFwd", "kneeAngle", "bottom", "<", 120, 100, "스쿼트 말고 힌지"),
    f("lockout", "hipAngle", "top", "<", 170, 160, "엉덩이 끝까지"),
    f("hyperext", "torsoLean", "top", "<", -8, -15, "허리 젖히지 마"),
    f("elbow", "shoulderAngle", "top", ">", 110, 130, "어깨 높이까지만"),
  ], "빠른 동작 — fps 가 낮으면 놓칠 수 있음"),

  // ================= 등 =================
  ex("barbell_row", "바벨 로우", "등", "바벨", "side", "A", rep("elbowAngle", 160, 85), [
    f("lean", "torsoLean", "any", "<", 45, 30, "상체 더 숙여"),
    SWING(12, 20),
    f("depth", "rom", "bottom", "<", 85, 65, "배까지 당겨"),
    f("fast", "tempoDown", "down", "<", 0.6, 0.3, "천천히 내려"),
  ], "상체가 서 버리는 것(반동)이 가장 흔한 문제"),
  ex("dumbbell_row", "원암 덤벨 로우", "등", "덤벨", "side", "B", rep("elbowAngle", 160, 85), [
    f("depth", "rom", "bottom", "<", 85, 65, "골반까지 당겨"),
    SWING(10, 18), f("fast", "tempoDown", "down", "<", 0.6, 0.3, "천천히 내려"),
  ], "당기는 팔이 카메라 쪽"),
  ex("tbar_row", "티바 로우", "등", "바벨 · 머신", "side", "B", rep("elbowAngle", 160, 90), [
    SWING(12, 20), ROM,
  ]),
  ex("seated_cable_row", "시티드 케이블 로우", "등", "케이블", "side", "A", rep("elbowAngle", 165, 85), [
    SWING(15, 25), f("depth", "rom", "bottom", "<", 85, 65, "배까지 당겨"),
    f("lean", "torsoLean", "bottom", "<", -15, -25, "뒤로 눕지 마"),
    f("fast", "tempoDown", "down", "<", 0.6, 0.3, "천천히 보내"),
  ]),
  ex("pull_up", "풀업 · 친업", "등", "철봉", "back", "A", rep("elbowAngle", 165, 70), [
    f("lockout", "elbowAngle", "top", "<", 160, 145, "끝까지 내려와"),
    f("depth", "rom", "bottom", "<", 85, 65, "턱 위로"),
    f("asym", "armAsym", "any", ">", 0.12, 0.2, "양쪽 같이"),
    f("tilt", "shoulderTilt", "any", ">", 5, 10, "어깨 수평"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려와"),
  ], "옆에서 찍으면 반동(킵)을 본다 — 방향 선택"),
  ex("lat_pulldown", "랫 풀다운", "등", "케이블", "back", "B", rep("elbowAngle", 165, 75), [
    f("lockout", "elbowAngle", "top", "<", 155, 140, "끝까지 올려"),
    ROM, f("asym", "armAsym", "any", ">", 0.12, 0.2, "양쪽 같이"),
    f("shrug", "shrug", "bottom", ">", 0.15, 0.25, "어깨 내려"),
  ], "옆에서 찍으면 뒤로 눕는 반동 판정. 기구가 하체를 가림"),
  ex("face_pull", "페이스 풀", "등", "케이블", "side", "B", rep("elbowAngle", 160, 80), [
    f("elbow", "shoulderAngle", "bottom", "<", 75, 60, "팔꿈치 높이"),
    SWING(8, 15), ROM,
  ]),
  ex("shrug", "슈러그", "등", "바벨 · 덤벨", "front", "B", rep("shrug", 0.02, 0.2), [
    ROM, f("elbow", "elbowFlare", "any", ">", 25, 40, "팔 펴고"),
    f("tilt", "shoulderTilt", "any", ">", 4, 8, "양쪽 같이"),
    f("bounce", "pauseBottom", "bottom", "<", 0.2, 0, "위에서 멈춰"),
  ], "움직임이 작음 — 상반신을 크게 찍어야 함"),

  // ================= 가슴 =================
  ex("push_up", "푸시업", "가슴", "맨몸", "side", "A", rep("elbowAngle", 155, 90), [
    f("sag", "hipSag", "any", ">", 10, 18, "엉덩이 올려"),
    f("pike", "hipSag", "any", "<", -10, -18, "엉덩이 내려"),
    f("depth", "elbowAngle", "bottom", ">", 100, 115, "더 내려가"),
    f("lockout", "elbowAngle", "top", "<", 150, 140, "끝까지 밀어"),
    f("neck", "neckLine", "any", "<", 145, 130, "고개 들지 마"),
    f("fast", "tempoDown", "down", "<", 0.6, 0.3, "천천히"),
  ], "폰을 바닥에 눕히듯 낮게, 몸 전체가 가로로 들어오게 (가로 화면 권장)"),
  ex("bench_press", "벤치 프레스", "가슴", "바벨", "side", "C", rep("elbowAngle", 165, 85), [
    f("depth", "elbowAngle", "bottom", ">", 95, 110, "가슴까지"),
    f("lockout", "elbowAngle", "top", "<", 160, 150, "끝까지 밀어"),
    f("bounce", "pauseBottom", "bottom", "<", 0.05, 0, "튕기지 마"),
    f("barPath", "wristFromShoulder", "top", ">", 0.2, 0.35, "어깨 위로"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려"),
  ], "누운 자세 + 벤치 · 원판이 몸을 가림. 팔 각 · 템포 · 바 경로만. 엉덩이 뜸 · 견갑은 판정 못 함"),
  ex("incline_bench_press", "인클라인 벤치 프레스", "가슴", "바벨 · 덤벨", "side", "C", rep("elbowAngle", 165, 85), [
    f("depth", "elbowAngle", "bottom", ">", 95, 110, "가슴까지"),
    f("lockout", "elbowAngle", "top", "<", 160, 150, "끝까지 밀어"),
    f("bounce", "pauseBottom", "bottom", "<", 0.05, 0, "튕기지 마"), FAST,
  ], "벤치 프레스와 같은 제한"),
  ex("dumbbell_bench_press", "덤벨 벤치 프레스", "가슴", "덤벨", "side", "C", rep("elbowAngle", 165, 85), [
    f("depth", "elbowAngle", "bottom", ">", 95, 110, "더 내려"),
    f("lockout", "elbowAngle", "top", "<", 160, 150, "끝까지 밀어"), FAST,
  ], "발쪽에서 찍으면(정면) 좌우 높이 차 판정 가능"),
  ex("dips", "딥스", "가슴", "평행봉", "side", "A", rep("elbowAngle", 165, 90), [
    f("depth", "elbowAngle", "bottom", ">", 100, 115, "더 내려가"),
    f("lockout", "elbowAngle", "top", "<", 160, 150, "끝까지 밀어"),
    f("lean", "torsoLean", "any", ">", 40, 55, "너무 숙였어"),
    SWING(15, 25), f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히"),
  ], "어깨가 팔꿈치보다 과하게 내려가면 경고는 2차"),
  ex("dumbbell_fly", "덤벨 플라이", "가슴", "덤벨", "front", "C", rep("wristWidth", 0.6, 2.6), [
    f("elbow", "elbowAngle", "any", "<", 130, 110, "팔꿈치 덜 굽혀"),
    f("asym", "armAsym", "any", ">", 0.15, 0.25, "양쪽 같이"), FAST,
  ], "누운 자세 — 발쪽에서 찍음. 인식이 흔들릴 수 있음"),
  ex("cable_crossover", "케이블 크로스오버", "가슴", "케이블", "front", "B", rep("wristWidth", 2.6, 0.5), [
    ROM, f("asym", "armAsym", "any", ">", 0.12, 0.2, "양쪽 같이"),
    f("shrug", "shrug", "any", ">", 0.15, 0.25, "어깨 내려"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 벌려"),
  ]),

  // ================= 어깨 =================
  ex("overhead_press", "오버헤드 프레스", "어깨", "바벨", "side", "A", rep("elbowAngle", 80, 165), [
    f("lockout", "elbowAngle", "bottom", "<", 165, 150, "끝까지 밀어"),
    f("hyperext", "torsoLean", "any", "<", -10, -18, "허리 젖히지 마"),
    f("barPath", "wristFromMidfoot", "bottom", ">", 0.5, 0.8, "머리 위로"),
    f("swing", "kneeAngle", "any", "<", 165, 150, "무릎 반동 없이"),
    f("elbow", "forearmLean", "top", ">", 15, 25, "손목 아래 팔꿈치"),
  ]),
  ex("dumbbell_shoulder_press", "덤벨 숄더 프레스", "어깨", "덤벨", "front", "A", rep("elbowAngle", 85, 165), [
    f("lockout", "elbowAngle", "bottom", "<", 160, 145, "끝까지 밀어"),
    f("asym", "armAsym", "any", ">", 0.12, 0.2, "양쪽 같이"),
    f("depth", "elbowAngle", "top", ">", 100, 115, "귀 높이까지 내려"),
    f("tilt", "shoulderTilt", "any", ">", 4, 8, "어깨 수평"),
  ], "옆에서 찍으면 허리 젖힘 판정"),
  ex("lateral_raise", "사이드 레터럴 레이즈", "어깨", "덤벨 · 케이블", "front", "A", rep("elbowFlare", 15, 80), [
    f("depth", "elbowFlare", "bottom", "<", 75, 60, "어깨 높이까지"),
    f("elbow", "elbowAboveShoulder", "bottom", ">", 0.1, 0.2, "어깨 높이까지만"),
    f("shrug", "shrug", "any", ">", 0.15, 0.25, "어깨 내려"),
    f("asym", "armAsym", "bottom", ">", 0.12, 0.2, "양쪽 같이"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려"),
  ], "반동(상체 흔들기)은 옆에서 찍어야 정확"),
  ex("front_raise", "프론트 레이즈", "어깨", "덤벨 · 원판", "side", "A", rep("shoulderAngle", 15, 85), [
    f("depth", "shoulderAngle", "bottom", "<", 80, 65, "어깨 높이까지"),
    f("elbow", "shoulderAngle", "bottom", ">", 110, 130, "어깨 높이까지만"),
    SWING(8, 15), f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려"),
  ]),
  ex("rear_delt_fly", "리어 델트 플라이", "어깨", "덤벨 · 머신", "front", "B", rep("elbowFlare", 15, 75), [
    ROM, f("asym", "armAsym", "bottom", ">", 0.12, 0.2, "양쪽 같이"),
    f("shrug", "shrug", "any", ">", 0.15, 0.25, "어깨 내려"),
  ], "숙인 자세라 정면에서 어깨가 가려질 수 있음"),
  ex("upright_row", "업라이트 로우", "어깨", "바벨 · 케이블", "front", "B", rep("elbowAngle", 165, 70), [
    f("elbow", "elbowAboveShoulder", "bottom", ">", 0.15, 0.3, "어깨 높이까지만"),
    f("asym", "armAsym", "any", ">", 0.12, 0.2, "양쪽 같이"),
    f("shrug", "shrug", "any", ">", 0.2, 0.3, "으쓱 줄여"),
  ]),

  // ================= 팔 =================
  ex("barbell_curl", "바벨 컬", "팔", "바벨 · 이지바", "side", "A", rep("elbowAngle", 160, 50), [
    SWING(8, 15),
    f("elbow", "upperArmLean", "any", ">", 15, 25, "팔꿈치 고정"),
    f("lockout", "elbowAngle", "top", "<", 150, 135, "끝까지 내려"),
    f("depth", "elbowAngle", "bottom", ">", 60, 75, "끝까지 올려"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려"),
  ]),
  ex("dumbbell_curl", "덤벨 컬", "팔", "덤벨", "side", "A", rep("elbowAngle", 160, 50), [
    SWING(8, 15), f("elbow", "upperArmLean", "any", ">", 15, 25, "팔꿈치 고정"),
    f("lockout", "elbowAngle", "top", "<", 150, 135, "끝까지 내려"),
    f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려"),
  ], "번갈아 하는 컬은 카메라 쪽 팔만 셈"),
  ex("hammer_curl", "해머 컬", "팔", "덤벨", "side", "A", rep("elbowAngle", 160, 55), [
    SWING(8, 15), f("elbow", "upperArmLean", "any", ">", 15, 25, "팔꿈치 고정"),
    f("lockout", "elbowAngle", "top", "<", 150, 135, "끝까지 내려"),
  ]),
  ex("preacher_curl", "프리처 컬", "팔", "머신 · 이지바", "side", "C", rep("elbowAngle", 155, 55), [
    f("lockout", "elbowAngle", "top", "<", 145, 130, "끝까지 내려"),
    f("fast", "tempoDown", "down", "<", 1.0, 0.5, "천천히 내려"),
  ], "패드가 팔꿈치 · 몸통을 가림"),
  ex("triceps_pushdown", "트라이셉스 푸시다운", "팔", "케이블", "side", "A", rep("elbowAngle", 80, 165), [
    f("lockout", "elbowAngle", "bottom", "<", 165, 150, "끝까지 펴"),
    f("elbow", "upperArmLean", "any", ">", 15, 25, "팔꿈치 옆구리에"),
    f("lean", "torsoLean", "any", ">", 30, 45, "몸으로 누르지 마"),
    SWING(8, 15), f("fast", "tempoDown", "down", "<", 0.6, 0.3, "천천히 올려"),
  ]),
  ex("overhead_triceps_extension", "오버헤드 트라이셉스 익스텐션", "팔", "덤벨 · 케이블", "side", "A", rep("elbowAngle", 70, 165), [
    f("lockout", "elbowAngle", "bottom", "<", 160, 145, "끝까지 펴"),
    f("elbow", "shoulderAngle", "any", "<", 150, 135, "팔꿈치 귀 옆에"),
    f("hyperext", "torsoLean", "any", "<", -10, -18, "허리 젖히지 마"),
  ]),
  ex("skull_crusher", "스컬 크러셔", "팔", "이지바", "side", "C", rep("elbowAngle", 165, 70), [
    f("elbow", "shoulderAngle", "any", "<", 75, 60, "팔꿈치 고정"),
    f("lockout", "elbowAngle", "top", "<", 160, 145, "끝까지 펴"), FAST,
  ], "누운 자세 — 인식이 흔들릴 수 있음"),
  ex("close_grip_bench_press", "클로즈그립 벤치 프레스", "팔", "바벨", "side", "C", rep("elbowAngle", 165, 85), [
    f("depth", "elbowAngle", "bottom", ">", 95, 110, "가슴까지"),
    f("lockout", "elbowAngle", "top", "<", 160, 150, "끝까지 밀어"), FAST,
  ], "벤치 프레스와 같은 제한"),

  // ================= 코어 =================
  ex("plank", "플랭크", "코어", "맨몸", "side", "A", { metric: "hold", rest: 0, peak: 0 }, [
    f("sag", "hipSag", "any", ">", 8, 15, "엉덩이 올려"),
    f("pike", "hipSag", "any", "<", -10, -18, "엉덩이 내려"),
    f("neck", "neckLine", "any", "<", 150, 135, "바닥 봐"),
  ], "횟수가 아니라 버틴 시간. 자세가 무너진 시간은 빼고 셈"),
  ex("hanging_leg_raise", "행잉 레그 레이즈", "코어", "철봉", "side", "A", rep("hipAngle", 170, 95), [
    ROM, SWING(12, 20), f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 내려"),
  ]),
  ex("ab_wheel", "ab 휠 롤아웃", "코어", "ab 휠", "side", "B", rep("shoulderAngle", 60, 150), [
    f("sag", "hipSag", "any", ">", 10, 18, "허리 꺾지 마"),
    ROM, f("fast", "tempoDown", "down", "<", 1.0, 0.5, "천천히"),
  ]),
  ex("cable_crunch", "케이블 크런치", "코어", "케이블", "side", "B", rep("hipAngle", 110, 60), [
    ROM, f("fast", "tempoDown", "down", "<", 0.8, 0.4, "천천히 올라와"),
  ], "엉덩이로 앉았다 일어나는 반동은 아직 판정 못 함 (무릎 각 변화폭 값이 필요)"),
  ex("sit_up", "싯업 · 크런치", "코어", "맨몸", "side", "C", rep("hipAngle", 130, 70), [
    ROM, f("neck", "neckLine", "any", "<", 140, 125, "목 당기지 마"), FAST,
  ], "누운 자세 — 인식이 흔들릴 수 있음"),

  // ================= 복합 · 기타 =================
  ex("thruster", "스러스터", "복합", "바벨 · 덤벨", "side", "B", rep("kneeAngle", 160, 70), [
    f("depth", "hipBelowKnee", "bottom", "<", 0, -0.15, "더 앉아"),
    f("lockout", "elbowAngle", "top", "<", 160, 145, "머리 위 끝까지"),
    f("heel", "heelLift", "bottom", ">", 0.08, 0.15, "뒤꿈치"),
  ]),
];

// 같은 판정 규칙을 쓰는 기구 변형 (스미스머신 등). 바가 레일에 묶여 바 경로 항목은 뜻이 없다 — 찍어 보고 따로 맞출 것.
const variant = (from, id, name, equip, note = "") => {
  const b = EXERCISES.find((e) => e.id === from);
  EXERCISES.push({ ...b, id, name, equip, note, validated: false });
};
variant("back_squat", "smith_squat", "스미스머신 스쿼트", "스미스머신", "기구 기둥이 몸을 가릴 수 있음");
variant("bench_press", "smith_bench_press", "스미스머신 벤치 프레스", "스미스머신", "기구 기둥이 몸을 가릴 수 있음");
variant("overhead_press", "smith_shoulder_press", "스미스머신 숄더 프레스", "스미스머신", "기구 기둥이 몸을 가릴 수 있음");
variant("incline_bench_press", "smith_incline_bench_press", "스미스머신 인클라인 프레스", "스미스머신", "기구 기둥이 몸을 가릴 수 있음");
variant("barbell_row", "smith_row", "스미스머신 로우", "스미스머신", "기구 기둥이 몸을 가릴 수 있음");
variant("bench_press", "chest_press_machine", "체스트 프레스 머신", "머신", "앉아서 미는 동작 — 기준값은 벤치 프레스 것을 빌림");
variant("overhead_press", "shoulder_press_machine", "숄더 프레스 머신", "머신");
variant("dumbbell_fly", "pec_deck", "펙덱 플라이", "머신");
variant("rear_delt_fly", "reverse_pec_deck", "리버스 펙덱", "머신");
variant("seated_cable_row", "seated_row_machine", "시티드 로우 머신", "머신");
variant("barbell_curl", "cable_curl", "케이블 컬", "케이블");

// ---------- 카탈로그 합치기 ----------
// catalog.js · catalog2.js 는 데이터만 있다(근육 · 사용법 · 추가 운동 · 유산소). 여기서 앱이 쓰는 운동 목록으로 합친다.
//   base 가 있는 운동  → 그 운동의 판정 규칙 · 3D 동작을 빌린다 (variantOf). 기준값은 빌린 값이라 검증 전.
//   base 가 없는 운동  → 기록 전용 (recordOnly): 카메라 판정 없이 무게 · 횟수(또는 시간)만 적는다. tier "R".
//   유산소            → 기록 전용 + cardio: 시간 · 거리 등 fields 를 적는다.
const CORE = new Map(EXERCISES.map((e) => [e.id, e]));
const INFOS = new Map(Object.entries(INFO));
const info = (x) => ({ primary: x.primary ?? [], secondary: x.secondary ?? [], stabilizer: x.stabilizer ?? [], anatomy: x.anatomy ?? "", setup: x.setup ?? "", steps: x.steps ?? [], cues: x.cues ?? [], mistakes: x.mistakes ?? [], en: x.en ?? "", intensity: x.intensity ?? "", en: x.en ?? "" });
for (const e of EXERCISES) if (e.variantOf === undefined && !INFOS.has(e.id)) { const from = [...CORE.values()].find((b) => b !== e && b.rep === e.rep && INFOS.has(b.id)); if (from) INFOS.set(e.id, INFOS.get(from.id)); }
const NAMES = new Set(EXERCISES.map((e) => e.name.replace(/\s+/g, "")));
for (const x of [...EXTRA, ...EXTRA2]) {
  const key = x.name.replace(/\s+/g, "");
  if (CORE.has(x.id) || INFOS.has(x.id) && !CORE.has(x.id) || NAMES.has(key)) continue; // 같은 id · 같은 이름은 먼저 온 것만
  NAMES.add(key);
  const b = x.base ? CORE.get(x.base) : null, timed = x.log === "time";
  INFOS.set(x.id, info(x));
  if (b && timed === (b.rep.metric === "hold"))
    EXERCISES.push({ ...b, id: x.id, name: x.name, group: x.group, equip: x.equip, variantOf: b.id, validated: false, note: `판정 기준은 ${b.name} 것을 빌려 씁니다` });
  else
    EXERCISES.push({ id: x.id, name: x.name, group: x.group, equip: x.equip, view: "side", tier: "R", rep: { metric: timed ? "hold" : "manual", rest: 0, peak: 1 }, faults: [], note: "", validated: false, recordOnly: true });
}
for (const x of CARDIO) {
  if (CORE.has(x.id) || INFOS.has(x.id)) continue;
  INFOS.set(x.id, info(x));
  EXERCISES.push({ id: x.id, name: x.name, group: "유산소", equip: x.equip, view: "side", tier: "R", rep: { metric: "hold", rest: 0, peak: 1 }, faults: [], note: "", validated: false, recordOnly: true, cardio: true, fields: x.fields ?? ["time"] });
}
// 근육 · 사용법 (없으면 null)
export const infoOf = (id) => INFOS.get(id) ?? null;
export { EQUIPMENT, BRANDS };

// 판정하지 않는 운동 (목록에는 두고 "횟수 직접 입력"만 지원)
export const UNSUPPORTED = [
  ["클린 · 스내치 · 저크", "동작이 너무 빠르고 구간이 많아 자세 모델로 판정하기 어려움"],
  ["파머스 캐리 · 워킹 런지", "화면 밖으로 이동"],
  ["러시안 트위스트 · 우드찹", "회전 동작은 2D 관절 점으로 못 잼"],
  ["손목 컬 · 넥 운동", "움직임이 너무 작음"],
  ["핵스쿼트 등 일부 머신", "기구가 몸 대부분을 가림 — 찍어 보고 되면 추가"],
];
