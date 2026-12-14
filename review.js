// gymfix 리뷰 — 종목 리뷰(그 날 한 종목의 세트 전체) · 하루 리뷰(그 날 운동 전체).
//   세트 리뷰는 결과 화면 + 분석 리포트 + 다시보기(영상 · 3D)가 맡는다. 여기서는 그 위 두 층을 묶어 보여 준다.
import { setsOfDay, allSets, videoKeys, dayOf } from "./store.js";
import { EXERCISES } from "./exercises.js";
import { musclesOf, MUSCLE_KO, drawMuscleMap, formPairHtml, mountAnims } from "./man3d.js";
import { ic } from "./icons.js";
import { openReport } from "./report.js";
import { openReplay } from "./replay.js";
const fmtSec = (s) => (s >= 120 ? `${Math.round(s / 60)}분` : `${Math.round(s)}초`); // 유산소처럼 긴 시간은 분으로

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const byId = (id) => EXERCISES.find((e) => e.id === id);
const vol = (s) => (s.weight || 0) * (s.count || 0);
const fmt = (n) => Math.round(n).toLocaleString("ko-KR");
const avgOf = (list) => { const v = list.filter((s) => Number.isFinite(s.avg)); return v.length ? Math.round(v.reduce((a, s) => a + s.avg, 0) / v.length) : null; };
const sev = (n) => (n === null ? "" : n >= 85 ? "sev-ok" : n >= 65 ? "sev-warn" : "sev-bad");
const dateKo = (day) => { const d = new Date(`${day}T00:00:00`); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${"일월화수목금토"[d.getDay()]})`; };
const planOf = (id) => Math.max(1, Number(localStorage.getItem(`gymfix.n.${id}`)) || 3);
const tile = (e, size) => `<canvas class="tile" data-anim="${e.id}" data-group="${e.group}" data-size="${size}" style="width:${size}px;height:${size}px"></canvas>`;
const setText = (e, s) => `${s.weight ? `${s.weight}kg × ` : ""}${e.rep.metric === "hold" ? `${fmtSec(s.holdTime)}` : `${s.count}회`}`;

// 걸린 문제가 자극에 주는 영향 (코칭 상식을 글로 옮긴 것 · 추정). {m} = 주로 쓰는 부위
const EFFECT = {
  depth: "가동범위가 짧아 {m} 자극이 줄었습니다", partial: "끝까지 가지 않은 반복은 {m} 자극이 적습니다", lockout: "끝까지 펴지 않아 {m} 수축이 덜 됐습니다",
  swing: "반동을 써서 {m}이(가) 할 일을 덜었습니다", bounce: "끝 지점에서 튕겨 {m}이(가) 버티는 구간이 사라졌습니다", fast: "빨리 내려서 {m}이(가) 버티는 시간이 줄었습니다",
  lean: "상체가 숙여져 허리로 부담이 옮겨 갔습니다", hyperext: "허리가 꺾여 허리에 부담이 갔습니다", hipFirst: "엉덩이가 먼저 올라와 다리 대신 허리가 일했습니다",
  sag: "몸통이 처져 복근 대신 허리에 부담이 갔습니다", pike: "엉덩이가 들려 복근 자극이 줄었습니다", shrug: "어깨가 올라가 승모로 힘이 옮겨 갔습니다",
  elbow: "팔꿈치 위치가 틀어져 {m} 대신 다른 부위가 일했습니다", asym: "좌우가 달라 한쪽이 더 일했습니다", tilt: "어깨가 기울어 한쪽이 더 일했습니다", shift: "몸이 한쪽으로 쏠려 한쪽 다리가 더 일했습니다",
  valgus: "무릎이 안으로 모여 무릎에 부담이 갔습니다", heel: "뒤꿈치가 들려 무릎으로 부담이 옮겨 갔습니다", kneeFwd: "무릎이 많이 나가 무릎 부담이 커졌습니다", barPath: "바가 몸에서 멀어져 허리 부담이 커졌습니다", neck: "목이 꺾여 목에 부담이 갔습니다",
};
// 세트들의 문제를 합쳐 많은 순으로
function faultsOf(list) {
  const m = new Map();
  for (const s of list) for (const t of s.top ?? []) { const x = m.get(t.tag) ?? { tag: t.tag, label: t.label, n: 0, ex: {} }; x.n += t.n; x.ex[s.exerciseId] = (x.ex[s.exerciseId] ?? 0) + t.n; m.set(t.tag, x); }
  return [...m.values()].sort((a, b) => b.n - a.n);
}
// 자극 추정: 가동범위 달성(반복별 rom 평균) · 힘쓴 시간(반복 시간의 합)
function stimulus(list) {
  const reps = list.flatMap((s) => (s.manual ? [] : s.reps ?? [])), roms = reps.map((r) => r.rom).filter(Number.isFinite);
  const tut = reps.reduce((a, r) => a + (Number.isFinite(r.t0) && Number.isFinite(r.t1) ? r.t1 - r.t0 : 0), 0) + list.reduce((a, s) => a + (s.holdTime && !s.count ? s.holdTime : 0), 0);
  return { rom: roms.length ? Math.round(roms.reduce((a, v) => a + Math.min(100, v), 0) / roms.length) : null, tut: Math.round(tut), reps: reps.length };
}
const iga = (w) => { const c = w.charCodeAt(w.length - 1); return w + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? "이" : "가"); }; // 받침에 따라 이/가
const eff = (tag, m) => EFFECT[tag].replace("{m}이(가)", iga(m)).replace("{m}", m);
const romWord = (r) => (r >= 90 ? "충분" : r >= 75 ? "조금 부족" : "부족");

const stack = []; // 열어 둔 리뷰 (하루 → 종목 순으로 쌓인다)
let afterClose = null;
function show(title, html, wire) {
  $("reviewTitle").textContent = title; $("reviewBody").innerHTML = html;
  mountAnims($("reviewBody")); wire?.();
  $("review").hidden = false; $("review").scrollTop = 0;
}
export function closeReview(all = false) {
  stack.pop();
  if (!all && stack.length) { const top = stack.pop(); return top(); }
  stack.length = 0; $("review").hidden = true; $("reviewBody").innerHTML = "";
  const f = afterClose; afterClose = null; f?.();
}
export function initReview() { $("reviewBack").onclick = () => closeReview(); }

// ---------- 종목 리뷰 ----------
export async function openExerciseReview(day, id) {
  const e = byId(id); if (!e) return;
  const all = (await allSets().catch(() => [])).filter((s) => s.exerciseId === id);
  const mine = all.filter((s) => s.day === day).sort((a, b) => a.ts - b.ts);
  if (!mine.length) return;
  stack.push(() => openExerciseReview(day, id));
  const vids = new Set(await videoKeys().catch(() => []));
  const hold = e.rep.metric === "hold", avg = avgOf(mine), mus = musclesOf(id, e.group), st = stimulus(mine), faults = faultsOf(mine);
  const reps = mine.reduce((a, s) => a + (s.count || 0), 0), v = mine.reduce((a, s) => a + vol(s), 0);
  const tiles = [[mine.length, "세트"], hold ? [`${Math.round(mine.reduce((a, s) => a + (s.holdTime || 0), 0))}초`, "버틴 시간"] : [reps, "반복"], [v ? `${fmt(v)}kg` : "–", "운동량"], [avg === null ? "–" : avg, "평균 점수", sev(avg)]];
  const rows = mine.map((s, i) => {
    const sc = Number.isFinite(s.avg) ? Math.round(s.avg) : null, tracked = !s.manual && s.reps?.length;
    return `<div class="rvset"><em>${i + 1}</em><div class="main"><b>${setText(e, s)}</b>`
      + `<span>${sc === null ? (s.manual ? "손 기록" : "점수 없음") : `<i class="${sev(sc)}">${sc}점</i>`}${(s.top ?? []).slice(0, 2).map((t) => ` · ${esc(t.label)} ${t.n}회`).join("")}</span>`
      + (sc === null ? "" : `<div class="sbar"><u class="${sev(sc)}" style="width:${sc}%"></u></div>`) + `</div>`
      + (tracked ? `<button class="x" data-play="${s.id}" aria-label="${i + 1}세트 ${vids.has(s.id) ? "영상" : "뼈대"} 다시보기">${ic("play")}</button><button class="x" data-rpt="${s.id}" aria-label="${i + 1}세트 분석 리포트">${ic("report")}</button>` : "") + `</div>`;
  }).join("");
  // 세트가 갈수록: 점수 · 횟수 변화 한 줄
  const scored = mine.filter((s) => Number.isFinite(s.avg));
  const trend = scored.length >= 2 ? (() => { const d = Math.round(scored.at(-1).avg - scored[0].avg); return d <= -8 ? `마지막 세트 점수가 첫 세트보다 ${-d}점 낮습니다. 지치면서 자세가 무너졌습니다.` : d >= 8 ? `세트가 갈수록 자세가 좋아졌습니다 (+${d}점).` : "세트 내내 자세가 고르게 유지됐습니다."; })() : "";
  const notes = faults.slice(0, 2).filter((f) => EFFECT[f.tag]).map((f) => `<li><b>${esc(f.label)} ${f.n}회</b> — ${eff(f.tag, MUSCLE_KO[mus[0]] ?? "목표 부위")}.</li>`).join("");
  const stim = `<div class="rvstim"><p><span>주로 쓰는 부위</span><b>${MUSCLE_KO[mus[0]] ?? "–"}</b></p>${mus.length > 1 ? `<p><span>돕는 부위</span><b>${mus.slice(1).map((m) => MUSCLE_KO[m]).join(", ")}</b></p>` : ""}`
    + (st.rom === null ? "" : `<p><span>가동범위 달성</span><b class="${st.rom >= 90 ? "sev-ok" : st.rom >= 75 ? "sev-warn" : "sev-bad"}">${st.rom}% · ${romWord(st.rom)}</b></p>`)
    + (st.tut ? `<p><span>힘쓴 시간</span><b>${st.tut}초</b></p>` : "") + `</div>`
    + (notes ? `<ul class="rvnotes">${notes}</ul>` : st.reps ? `<p class="quiet">자극을 줄이는 문제는 걸리지 않았습니다.</p>` : "")
    + `<p class="quiet">관절 움직임으로 추정한 값입니다. 근육을 직접 잰 것이 아닙니다.</p>`;
  const fix = faults.slice(0, 2).map((f) => { const def = e.faults.find((x) => x.tag === f.tag); return `<div class="rvfix"><b>${esc(f.label)} <small>${mine.length}세트 중 ${mine.filter((s) => (s.top ?? []).some((t) => t.tag === f.tag)).length}세트 · ${f.n}회</small></b>${def ? formPairHtml(e, def, 132, [f.label, def.cue || "바른 자세"]) : ""}</div>`; }).join("");
  // 지난번(이 날 전의 가장 가까운 날)과 비교
  const prevDay = [...new Set(all.filter((s) => s.day < day).map((s) => s.day))].sort().pop(), prev = prevDay ? all.filter((s) => s.day === prevDay) : [];
  const pv = prev.reduce((a, s) => a + vol(s), 0), pa = avgOf(prev), dlt = (a, b, u = "") => (a === b ? "같음" : `${a > b ? "+" : "−"}${fmt(Math.abs(a - b))}${u}`);
  const cmp = prev.length ? `<div class="rvcmp"><p><span>세트</span><b>${prev.length} → ${mine.length}</b></p>${v || pv ? `<p><span>운동량</span><b>${fmt(pv)} → ${fmt(v)}kg <i>${dlt(v, pv, "kg")}</i></b></p>` : ""}${avg !== null && pa !== null ? `<p><span>평균 점수</span><b>${pa} → ${avg} <i>${dlt(avg, pa, "점")}</i></b></p>` : ""}</div>` : "";
  show(`${e.name} · 종목 리뷰`, `
    <div class="rvhead">${tile(e, 96)}<div><b>${esc(e.name)}</b><span>${dateKo(day)} · 계획 ${planOf(id)}세트 중 ${mine.length}세트</span></div></div>
    <div class="tiles four">${tiles.map(([n, t, c]) => `<div><b class="${c ?? ""}">${n}</b><span>${t}</span></div>`).join("")}</div>
    <h3>세트별 <small>▶ 영상 · 3D 다시보기</small></h3>${rows}${trend ? `<p class="quiet">${trend}</p>` : ""}
    <h3>자극 추정</h3>${stim}
    ${fix ? `<h3>다음에 고칠 것</h3>${fix}` : ""}
    ${cmp ? `<h3>지난번과 비교 <small>${dateKo(prevDay)}</small></h3>${cmp}` : ""}`, () => {
    for (const b of $("reviewBody").querySelectorAll("[data-play]")) b.onclick = () => { const rec = mine.find((s) => s.id === Number(b.dataset.play)); if (rec) openReplay(rec); };
    for (const b of $("reviewBody").querySelectorAll("[data-rpt]")) b.onclick = () => { const rec = mine.find((s) => s.id === Number(b.dataset.rpt)); if (rec) openReport(rec); };
  });
}

// ---------- 하루 리뷰 ----------
export async function openDayReview(day = dayOf(), onClose = null) {
  const sets = (await setsOfDay(day).catch(() => [])).filter((s) => byId(s.exerciseId)).sort((a, b) => a.ts - b.ts);
  if (!sets.length) return;
  if (onClose) afterClose = onClose;
  stack.length = 0; stack.push(() => openDayReview(day));
  let plan = []; try { plan = (JSON.parse(localStorage.getItem(`gymfix.routine.${day}`)) ?? []).filter(byId); } catch { /* 없음 */ }
  const ids = [...new Set([...plan, ...sets.map((s) => s.exerciseId)])], doneIds = ids.filter((id) => sets.some((s) => s.exerciseId === id));
  const reps = sets.reduce((a, s) => a + (s.count || 0), 0), v = sets.reduce((a, s) => a + vol(s), 0), avg = avgOf(sets);
  const mins = Math.max(1, Math.round((sets.at(-1).ts - (sets[0].ts - (sets[0].durationSec || 0) * 1000)) / 60000));
  const planned = ids.reduce((a, id) => a + planOf(id), 0);
  const tiles = [[`${doneIds.length}<small>/${ids.length}</small>`, "종목"], [`${sets.length}<small>/${planned}</small>`, "세트 (계획 대비)"], [reps, "반복"], [v ? `${fmt(v)}kg` : "–", "운동량"], [`${mins}분`, "운동 시간"], [avg === null ? "–" : avg, "평균 점수", sev(avg)]];
  // 오늘 쓴 부위
  const mus = {}; for (const s of sets) musclesOf(s.exerciseId, byId(s.exerciseId).group).forEach((m, i) => { mus[m] = (mus[m] ?? 0) + (i ? 0.5 : 1); });
  const lv = (n) => (n >= 6 ? 3 : n >= 3 ? 2 : n > 0 ? 1 : 0), nf = (n) => (n % 1 ? n.toFixed(1) : String(n)), ranked = Object.entries(mus).sort((a, b) => b[1] - a[1]);
  const faults = faultsOf(sets), st = stimulus(sets);
  const cards = ids.map((id) => {
    const e = byId(id), mine = sets.filter((s) => s.exerciseId === id), a = avgOf(mine), top = faultsOf(mine)[0];
    return `<button class="rvex${mine.length ? "" : " skip"}" data-ex="${id}"${mine.length ? "" : " disabled"}>${tile(e, 56)}<div><b>${esc(e.name)}</b>`
      + `<span>${mine.length ? `${mine.length}/${planOf(id)}세트 · ${mine.map((s) => setText(e, s)).join(", ")}` : "하지 않음"}</span>`
      + (top ? `<span class="warn">${esc(top.label)} ${top.n}회</span>` : mine.length && a !== null ? `<span class="good">걸린 문제 없음</span>` : "") + `</div>`
      + (a === null ? "" : `<i class="${sev(a)}">${a}<small>점</small></i>`) + (mine.length ? ic("chevron") : "") + `</button>`;
  }).join("");
  const fixes = faults.slice(0, 3).map((f, i) => {
    const exId = Object.entries(f.ex).sort((a, b) => b[1] - a[1])[0][0], e = byId(exId), def = e.faults.find((x) => x.tag === f.tag);
    return `<div class="rvfix"><b>${i + 1}. ${esc(f.label)} <small>${f.n}회 · ${esc(e.name)}에서 가장 많이</small></b>${EFFECT[f.tag] ? `<p class="quiet">${eff(f.tag, MUSCLE_KO[musclesOf(exId, e.group)[0]] ?? "목표 부위")}.</p>` : ""}${i === 0 && def ? formPairHtml(e, def, 132, [f.label, def.cue || "바른 자세"]) : ""}</div>`;
  }).join("");
  const best = ids.map((id) => [id, avgOf(sets.filter((s) => s.exerciseId === id))]).filter((x) => x[1] !== null).sort((a, b) => b[1] - a[1]);
  const says = [avg === null ? "" : avg >= 85 ? `오늘 자세는 전체적으로 좋았습니다 (평균 ${avg}점).` : avg >= 65 ? `오늘 자세는 보통이었습니다 (평균 ${avg}점).` : `오늘은 자세가 많이 무너졌습니다 (평균 ${avg}점). 무게를 낮춰 보세요.`,
    best.length >= 2 ? `가장 좋았던 종목은 ${byId(best[0][0]).name}(${best[0][1]}점), 가장 손볼 종목은 ${byId(best.at(-1)[0]).name}(${best.at(-1)[1]}점)입니다.` : "",
    st.rom === null ? "" : `가동범위는 평균 ${st.rom}%로 ${romWord(st.rom)}했습니다.`].filter(Boolean).join(" ");
  show(`${dateKo(day)} 하루 리뷰`, `
    <div class="tiles six">${tiles.map(([n, t, c]) => `<div><b class="${c ?? ""}">${n}</b><span>${t}</span></div>`).join("")}</div>
    ${says ? `<p class="says">${esc(says)}</p>` : ""}
    <h3>종목별 <small>눌러서 종목 리뷰 · 세트 영상</small></h3>${cards}
    <h3>오늘 쓴 부위 <small>세트 수 · 추정</small></h3>
    <div class="mm"><div class="mm-fig"><figure><canvas id="rvFront" width="168" height="280"></canvas><figcaption>앞</figcaption></figure><figure><canvas id="rvBack" width="168" height="280"></canvas><figcaption>뒤</figcaption></figure></div>
      <div class="mm-list">${ranked.slice(0, 6).map(([m, n]) => `<p><u class="lv${lv(n)}"></u>${MUSCLE_KO[m]}<b>${nf(n)}<small>세트</small></b></p>`).join("")}</div></div>
    ${fixes ? `<h3>다음 운동 때 고칠 것</h3>${fixes}` : `<h3>다음 운동 때 고칠 것</h3><p class="quiet">${avg === null ? "자세를 판정한 세트가 없습니다." : "걸린 문제가 없습니다. 무게나 횟수를 올려 볼 만합니다."}</p>`}`, () => {
    const levels = new Map(Object.entries(mus).map(([m, n]) => [m, lv(n)]));
    drawMuscleMap($("rvFront"), levels, false); drawMuscleMap($("rvBack"), levels, true);
    for (const b of $("reviewBody").querySelectorAll("[data-ex]")) b.onclick = () => openExerciseReview(day, b.dataset.ex);
  });
}
