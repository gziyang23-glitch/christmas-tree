// SeaWish Service Worker — 离线优先：首次访问后整个站点进缓存，断网也能看树
const CACHE = 'seawish-v8';
const CORE = [
  './', './index.html', './styles.css', './app.js', './main.js', './store.js', './gesture-learn.js',
  './photos.json', './manifest.webmanifest',
  './audio/jingle-bells.mp3', './audio/silent-night.mp3', './audio/joy-to-the-world.mp3',
  './icons/icon-192.png', './icons/icon-512.png',
  './vendor/three/three.module.js', './vendor/three/OrbitControls.js', './vendor/three/RoomEnvironment.js',
  './vendor/three/postprocessing/EffectComposer.js', './vendor/three/postprocessing/RenderPass.js',
  './vendor/three/postprocessing/UnrealBloomPass.js', './vendor/three/postprocessing/OutputPass.js',
  './vendor/three/postprocessing/ShaderPass.js', './vendor/three/postprocessing/MaskPass.js',
  './vendor/three/postprocessing/Pass.js',
  './vendor/three/shaders/CopyShader.js', './vendor/three/shaders/LuminosityHighPassShader.js',
  './vendor/three/shaders/OutputShader.js',
  './vendor/mediapipe/vision_bundle.mjs',
  './vendor/mediapipe/wasm/vision_wasm_internal.js',
  './vendor/mediapipe/wasm/vision_wasm_internal.wasm',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // 大文件逐个进缓存，任何一个失败都不影响整体安装
    for (const url of CORE) {
      try { await c.add(new Request(url, { cache: 'reload' })); } catch (err) { /* 跳过 */ }
    }
    // 手势模型与照片按需缓存（体积大，不阻塞安装）
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // 只接管本站

  // 导航请求：网络优先，断网回落到缓存首页
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try { return await fetch(req); }
      catch { return (await caches.match('./index.html')) || Response.error(); }
    })());
    return;
  }

  // 其余静态资源：缓存优先，回填网络结果
  e.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.status === 200 && res.type === 'basic') {
        const c = await caches.open(CACHE);
        c.put(req, res.clone());
      }
      return res;
    } catch (err) {
      return new Response('offline', { status: 503 });
    }
  })());
});
