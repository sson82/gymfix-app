// gymfix — 세트 흐름: 홈 ▶ 시작 타이머 ▶ 자리 잡기 ▶ 기준 측정 ▶ 운동 ▶ 결과 + 휴식 ▶ (다음 세트)
// 자세 인식은 폰 안(MediaPipe)에서 돈다. 외부 호출 없음. 기록은 폰 브라우저에만 저장.
import { FilesetResolver, PoseLandmarker } from "./vendor/mediapipe/vision_bundle.mjs";
import { Engine, listExercises, checkSetup, SIDE_IDX, VIS_MIN } from "./engine.js";
import { TAGS, infoOf } from "./exercises.js";
import { mountAnims, musclesOf, MUSCLE_KO, formPairHtml, drawMuscleMap } from "./man3d.js";
import { GUIDES } from "./guides.js";
import { ic, mountIcons } from "./icons.js";
import { openReport, initReport } from "./report.js";
import { openReplay, initReplay } from "./replay.js";
import { initPages, renderLog, renderStats, renderSettings } from "./pages.js";
import { saveSet, deleteSet, saveTrack, getSet, setsOfDay, lastSetOf, allSets, persist, dayOf, TrackRecorder, saveVideo, pruneVideos } from "./store.js";
import { cleanTrack, framesOf } from "./clean.js";
import { PlateTracker, estimateRadius } from "./plate.js";
import { openExerciseReview, openDayReview, initReview } from "./review.js";
const fmtSec = (s) => (s >= 120 ? `${Math.round(s / 60)}분` : `${Math.round(s)}초`); // 유산소처럼 긴 시간은 분으로

// 설정 — 일부는 설정 화면에서 바꾸고 폰에 기억한다 (gymfix.config)
const CONFIG = {
  restSec: 90,        // 세트 사이 휴식
  autoNext: true,     // 휴식이 끝나면 다음 세트 타이머로
  idleEndSec: 6,      // 시작 자세로 이만큼 가만히 있으면 세트 끝
  lostEndSec: 3,      // 화면에서 사라진 지 이만큼이면 세트 끝
  noRepEndSec: 45,    // 한 번도 안 하고 이만큼 지나면 취소
  calibSec: 3, calibNextSec: 1, // 기준 측정 (첫 세트 / 다음 세트)
  holdSec: 0.3,       // 이만큼 이어진 문제만 알린다
  minLuma: 45,        // 이보다 어두우면 "밝은 곳으로"
  voice: true, vibrate: true,
  tempoCheck: false,
  footCheck: false,   // 뒤꿈치 들림 · 무릎이 발끝 앞으로 (기본 끔: 자세 모델의 발 점이 무릎을 굽히면 같이 떠서 서 있는 발도 "들림"으로 잡힌다 — 성은님 영상에서 7번 모두 오탐)  // 내려가는 속도 · 바닥 반동 지적 (기본 끔: 수행 초점에 따라 다르고 기준이 검증 전)
  depthMode: "mine",  // 깊이(가동범위) 판정: mine = 내 가동범위 기준 · std = 표준 자세 기준
  keepVideos: 30,     // 세트 영상을 최근 몇 세트까지 폰에 둘지 (0 = 저장 안 함)
  weeklyGoal: 3,      // 한 주에 운동할 날 수 (메인 화면의 목표)
  heightCm: null,     // 키 — 분석 리포트의 cm · m/s 환산에 쓴다
};
try { Object.assign(CONFIG, JSON.parse(localStorage.getItem("gymfix.config")) ?? {}); } catch { /* 기본값 */ }
const FAKE = new URLSearchParams(location.search).get("fake"); // 개발용: 카메라 대신 영상 파일로 전체 흐름 시험
const SKIPCHECK = FAKE && new URLSearchParams(location.search).has("skipcheck"); // 개발용: 자리 잡기 확인을 건너뜀

const $ = (id) => document.getElementById(id);
const video = $("video"), canvas = $("overlay"), ctx = canvas.getContext("2d");
const mirror = $("mirror"), msg = $("message"), cueEl = $("cue"), edge = $("edge");

const COLOR = { ok: "#22c55e", warn: "#facc15", bad: "#ef4444", off: "rgba(160,160,160,0.6)" };
const VIEW_KO = { side: "옆", front: "정면", back: "뒤" };
const MAIN_KO = { kneeAngle: "무릎 각", hipAngle: "엉덩이 각", elbowAngle: "팔꿈치 각", shoulderAngle: "어깨 각",
  elbowFlare: "팔 벌림", heelLift: "뒤꿈치 높이", shrug: "어깨 올림", wristWidth: "손 간격" };
const SEGMENTS = {
  torso: [["shoulder", "hip"]], thigh: [["hip", "knee"]],
  shin: [["knee", "ankle"], ["ankle", "heel"], ["heel", "toe"], ["ankle", "toe"]],
  arm: [["shoulder", "elbow"], ["elbow", "wrist"]],
};
let lastAspect = 9 / 16;
const EMPTY = { side: null, seg: {}, live: [], metrics: {}, count: 0, partials: 0, holdTime: 0 };

let landmarker = null, backend = "";
let stream = null, facing = localStorage.getItem("gymfix.facing") ?? "user", source = "camera";
let state = "home", camOn = false, lastVideoTime = -1, lastTs = 0;
const engine = new Engine("back_squat");
window.__engine = engine; // 시험용

// 세트 하나의 진행 상태
let set = null;      // { no, weight, target, t0, id, saving, recorder, noSave }
let said = new Set(), cueUntil = 0;
let countdownEnd = 0, lastBeepSec = null, timerSec = Number(localStorage.getItem("gymfix.timer") ?? 10);
let posOkSince = null, lastHint = "", hintSince = 0, hintSaidAt = 0, luma = 255, lumaAt = 0;
let calibEnd = 0, lostSince = null, idleSince = null, setsThisSession = 0;
let restEnd = 0, restSaid10 = false, resultNext = { kind: "set" };

function setState(s) {
  state = s; document.body.dataset.state = s;
  for (const b of document.querySelectorAll("#tabs [data-tab]")) b.classList.toggle("on", b.dataset.tab === s);
}

// ---------- 홈 · 운동 고르기 ----------
// 고르는 화면에는 쉬운 말만 쓴다 (등급 · 촬영 방향 같은 말은 세트 준비 화면에서 풀어서 안내)
const GROUP_KO = { 하체: "하체", 후면: "엉덩이 · 햄스트링", 등: "등", 가슴: "가슴", 어깨: "어깨", 팔: "팔", 코어: "복근 · 코어", 복합: "전신", 유산소: "유산소" };
const GROUP_COLOR = { 하체: "#86efac", 후면: "#fdba74", 등: "#93c5fd", 가슴: "#fca5a5", 어깨: "#c4b5fd", 팔: "#fde047", 코어: "#5eead4", 복합: "#d4d4d4" };
const LEVEL_KO = { A: "자세 코칭", B: "자세 코칭 (일부 항목)", C: "횟수 · 템포 위주", R: "기록만 (카메라 판정 없음)" };
// 목록에 보이는 판정 수준: 기록만 / 비슷한 운동의 기준을 빌림 / 자기 기준
const levelOf = (e) => (e.cardio ? "유산소 · 시간 기록" : e.recordOnly ? LEVEL_KO.R : LEVEL_KO[e.tier] + (e.variantOf ? " · 비슷한 운동 기준" : ""));
const RANK = (e) => (e.recordOnly ? (e.cardio ? 3 : 2) : e.variantOf ? 1 : 0); // 카메라로 판정하는 운동부터
const EQUIPS = ["바벨", "덤벨", "머신", "스미스머신", "케이블", "맨몸", "케틀벨", "철봉", "이지바", "랜드마인", "트랩바", "밴드", "벤치"];
const PAGE = 60; let pickShow = PAGE, pickKey = "";
const ALL = listExercises();
const byId = (id) => ALL.find((e) => e.id === id);
const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
const routineKey = () => `gymfix.routine.${dayOf()}`;
const planOf = (id) => Math.max(1, Number(localStorage.getItem(`gymfix.n.${id}`)) || 3); // 오늘 이 종목을 몇 세트 할지
let pickGroup = "전체", pickEquip = "전체", picked = new Set();

