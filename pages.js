// gymfix 메뉴 화면 — 기록(일지) · 변화(체중 · 운동량 · 최고 기록) · 설정. 전부 폰 안의 기록으로 그린다.
import { allSets, deleteSet, saveSet, dayOf, videoKeys, videoBytes, pruneVideos } from "./store.js";
import { ic } from "./icons.js";
import { openReport } from "./report.js";
import { openReplay } from "./replay.js";
const fmtSec = (s) => (s >= 120 ? `${Math.round(s / 60)}분` : `${Math.round(s)}초`); // 유산소처럼 긴 시간은 분으로

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
const DOW = "일월화수목금토";
const dateKo = (day) => { const d = new Date(day + "T00:00:00"); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})`; };
const weekStart = (day) => { const d = new Date(day + "T00:00:00"); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayOf(d); }; // 월요일
const volume = (s) => (s.weight || 0) * (s.count || 0);
const e1rm = (s) => (s.weight && s.count ? s.weight * (1 + Math.min(s.count, 12) / 30) : 0); // Epley, 12회까지만 믿는다
const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}t` : `${Math.round(n)}kg`);
let ctx = null; // { byId, CONFIG, saveConfig, refreshHome }
export function initPages(c) { ctx = c; }

// ---------- 기록 ----------
export async function renderLog() {
  const sets = (await allSets()).filter((s) => ctx.byId(s.exerciseId));
  const el = $("logBody");
  if (!sets.length) { el.innerHTML = `<div class="empty">아직 기록이 없습니다.<br>세트를 끝내면 여기에 자동으로 쌓입니다.</div>`; return; }
  const days = [...new Set(sets.map((s) => s.day))].sort().reverse();
  const wk = weekStart(dayOf()), week = sets.filter((s) => s.day >= wk);
  el.innerHTML = `<div class="tiles"><div><b>${new Set(week.map((s) => s.day)).size}</b><span>이번 주 운동한 날</span></div><div><b>${week.length}</b><span>이번 주 세트</span></div><div><b>${fmt(week.reduce((a, s) => a + volume(s), 0))}</b><span>이번 주 운동량</span></div></div>`
    + days.map((day) => {
      const mine = sets.filter((s) => s.day === day), ids = [...new Set(mine.map((s) => s.exerciseId))];
      return `<h2>${dateKo(day)}<span class="muted"> · ${mine.length}세트</span><button class="lnk" data-day="${day}">하루 리뷰${ic("chevron")}</button></h2>` + ids.map((id) => {
        const e = ctx.byId(id), hold = e.rep.metric === "hold";
        return `<div class="logEx"><div class="name">${esc(e.name)}<button class="lnk" data-exr="${day}|${id}">종목 리뷰${ic("chevron")}</button></div>` + mine.filter((s) => s.exerciseId === id).map((s, i) =>
          `<div class="logSet"><span class="no">${i + 1}</span><span class="w">${s.weight ? `${s.weight}kg` : "맨몸"}</span><span class="r">${hold ? `${fmtSec(s.holdTime)}` : `${s.count}회`}${s.partials ? ` <i>+부분 ${s.partials}</i>` : ""}</span>`
          + `<span class="sc">${s.avg === null || s.avg === undefined ? (s.manual ? "손 기록" : "") : `${Math.round(s.avg)}점`}</span><button class="x" data-del="${s.id}" aria-label="이 세트 지우기">${ic("close")}</button>${s.reps?.length && !s.manual ? `<div class="acts"><button class="setBtn" data-rp="${s.id}">${ic("play")}다시보기</button><button class="setBtn" data-play="${s.id}">${ic("report")}분석</button></div>` : ""}</div>`).join("") + `</div>`;
      }).join("");
    }).join("");
  for (const b of el.querySelectorAll("[data-rp]")) b.onclick = () => { const rec = sets.find((s) => s.id === Number(b.dataset.rp)); if (rec) openReplay(rec); };
  for (const b of el.querySelectorAll("[data-play]")) b.onclick = () => { const rec = sets.find((s) => s.id === Number(b.dataset.play)); if (rec) openReport(rec); };
  for (const b of el.querySelectorAll("[data-day]")) b.onclick = () => ctx.openDayReview(b.dataset.day);
  for (const b of el.querySelectorAll("[data-exr]")) b.onclick = () => { const [d, id] = b.dataset.exr.split("|"); ctx.openExerciseReview(d, id); };
  for (const b of el.querySelectorAll("[data-del]")) b.onclick = async () => {
    if (!confirm("이 세트 기록을 지울까요? 되돌릴 수 없습니다.")) return;
    await deleteSet(Number(b.dataset.del)); renderLog();
  };
}

