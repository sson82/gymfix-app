// gymfix 세트 분석 리포트 — 반복별 점수 · 움직임 그래프(높이 · 속도) · 반복별 측정값 표 · 다음에 고칠 것.
//   숫자는 analysis.js 가 저장된 기록에서 계산한다. 영상은 쓰지 않는다.
import { getTrack } from "./store.js";
import { kinematics, buildReport, reportText, fmtValue, DEFAULT_HEIGHT } from "./analysis.js";
import { openReplay } from "./replay.js";
import { ic } from "./icons.js";
import { formPairHtml, mountAnims } from "./man3d.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const VIEW = { side: "옆모습", front: "정면", back: "뒷모습" };
const VERDICT = { ok: "목표 범위", warn: "경계", bad: "수정 필요", na: "못 잼" };
const sevOf = (score) => (score >= 85 ? "ok" : score >= 65 ? "warn" : "bad");
const heightCm = () => { try { return Number(JSON.parse(localStorage.getItem("gymfix.config"))?.heightCm) || 0; } catch { return 0; } };
const INK = "#3b82f6", GRID = "rgba(255,255,255,.12)", TXT = "rgba(255,255,255,.6)";

export async function openReport(rec) {
  const tr = rec.id === undefined ? null : await getTrack(rec.id).catch(() => null);
  const kin = tr ? kinematics(rec, tr.data, heightCm()) : null;
  const R = buildReport(rec, kin), reps = rec.reps ?? [], hold = rec.holdTime && !rec.count;
  const d = new Date(rec.ts ?? Date.now());
  const sub = [`${d.getMonth() + 1}월 ${d.getDate()}일`, rec.setNo ? `세트 ${rec.setNo}` : "", rec.weight ? `${rec.weight}kg` : "맨몸", VIEW[R.ex?.view] ?? ""].filter(Boolean).join(" · ");

  const cards = reps.map((r) => `<div class="rc sev-${r.partial ? "bad" : sevOf(r.score)}"><span>${r.n}회${r.partial ? " · 부분" : ""}</span><b>${r.score}</b><i></i></div>`).join("");
  const tiles = [
    [hold ? `${Math.round(rec.holdTime)}초` : `${rec.count ?? 0}회`, hold ? "버틴 시간" : `분석한 반복${rec.partials ? ` (+부분 ${rec.partials})` : ""}`],
    [rec.avg === null || rec.avg === undefined ? "–" : `${Math.round(rec.avg)}점`, "평균 점수"],
    [R.rows.length ? `${R.nBad} + ${R.nWarn}` : "–", "수정 필요 + 경계 항목"],
    [kin?.avgPeak ? `${kin.avgPeak.toFixed(2)}` : "–", `${kin?.label ?? "움직임"} 최고 속도 (m/s)`],
    [kin?.fatigue === null || kin?.fatigue === undefined ? "–" : `${kin.fatigue > 0 ? "+" : ""}${kin.fatigue}%`, "첫 반복 대비 마지막 속도"],
    [kin?.avgRange ? `${Math.round(kin.avgRange)}cm` : "–", `${kin?.label ?? "움직임"} 이동 거리`],
  ].map(([b, s]) => `<div><b>${b}</b><span>${esc(s)}</span></div>`).join("");

  const fixes = R.fixes.length
    ? `<ol class="fixes">${R.fixes.map((f) => `<li class="sev-${f.sev}"><b>${esc(f.cue || f.label)}</b><span>${esc(f.label)} — ${esc(f.text)}</span>${formPairHtml(R.ex, R.ex.faults.find((x) => x.tag === f.tag && x.metric === f.metric && x.phase === f.phase), 132, [f.label, f.cue || "바른 자세"])}</li>`).join("")}</ol>`
    : `<p class="quiet">${R.rows.length ? "모든 확인 항목이 목표 범위였습니다. 같은 자세로 무게나 횟수를 올려 볼 수 있습니다." : "이 세트는 확인 항목 기록이 없습니다."}</p>`;

  const head = reps.map((r) => `<th>${r.n}회${r.partial ? "<small>부분</small>" : ""}</th>`).join("");
  // 판정은 옆으로 밀어도 보이도록 첫 칸(고정)에 점 + 글자로 둔다
  const body = R.rows.map((r) => `<tr><th class="sev-${r.verdict}"><i></i>${esc(r.name)}<small>${VERDICT[r.verdict]} · 목표 ${esc(r.target)}</small></th>`
    + r.cells.map((c) => `<td class="sev-${c.skip ? "na" : c.sev}">${fmtValue(r.metric, c.value).replace(" ", "")}</td>`).join("") + `</tr>`).join("");
  const kinRows = kin ? [["이동 거리 (cm)", (k) => (k.range ? `${Math.round(k.range)}` : "–")], ["최고 속도 (m/s)", (k) => (k.peak ? k.peak.toFixed(2) : "–")], ["걸린 시간 (초)", (k) => (k.dur ? k.dur.toFixed(1) : "–")]]
    .map(([name, f]) => `<tr><th><i></i>${name}<small>참고 · ${esc(kin.label)}</small></th>${reps.map((r) => `<td${r.partial ? ' class="sev-na"' : ""}>${f(kin.reps.find((k) => k.n === r.n) ?? {})}</td>`).join("")}</tr>`).join("") : "";
  const table = reps.length && (body || kinRows)
    ? `<div class="tblwrap"><table class="rt"><thead><tr><th>확인 항목</th>${head}</tr></thead><tbody>${body}${kinRows}</tbody></table></div>` : "";

  const good = R.good.length ? `<ul class="good">${R.good.map((r) => `<li><i></i><b>${esc(r.name)}</b><span>${esc(r.rangeText)} · 목표 ${esc(r.target)}</span></li>`).join("")}</ul>` : "";
  const method = [
    `관절 33점을 초당 15번 저장한 좌표에서 계산했습니다 (MediaPipe 자세 모델 lite · 영상은 저장하지 않음).`,
    `각도는 카메라 한 대로 본 평면 값입니다.`,
    kin ? `cm · m/s 는 키 ${kin.heightCm}cm${kin.assumed ? `(설정에 키가 없어 ${DEFAULT_HEIGHT}cm 로 가정)` : ""}와 화면 속 몸 길이로 환산한 추정값입니다.` : `이 세트는 관절 좌표가 없어 높이 · 속도를 계산하지 못했습니다.`,
    R.hasChecks ? "" : `이전 버전에서 기록한 세트라 문제가 걸린 항목의 값만 남아 있습니다.`,
    rec.partials ? `부분 반복의 값은 표에 흐리게 보여 주고 판정에는 넣지 않았습니다.` : "",
    R.skipped.length ? `가려지거나 방향이 안 맞아 재지 못한 항목: ${R.skipped.join(", ")}.` : "",
    rec.validated ? "" : `이 운동의 기준값은 아직 실제 영상으로 맞추지 않은 처음 값입니다.`,
  ].filter(Boolean).join(" ");

  $("reportBody").innerHTML = `
    <h2 class="rname">${esc(rec.name ?? R.ex?.name ?? "세트")}</h2><div class="rsub">${esc(sub)}</div>
    ${cards ? `<div class="rcards">${cards}</div>` : ""}
    <div class="tiles six">${tiles}</div>
    ${R.says.length ? `<h3>평가</h3><p class="says">${R.says.map(esc).join(" ")}</p>${R.patterns.map((p) => `<p class="quiet">${esc(p)}</p>`).join("")}` : ""}
    ${kin ? `<h3>${esc(kin.label)} ${kin.axis === "y" ? "높이" : "이동"} <small>눌러서 값 보기</small></h3><div class="chart" id="reportChart"><div class="tip"></div></div>` : ""}
    <h3>다음 세트에 고칠 것</h3>${fixes}
    ${table ? `<h3>반복별 측정값</h3>${table}` : ""}
    ${good ? `<h3>잘 된 것</h3>${good}` : ""}
    <h3>측정 방식</h3><p class="quiet">${esc(method)}</p>
    <div class="rbtns">${tr ? `<button id="reportReplay" class="ghost">${ic("play")}영상 · 3D 다시보기</button>` : ""}<button id="reportCopy" class="ghost">측정값 복사</button></div>
    <p class="quiet" id="reportCopyMsg">복사한 글을 Claude 앱에 붙여 넣으면 이 세트를 글로 평가받을 수 있습니다.</p>`;
  mountAnims($("reportBody"));
  $("reportCopy").onclick = async () => {
    try { await navigator.clipboard.writeText(reportText(rec, kin, R)); $("reportCopyMsg").textContent = "복사했습니다. Claude 앱에 붙여 넣으세요."; }
    catch { $("reportCopyMsg").textContent = "복사하지 못했습니다 (브라우저가 막았습니다)."; }
  };
  if (kin) chart($("reportChart"), kin);
  const rb = $("reportReplay"); if (rb) rb.onclick = () => openReplay(rec);
  $("report").hidden = false; $("report").scrollTop = 0;
  return true;
}
export function closeReport() { $("report").hidden = true; $("reportBody").innerHTML = ""; }
export function initReport() { $("reportBack").onclick = closeReport; }