const tile = (e, size = 84) => `<canvas class="tile" data-anim="${e.id}" data-group="${e.group}" data-size="${size}" style="width:${size}px;height:${size}px"></canvas>`;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function renderHome() {
  const d = new Date();
  $("todayDate").textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${"일월화수목금토"[d.getDay()]})`;
  let sets = [];
  try { sets = await setsOfDay(); } catch (e) { console.warn("기록 읽기 실패", e); }
  if (localStorage.getItem(routineKey()) === null) { const w = ls.get("gymfix.weekly", {})[d.getDay()]; if (w?.length) ls.set(routineKey(), w); }
  const ids = [...new Set([...ls.get(routineKey(), []), ...sets.map((s) => s.exerciseId)])].filter(byId);
  $("today").textContent = sets.length ? `${sets.length}세트 완료` : "";
  let all = [];
  try { all = (await allSets()).filter((x) => byId(x.exerciseId)); } catch (e) { console.warn("기록 읽기 실패", e); }
  renderHomeExtras(d, ids, all, sets);
  $("routine").innerHTML = ids.length ? ids.map((id) => {
    const e = byId(id), mine = sets.filter((s) => s.exerciseId === id);
    const hold = e.rep.metric === "hold";
    const plan = planOf(id);
    const sub = mine.length
      ? `${mine.length}/${plan}세트 · ` + mine.map((s) => `${s.weight ? `${s.weight}kg×` : ""}${hold ? `${fmtSec(s.holdTime)}` : s.weight ? s.count : `${s.count}회`}`).join(", ")
        + (mine.some((s) => s.avg !== null) ? ` · 평균 ${Math.round(mine.reduce((a, s) => a + (s.avg ?? 0), 0) / mine.length)}점` : "")
      : `${GROUP_KO[e.group]} · ${plan}세트 예정`;
    return `<div class="item${mine.length >= plan ? " done" : mine.length ? " doing" : ""}" data-id="${id}">${tile(e)}<div class="txt"><div class="name">${esc(e.name)}</div><div class="sub">${esc(sub)}</div></div>`
      + (mine.length ? `<button class="x" data-rv="${id}" aria-label="${esc(e.name)} 종목 리뷰">${ic("report")}</button>` : `<button class="x" data-x="${id}" aria-label="오늘 운동에서 빼기">${ic("close")}</button>`) + `<span class="go">${ic("chevron")}</span></div>`;
  }).join("") : "";
  $("routineHead").hidden = !ids.length; $("btnAdd").hidden = !ids.length;
  $("btnDayReview").hidden = !sets.length; $("btnDayReview").innerHTML = `${ic("report")}오늘 리뷰 보기 · ${new Set(sets.map((s) => s.exerciseId)).size}종목 ${sets.length}세트`;
  $("btnDayReview").onclick = () => openDayReview(dayOf());
  mountAnims($("routine"));
  // 요일 루틴: 오늘 구성을 매주 같은 요일에 자동으로 불러온다
  const dow = d.getDay(), weekly = ls.get("gymfix.weekly", {}), wb = $("btnWeekly"), same = JSON.stringify(weekly[dow] ?? []) === JSON.stringify(ids);
  wb.hidden = !ids.length;
  wb.textContent = same ? `매주 ${"일월화수목금토"[dow]}요일 루틴으로 저장됨 (눌러서 해제)` : `이 구성을 매주 ${"일월화수목금토"[dow]}요일 루틴으로 저장`;
  wb.onclick = () => { if (same) delete weekly[dow]; else weekly[dow] = ids; ls.set("gymfix.weekly", weekly); renderHome(); };
  for (const el of $("routine").querySelectorAll(".item")) el.onclick = (ev) => {
    const rv = ev.target.closest("[data-rv]");
    if (rv) { openExerciseReview(dayOf(), rv.dataset.rv); return; }
    const x = ev.target.closest("[data-x]");
    if (x) { ls.set(routineKey(), ls.get(routineKey(), []).filter((i) => i !== x.dataset.x)); renderHome(); return; }
    openSetup(el.dataset.id);
  };
}

// 메인 화면(대시보드)의 나머지: 이번 주 목표 · 시작 카드 · 추세 · 최고 기록 · 자주 걸리는 문제 · 빠른 시작
const e1rm = (x) => (x.weight && x.count ? x.weight * (1 + Math.min(x.count, 12) / 30) : 0);
const md = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
function spark(vals) { // 작은 추세선 (값 하나면 점만)
  if (!vals.length) return "";
  const lo = Math.min(...vals), hi = Math.max(...vals), X = (i) => (vals.length === 1 ? 96 : 4 + (i / (vals.length - 1)) * 92), Y = (v) => 24 - ((v - lo) / (hi - lo || 1)) * 20;
  return `<svg viewBox="0 0 100 28" aria-hidden="true">${vals.length > 1 ? `<polyline points="${vals.map((v, i) => `${X(i)},${Y(v)}`).join(" ")}" fill="none" stroke="#3b82f6" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : ""}<circle cx="${X(vals.length - 1)}" cy="${Y(vals.at(-1))}" r="3.5" fill="#3b82f6" stroke="#1f1f1f" stroke-width="1.5"/></svg>`;
}
// 오늘 다음에 할 운동 (안 한 것 먼저 · 다 했으면 마지막 것 · 없으면 null)
async function nextUp(after = null) {
  let sets = [];
  try { sets = await setsOfDay(); } catch (e) { console.warn("기록 읽기 실패", e); }
  const ids = [...new Set([...ls.get(routineKey(), []), ...sets.map((s) => s.exerciseId)])].filter(byId);
  const open = (id) => sets.filter((s) => s.exerciseId === id).length < planOf(id);
  if (!after) return ids.find(open) ?? null;
  const i = ids.indexOf(after); // 지금 종목 다음부터 한 바퀴
  return [...ids.slice(i + 1), ...ids.slice(0, Math.max(0, i))].find(open) ?? null;
}
// 가운데 시작 버튼: 다음 할 종목 → 다 했으면 하루 리뷰 → 구성이 없으면 운동 고르기
async function startToday() {
  const id = await nextUp(); if (id) return openSetup(id);
  let n = 0; try { n = (await setsOfDay()).length; } catch { /* 없음 */ }
  n ? openDayReview(dayOf()) : openPicker();
}
function renderHomeExtras(d, ids, all, sets) {
  const today = dayOf(d), mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const week = all.filter((x) => x.day >= dayOf(mon)), wDays = new Set(week.map((x) => x.day)).size, goal = CONFIG.weeklyGoal;
  const vol = week.reduce((a, x) => a + (x.weight || 0) * (x.count || 0), 0), pct = Math.min(1, wDays / goal);
  // 위쪽: 날짜 · 한 줄 요약 · 이번 주 목표 링 · 움직이는 그림
  const past = [...new Set(all.filter((x) => x.day < today).map((x) => x.day))].sort().pop();
  const pastIds = past ? [...new Set(all.filter((x) => x.day === past).map((x) => x.exerciseId))] : [];
  const nOf = (id) => sets.filter((s) => s.exerciseId === id).length, done = new Set(ids.filter((id) => nOf(id) >= planOf(id)));
  const next = ids.find((id) => !done.has(id)) ?? null, allDone = ids.length > 0 && !next;
  const groups = [...new Set(ids.map((id) => GROUP_KO[byId(id).group]))];
  $("greet").textContent = !ids.length ? "오늘 무슨 운동 할까요?" : allDone ? `오늘 ${sets.length}세트, 잘했어요` : sets.length ? `${sets.length}세트 했어요, 계속 가요` : (groups.length > 2 ? `오늘은 ${groups[0]} 외 ${groups.length - 1}부위` : `오늘은 ${groups.join(", ")} 하는 날`);
  $("weekPill").innerHTML = `<i></i>${wDays >= goal ? "이번 주 목표 달성" : wDays ? `이번 주 ${goal - wDays}일 더` : "이번 주 첫 운동"}${ic("chevron")}`;
  $("weekPill").onclick = () => document.querySelector('#tabs [data-tab="log"]').click();
  $("goal").innerHTML = `<div class="ring" style="--p:${pct * 100}%" role="img" aria-label="이번 주 ${wDays}일 운동 · 목표 ${goal}일"><b>${wDays}<small>/${goal}</small></b><span>이번 주</span></div>`;
  const figId = next ?? ids.at(-1) ?? pastIds[0] ?? "back_squat";
  if ($("topFig").dataset.id !== figId) { $("topFig").dataset.id = figId; $("topFig").innerHTML = tile(byId(figId), 208); mountAnims($("topFig")); }
  // 알약 수치: 이번 주 세트 · 반복 · 운동량
  const wReps = week.reduce((a, x) => a + (x.count || 0), 0);
  $("pills").innerHTML = `<div>${ic("layers")}<p><b>${week.length}<small>세트</small></b><span>이번 주</span></p></div>`
    + `<div>${ic("repeat")}<p><b>${wReps}<small>회</small></b><span>반복</span></p></div>`
    + `<div>${ic("dumbbell")}<p><b>${vol ? (vol >= 1000 ? `${(vol / 1000).toFixed(1)}<small>t</small>` : `${Math.round(vol)}<small>kg</small>`) : "–"}</b><span>운동량</span></p></div>`;
  // 오늘 운동 카드: 다음에 할 운동 + 재생 버튼
  const ne = next ? byId(next) : null, mineN = ne ? sets.filter((s) => s.exerciseId === next).length : 0;
  $("hero").innerHTML = `<div class="now">${tile(ne ?? byId(ids.at(-1) ?? pastIds[0] ?? "back_squat"), 56)}<div><b>${ne ? esc(ne.name) : allDone ? "오늘 운동 끝" : "운동 고르기"}</b>`
    + `<p>${ne ? `${sets.length ? "다음 종목" : "첫 종목"} · ${ids.length}종목 중 ${ids.indexOf(next) + 1}번째 · ${mineN}/${planOf(next)}세트` : allDone ? `${ids.length}종목 ${sets.length}세트 · 하루 리뷰 보기` : all.length ? "고르면 바로 시작합니다" : "폰을 세워 두면 횟수와 자세를 기록합니다"}</p></div>`
    + `<button id="heroPlay" aria-label="${ne ? `${esc(ne.name)} 시작` : allDone ? "하루 리뷰 보기" : "운동 고르기"}">${ic(ne ? "play" : allDone ? "report" : "plus")}</button></div>`
    + (!ids.length && pastIds.length ? `<button id="heroAgain" class="ghost">지난 운동 그대로 · ${md(past)} ${esc(byId(pastIds[0]).name)}${pastIds.length > 1 ? ` 외 ${pastIds.length - 1}` : ""}</button>` : "");
  mountAnims($("hero"));
  $("heroPlay").onclick = () => (next ? openSetup(next) : allDone ? openDayReview(dayOf()) : openPicker());
  if ($("heroAgain")) $("heroAgain").onclick = () => { ls.set(routineKey(), pastIds); renderHome(); };
  // 추세 두 칸: 체중 7일 평균 · 자세 점수
  const bw = ls.get("gymfix.bodyweight", {}), bd = Object.keys(bw).sort();
  const avg7 = bd.map((day) => { const t = new Date(day + "T00:00:00").getTime(), near = bd.filter((k) => { const dt = t - new Date(k + "T00:00:00").getTime(); return dt >= 0 && dt < 7 * 864e5; }); return near.reduce((a, k) => a + bw[k], 0) / near.length; }).slice(-14);
  const scoreDays = [...new Set(all.filter((x) => x.avg !== null && x.avg !== undefined).map((x) => x.day))].sort().slice(-8)
    .map((day) => { const m = all.filter((x) => x.day === day && x.avg !== null && x.avg !== undefined); return m.reduce((a, x) => a + x.avg, 0) / m.length; });
  const delta = (v) => (v.length > 1 ? ` · ${v.at(-1) - v[0] >= 0 ? "+" : "−"}${Math.abs(v.at(-1) - v[0]).toFixed(1)}` : "");
  $("homeCards").innerHTML = `<button class="hcard" data-go="stats"><span>체중 7일 평균</span>${avg7.length ? `<b>${avg7.at(-1).toFixed(1)}<small>kg${delta(avg7)}</small></b>${spark(avg7)}` : `<b>–</b><i>눌러서 체중 기록</i>`}</button>`
    + `<button class="hcard" data-go="log"><span>자세 점수</span>${scoreDays.length ? `<b>${Math.round(scoreDays.at(-1))}<small>점${scoreDays.length > 1 ? ` · ${scoreDays.at(-1) - scoreDays[0] >= 0 ? "+" : "−"}${Math.abs(Math.round(scoreDays.at(-1) - scoreDays[0]))}` : ""}</small></b>${spark(scoreDays)}` : `<b>–</b><i>카메라로 세트를 하면 나옵니다</i>`}</button>`;
  for (const b of $("homeCards").children) b.onclick = () => document.querySelector(`#tabs [data-tab="${b.dataset.go}"]`).click();
  // 근육 지도: 이번 주 부위별 세트 (주로 쓰는 부위 1세트 · 돕는 부위 0.5세트로 센다)
  const mus = {}; for (const x of week) musclesOf(x.exerciseId, byId(x.exerciseId).group).forEach((m, i) => { mus[m] = (mus[m] ?? 0) + (i ? 0.5 : 1); });
  const lvOf = (n) => (n >= 10 ? 3 : n >= 4 ? 2 : n > 0 ? 1 : 0), nf = (n) => (n % 1 ? n.toFixed(1) : String(n));
  const ranked = Object.entries(mus).sort((p, q) => q[1] - p[1]), unused = Object.keys(MUSCLE_KO).filter((m) => !mus[m]);
  $("muscleMap").innerHTML = `<span>이번 주 근육 지도</span><div class="mm"><div class="mm-fig"><figure><canvas id="mmFront" width="168" height="280"></canvas><figcaption>앞</figcaption></figure><figure><canvas id="mmBack" width="168" height="280"></canvas><figcaption>뒤</figcaption></figure></div>`
    + `<div class="mm-list">${ranked.length ? ranked.slice(0, 5).map(([m, n]) => `<p><u class="lv${lvOf(n)}"></u>${MUSCLE_KO[m]}<b>${nf(n)}<small>세트</small></b></p>`).join("") + (unused.length ? `<i>안 쓴 부위: ${unused.slice(0, 5).map((m) => MUSCLE_KO[m]).join(", ")}${unused.length > 5 ? ` 외 ${unused.length - 5}` : ""}</i>` : `<i>모든 부위를 썼습니다</i>`)
      : `<i>이번 주 기록이 없습니다. 운동하면 쓴 부위가 칠해집니다.</i>`}</div></div>`
    + `<div class="mm-legend"><u class="lv1"></u>1~3<u class="lv2"></u>4~9<u class="lv3"></u>10세트 이상</div>`;
  const levels = new Map(Object.entries(mus).map(([m, n]) => [m, lvOf(n)]));
  drawMuscleMap($("mmFront"), levels, false); drawMuscleMap($("mmBack"), levels, true);
  $("muscleMap").onclick = () => document.querySelector('#tabs [data-tab="stats"]').click();
  // 최근 최고 기록 · 자주 걸리는 문제 (최근 7일)
  let wide = "";
  const lifts = all.filter((x) => e1rm(x) > 0);
  if (lifts.length) {
    const bestOf = {}; for (const x of lifts) if (!bestOf[x.exerciseId] || e1rm(x) > e1rm(bestOf[x.exerciseId])) bestOf[x.exerciseId] = x;
    const pr = Object.values(bestOf).sort((p, q) => (p.day < q.day ? 1 : p.day > q.day ? -1 : q.ts - p.ts))[0];
    const firstDay = lifts.filter((x) => x.exerciseId === pr.exerciseId).sort((p, q) => (p.day < q.day ? -1 : 1))[0].day;
    const first = Math.max(...lifts.filter((x) => x.exerciseId === pr.exerciseId && x.day === firstDay).map(e1rm)), up = e1rm(pr) - first;
    wide += `<button class="hcard wide" data-go="stats"><span>최근 최고 기록 · ${md(pr.day)}</span><b class="mid">${esc(byId(pr.exerciseId).name)} ${pr.weight}kg × ${pr.count}</b><i>추정 1RM ${Math.round(e1rm(pr))}kg${firstDay !== pr.day && up >= 1 ? ` · 처음보다 +${Math.round(up)}kg` : ""}</i></button>`;
  }
  const wkAgo = dayOf(new Date(d.getTime() - 6 * 864e5)), recent = all.filter((x) => x.day >= wkAgo && x.reps?.length);
  if (recent.length) {
    const tally = {}; for (const x of recent) for (const t of x.top ?? []) { const o = (tally[t.label] ??= { n: 0, by: {} }); o.n += t.n; o.by[x.exerciseId] = (o.by[x.exerciseId] ?? 0) + t.n; }
    const top = Object.entries(tally).sort((p, q) => q[1].n - p[1].n).slice(0, 2);
    wide += `<button class="hcard wide" data-go="log"><span>자주 걸리는 문제 · 최근 7일</span>` + (top.length
      ? top.map(([label, o]) => `<b class="mid"><em>${esc(label)}</em> ${o.n}회 <i>${esc(byId(Object.entries(o.by).sort((p, q) => q[1] - p[1])[0][0]).name)}에서 가장 많이</i></b>`).join("")
      : `<b class="mid ok">걸린 문제가 없습니다</b><i>${recent.length}세트 모두 깨끗했습니다</i>`) + `</button>`;
  }
  // 방금 한 세트: 다시보기 · 분석으로 바로 (기록 탭까지 가지 않아도 되게)
  const lastCam = all.filter((x) => x.reps?.length && !x.manual).sort((p, q) => q.ts - p.ts)[0];
  if (lastCam) wide = `<div class="hcard wide lastSet"><span>최근 세트 · ${md(lastCam.day)}</span><b class="mid">${esc(byId(lastCam.exerciseId).name)} ${lastCam.setNo ?? ""}세트 · ${lastCam.weight ? `${lastCam.weight}kg × ` : ""}${lastCam.count}회${lastCam.avg != null ? ` · ${Math.round(lastCam.avg)}점` : ""}</b>`
    + `<div class="lsBtns"><button class="primary" data-lrp="1">${ic("play")}다시보기</button><button class="ghost" data-lpt="1">${ic("report")}분석</button></div></div>` + wide;
  $("homeWide").innerHTML = wide;
  if (lastCam) { $("homeWide").querySelector("[data-lrp]").onclick = () => openReplay(lastCam); $("homeWide").querySelector("[data-lpt]").onclick = () => openReport(lastCam); }
  for (const b of $("homeWide").querySelectorAll(":scope > [data-go]")) b.onclick = () => document.querySelector(`#tabs [data-tab="${b.dataset.go}"]`).click();
  // 빠른 시작: 최근 한 운동 (오늘 목록에 없는 것)
  const quick = ls.get("gymfix.recent", []).filter((id) => byId(id) && !ids.includes(id)).slice(0, 8);
  $("quickWrap").hidden = !quick.length;
  $("quick").innerHTML = quick.map((id) => `<button data-id="${id}">${tile(byId(id), 96)}<span>${esc(byId(id).name)}</span></button>`).join("");
  mountAnims($("quick"));
  for (const b of $("quick").children) b.onclick = () => { ls.set(routineKey(), [...new Set([...ls.get(routineKey(), []), b.dataset.id])]); openSetup(b.dataset.id); };
}

