// gymfix 저장 — 폰 브라우저(IndexedDB)에만 둔다. 서버 없음.
//   sets   : 세트 한 줄 (운동 · 무게 · 횟수 · 점수 · 반복별 결과)
//   tracks : 세트의 관절 좌표 (뼈대 다시보기 · 다시 채점용)
//   videos : 세트 영상 (다시보기용 · 최근 N세트만 남기고 지운다 · 폰 밖으로 나가지 않는다)
const DB = "gymfix", VER = 2;
let dbp = null;

function open() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const db = r.result, has = (n) => db.objectStoreNames.contains(n);
      if (!has("sets")) {
        const sets = db.createObjectStore("sets", { keyPath: "id", autoIncrement: true });
        sets.createIndex("day", "day"); sets.createIndex("exercise", "exerciseId");
      }
      if (!has("tracks")) db.createObjectStore("tracks", { keyPath: "setId" });
      if (!has("videos")) db.createObjectStore("videos", { keyPath: "setId" });
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; res(r.result); };
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const tx = async (stores, mode, fn) => {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(stores, mode); let out;
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    out = fn(t);
  });
};
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const dayOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// 새 세트면 id 를 만들어 돌려주고, id 가 있으면 덮어쓴다 (반복이 끝날 때마다 중간 저장)
export async function saveSet(rec) {
  let id;
  await tx(["sets"], "readwrite", (t) => { const r = t.objectStore("sets").put(rec); r.onsuccess = () => { id = r.result; }; });
  return id;
}
export async function deleteSet(id) {
  await tx(["sets", "tracks", "videos"], "readwrite", (t) => { t.objectStore("sets").delete(id); t.objectStore("tracks").delete(id); t.objectStore("videos").delete(id); });
}
// 세트 영상. lead = 좌표 기록의 0초가 영상의 몇 초인지.
export async function saveVideo(setId, blob, lead = 0) {
  await tx(["videos"], "readwrite", (t) => { t.objectStore("videos").put({ setId, blob, lead, size: blob.size }); });
}
export async function getVideo(setId) {
  const db = await open();
  return req(db.transaction("videos").objectStore("videos").get(setId));
}
export async function videoKeys() {
  const db = await open();
  return req(db.transaction("videos").objectStore("videos").getAllKeys());
}
// 최근 keep 세트만 남긴다 (0 이면 전부 지움)
export async function pruneVideos(keep) {
  const old = (await videoKeys()).sort((a, b) => a - b); old.length = Math.max(0, old.length - Math.max(0, keep));
  if (old.length) await tx(["videos"], "readwrite", (t) => { for (const k of old) t.objectStore("videos").delete(k); });
  return old.length;
}
export async function videoBytes() {
  const db = await open(); let n = 0;
  await new Promise((res, rej) => { const c = db.transaction("videos").objectStore("videos").openCursor(); c.onsuccess = () => { const k = c.result; if (!k) return res(); n += k.value.size ?? 0; k.continue(); }; c.onerror = () => rej(c.error); });
  return n;
}
export async function saveTrack(setId, fps, data) {
  await tx(["tracks"], "readwrite", (t) => { t.objectStore("tracks").put({ setId, fps, data }); });
}
export async function getTrack(setId) {
  const db = await open();
  return req(db.transaction("tracks").objectStore("tracks").get(setId));
}
export async function getSet(id) {
  const db = await open();
  return req(db.transaction("sets").objectStore("sets").get(id));
}
export async function setsOfDay(day = dayOf()) {
  const db = await open();
  return req(db.transaction("sets").objectStore("sets").index("day").getAll(day));
}
export async function allSets() {
  const db = await open();
  return req(db.transaction("sets").objectStore("sets").getAll());
}
export async function lastSetOf(exerciseId, beforeDay = null) {
  const db = await open();
  const all = await req(db.transaction("sets").objectStore("sets").index("exercise").getAll(exerciseId));
  const list = beforeDay ? all.filter((s) => s.day < beforeDay) : all;
  return list.length ? list[list.length - 1] : null;
}
// 폰이 공간 부족 때 기록을 지우지 않게 요청 (거절될 수 있음)
export async function persist() {
  try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}

// 관절 좌표 기록기: 15fps 로 33점의 x · y · 보임 정도를 16비트 정수로 담는다 (프레임당 200바이트)
export class TrackRecorder {
  constructor(fps = 15) { this.fps = fps; this.step = 1000 / fps; this.rows = []; this.last = -Infinity; this.t0 = null; }
  add(lm, tMs) {
    if (!lm || tMs - this.last < this.step) return;
    this.last = tMs; this.t0 ??= tMs;
    const row = new Int16Array(100);
    row[0] = Math.min(32767, Math.round((tMs - this.t0) / 10)); // 1/100초
    for (let i = 0; i < 33; i++) {
      const c = (v) => Math.max(-32768, Math.min(32767, Math.round(v * 10000)));
      row[1 + i * 3] = c(lm[i].x); row[2 + i * 3] = c(lm[i].y); row[3 + i * 3] = Math.round((lm[i].visibility ?? 1) * 100);
    }
    this.rows.push(row);
  }
  buffer() {
    const out = new Int16Array(this.rows.length * 100);
    this.rows.forEach((r, i) => out.set(r, i * 100));
    return out.buffer;
  }
}
