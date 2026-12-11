// gymfix — 세트 흐름: 홈 ▶ 시작 타이머 ▶ 자리 잡기 ▶ 기준 측정 ▶ 운동 ▶ 결과 + 휴식 ▶ (다음 세트)
// 자세 인식은 폰 안(MediaPipe)에서 돈다. 외부 호출 없음. 기록은 폰 브라우저에만 저장.
import { FilesetResolver, PoseLandmarker } from "./vendor/mediapipe/vision_bundle.mjs";
import { Engine, listExercises, checkSetup, SIDE_IDX, VIS_MIN } from "./engine.js";
import { mountAnims, musclesOf, MUSCLE_KO } from "./man3d.js";
import { GUIDES } from "./guides.js";
import { ic, mountIcons } from "./icons.js";
import { openReport, initReport } from "./report.js";
import { openReplay, initReplay } from "./replay.js";
import { initPages, renderLog, renderStats, renderSettings } from "./pages.js";
import { saveSet, deleteSet, saveTrack, getSet, setsOfDay, lastSetOf, allSets, persist, dayOf, TrackRecorder } from "./store.js";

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
let restEnd = 0, restSaid10 = false;

function setState(s) {
  state = s; document.body.dataset.state = s;
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.tab === s);
}

// ---------- 홈 · 운동 고르기 ----------
// 고르는 화면에는 쉬운 말만 쓴다 (등급 · 촬영 방향 같은 말은 세트 준비 화면에서 풀어서 안내)
const GROUP_KO = { 하체: "하체", 후면: "엉덩이 · 햄스트링", 등: "등", 가슴: "가슴", 어깨: "어깨", 팔: "팔", 코어: "복근 · 코어", 복합: "전신" };
const GROUP_COLOR = { 하체: "#86efac", 후면: "#fdba74", 등: "#93c5fd", 가슴: "#fca5a5", 어깨: "#c4b5fd", 팔: "#fde047", 코어: "#5eead4", 복합: "#d4d4d4" };
const LEVEL_KO = { A: "자세 코칭", B: "자세 코칭 (일부 항목)", C: "횟수 · 템포 위주" };
const EQUIPS = ["바벨", "덤벨", "머신", "스미스머신", "케이블", "맨몸", "케틀벨", "철봉"];
const ALL = listExercises();
const byId = (id) => ALL.find((e) => e.id === id);
const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
const routineKey = () => `gymfix.routine.${dayOf()}`;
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
  renderHomeExtras(d, ids, all);
  $("routine").innerHTML = ids.length ? ids.map((id) => {
    const e = byId(id), mine = sets.filter((s) => s.exerciseId === id);
    const hold = e.rep.metric === "hold";
    const sub = mine.length
      ? `${mine.length}세트 · ` + mine.map((s) => `${s.weight ? `${s.weight}kg×` : ""}${hold ? `${Math.round(s.holdTime)}초` : s.count}`).join(", ")
        + (mine.some((s) => s.avg !== null) ? ` · 평균 ${Math.round(mine.reduce((a, s) => a + (s.avg ?? 0), 0) / mine.length)}점` : "")
      : `${GROUP_KO[e.group]} · 아직 안 함`;
    return `<div class="item${mine.length ? " done" : ""}" data-id="${id}">${tile(e)}<div class="txt"><div class="name">${esc(e.name)}</div><div class="sub">${esc(sub)}</div></div>`
      + (mine.length ? "" : `<button class="x" data-x="${id}" aria-label="오늘 운동에서 빼기">${ic("close")}</button>`) + `<span class="go">${ic("chevron")}</span></div>`;
  }).join("") : "";
  $("routineHead").hidden = !ids.length; $("btnAdd").hidden = !ids.length;
  mountAnims($("routine"));
  // 요일 루틴: 오늘 구성을 매주 같은 요일에 자동으로 불러온다
  const dow = d.getDay(), weekly = ls.get("gymfix.weekly", {}), wb = $("btnWeekly"), same = JSON.stringify(weekly[dow] ?? []) === JSON.stringify(ids);
  wb.hidden = !ids.length;
  wb.textContent = same ? `매주 ${"일월화수목금토"[dow]}요일 루틴으로 저장됨 (눌러서 해제)` : `이 구성을 매주 ${"일월화수목금토"[dow]}요일 루틴으로 저장`;
  wb.onclick = () => { if (same) delete weekly[dow]; else weekly[dow] = ids; ls.set("gymfix.weekly", weekly); renderHome(); };
  for (const el of $("routine").querySelectorAll(".item")) el.onclick = (ev) => {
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
function renderHomeExtras(d, ids, all) {
  const today = dayOf(d), mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const week = all.filter((x) => x.day >= dayOf(mon)), wDays = new Set(week.map((x) => x.day)).size, goal = CONFIG.weeklyGoal;
  const vol = week.reduce((a, x) => a + (x.weight || 0) * (x.count || 0), 0), pct = Math.min(1, wDays / goal);
  // 이번 주 목표
  $("goal").innerHTML = `<div class="ring" style="--p:${pct * 100}%"><b>${wDays}</b><small>/ ${goal}일</small></div><div><b>이번 주 목표</b>`
    + `<p>${wDays >= goal ? "목표 달성! 잘하고 있어요." : wDays ? `앞으로 ${goal - wDays}일 더` : "이번 주 첫 운동을 시작해 보세요"}${week.length ? ` · ${week.length}세트${vol ? ` · ${vol >= 1000 ? (vol / 1000).toFixed(1) + "t" : Math.round(vol) + "kg"}` : ""}` : ""}</p>`
    + `<div class="gbar"><u style="width:${pct * 100}%"></u></div></div>`;
  // 오늘 운동이 비었을 때: 시작 카드 + 지난 운동 그대로
  const past = [...new Set(all.filter((x) => x.day < today).map((x) => x.day))].sort().pop();
  const pastIds = past ? [...new Set(all.filter((x) => x.day === past).map((x) => x.exerciseId))] : [];
  $("hero").hidden = ids.length > 0;
  if (!ids.length) {
    $("hero").innerHTML = `${tile(byId(pastIds[0] ?? "back_squat"), 116)}<div><b>오늘 무슨 운동 할까요?</b><p>${all.length ? "운동을 고르면 바로 시작합니다." : "운동을 고르고 폰을 세워 두면 횟수와 자세를 알아서 기록합니다."}</p></div>`
      + `<button id="heroPick" class="primary">오늘 운동 시작</button>`
      + (pastIds.length ? `<button id="heroAgain" class="ghost">지난 운동 그대로 · ${md(past)} ${esc(byId(pastIds[0]).name)}${pastIds.length > 1 ? ` 외 ${pastIds.length - 1}` : ""}</button>` : "");
    mountAnims($("hero"));
    $("heroPick").onclick = () => openPicker();
    if (pastIds.length) $("heroAgain").onclick = () => { ls.set(routineKey(), pastIds); renderHome(); };
  }
  // 추세 두 칸: 체중 7일 평균 · 자세 점수
  const bw = ls.get("gymfix.bodyweight", {}), bd = Object.keys(bw).sort();
  const avg7 = bd.map((day) => { const t = new Date(day + "T00:00:00").getTime(), near = bd.filter((k) => { const dt = t - new Date(k + "T00:00:00").getTime(); return dt >= 0 && dt < 7 * 864e5; }); return near.reduce((a, k) => a + bw[k], 0) / near.length; }).slice(-14);
  const scoreDays = [...new Set(all.filter((x) => x.avg !== null && x.avg !== undefined).map((x) => x.day))].sort().slice(-8)
    .map((day) => { const m = all.filter((x) => x.day === day && x.avg !== null && x.avg !== undefined); return m.reduce((a, x) => a + x.avg, 0) / m.length; });
  const delta = (v) => (v.length > 1 ? ` · ${v.at(-1) - v[0] >= 0 ? "+" : "−"}${Math.abs(v.at(-1) - v[0]).toFixed(1)}` : "");
  $("homeCards").innerHTML = `<button class="hcard" data-go="stats"><span>체중 7일 평균</span>${avg7.length ? `<b>${avg7.at(-1).toFixed(1)}<small>kg${delta(avg7)}</small></b>${spark(avg7)}` : `<b>–</b><i>눌러서 체중 기록</i>`}</button>`
    + `<button class="hcard" data-go="log"><span>자세 점수</span>${scoreDays.length ? `<b>${Math.round(scoreDays.at(-1))}<small>점${scoreDays.length > 1 ? ` · ${scoreDays.at(-1) - scoreDays[0] >= 0 ? "+" : "−"}${Math.abs(Math.round(scoreDays.at(-1) - scoreDays[0]))}` : ""}</small></b>${spark(scoreDays)}` : `<b>–</b><i>카메라로 세트를 하면 나옵니다</i>`}</button>`;
  for (const b of $("homeCards").children) b.onclick = () => document.querySelector(`#tabs [data-tab="${b.dataset.go}"]`).click();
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
  $("homeWide").innerHTML = wide;
  for (const b of $("homeWide").children) b.onclick = () => document.querySelector(`#tabs [data-tab="${b.dataset.go}"]`).click();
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
    && (!q || e.name.replace(/\s+/g, "").toLowerCase().includes(q)));
  if (pickGroup === "최근") list.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id));
  else if (pickGroup === "전체" && !q) list = [...list.filter((e) => fav.has(e.id)), ...list.filter((e) => !fav.has(e.id))];
  $("pickList").innerHTML = list.length ? list.map((e) => {
    const added = inRoutine.has(e.id);
    return `<div class="item${picked.has(e.id) ? " sel" : ""}${added ? " added" : ""}" data-id="${e.id}">${tile(e)}`
      + `<div class="txt"><div class="name">${esc(e.name)}</div><div class="sub">${musclesOf(e.id, e.group).map((m) => MUSCLE_KO[m]).join(", ")} · ${esc(e.equip)}<br>${added ? "오늘 운동에 있음" : LEVEL_KO[e.tier]}</div></div>`
      + `<button class="star${fav.has(e.id) ? " on" : ""}" data-star="${e.id}" aria-label="즐겨찾기">${ic("star")}</button>`
      + `<span class="check">${picked.has(e.id) ? ic("check") : ""}</span></div>`;
  }).join("") : `<div class="empty">찾는 운동이 없습니다.</div>`;
  mountAnims($("pickList"));
  const b = $("btnPickAdd");
  b.disabled = picked.size === 0;
  b.textContent = picked.size ? `${picked.size}개 운동 추가` : "운동을 골라 주세요";
}
$("chipsGroup").onclick = (ev) => { const g = ev.target.dataset?.g; if (g) { pickGroup = g; renderPicker(); } };
$("chipsEquip").onclick = (ev) => { const q = ev.target.dataset?.q; if (q) { pickEquip = q; renderPicker(); } };
$("search").oninput = () => renderPicker();
$("pickList").onclick = (ev) => {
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
  const ex = engine.ex, hold = ex.rep.metric === "hold";
  $("setupName").textContent = ex.name;
  $("countLabel").textContent = hold ? "초" : "회";
  $("angleLabel").textContent = hold ? "몸 일직선" : (MAIN_KO[ex.rep.metric] ?? ex.rep.metric);
  const where = { side: "몸 <b>옆</b>에서", front: "<b>정면</b>에서", back: "<b>등 뒤</b>에서" }[ex.view];
  $("demo").innerHTML = tile(ex, 200) + (GUIDES[ex.id] ? `<a class="guideLink" href="guide.html?id=${ex.id}">잡는 법부터 단계별로 보기${ic("chevron")}</a>` : ""); mountAnims($("demo"));
  $("placing").innerHTML = `<b>폰 놓기</b><br>${where} 찍히게 세워 두세요. 머리부터 발끝까지 보이면 됩니다 (2~3m).`
    + `<br><span class="muted">${LEVEL_KO[ex.tier]}${ex.validated ? "" : " · 기준값 조정 중"}${ex.note ? ` · ${esc(ex.note)}` : ""}</span>`;
  $("weight").value = localStorage.getItem(`gymfix.w.${ex.id}`) ?? "";
  $("target").value = localStorage.getItem(`gymfix.t.${ex.id}`) ?? "";
  msg.textContent = text;
  setState("setup");
  try {
    const last = await lastSetOf(ex.id);
    $("last").textContent = last
      ? `지난 세트: ${last.weight ? `${last.weight}kg × ` : ""}${hold ? `${Math.round(last.holdTime)}초` : `${last.count}회`}${last.avg === null ? "" : ` · ${last.avg}점`} (${last.day.slice(5).replace("-", "/")})${last.next ? ` · 고칠 것: "${last.next}"` : ""}`
      : "이 운동의 기록이 아직 없습니다.";
  } catch (e) { console.warn("기록 읽기 실패", e); $("last").textContent = ""; }
}
$("btnSetupBack").onclick = () => goHome();
// 카메라 없이 한 세트를 손으로 기록
$("btnManual").onclick = async () => {
  const ex = engine.ex, n = Math.round(Number($("manualReps").value)), hold = ex.rep.metric === "hold";
  if (!(n > 0 && n < 1000)) { msg.textContent = hold ? "버틴 시간을 초로 넣어 주세요." : "한 횟수를 넣어 주세요."; return; }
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
function toActive(now) {
  engine.clearReps();
  set.t0 = now; lostSince = null; idleSince = now; said = new Set(); cueUntil = 0;
  $("count").textContent = "0"; $("partial").textContent = ""; $("score").textContent = "–"; $("score").className = "";
  cueEl.textContent = ""; edge.classList.remove("on");
  speak("시작하세요"); buzz(150); beep(990, 200);
  setState("active");
}
function cancel(text = "") {
  stopSource(); keepAwake(false);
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
  if (reason === "idle" || reason === "lost") engine.dropTrailingPartial(); // 바를 내려놓는 동작
  const s = engine.summary(), hold = engine.ex.rep.metric === "hold";
  const empty = hold ? s.holdTime < 3 : s.count + s.partials === 0;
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
  }
  setsThisSession++;
  showResult(s, saved);
  buzz([150, 100, 150]);
  speak(hold ? `${Math.round(s.holdTime)}초` : `${s.count}회, 평균 ${s.avg}점`);
  restEnd = set.noSave ? 0 : performance.now() + CONFIG.restSec * 1000; restSaid10 = false;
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
    <h2>${s.exercise} — 세트 ${set.no}${set.weight ? ` · ${set.weight}kg` : ""}</h2>
    <div class="nums">
      ${hold ? `<div><b>${Math.round(s.holdTime)}</b>초 (바른 자세)</div>` : `<div><b>${s.count}</b>회${s.partials ? ` · 부분 ${s.partials}` : ""}${set.target ? ` / 목표 ${set.target}` : ""}</div>`}
      ${s.avg === null ? "" : `<div><b class="${s.avg >= 85 ? "sev-ok" : s.avg >= 65 ? "sev-warn" : "sev-bad"}">${s.avg}</b>평균 점수</div>`}
    </div>
    ${s.next ? `<div class="next"><span>다음 세트에 고칠 것</span><b>${s.next}</b></div>` : ""}
    ${s.top.length ? `<div class="issues">${s.top.slice(0, 3).map((t) => `<span>${t.label} <b>${t.n}회</b></span>`).join("")}</div>` : ""}
    ${s.patterns.map((p) => `<div class="pattern">${p}</div>`).join("")}
    ${rows ? `<table>${rows}</table>` : ""}
    ${saved && set.id !== undefined ? `<div class="rbtns"><button id="btnReport" class="ghost">${ic("report")}분석 리포트</button><button id="btnReplay" class="ghost">${ic("play")}뼈대 다시보기</button></div>` : ""}
    <div class="note">${set.noSave ? "영상 시험 — 저장하지 않음." : saved ? "저장됨 (이 폰에만)." : "저장하지 못했습니다."}
      ${engine.ex.validated ? "" : " 이 운동의 기준값은 아직 영상으로 맞춰 보지 않은 처음 값입니다."}${engine.ex.tier === "C" ? " 제한적 판정 운동입니다." : ""}</div>`;
  const rb = $("btnReplay"), sid = set.id;
  if (rb) rb.onclick = async () => { const rec = await getSet(sid); if (rec) openReplay(rec); };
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
  const done = hold ? out.holdTime >= 3 : engine.count + engine.partials > 0;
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
    if (state === "position") { draw(lm, EMPTY, ts); positionStep(lm, ts, aspect); }
    else if (state === "calib") {
      const out = engine.update(lm, tMs, aspect); draw(lm, out, ts);
      $("bigNum").textContent = String(Math.max(1, Math.ceil((calibEnd - ts) / 1000)));
      if (ts >= calibEnd) { $("bigNum").textContent = ""; toActive(ts); }
    } else if (state === "active") {
      const out = engine.update(lm, tMs, aspect);
      set.recorder.add(lm, tMs);
      draw(lm, out, ts); activeStep(lm, out, ts);
    } else draw(lm, EMPTY, ts);
  }
  if (!camOn) return;
  if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(loop);
  else requestAnimationFrame(loop);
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
      if (CONFIG.autoNext) beginSet();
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
$("btnNext").onclick = () => { restEnd = 0; beginSet(); };
$("btnDone").onclick = () => { restEnd = 0; goHome(); };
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
  engine.reset(); said = new Set(); window.__gymfix = null;
  $("count").textContent = "0"; $("partial").textContent = ""; $("score").textContent = "–";
  setState("active");
  try { await startFile(f); } catch (e) { cancel(`영상을 열지 못했습니다: ${e.message || e}`); }
};

// ---------- 시작 ----------
initSetup();
// 아래 메뉴
initPages({ byId, CONFIG, saveConfig: () => localStorage.setItem("gymfix.config", JSON.stringify({ restSec: CONFIG.restSec, autoNext: CONFIG.autoNext, voice: CONFIG.voice, vibrate: CONFIG.vibrate, idleEndSec: CONFIG.idleEndSec, weeklyGoal: CONFIG.weeklyGoal, heightCm: CONFIG.heightCm })) });
const TAB = { home: renderHome, log: renderLog, stats: renderStats, settings: renderSettings };
for (const b of document.querySelectorAll("#tabs button")) b.onclick = () => { setState(b.dataset.tab); TAB[b.dataset.tab]().catch((e) => console.error(e)); document.getElementById(b.dataset.tab).scrollTop = 0; };
mountIcons(); initReplay(); initReport();
// 오프라인 캐시: 배포 주소에서만 켠다 (개발 중인 PC 에서는 ?sw 를 붙였을 때만)
if ("serviceWorker" in navigator && (!["127.0.0.1", "localhost"].includes(location.hostname) || new URLSearchParams(location.search).has("sw")))
  navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("오프라인 캐시를 켜지 못했습니다", e));
setState("home");
renderHome();
loadModel()
  .then(() => { $("btnStart").disabled = false; })
  .catch((e) => { console.error(e); msg.textContent = `모델을 불러오지 못했습니다: ${e.message || e}`; });