function openPicker() {
  picked = new Set(); pickGroup = "전체"; pickEquip = "전체"; $("search").value = "";
  setState("picker"); renderPicker();
}
function renderPicker() {
  const fav = new Set(ls.get("gymfix.fav", [])), recent = ls.get("gymfix.recent", []);
  const inRoutine = new Set(ls.get(routineKey(), []));
  const groups = ["전체", ...(recent.length ? ["최근"] : []), ...(fav.size ? ["즐겨찾기"] : []), ...Object.keys(GROUP_KO).filter((g) => ALL.some((e) => e.group === g))];
  $("chipsGroup").innerHTML = groups.map((g) => `<button class="${g === pickGroup ? "on" : ""}" data-g="${g}">${GROUP_KO[g] ?? g}</button>`).join("");
  $("chipsEquip").innerHTML = ["전체", ...EQUIPS].map((q) => `<button class="${q === pickEquip ? "on" : ""}" data-q="${q}">${q === "전체" ? "기구 전체" : q}</button>`).join("");
  const q = $("search").value.trim().replace(/\s+/g, "").toLowerCase();
  let list = ALL.filter((e) =>
    (pickGroup === "전체" || (pickGroup === "최근" ? recent.includes(e.id) : pickGroup === "즐겨찾기" ? fav.has(e.id) : e.group === pickGroup))
    && (pickEquip === "전체" || e.equip.includes(pickEquip))
    && (!q || e.name.replace(/\s+/g, "").toLowerCase().includes(q) || (infoOf(e.id)?.en ?? "").replace(/\s+/g, "").toLowerCase().includes(q)));
  if (pickGroup === "최근") list.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id));
  else { list.sort((a, b) => RANK(a) - RANK(b)); if (pickGroup === "전체" && !q) list = [...list.filter((e) => fav.has(e.id)), ...list.filter((e) => !fav.has(e.id))]; }
  // 1,000종이 넘어 한 번에 다 그리지 않는다: 60개씩, 아래 [더 보기]
  const key = `${pickGroup}|${pickEquip}|${q}`; if (key !== pickKey) { pickKey = key; pickShow = PAGE; }
  const total = list.length; list = list.slice(0, pickShow);
  $("pickCount").textContent = `${total}종${total > list.length ? ` 중 ${list.length}` : ""}`;
  $("pickList").innerHTML = list.length ? list.map((e) => {
    const added = inRoutine.has(e.id);
    return `<div class="item${picked.has(e.id) ? " sel" : ""}${added ? " added" : ""}" data-id="${e.id}">${tile(e)}`
      + `<div class="txt"><div class="name">${esc(e.name)}</div><div class="sub">${musclesOf(e.id, e.group).map((m) => MUSCLE_KO[m]).join(", ")} · ${esc(e.equip)}<br>${added ? "오늘 운동에 있음" : levelOf(e)}</div></div>`
      + `<button class="star${fav.has(e.id) ? " on" : ""}" data-star="${e.id}" aria-label="즐겨찾기">${ic("star")}</button>`
      + `<span class="check">${picked.has(e.id) ? ic("check") : ""}</span></div>`;
  }).join("") + (total > list.length ? `<button class="ghost more" data-more="1">더 보기 (${total - list.length}종 더)</button>` : "") : `<div class="empty">찾는 운동이 없습니다. 영어 이름으로도 찾을 수 있습니다.</div>`;
  mountAnims($("pickList"));
  const b = $("btnPickAdd");
  b.disabled = picked.size === 0;
  b.textContent = picked.size ? `${picked.size}개 운동 추가` : "운동을 골라 주세요";
}
$("chipsGroup").onclick = (ev) => { const g = ev.target.dataset?.g; if (g) { pickGroup = g; renderPicker(); } };
$("chipsEquip").onclick = (ev) => { const q = ev.target.dataset?.q; if (q) { pickEquip = q; renderPicker(); } };
$("search").oninput = () => renderPicker();
$("pickList").onclick = (ev) => {
  if (ev.target.closest("[data-more]")) { pickShow += PAGE; const y = $("pickList").scrollTop; renderPicker(); $("pickList").scrollTop = y; return; }
  const star = ev.target.closest("[data-star]");
  if (star) {
    const fav = new Set(ls.get("gymfix.fav", [])); const id = star.dataset.star;
    fav.has(id) ? fav.delete(id) : fav.add(id); ls.set("gymfix.fav", [...fav]); renderPicker(); return;
  }
  const row = ev.target.closest(".item");
  if (!row || row.classList.contains("added")) return;
  const id = row.dataset.id; picked.has(id) ? picked.delete(id) : picked.add(id); renderPicker();
};
$("btnPickAdd").onclick = () => { ls.set(routineKey(), [...new Set([...ls.get(routineKey(), []), ...picked])]); goHome(); };
$("btnPickBack").onclick = () => goHome();
$("btnAdd").onclick = () => openPicker();
$("planSets").oninput = () => { const n = Math.min(12, Math.max(1, parseInt($("planSets").value, 10) || 0)); if (engine.ex && n) localStorage.setItem(`gymfix.n.${engine.ex.id}`, String(n)); };
// 무게 · 횟수 버튼 (−5 −2.5 +2.5 +5 / −2 −1 +1 +2). 0 이 되면 칸을 비운다(맨몸 · 목표 없음).
for (const st of document.querySelectorAll(".stepper")) st.onclick = (ev) => {
  const b = ev.target.closest("button[data-d]"); if (!b) return;
  const inp = st.querySelector("input"), val = Math.max(Number(inp.min) || 0, Math.round(((Number(inp.value) || 0) + Number(b.dataset.d)) * 100) / 100);
  inp.value = val || ""; inp.dispatchEvent(new Event("input", { bubbles: true }));
};
function goHome(text = "") { set = null; $("homeMsg").textContent = text; setState("home"); renderHome(); }