// 높이(cm) 선 + 반복 구간 띠. 누르면 그 시각의 높이 · 속도.
function chart(el, kin) {
  const W = 320, H = 160, L = 30, Rm = 8, T = 18, B = 20, pts = kin.series;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t, hs = pts.map((p) => p.h), h0 = Math.min(0, ...hs), h1 = Math.max(10, ...hs);
  const X = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - Rm), Y = (h) => T + (1 - (h - h0) / (h1 - h0)) * (H - T - B);
  const bands = kin.reps.map((r) => `<rect x="${X(Math.max(t0, r.a)).toFixed(1)}" y="${T}" width="${Math.max(2, X(Math.min(t1, r.b)) - X(Math.max(t0, r.a))).toFixed(1)}" height="${H - T - B}" rx="4" fill="rgba(255,255,255,${r.partial ? ".03" : ".07"})"/>`
    + `<text x="${((X(Math.max(t0, r.a)) + X(Math.min(t1, r.b))) / 2).toFixed(1)}" y="${T - 5}" text-anchor="middle" font-size="10" fill="${TXT}">${r.n}</text>`).join("");
  const top = Math.round(h1 / 10) * 10 || Math.round(h1);
  const grid = [0, top].map((v) => `<line x1="${L}" x2="${W - Rm}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${GRID}"/><text x="${L - 5}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="${TXT}">${v}${v === top && v ? "cm" : ""}</text>`).join("");
  const secs = Math.max(1, Math.round((t1 - t0) / 4));
  let xt = ""; for (let s = 0; s <= t1 - t0; s += secs) xt += `<text x="${X(t0 + s).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="10" fill="${TXT}">${s}초</text>`;
  const path = pts.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)} ${Y(p.h).toFixed(1)}`).join("");
  el.insertAdjacentHTML("afterbegin", `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${kin.label} 높이 그래프">${bands}${grid}${xt}`

    + `<path d="${path}" fill="none" stroke="${INK}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
    + `<line class="cross" y1="${T}" y2="${H - B}" stroke="rgba(255,255,255,.5)" style="display:none"/><circle class="dot" r="4" fill="${INK}" stroke="#191919" stroke-width="2" style="display:none"/></svg>`);
  const svg = el.querySelector("svg"), tip = el.querySelector(".tip"), line = svg.querySelector(".cross"), dot = svg.querySelector(".dot");
  const move = (ev) => {
    const r = svg.getBoundingClientRect(), x = ((ev.touches?.[0]?.clientX ?? ev.clientX) - r.left) / r.width * W;
    let b = pts[0]; for (const p of pts) if (Math.abs(X(p.t) - x) < Math.abs(X(b.t) - x)) b = p;
    line.setAttribute("x1", X(b.t)); line.setAttribute("x2", X(b.t)); line.style.display = "";
    dot.setAttribute("cx", X(b.t)); dot.setAttribute("cy", Y(b.h)); dot.style.display = "";
    tip.textContent = `${(b.t - t0).toFixed(1)}초 · ${Math.round(b.h)}cm · ${b.v > 0 ? "+" : ""}${b.v.toFixed(2)} m/s`;
    tip.style.display = "block"; tip.style.left = `${Math.min(52, Math.max(2, X(b.t) / W * 100 - 20))}%`;
  };
  const hide = () => { tip.style.display = "none"; line.style.display = "none"; dot.style.display = "none"; };
  svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move); svg.addEventListener("pointerleave", hide);
}
