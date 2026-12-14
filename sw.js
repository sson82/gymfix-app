// gymfix 오프라인 캐시 — 한 번 연 뒤에는 인터넷 없이도(헬스장 지하 등) 앱이 열리고 카메라 판정까지 돈다.
//   앱 파일(화면 · 코드): 인터넷이 되면 새 것을 받고, 안 되면(또는 3초 넘게 느리면) 저장해 둔 것을 쓴다 → 배포가 바로 반영된다.
//   큰 파일(인식 모델 · wasm · three.js): 저장해 둔 것을 먼저 쓴다. 이 파일들을 바꾸면 LIB 의 번호를 올린다.
const SHELL = "gymfix-shell-v1", LIB = "gymfix-lib-v1";
const SHELL_FILES = ["./", "index.html", "guide.html", "style.css", "manifest.webmanifest", "icon.svg",
  "app.js", "engine.js", "exercises.js", "store.js", "pages.js", "anim.js", "man3d.js", "guides.js", "icons.js", "replay.js", "report.js", "analysis.js", "review.js", "clean.js", "plate.js", "catalog.js", "catalog2.js"];
const LIB_FILES = ["vendor/three/three.module.js", "vendor/three/three.core.js", "vendor/mediapipe/vision_bundle.mjs",
  "vendor/mediapipe/wasm/vision_wasm_internal.js", "vendor/mediapipe/wasm/vision_wasm_internal.wasm", "models/pose_landmarker_lite.task"];
const isLib = (url) => /\/(vendor|models)\//.test(url.pathname);

self.addEventListener("install", (ev) => {
  ev.waitUntil((async () => {
    await (await caches.open(SHELL)).addAll(SHELL_FILES);
    // 큰 파일은 하나가 실패해도 나머지는 담는다 (다음에 쓸 때 다시 담긴다)
    const lib = await caches.open(LIB);
    await Promise.allSettled(LIB_FILES.map(async (f) => { if (!(await lib.match(f))) await lib.add(f); }));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (ev) => {
  ev.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("gymfix-") && k !== SHELL && k !== LIB) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (ev) => {
  const req = ev.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (isLib(url)) {
    ev.respondWith((async () => {
      const lib = await caches.open(LIB), hit = await lib.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) lib.put(req, res.clone());
      return res;
    })());
    return;
  }
  ev.respondWith((async () => {
    const shell = await caches.open(SHELL);
    const saved = () => shell.match(req, { ignoreSearch: true }).then((r) => r ?? (req.mode === "navigate" ? shell.match("index.html") : undefined));
    try {
      // 브라우저 캐시에 남은 옛 파일과 새 파일이 섞이지 않게, 매번 서버에 바뀌었는지 묻는다
      const res = await Promise.race([fetch(url.href, { cache: "no-cache" }), new Promise((_, no) => setTimeout(() => no(new Error("느림")), 3000))]);
      if (res.ok) shell.put(url.origin + url.pathname, res.clone()); // ?id= 같은 꼬리는 떼고 한 벌만 둔다
      return res;
    } catch (e) {
      const hit = await saved();
      if (hit) return hit;
      return fetch(req); // 저장해 둔 것도 없으면 끝까지 기다린다
    }
  })());
});