// ---------- 세트 준비 ----------
function initSetup() {
  for (const b of $("timerSeg").children) {
    b.classList.toggle("on", Number(b.dataset.s) === timerSec);
    b.onclick = () => { timerSec = Number(b.dataset.s); localStorage.setItem("gymfix.timer", timerSec);
      for (const x of $("timerSeg").children) x.classList.toggle("on", x === b); };
  }
  $("btnFlip").textContent = facing === "user" ? "앞 카메라" : "뒤 카메라";
}
async function openSetup(id, text = "") {
  engine.setExercise(id);
  engine.setPersonal(ls.get(`gymfix.rom.${id}`, {}), CONFIG.depthMode);
  engine.muted = new Set([...(CONFIG.tempoCheck ? [] : ["bounce", "fast"]), ...(CONFIG.footCheck ? [] : ["heel", "kneeFwd"])]);
  const ex = engine.ex, hold = ex.rep.metric === "hold";
  $("setupName").textContent = ex.name;
  $("countLabel").textContent = hold ? "초" : "회";
  $("angleLabel").textContent = hold ? "몸 일직선" : (MAIN_KO[ex.rep.metric] ?? ex.rep.metric);
  const where = { side: "몸 <b>옆</b>에서", front: "<b>정면</b>에서", back: "<b>등 뒤</b>에서" }[ex.view];
  $("demo").innerHTML = tile(ex, 200) + (GUIDES[ex.id] ? `<a class="guideLink" href="guide.html?id=${ex.id}">잡는 법부터 단계별로 보기${ic("chevron")}</a>` : ""); mountAnims($("demo"));
  // 자주 틀리는 자세: 이 운동에서 판정하는 문제를 인형 두 개(틀린 자세 · 바른 자세)로
  const seenTag = new Set(), forms = ex.faults.filter((f) => !seenTag.has(f.tag) && seenTag.add(f.tag)).map((f) => [f, formPairHtml(ex, f, 150, [TAGS[f.tag] ?? "틀린 자세", f.cue || "바른 자세"])]).filter((x) => x[1]);
  $("formBox").hidden = !forms.length; $("formBox").open = false;
  $("formBox").firstElementChild.textContent = `자주 틀리는 자세 ${forms.length}가지`;
  $("formList").innerHTML = forms.map(([f, h]) => `<div class="formitem">${h}</div>`).join("");
  mountAnims($("formList"));
  const recOnly = !!ex.recordOnly, info = infoOf(ex.id);
  $("placing").innerHTML = (recOnly
    ? `<b>${ex.cardio ? "유산소 기록" : "기록 전용 운동"}</b><br>${ex.cardio ? "운동한 시간을 적어 주세요." : "이 운동은 카메라 자세 판정이 아직 없습니다. 무게와 횟수를 적어 기록합니다."}`
    : `<b>폰 놓기</b><br>${where} 찍히게 세워 두세요. 머리부터 발끝까지 보이면 됩니다 (2~3m).`
      + `<br><span class="muted">${levelOf(ex)}${ex.validated ? "" : " · 기준값 조정 중"}${ex.note ? ` · ${esc(ex.note.replace(/\s*\([A-Za-z]+\)/g, ""))}` : ""}</span>`)
    + (info && (info.steps?.length || info.anatomy) ? `<details class="howto"><summary>자세 가이드 · 쓰는 근육</summary>`
      + (info.anatomy ? `<p class="muted">${esc(info.anatomy)}</p>` : "")
      + (info.setup ? `<p><b>준비</b> ${esc(info.setup)}</p>` : "")
      + (info.steps?.length ? `<ol>${info.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : "")
      + (info.cues?.length ? `<p><b>기억할 말</b> ${info.cues.map(esc).join(" · ")}</p>` : "")
      + (info.mistakes?.length ? `<p><b>흔한 실수</b> ${info.mistakes.map(esc).join(" · ")}</p>` : "") + `</details>` : "");
  for (const id of ["btnStart", "btnFlip", "btnFile"]) $(id).hidden = recOnly;
  $("timerSeg").parentElement.hidden = recOnly;
  $("manualBox").open = recOnly;
  $("manualBox").firstElementChild.textContent = recOnly ? "기록하기" : "카메라 없이 기록만 하기";
  $("manualReps").placeholder = ex.cardio ? "운동 시간 (분)" : hold ? "버틴 시간 (초)" : "한 횟수";
  $("weight").value = localStorage.getItem(`gymfix.w.${ex.id}`) ?? "";
  $("target").value = localStorage.getItem(`gymfix.t.${ex.id}`) ?? "";
  $("planSets").value = String(planOf(ex.id)); $("planLabel").textContent = "오늘 세트 수"; $("btnStart").textContent = "세트 시작";
  setsOfDay().then((d) => { const n = d.filter((s) => s.exerciseId === ex.id).length; if (engine.ex.id !== ex.id) return; $("planLabel").textContent = n ? `오늘 세트 수 · ${n}세트 함` : "오늘 세트 수"; $("btnStart").textContent = `${n + 1}세트 시작`; }).catch(() => {});
  msg.textContent = text;
  setState("setup");
  try {
    const last = await lastSetOf(ex.id);
    $("last").textContent = last
      ? `지난 세트: ${last.weight ? `${last.weight}kg × ` : ""}${hold ? `${fmtSec(last.holdTime)}` : `${last.count}회`}${last.avg === null ? "" : ` · ${last.avg}점`} (${last.day.slice(5).replace("-", "/")})${last.next ? ` · 고칠 것: "${last.next}"` : ""}`
      : "이 운동의 기록이 아직 없습니다.";
  } catch (e) { console.warn("기록 읽기 실패", e); $("last").textContent = ""; }
}
$("btnSetupBack").onclick = () => goHome();
// 카메라 없이 한 세트를 손으로 기록
$("btnManual").onclick = async () => {
  const ex = engine.ex, n0 = Math.round(Number($("manualReps").value)), hold = ex.rep.metric === "hold", n = ex.cardio ? n0 * 60 : n0;
  if (!(n0 > 0 && n0 < 1000)) { msg.textContent = ex.cardio ? "운동한 시간을 분으로 넣어 주세요." : hold ? "버틴 시간을 초로 넣어 주세요." : "한 횟수를 넣어 주세요."; return; }
  const weight = Number($("weight").value) || 0;
  try {
    const mine = (await setsOfDay()).filter((x) => x.exerciseId === ex.id);
    await saveSet({ ts: Date.now(), day: dayOf(), exerciseId: ex.id, name: ex.name, group: ex.group, tier: ex.tier, validated: ex.validated, manual: true,
      setNo: mine.length + 1, weight, target: Number($("target").value) || 0, count: hold ? 0 : n, partials: 0, holdTime: hold ? n : 0, avg: null, best: null, top: [], patterns: [], next: "", reps: [], durationSec: 0 });
    if (weight) localStorage.setItem(`gymfix.w.${ex.id}`, weight);
    ls.set("gymfix.recent", [ex.id, ...ls.get("gymfix.recent", []).filter((i) => i !== ex.id)].slice(0, 12));
    $("manualReps").value = ""; $("manualBox").open = false;
    goHome(`${ex.name} ${mine.length + 1}세트 기록했습니다.`);
  } catch (e) { console.error(e); msg.textContent = "기록하지 못했습니다. 다시 눌러 주세요."; }
};
window.__openSetup = openSetup; // 시험용

// ---------- 모델 ----------
async function loadModel() {
  const fileset = await FilesetResolver.forVisionTasks("./vendor/mediapipe/wasm");
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: "./models/pose_landmarker_lite.task", delegate },
    runningMode: "VIDEO", numPoses: 1,
  });
  try { landmarker = await PoseLandmarker.createFromOptions(fileset, opts("GPU")); backend = "GPU"; }
  catch (e) {
    console.warn("GPU 실패, CPU 로 전환", e);
    landmarker = await PoseLandmarker.createFromOptions(fileset, opts("CPU")); backend = "CPU";
  }
  $("dev").textContent = `lite · ${backend}`;
}

// ---------- 카메라 ----------
async function startCamera() {
  stopSource(); source = "camera";
  if (FAKE) {
    video.srcObject = null; video.src = FAKE; video.loop = false;
    video.classList.add("contain"); mirror.classList.remove("flipped");
    video.onended = () => { if (state === "active") endSet("ended"); else if (["countdown", "position", "calib"].includes(state)) cancel("영상이 끝났습니다."); };
  } else {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
    video.srcObject = stream; video.loop = false;
    video.classList.remove("contain");
    mirror.classList.toggle("flipped", facing === "user");
  }
  await video.play();
  camOn = true; lastVideoTime = -1;
  loop();
}
async function startFile(file) { // 개발용: 흐름 없이 바로 판정, 저장 안 함
  stopSource(); source = "file";
  video.srcObject = null; video.src = URL.createObjectURL(file); video.loop = false;
  video.classList.add("contain"); mirror.classList.remove("flipped");
  video.onended = () => { if (state === "active") endSet("ended"); };
  await video.play();
  camOn = true; lastVideoTime = -1;
  loop();
}
function stopSource() {
  camOn = false;
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  video.onended = null;
  if (video.src) { if (video.src.startsWith("blob:")) URL.revokeObjectURL(video.src); video.removeAttribute("src"); video.load(); }
  video.pause();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && "wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* 지원 안 하면 무시 */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && camOn) keepAwake(true);
});

// ---------- 소리 · 진동 ----------
let audio = null;
function beep(freq = 880, ms = 120) {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq; g.gain.value = 0.25;
    o.connect(g).connect(audio.destination);
    o.start(); o.stop(audio.currentTime + ms / 1000);
  } catch { /* 소리를 못 내면 화면 · 진동만 */ }
}
function speak(text) {
  try {
    if (!CONFIG.voice || !("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text); u.lang = "ko-KR"; u.rate = 1.15;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch { /* 음성이 없으면 진동 · 화면만 */ }
}
const buzz = (p) => { try { if (CONFIG.vibrate) navigator.vibrate?.(p); } catch { /* 없음 */ } };
function alertUser(text, sev, now) {
  cueEl.textContent = (sev === "bad" ? "✕ " : "! ") + text;
  cueEl.className = sev === "bad" ? "" : "warn";
  cueUntil = now + 1500;
  if (sev === "bad") buzz(200);
  speak(text);
}

// ---------- 세트 시작 ----------
async function beginSet() {
  const ex = engine.ex;
  msg.textContent = "";
  const w = parseFloat($("weight").value), t = parseInt($("target").value, 10);
  localStorage.setItem(`gymfix.w.${ex.id}`, $("weight").value);
  localStorage.setItem(`gymfix.t.${ex.id}`, $("target").value);
  let no = 1;
  try { no = (await setsOfDay()).filter((s) => s.exerciseId === ex.id).length + 1; } catch { /* 저장소를 못 열어도 운동은 한다 */ }
  set = { no, weight: Number.isFinite(w) && w > 0 ? w : null, target: Number.isFinite(t) && t > 0 ? t : null,
    t0: 0, id: undefined, saving: Promise.resolve(), recorder: new TrackRecorder(15), noSave: false };
  plateStart();
  ls.set("gymfix.recent", [ex.id, ...ls.get("gymfix.recent", []).filter((i) => i !== ex.id)].slice(0, 12));
  ls.set(routineKey(), [...new Set([...ls.get(routineKey(), []), ex.id])]);
  try { await startCamera(); }
  catch (e) { console.error(e); stopSource(); setState("setup"); msg.textContent = cameraError(e); return; }
  keepAwake(true);
  engine.reset();
  countdownEnd = performance.now() + timerSec * 1000; lastBeepSec = null;
  $("bigText").textContent = "자리로 가세요";
  $("bigSub").textContent = `${ex.name} · 세트 ${set.no}${set.weight ? ` · ${set.weight}kg` : ""}${set.target ? ` · 목표 ${set.target}회` : ""}`;
  setState("countdown");
}

function toPosition() {
  posOkSince = null; lastHint = ""; hintSince = 0;
  $("bigNum").textContent = ""; $("bigText").textContent = "자리 잡기";
  setState("position");
}
function toCalib(now) {
  engine.reset();
  const sec = setsThisSession === 0 ? CONFIG.calibSec : CONFIG.calibNextSec;
  calibEnd = now + sec * 1000;
  $("bigText").textContent = "그대로 계세요"; $("bigSub").textContent = "기준 자세를 재는 중";
  beep(660, 100);
  setState("calib");
}
// 세트 영상: 운동 구간만 녹화해 폰 안에 둔다 (다시보기용 · 올리지 않는다)
let vrec = null;
function startVideoRec() {
  vrec = null;
  if (!CONFIG.keepVideos || set?.noSave || typeof MediaRecorder === "undefined") return;
  try {
    const src = stream ?? video.captureStream?.(); if (!src) return;
    const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
    const mr = new MediaRecorder(src, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 1200000 }), chunks = [];
    mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const r = { mr, startMs: null, done: new Promise((res) => { mr.onstop = () => res(new Blob(chunks, { type: mr.mimeType || mime || "video/webm" })); mr.onerror = () => res(null); }) };
    mr.start(1000); vrec = r;
  } catch (e) { console.warn("영상 녹화를 시작하지 못했습니다", e); vrec = null; }
}
// 녹화를 끝내고 { blob, lead } 를 준다. lead = 좌표 기록의 0초가 영상의 몇 초인지.
function stopVideoRec() {
  const r = vrec; vrec = null; if (!r) return Promise.resolve(null);
  const t0 = set?.recorder?.t0, lead = r.startMs !== null && Number.isFinite(t0) ? (t0 - r.startMs) / 1000 : 0;
  try { if (r.mr.state !== "inactive") r.mr.stop(); } catch { return Promise.resolve(null); }
  return Promise.race([r.done.then((blob) => (blob ? { blob, lead } : null)), new Promise((res) => setTimeout(() => res(null), 4000))]);
}

function toActive(now) {
  engine.clearReps(); startVideoRec();
  set.t0 = now; lostSince = null; idleSince = now; said = new Set(); cueUntil = 0;
  $("count").textContent = "0"; $("partial").textContent = ""; $("score").textContent = "–"; $("score").className = "";
  cueEl.textContent = ""; edge.classList.remove("on");
  speak("시작하세요"); buzz(150); beep(990, 200);
  setState("active");
}
function cancel(text = "") {
  stopVideoRec(); stopSource(); keepAwake(false);
  if (set?.id !== undefined) deleteSet(set.id).catch(() => {});
  set = null; msg.textContent = text;
  setState("setup");
}

// ---------- 저장 ----------
function buildRecord() {
  const s = engine.summary(), ex = engine.ex;
  const rec = { ts: Date.now(), day: dayOf(), exerciseId: ex.id, name: ex.name, group: ex.group, tier: ex.tier, validated: ex.validated,
    setNo: set.no, weight: set.weight, target: set.target,
    count: s.count, partials: s.partials, holdTime: s.holdTime, avg: s.avg, best: s.best,
    top: s.top, patterns: s.patterns, next: s.next, reps: s.reps,
    durationSec: Math.round((performance.now() - set.t0) / 1000),
    trackT0: set.recorder.t0 === null ? null : set.recorder.t0 / 1000, aspect: lastAspect }; // 뼈대 다시보기용
  if (set.cleaned !== undefined) { rec.cleaned = set.cleaned; rec.rescored = !!set.rescored; }
  if (plate?.t.length) rec.plate = { r: plate.R, t: plate.t.slice(), x: plate.x.slice(), y: plate.y.slice() }; // 바 끝(원판 중심) 경로
  if (set.id !== undefined) rec.id = set.id;
  return rec;
}
function saveNow() { // 반복이 끝날 때마다 중간 저장 — 앱이 꺼져도 그때까지는 남는다
  if (!set || set.noSave) return Promise.resolve();
  const s = set;
  s.saving = s.saving.then(async () => { s.id = await saveSet({ ...buildRecord(), ...(s.id !== undefined ? { id: s.id } : {}) }); })
    .catch((e) => console.warn("저장 실패", e));
  return s.saving;
}

// ---------- 세트 끝 ----------
async function endSet(reason) {
  if (state !== "active") return;
  setState("result");
  engine.flush();
  const dropTail = reason === "idle" || reason === "lost";
  if (dropTail) engine.dropTrailingPartial(); // 바를 내려놓는 동작
  engine.dropLeadingPartials(); // 바를 빼고 걸어 나오는 동작
  const hold = engine.ex.rep.metric === "hold";
  // 랙 · 원판에 가려 튄 점을 바로잡은 좌표로 다시 채점한다 (센 횟수가 같을 때만 받아들임)
  if (!hold && engine.ex.view === "side" && set.recorder.t0 !== null) {
    try { const c = cleanTrack(set.recorder.buffer(), lastAspect, "side", engine.ex.variantOf ?? engine.ex.id); set.cleaned = c.info.fixed; set.rescored = (c.info.planted || plate?.t.length > 20) && engine.rescore(withPlate(framesOf(c.buffer)), set.recorder.t0, lastAspect, dropTail); }
    catch (e) { console.warn("보정 실패", e); }
  }
  const s = engine.summary();
  const empty = hold ? s.holdTime < 3 : s.count + s.partials === 0;
  const vp = stopVideoRec();
  stopSource(); keepAwake(false);
  if (empty) {
    if (set.id !== undefined) await deleteSet(set.id).catch(() => {});
    set = null; setState("setup");
    msg.textContent = hold ? "버틴 시간이 3초 미만이라 저장하지 않았습니다." : "반복이 감지되지 않아 저장하지 않았습니다.";
    return;
  }
  let saved = false;
  if (!set.noSave) {
    await saveNow();
    try { if (set.id !== undefined) { await saveTrack(set.id, 15, set.recorder.buffer()); saved = true; } }
    catch (e) { console.warn("좌표 저장 실패", e); }
    try { const v = saved ? await vp : null; if (v && v.blob.size > 4000) { await saveVideo(set.id, v.blob, v.lead); set.hasVideo = true; await pruneVideos(CONFIG.keepVideos); } }
    catch (e) { console.warn("영상 저장 실패", e); }
  }
  // 내 가동범위를 이번 세트로 고쳐 둔다 (다음 세트부터 이 값이 기준)
  if (!set.noSave) { const p = engine.personalOut(); ls.set(`gymfix.rom.${engine.ex.id}`, p); engine.setPersonal(p, CONFIG.depthMode); }
  setsThisSession++;
  // 다음에 할 것: 이 종목의 남은 세트 → 다음 종목 → 하루 리뷰
  const plan = planOf(engine.ex.id), nx = set.noSave ? null : await nextUp(engine.ex.id).catch(() => null);
  resultNext = set.noSave || set.no < plan ? { kind: "set" } : nx ? { kind: "ex", id: nx } : { kind: "day" };
  showResult(s, saved);
  buzz([150, 100, 150]);
  speak(hold ? `${fmtSec(s.holdTime)}` : `${s.count}회, 평균 ${s.avg}점`);
  restEnd = set.noSave || resultNext.kind === "day" ? 0 : performance.now() + CONFIG.restSec * 1000; restSaid10 = false; // 하루가 끝났으면 쉴 것이 없다
  $("restBar").classList.toggle("norest", !restEnd);
  window.__gymfix = { ...s, setNo: set.no, weight: set.weight, saved, setId: set.id, reason }; // 시험용
}

function showResult(s, saved) {
  const hold = engine.ex.rep.metric === "hold";
  const rows = s.reps.map((r) => {
    const why = r.faults.length
      ? r.faults.map((f) => `<span class="sev-${f.sev}">${f.label}</span>`).join(" · ")
      : `<span class="sev-ok">${ic("check")}문제 없음</span>`;
    return `<tr><td>${r.n}${r.partial ? " (부분)" : ""}</td><td>${why}</td><td>${r.score}</td></tr>`;
  }).join("");
  $("resultBody").innerHTML = `
    <h2>${s.exercise} — 세트 ${set.no}${set.noSave ? "" : `/${planOf(engine.ex.id)}`}${set.weight ? ` · ${set.weight}kg` : ""}</h2>
    ${resultNext.kind === "set" ? "" : `<div class="exdone">${ic("check")}<div><b>${resultNext.kind === "ex" ? "이 종목 끝" : "오늘 운동 끝"}</b><span>${resultNext.kind === "ex" ? `다음 종목: ${esc(byId(resultNext.id).name)}` : "하루 리뷰에서 오늘 전체를 돌아보세요"}</span></div><button id="btnExReview" class="ghost">종목 리뷰</button></div>`}
    <div class="nums">
      ${hold ? `<div><b>${Math.round(s.holdTime)}</b>초 (바른 자세)</div>` : `<div><b>${s.count}</b>회${s.partials ? ` · 부분 ${s.partials}` : ""}${set.target ? ` / 목표 ${set.target}` : ""}</div>`}
      ${s.avg === null ? "" : `<div><b class="${s.avg >= 85 ? "sev-ok" : s.avg >= 65 ? "sev-warn" : "sev-bad"}">${s.avg}</b>평균 점수</div>`}
    </div>
    ${saved && set.id !== undefined ? `<div class="rbtns top"><button id="btnReport" class="ghost">${ic("report")}분석 리포트</button><button id="btnReplay" class="ghost">${ic("play")}${set.hasVideo ? "영상 · 3D 다시보기" : "3D 다시보기"}</button></div>` : ""}
    ${s.next ? `<div class="next"><span>다음 세트에 고칠 것</span><b>${s.next}</b>${formPairHtml(engine.ex, engine.ex.faults.find((f) => f.tag === s.top[0]?.tag), 132, [s.top[0]?.label ?? "틀린 자세", s.next])}</div>` : ""}
    ${s.top.length ? `<div class="issues">${s.top.slice(0, 3).map((t) => `<span>${t.label} <b>${t.n}회</b></span>`).join("")}</div>` : ""}
    ${s.patterns.map((p) => `<div class="pattern">${p}</div>`).join("")}
    ${rows ? `<table>${rows}</table>` : ""}
    <div class="note">${set.noSave ? "영상 시험 — 저장하지 않음." : saved ? `저장됨 (이 폰에만${set.hasVideo ? " · 영상 포함" : ""}).` : "저장하지 못했습니다."}${s.reps.some((r) => r.checks?.some((c) => c.learning)) ? " 처음 두 번은 내 가동범위를 재느라 깊이를 따지지 않았습니다." : s.reps.some((r) => r.checks?.some((c) => c.personal)) ? " 깊이는 내 가동범위를 기준으로 봤습니다." : ""}
      ${engine.ex.validated ? "" : " 이 운동의 기준값은 아직 영상으로 맞춰 보지 않은 처음 값입니다."}${engine.ex.tier === "C" ? " 제한적 판정 운동입니다." : ""}</div>`;
  const rb = $("btnReplay"), sid = set.id, exId = engine.ex.id;
  $("btnNext").textContent = { set: "다음 세트", ex: "다음 종목", day: "하루 리뷰" }[resultNext.kind];
  $("btnDone").textContent = resultNext.kind === "set" ? "운동 끝" : "한 세트 더";
  if ($("btnExReview")) $("btnExReview").onclick = () => openExerciseReview(dayOf(), exId);
  if (rb) rb.onclick = async () => { const rec = await getSet(sid); if (rec) openReplay(rec); };
  mountAnims($("resultBody"));
  const pb = $("btnReport"); if (pb) pb.onclick = async () => { const rec = await getSet(sid); if (rec) openReport(rec); };
}

// ---------- 그리기 ----------
function fitCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
  // 카메라는 화면을 꽉 채우고(cover), 영상 파일은 잘리지 않게 전체를 보여 준다(contain)
  const fit = video.classList.contains("contain") ? Math.min : Math.max;
  const scale = fit(canvas.width / vw, canvas.height / vh);
  return {
    dpr,
    toX: (x) => (x * vw - vw / 2) * scale + canvas.width / 2,
    toY: (y) => (y * vh - vh / 2) * scale + canvas.height / 2,
  };
}
const visible = (p) => (p.visibility ?? 1) >= VIS_MIN;

function draw(lm, out, now) {
  const { dpr, toX, toY } = fitCanvas();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!lm) return;
  const line = (a, b) => { ctx.beginPath(); ctx.moveTo(toX(a.x), toY(a.y)); ctx.lineTo(toX(b.x), toY(b.y)); ctx.stroke(); };
  ctx.lineCap = "round";
  ctx.lineWidth = 3 * dpr;
  for (const { start, end } of PoseLandmarker.POSE_CONNECTIONS) {
    const a = lm[start], b = lm[end];
    ctx.strokeStyle = visible(a) && visible(b) ? "rgba(255,255,255,0.45)" : "rgba(160,160,160,0.2)";
    line(a, b);
  }
  if (state !== "active" && state !== "calib") return;
  // 판정하는 선: 굵게 · 부위별 색. 색만으로 알리지 않는다 (심하면 더 굵게 + 깜빡임)
  const sides = out.side === "L" || out.side === "R" ? [out.side] : ["L", "R"];
  const blink = Math.floor(now / 160) % 2 === 0;
  for (const s of sides) {
    const J = SIDE_IDX[s];
    for (const [seg, pairs] of Object.entries(SEGMENTS)) {
      const sev = out.seg[seg] ?? "ok";
      for (const [a, b] of pairs) {
        const pa = lm[J[a]], pb = lm[J[b]], seen = visible(pa) && visible(pb);
        ctx.strokeStyle = seen ? COLOR[sev] : COLOR.off;
        ctx.lineWidth = (sev === "bad" && seen ? (blink ? 13 : 9) : 8) * dpr;
        line(pa, pb);
      }
    }
    for (const i of Object.values(J)) {
      const p = lm[i];
      ctx.fillStyle = visible(p) ? "#ffffff" : COLOR.off;
      ctx.beginPath(); ctx.arc(toX(p.x), toY(p.y), 6 * dpr, 0, Math.PI * 2); ctx.fill();
    }
  }
}

// ---------- 자리 잡기 ----------
const lumaCanvas = document.createElement("canvas"); lumaCanvas.width = 16; lumaCanvas.height = 16;
const lumaCtx = lumaCanvas.getContext("2d", { willReadFrequently: true });
function measureLuma(now) {
  if (now - lumaAt < 500) return;
  lumaAt = now;
  try {
    lumaCtx.drawImage(video, 0, 0, 16, 16);
    const d = lumaCtx.getImageData(0, 0, 16, 16).data; let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    luma = s / 256;
  } catch { luma = 255; }
}
function positionStep(lm, now, aspect) {
  measureLuma(now);
  const c = checkSetup(engine.ex, lm, aspect), bright = luma >= CONFIG.minLuma;
  const mark = (id, v) => { $(id).className = v === true ? "ok" : v === false ? "no" : ""; };
  mark("ckBody", c.body); mark("ckSize", c.size === null ? null : c.size === "ok"); mark("ckView", c.view); mark("ckLight", bright);
  const hint = c.hint || (bright ? "" : "밝은 곳으로 옮겨 주세요");
  $("bigSub").textContent = hint || "좋아요";
  if ((c.ok && bright) || SKIPCHECK) {
    posOkSince ??= now;
    if (now - posOkSince >= 1000) toCalib(now);
    return;
  }
  posOkSince = null;
  // 같은 안내가 2.5초 이어지면 말해 준다 (멀리서는 글자가 안 보인다)
  if (hint !== lastHint) { lastHint = hint; hintSince = now; }
  else if (hint && now - hintSince > 2500 && now - hintSaidAt > 5000) { hintSaidAt = now; speak(hint); }
}

// ---------- 운동 중 ----------
function activeStep(lm, out, now) {
  const ex = engine.ex, hold = ex.rep.metric === "hold";
  if (hold) {
    $("count").textContent = out.holdTime.toFixed(0);
    $("angle").textContent = Number.isFinite(out.metrics.bodyLine) ? `${out.metrics.bodyLine.toFixed(0)}°` : "–";
  } else {
    $("count").textContent = String(out.count);
    $("partial").textContent = out.partials ? `부분 ${out.partials}` : "";
    const v = out.metrics[ex.rep.metric];
    $("angle").textContent = Number.isFinite(v) ? (Math.abs(v) < 5 ? v.toFixed(2) : `${v.toFixed(0)}°`) : "–";
  }

  // 실시간: 0.3초 이상 이어진 심한 문제 중 가장 급한 것 하나, 반복당 한 번
  const held = out.live.filter((x) => x.heldFor >= CONFIG.holdSec && x.sev === "bad");
  edge.classList.toggle("on", held.length > 0);
  const first = held.find((x) => !said.has(x.tag));
  if (first) { said.add(first.tag); alertUser(first.cue, "bad", now); }

  // 반복 끝: 점수 + 끝 지점에서만 알 수 있는 문제(깊이 등) + 중간 저장
  if (out.repDone) {
    const r = out.repDone, el = $("score");
    el.textContent = String(r.score);
    el.className = r.score >= 85 ? "sev-ok" : r.score >= 65 ? "sev-warn" : "sev-bad";
    const late = r.faults.find((f) => f.sev === "bad" && !said.has(f.tag));
    if (late) alertUser(late.cue, "bad", now);
    else if (set.target && engine.count === set.target - 1) speak("마지막");
    else if (set.target && engine.count === set.target) speak("목표 달성");
    else speak(String(r.score));
    said = new Set();
    saveNow();
  }
  if (now > cueUntil) { cueEl.textContent = out.viewWarn ? "! 옆으로 서 주세요" : ""; cueEl.className = "warn"; }

  // 자동 종료 (영상 시험은 영상이 끝날 때 끝난다)
  if (source === "file") return;
  // 끝낼 수 있는 때: 완전 반복이 1번 이상(부분 반복만 있으면 2번 이상). 랙에서 빼고 걸어 나오는 동작 하나로 세트가 끝나지 않게.
  const done = hold ? out.holdTime >= 3 : engine.count > 0 || engine.partials >= 2;
  if (!lm || !out.ok) { lostSince ??= now; if (done && now - lostSince > CONFIG.lostEndSec * 1000) return endSet("lost"); }
  else lostSince = null;
  if (!hold) {
    if (engine.resting && out.ok) { idleSince ??= now; if (done && now - idleSince > CONFIG.idleEndSec * 1000) return endSet("idle"); }
    else idleSince = null;
  } else if (done && out.ok && Math.abs(out.metrics.torsoLean ?? 90) < 45) { // 플랭크에서 일어남
    idleSince ??= now; if (now - idleSince > 2000) return endSet("idle");
  } else idleSince = null;
  if (!done && now - set.t0 > CONFIG.noRepEndSec * 1000) cancel("움직임이 없어 세트를 취소했습니다.");
}

// ---------- fps ----------
const perf = { frames: 0, inferSum: 0, since: performance.now() };
function tickPerf(inferMs) {
  perf.frames++; perf.inferSum += inferMs;
  const now = performance.now(), dt = now - perf.since;
  if (dt >= 1000) {
    $("dev").textContent = `${((perf.frames * 1000) / dt).toFixed(0)}fps · ${(perf.inferSum / perf.frames).toFixed(0)}ms · ${backend}`;
    perf.frames = 0; perf.inferSum = 0; perf.since = now;
  }
}

// ---------- 카메라 프레임 루프 ----------
function loop() {
  if (!camOn) return;
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    let ts = performance.now();
    if (ts <= lastTs) ts = lastTs + 1; // 타임스탬프는 계속 증가해야 함
    lastTs = ts;
    const t0 = performance.now();
    const res = landmarker.detectForVideo(video, ts); // 시작 타이머 동안에도 돌려서 첫 프레임 지연을 미리 치른다
    const lm = res.landmarks?.[0] ?? null;
    tickPerf(performance.now() - t0);
    const aspect = (video.videoWidth || 1) / (video.videoHeight || 1); lastAspect = aspect;
    // 영상은 영상 속 시각으로 판정한다 (재생이 밀려도 템포가 틀어지지 않게)
    const tMs = source === "file" || FAKE ? video.currentTime * 1000 : ts;
    plateStep(ts, tMs);
    if (state === "position") { draw(lm, EMPTY, ts); positionStep(lm, ts, aspect); }
    else if (state === "calib") {
      const out = engine.update(lm, tMs, aspect); draw(lm, out, ts);
      $("bigNum").textContent = String(Math.max(1, Math.ceil((calibEnd - ts) / 1000)));
      if (ts >= calibEnd) { $("bigNum").textContent = ""; toActive(ts); }
    } else if (state === "active") {
      const out = engine.update(lm, tMs, aspect);
      if (vrec && vrec.startMs === null && vrec.mr.state === "recording") vrec.startMs = tMs;
      set.recorder.add(lm, tMs);
      draw(lm, out, ts); activeStep(lm, out, ts);
    } else draw(lm, EMPTY, ts);
  }
  if (!camOn) return;
  if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(loop);
  else requestAnimationFrame(loop);
}

// ---------- 원판 추적 (바벨 운동 · 옆모습) ----------
// 손목 · 어깨는 원판에 가려 자세 모델이 자주 틀린다. 바의 높이 · 속도 · 경로는 원판 중심을 직접 따라가 잰다(plate.js).
//   자리 잡기 · 기준 측정 동안 0.7초마다 화면 속 원 후보를 모아 원판 크기를 정하고, 운동 중에는 그 크기의 원만 15fps 로 따라간다.
const BAR_EQUIP = /바벨|스미스|트랩바|이지바|EZ/;
let plate = null; // { probe, per, lastProbe, R, trk, t, x, y, last }
// 다시 채점할 때 손목(= 바를 쥔 손) 자리에 원판 중심을 넣는다 — 옆에서 보면 손과 바 끝이 같은 자리에 겹친다. 손목은 원판에 가려 자주 틀린다.
function withPlate(frames) {
  if (!plate || plate.t.length < 20) return frames;
  let k = 0;
  for (const f of frames) {
    const t = f.t * 100; while (k < plate.t.length - 1 && plate.t[k + 1] <= t) k++;
    const j = Math.abs(plate.t[k] - t) <= Math.abs((plate.t[k + 1] ?? Infinity) - t) ? k : k + 1;
    if (Math.abs(plate.t[j] - t) > 15) continue; // 0.15초 안에 잰 값만
    for (const w of [15, 16]) f.lm[w] = { x: plate.x[j] / 10000, y: plate.y[j] / 10000, visibility: 0.99 };
  }
  return frames;
}
function plateStart() {
  const ex = engine.ex;
  plate = ex && ex.view === "side" && BAR_EQUIP.test(ex.equip ?? "") ? { probe: new PlateTracker(160), per: [], lastProbe: 0, R: 0, trk: null, t: [], x: [], y: [], last: -Infinity } : null;
}
function plateStep(ts, tMs) {
  if (!plate || !set || !["position", "calib", "active"].includes(state)) return;
  if (ts - plate.lastProbe > (plate.R ? 3000 : 700)) { // 크기 정하기 (정한 뒤에도 가끔 다시 본다)
    plate.lastProbe = ts;
    try {
      const c = plate.probe.candidates(video); if (c.length) plate.per.push(c);
      if (plate.per.length > 40) plate.per.shift();
      if (plate.per.length >= 4) { const R = estimateRadius(plate.per); if (R && Math.abs(R - plate.R) > 0.015) { plate.R = R; plate.trk = new PlateTracker(160, R); } }
    } catch (e) { console.warn("원판 크기 실패", e); plate = null; }
    return;
  }
  if (state !== "active" || !plate.trk || set.recorder.t0 === null || tMs - plate.last < 66) return;
  plate.last = tMs;
  try {
    const p = plate.trk.update(video, null);
    if (p && !p.held) { plate.t.push(Math.round((tMs - set.recorder.t0) / 10)); plate.x.push(Math.round(p.x * 10000)); plate.y.push(Math.round(p.y * 10000)); }
  } catch (e) { console.warn("원판 추적 실패", e); plate = null; }
}

// ---------- 타이머 (시작 · 휴식) ----------
setInterval(() => {
  const now = performance.now();
  if (state === "countdown") {
    const left = Math.ceil((countdownEnd - now) / 1000);
    $("bigNum").textContent = String(Math.max(0, left));
    if (left !== lastBeepSec && left <= 3 && left >= 1) { lastBeepSec = left; beep(880, 120); }
    if (left <= 0) toPosition();
  } else if (state === "result" && restEnd) {
    const left = Math.ceil((restEnd - now) / 1000);
    $("restNum").textContent = left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "0:00";
    if (left === 10 && !restSaid10) { restSaid10 = true; speak("10초"); }
    if (left <= 0) {
      restEnd = 0; beep(990, 250); setTimeout(() => beep(990, 250), 350); buzz([200, 100, 200]);
      if (CONFIG.autoNext && resultNext.kind === "set") beginSet();
    }
  } else if (state === "result") $("restNum").textContent = "–";
}, 100);

function cameraError(e) {
  if (!window.isSecureContext) return "카메라는 https 주소에서만 열립니다.";
  if (e.name === "NotAllowedError") return "카메라 권한이 거부되었습니다. 주소창 왼쪽 자물쇠 ▶ 권한에서 카메라를 허용해 주세요.";
  if (e.name === "NotFoundError") return "카메라를 찾지 못했습니다.";
  return `시작 실패: ${e.message || e}`;
}

// ---------- 버튼 ----------
$("btnStart").onclick = () => { beep(1, 1); persist(); beginSet(); }; // 첫 누름에서 소리 장치를 깨운다
$("btnStop").onclick = () => (state === "active" ? endSet("stop") : cancel());
$("btnPlus").onclick = () => { countdownEnd += 5000; };
$("btnRestPlus").onclick = () => { if (restEnd) restEnd += 30000; };
$("btnNext").onclick = () => {
  restEnd = 0;
  if (resultNext.kind === "ex") openSetup(resultNext.id);
  else if (resultNext.kind === "day") { goHome(); openDayReview(dayOf()); }
  else beginSet();
};
$("btnDone").onclick = () => { restEnd = 0; if (resultNext.kind === "set") goHome(); else beginSet(); };
$("btnFlip").onclick = () => {
  facing = facing === "user" ? "environment" : "user";
  localStorage.setItem("gymfix.facing", facing);
  $("btnFlip").textContent = facing === "user" ? "앞 카메라" : "뒤 카메라";
};
$("fileInput").onchange = async () => {
  const f = $("fileInput").files?.[0];
  if (!f) return;
  $("fileInput").value = "";
  set = { no: 0, weight: null, target: null, t0: performance.now(), id: undefined, saving: Promise.resolve(), recorder: new TrackRecorder(15), noSave: true };
  plateStart();
  engine.reset(); said = new Set(); window.__gymfix = null;
  $("count").textContent = "0"; $("partial").textContent = ""; $("score").textContent = "–";
  setState("active");
  try { await startFile(f); } catch (e) { cancel(`영상을 열지 못했습니다: ${e.message || e}`); }
};

// ---------- 시작 ----------
initSetup();
// 아래 메뉴
initPages({ byId, CONFIG, saveConfig: () => localStorage.setItem("gymfix.config", JSON.stringify({ restSec: CONFIG.restSec, autoNext: CONFIG.autoNext, voice: CONFIG.voice, vibrate: CONFIG.vibrate, idleEndSec: CONFIG.idleEndSec, weeklyGoal: CONFIG.weeklyGoal, heightCm: CONFIG.heightCm, keepVideos: CONFIG.keepVideos, depthMode: CONFIG.depthMode, tempoCheck: CONFIG.tempoCheck, footCheck: CONFIG.footCheck })), openDayReview, openExerciseReview, refresh: () => renderLog() });
initReview();
const TAB = { home: renderHome, log: renderLog, stats: renderStats, settings: renderSettings };
$("tabStart").onclick = () => startToday();
for (const b of document.querySelectorAll("#tabs [data-tab]")) b.onclick = () => { setState(b.dataset.tab); TAB[b.dataset.tab]().catch((e) => console.error(e)); document.getElementById(b.dataset.tab).scrollTop = 0; };
mountIcons(); initReplay(); initReport();
// 오프라인 캐시: 배포 주소에서만 켠다 (개발 중인 PC 에서는 ?sw 를 붙였을 때만)
if ("serviceWorker" in navigator && (!["127.0.0.1", "localhost"].includes(location.hostname) || new URLSearchParams(location.search).has("sw")))
  navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("오프라인 캐시를 켜지 못했습니다", e));
setState("home");
renderHome();
loadModel()
  .then(() => { $("btnStart").disabled = false; })
  .catch((e) => { console.error(e); msg.textContent = `모델을 불러오지 못했습니다: ${e.message || e}`; });