// ---------- 변화 ----------
const INK = "#3b82f6", GRID = "rgba(255,255,255,.12)", TXT = "rgba(255,255,255,.6)";
// 눌러서 값 보기: 차트 위에 세로선과 말풍선
function attachTip(svg, pts, label) {
  const tip = svg.parentElement.querySelector(".tip"), line = svg.querySelector(".cross");
  const move = (ev) => {
    const r = svg.getBoundingClientRect(), x = ((ev.touches?.[0]?.clientX ?? ev.clientX) - r.left) / r.width * 320;
    let best = pts[0]; for (const p of pts) if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
    line.setAttribute("x1", best.x); line.setAttribute("x2", best.x); line.style.display = "";
    tip.textContent = label(best); tip.style.display = "block"; tip.style.left = `${Math.min(78, Math.max(2, best.x / 320 * 100 - 12))}%`;
  };
  const hide = () => { tip.style.display = "none"; line.style.display = "none"; };
  svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move); svg.addEventListener("pointerleave", hide);
}
function lineChart(el, rows, unit) { // rows: [{day, v, avg}]
  const W = 320, H = 150, L = 34, R = 10, T = 12, B = 22;
  const vals = rows.flatMap((r) => [r.v, r.avg]), lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals) + 0.5);
  const X = (i) => (rows.length === 1 ? (L + W - R) / 2 : L + (i / (rows.length - 1)) * (W - L - R)), Yv = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi];
  const pts = rows.map((r, i) => ({ x: X(i), ...r }));
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="체중 추세">`
    + ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${Yv(t)}" y2="${Yv(t)}" stroke="${GRID}"/><text x="${L - 6}" y="${Yv(t) + 4}" text-anchor="end" fill="${TXT}" font-size="10">${t % 1 ? t.toFixed(1) : t}</text>`).join("")
    + `<text x="${L}" y="${H - 5}" fill="${TXT}" font-size="10">${dateKo(rows[0].day).split(" (")[0]}</text><text x="${W - R}" y="${H - 5}" text-anchor="end" fill="${TXT}" font-size="10">${dateKo(rows.at(-1).day).split(" (")[0]}</text>`
    + pts.map((p) => `<circle cx="${p.x}" cy="${Yv(p.v)}" r="2.5" fill="rgba(255,255,255,.35)"/>`).join("")
    + `<polyline fill="none" stroke="${INK}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.map((p) => `${p.x},${Yv(p.avg)}`).join(" ")}"/>`
    + `<circle cx="${pts.at(-1).x}" cy="${Yv(pts.at(-1).avg)}" r="4" fill="${INK}" stroke="#191919" stroke-width="2"/>`
    + `<line class="cross" y1="${T}" y2="${H - B}" stroke="rgba(255,255,255,.4)" style="display:none"/></svg><div class="tip"></div>`;
  attachTip(el.querySelector("svg"), pts, (p) => `${dateKo(p.day)} · ${p.v}${unit} (7일 평균 ${p.avg.toFixed(1)})`);
}
function barChart(el, rows) { // rows: [{label, v}]
  const W = 320, H = 150, L = 34, R = 10, T = 12, B = 22, max = Math.max(...rows.map((r) => r.v), 1);
  const bw = (W - L - R) / rows.length, Yv = (v) => T + (1 - v / max) * (H - T - B);
  const pts = rows.map((r, i) => ({ x: L + bw * (i + 0.5), ...r }));
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="주간 운동량">`
    + [0, max / 2, max].map((t) => `<line x1="${L}" x2="${W - R}" y1="${Yv(t)}" y2="${Yv(t)}" stroke="${GRID}"/><text x="${L - 6}" y="${Yv(t) + 4}" text-anchor="end" fill="${TXT}" font-size="10">${t >= 1000 ? (t / 1000).toFixed(1) + "t" : Math.round(t)}</text>`).join("")
    + pts.map((p, i) => { const y = Yv(p.v), h = H - B - y, w = Math.min(22, bw - 4), x = p.x - w / 2, r = Math.min(4, h);
      return (h > 0 ? `<path d="M${x},${H - B} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${H - B} Z" fill="${INK}" opacity="${i === pts.length - 1 ? 1 : 0.55}"/>` : "")
        + `<text x="${p.x}" y="${H - 6}" text-anchor="middle" fill="${TXT}" font-size="10">${p.label}</text>`; }).join("")
    + `<line class="cross" y1="${T}" y2="${H - B}" stroke="rgba(255,255,255,.4)" style="display:none"/></svg><div class="tip"></div>`;
  attachTip(el.querySelector("svg"), pts, (p) => `${p.label} 주 · ${fmt(p.v)} · ${p.n}세트`);
}
export async function renderStats() {
  const sets = (await allSets()).filter((s) => ctx.byId(s.exerciseId));
  // 체중
  const bw = ls.get("gymfix.bodyweight", {}), days = Object.keys(bw).sort();
  const dEl = $("bwDate"); dEl.max = dayOf(); if (!dEl.value) dEl.value = dayOf();
  $("bwInput").value = bw[dEl.value] ?? "";
  dEl.onchange = () => { $("bwInput").value = bw[dEl.value] ?? ""; $("bwMsg").textContent = ""; };
  $("bwSave").onclick = () => {
    const day = dEl.value || dayOf(), raw = $("bwInput").value.trim(), v = Number(raw);
    if (day > dayOf()) { $("bwMsg").textContent = "앞날의 체중은 넣을 수 없습니다."; return; }
    if (raw === "" && bw[day] !== undefined) { delete bw[day]; ls.set("gymfix.bodyweight", bw); $("bwMsg").textContent = `${dateKo(day)} 기록을 지웠습니다.`; renderStats(); return; }
    if (!(v > 20 && v < 300)) { $("bwMsg").textContent = "체중을 숫자로 넣어 주세요 (예: 72.4)"; return; }
    bw[day] = Math.round(v * 10) / 10; ls.set("gymfix.bodyweight", bw); renderStats(); $("bwMsg").textContent = `${dateKo(day)} ${bw[day]}kg 저장. 칸을 비우고 저장하면 그날 기록이 지워집니다.`;
  };
  if (days.length) {
    const rows = days.slice(-60).map((day) => { const t = new Date(day + "T00:00:00").getTime(), near = days.filter((d) => { const dt = t - new Date(d + "T00:00:00").getTime(); return dt >= 0 && dt < 7 * 864e5; }); return { day, v: bw[day], avg: near.reduce((a, d) => a + bw[d], 0) / near.length }; });
    lineChart($("bwChart"), rows, "kg");
    const first = rows[0], last = rows.at(-1), diff = last.avg - first.avg;
    $("bwNote").textContent = rows.length < 2 ? "하루 더 기록하면 변화가 보입니다." : `7일 평균 ${last.avg.toFixed(1)}kg · 처음보다 ${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(1)}kg (회색 점은 그날 잰 값)`;
  } else { $("bwChart").innerHTML = `<div class="empty">체중을 기록하면 7일 평균 추세가 그려집니다.</div>`; $("bwNote").textContent = ""; }
  // 주간 운동량 (최근 8주)
  const now = new Date(weekStart(dayOf()) + "T00:00:00"), weeks = [];
  for (let i = 7; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i * 7); const k = dayOf(d), e = new Date(d); e.setDate(e.getDate() + 7); const mine = sets.filter((s) => s.day >= k && s.day < dayOf(e)); weeks.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, v: mine.reduce((a, s) => a + volume(s), 0), n: mine.length }); }
  if (sets.length) { barChart($("volChart"), weeks); $("volNote").textContent = "운동량 = 무게 × 횟수의 합 (맨몸 운동은 빠짐). 막대를 누르면 값이 보입니다."; }
  else { $("volChart").innerHTML = `<div class="empty">세트를 기록하면 주마다 운동량이 쌓입니다.</div>`; $("volNote").textContent = ""; }
  // 운동별 최고 기록
  const ids = [...new Set(sets.filter((s) => e1rm(s) > 0).map((s) => s.exerciseId))];
  $("prBody").innerHTML = ids.length ? ids.map((id) => {
    const mine = sets.filter((s) => s.exerciseId === id && e1rm(s) > 0).sort((a, b) => (a.day < b.day ? -1 : 1));
    const best = mine.reduce((a, s) => (e1rm(s) > e1rm(a) ? s : a)), clean = mine.filter((s) => (s.avg ?? 0) >= 80), bestClean = clean.length ? clean.reduce((a, s) => (e1rm(s) > e1rm(a) ? s : a)) : null;
    const firstDay = mine.filter((s) => s.day === mine[0].day), first = Math.max(...firstDay.map(e1rm)), diff = e1rm(best) - first;
    return `<div class="pr"><div class="name">${esc(ctx.byId(id).name)}</div><div class="big">${Math.round(e1rm(best))}<small>kg 추정 1RM</small></div>`
      + `<div class="muted">최고 ${best.weight}kg × ${best.count}회 (${dateKo(best.day).split(" (")[0]})${mine[0].day !== best.day && diff > 0 ? ` · 처음보다 +${Math.round(diff)}kg` : ""}</div>`
      + `<div class="muted">${bestClean ? `자세 80점 이상 최고 ${bestClean.weight}kg × ${bestClean.count}회` : "자세 80점 이상인 세트는 아직 없음"}</div></div>`;
  }).join("") : `<div class="empty">무게를 넣고 세트를 하면 운동별 최고 기록이 나옵니다.</div>`;
}

// ---------- 설정 ----------
const SETTINGS = [
  { key: "weeklyGoal", name: "한 주 운동 목표", opts: [[2, "2일"], [3, "3일"], [4, "4일"], [5, "5일"], [6, "6일"]] },
  { key: "restSec", name: "세트 사이 휴식", opts: [[60, "1분"], [90, "1분 30초"], [120, "2분"], [180, "3분"]] },
  { key: "autoNext", name: "휴식이 끝나면 다음 세트 자동 시작", opts: [[true, "켬"], [false, "끔"]] },
  { key: "voice", name: "음성 안내", opts: [[true, "켬"], [false, "끔"]] },
  { key: "vibrate", name: "진동", opts: [[true, "켬"], [false, "끔"]] },
  { key: "idleEndSec", name: "가만히 서 있으면 세트 끝", opts: [[4, "4초"], [6, "6초"], [10, "10초"]] },
  { key: "tempoCheck", name: "내려가는 속도 · 바닥 반동 지적", opts: [[false, "끔"], [true, "켬"]] },
  { key: "footCheck", name: "뒤꿈치 들림 · 무릎이 발끝 앞으로 지적 (검증 전 · 오탐 많음)", opts: [[false, "끔"], [true, "켬"]] },
  { key: "depthMode", name: "깊이(가동범위) 판정 기준 — 내 가동범위: 내가 낸 가장 깊은 자세보다 얕아질 때만 알림", opts: [["mine", "내 가동범위"], ["std", "표준 자세"]] },
  { key: "keepVideos", name: "세트 영상 저장 (폰 안에만 · 오래된 것부터 지움)", opts: [[0, "끔"], [15, "최근 15세트"], [30, "30세트"], [60, "60세트"]] },
];
export async function renderSettings() {
  const C = ctx.CONFIG;
  $("setBody").innerHTML = SETTINGS.map((s) => `<div class="fieldrow">${s.name}<div class="seg" data-key="${s.key}">${s.opts.map(([v, t]) => `<button data-v="${v}" class="${C[s.key] === v ? "on" : ""}">${t}</button>`).join("")}</div></div>`).join("")
    + `<label class="fieldrow">키 (cm)<input id="setHeight" type="number" inputmode="numeric" min="120" max="220" placeholder="예: 172" value="${C.heightCm ?? ""}"><small>분석 리포트에서 높이(cm) · 속도(m/s)를 환산할 때 씁니다. 비워 두면 170cm 로 가정합니다.</small></label>`;
  $("setHeight").onchange = (ev) => { const v = Number(ev.target.value); C.heightCm = v >= 120 && v <= 220 ? v : null; ev.target.value = C.heightCm ?? ""; ctx.saveConfig(); };
  for (const seg of $("setBody").querySelectorAll(".seg")) seg.onclick = (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    const raw = b.dataset.v; C[seg.dataset.key] = raw === "true" ? true : raw === "false" ? false : Number.isNaN(Number(raw)) ? raw : Number(raw); ctx.saveConfig();
    if (seg.dataset.key === "keepVideos") pruneVideos(C.keepVideos).catch(() => {}).then(renderSettings); else renderSettings();
  };
  const sets = await allSets();
  let kept = null; try { kept = await navigator.storage?.persisted?.(); } catch { /* 모름 */ }
  let vn = 0, vb = 0; try { vn = (await videoKeys()).length; vb = await videoBytes(); } catch { /* 없음 */ }
  $("dataInfo").innerHTML = `세트 기록 <b>${sets.length}</b>개 · 체중 기록 <b>${Object.keys(ls.get("gymfix.bodyweight", {})).length}</b>일 · 세트 영상 <b>${vn}</b>개 (${(vb / 1048576).toFixed(vb < 10485760 ? 1 : 0)}MB)<br>`
    + `기록은 이 폰의 브라우저에만 있습니다. ${kept === true ? "폰이 공간이 모자라도 지우지 않도록 설정돼 있습니다." : "폰 공간이 모자라면 브라우저가 지울 수 있으니 가끔 백업해 두세요."}`;
  $("btnExport").onclick = async () => {
    const data = { app: "gymfix", version: 1, exportedAt: new Date().toISOString(), sets: await allSets(), bodyweight: ls.get("gymfix.bodyweight", {}), config: C };
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })); a.download = `gymfix-backup-${dayOf()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000); $("exportMsg").textContent = "백업 파일을 내려받았습니다 (관절 좌표는 빠져 있습니다).";
  };
  $("importFile").onchange = async (ev) => {
    const file = ev.target.files?.[0]; ev.target.value = ""; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.app !== "gymfix" || !Array.isArray(data.sets)) throw new Error("gymfix 백업 파일이 아닙니다");
      const have = new Set((await allSets()).map((s) => `${s.ts}|${s.exerciseId}`)); let added = 0;
      for (const s of data.sets) { if (!s?.exerciseId || !s.day || have.has(`${s.ts}|${s.exerciseId}`)) continue; const { id, ...rest } = s; await saveSet(rest); added++; }
      const bw = ls.get("gymfix.bodyweight", {}); let days = 0;
      for (const [d, v] of Object.entries(data.bodyweight ?? {})) if (bw[d] === undefined && typeof v === "number") { bw[d] = v; days++; }
      ls.set("gymfix.bodyweight", bw);
      $("exportMsg").textContent = `불러왔습니다: 세트 ${added}개 · 체중 ${days}일 (이미 있는 기록은 건너뜀).`; renderSettings();
    } catch (e) { $("exportMsg").textContent = `불러오지 못했습니다: ${e.message}`; }
  };
}
