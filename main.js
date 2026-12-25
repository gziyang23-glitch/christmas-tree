// ============================================================
// main.js — Three.js 螺旋发光粒子圣诞树
// 纯发光点粒子 + 自定义 shader（位置插值在 GPU 完成，极致丝滑）
// ============================================================
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "./vendor/three/postprocessing/EffectComposer.js";
import { RenderPass } from "./vendor/three/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "./vendor/three/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "./vendor/three/postprocessing/OutputPass.js";
import { gesture, photos, bus, nextPhotoId } from "./store.js";

console.log("✅ main.js loaded (螺旋发光粒子版)");

export let scene, camera, renderer, controls;

let booted = false;
let clock;
let treeRoot;
let treePoints, treeUniforms;
let ringGroup;
let topStarGroup, topStarLight, topStarGlow;
let photoObjects = [];
let composer, bloomPass;
let bloomLevel = 1;            // 辉光强度倍率（0–2，1 = 原来的默认观感）

// 圣诞礼物盒：树脚下的礼盒
let giftGroup;
const giftMaterials = [];

// 捏合手势放大照片：当前被放大的照片 id 与 0→1 的平滑进度
let pinchZoomId = null;
let pinchZoomT = 0;
// 点击照片放大（切换式）：当前点击选中的照片 id 与 0→1 的平滑进度
let clickZoomId = null;
let clickZoomT = 0;
const ZOOM_DIST = 4.2;

const _v = new THREE.Vector3();
const _zoomDir = new THREE.Vector3();
const _zoomTarget = new THREE.Vector3();
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);

/* ============================================================
   一、程序化贴图
   ============================================================ */
function radialTexture(inner = "rgba(255,255,255,0.95)", mid = "rgba(180,220,255,0.35)", outer = "rgba(120,180,255,0)") {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.3, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 带相框 + 标题的照片贴图；图片异步加载完成后刷新 */
function frameTexture(image, caption) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 640;
  const ctx = c.getContext("2d");
  const drawFrame = (drawn) => {
    ctx.clearRect(0, 0, 512, 640);
    const g = ctx.createLinearGradient(0, 0, 512, 640);
    g.addColorStop(0, "#f6ead0"); g.addColorStop(0.5, "#d9bd8c"); g.addColorStop(1, "#9a7742");
    ctx.fillStyle = g; roundRect(ctx, 6, 6, 500, 628, 16); ctx.fill();
    ctx.strokeStyle = "rgba(70,44,16,0.5)"; ctx.lineWidth = 3; roundRect(ctx, 14, 14, 484, 612, 12); ctx.stroke();
    ctx.fillStyle = "#0b1610"; roundRect(ctx, 30, 30, 452, 500, 6); ctx.fill();
    if (drawn) {
      ctx.save(); roundRect(ctx, 30, 30, 452, 500, 6); ctx.clip();
      drawCover(ctx, drawn, 30, 30, 452, 500); ctx.restore();
    } else {
      ctx.fillStyle = "rgba(255,225,170,0.12)";
      ctx.font = '64px "Apple Color Emoji","Segoe UI Emoji",serif';
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("🎄", 256, 280);
    }
    ctx.fillStyle = "rgba(20,12,4,0.35)"; roundRect(ctx, 30, 546, 452, 62, 5); ctx.fill();
    ctx.fillStyle = "#fff3d4"; ctx.font = '500 27px "Songti SC","SimSun",serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    let text = String(caption || "圣诞回忆");
    if (text.length > 12) text = text.slice(0, 11) + "…";
    ctx.fillText(text, 256, 578);
  };
  drawFrame(null);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (image) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => { drawFrame(img); tex.needsUpdate = true; };
    img.onerror = () => {};
    img.src = image;
  }
  return tex;
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height, br = w / h;
  let sw, sh, sx, sy;
  if (ir > br) { sh = img.height; sw = sh * br; sx = (img.width - sw) / 2; sy = 0; }
  else { sw = img.width; sh = sw / br; sx = 0; sy = (img.height - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}
function demoDataURL(title, sub, c1, c2) {
  const c = document.createElement("canvas"); c.width = 512; c.height = 640;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 512, 640);
  g.addColorStop(0, c1); g.addColorStop(1, c2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 640);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.globalAlpha = Math.random() * 0.7 + 0.2;
    ctx.beginPath(); ctx.arc(Math.random() * 512, Math.random() * 640, Math.random() * 1.8 + 0.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1; ctx.textAlign = "center";
  ctx.fillStyle = "rgba(255,244,218,0.96)"; ctx.font = '300 62px "Songti SC","SimSun",serif'; ctx.fillText(title, 256, 330);
  ctx.fillStyle = "rgba(255,244,218,0.72)"; ctx.font = '300 24px "Songti SC","SimSun",serif'; ctx.fillText(sub, 256, 380);
  return c.toDataURL("image/jpeg", 0.9);
}

/* ============================================================
   二、树的形态：螺旋丝带 + 层叠环
   ============================================================ */
const TREE_H = 9.6;
const TREE_BOTTOM = -4.8;
const TREE_R = 4.5;
// 需要完整入画的包围盒角点：树顶星、地面最外光环（圆环按 8 个方位采样）
const SCENE_TOP = 5.4;                                // 树顶星上沿
const SCENE_BOTTOM = TREE_BOTTOM - 0.6;               // 地面光环下沿
const SCENE_RADIUS = 5.5;                             // 最外圈光环半径
const CAM_TARGET_Y = 0.4;                             // 与 controls.target 一致
const FRAME_SAFE = 0.92;                              // 只用画面 92%，四周留呼吸边

/**
 * 精确取景：把包围盒角点投影到 NDC，逐次放大相机距离，直到全部角点落在安全框内。
 * 透视投影下「宽度/高度估算」会因为近大远小算不准（尤其竖屏），
 * 只有基于真实投影的迭代才能保证旋屏、改宽高比都不裁切。
 * 单调递增且收敛很快（通常 3~5 次），因此不存在震荡。
 */
function fitCameraDistance() {
  const corners = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    corners.push(new THREE.Vector3(Math.cos(a) * SCENE_RADIUS, SCENE_TOP, Math.sin(a) * SCENE_RADIUS));
    corners.push(new THREE.Vector3(Math.cos(a) * SCENE_RADIUS, SCENE_BOTTOM, Math.sin(a) * SCENE_RADIUS));
  }

  // 用一个临时相机复刻 viewport 与视角，只做投影计算
  const probe = new THREE.PerspectiveCamera(55, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 400);
  const target = new THREE.Vector3(0, CAM_TARGET_Y, 0);

  let d = 20;
  for (let iter = 0; iter < 12; iter++) {
    probe.position.set(0, 1.2, d);
    probe.lookAt(target);
    probe.updateMatrixWorld(true);
    probe.updateProjectionMatrix();

    let worst = 0;
    for (const c of corners) {
      const p = c.clone().project(probe);              // → NDC，范围 [-1,1]
      worst = Math.max(worst, Math.abs(p.x), Math.abs(p.y));
    }
    if (worst <= FRAME_SAFE) break;
    d *= worst / FRAME_SAFE;                            // 按超出比例直接放大
    d = Math.min(d, 120);
  }
  return Math.min(34, Math.max(8, d));
}


function coneRadius(t) { return TREE_R * Math.pow(1 - t, 0.86); }
function treePoint(t, angle, jitter = 0) {
  const r = coneRadius(t) + jitter;
  return { x: Math.cos(angle) * r, y: TREE_BOTTOM + t * TREE_H, z: Math.sin(angle) * r };
}
function scatterPoint() {
  const u = Math.random(), v = Math.random();
  const theta = u * Math.PI * 2, phi = Math.acos(2 * v - 1);
  const r = rand(5.5, 12);
  return {
    x: Math.sin(phi) * Math.cos(theta) * r,
    y: Math.cos(phi) * r * 0.7 + rand(-1, 1),
    z: Math.sin(phi) * Math.sin(theta) * r,
  };
}

/** 生成螺旋 + 层叠混合的树形坐标 */
function spiralTreePoint(i, total) {
  const rnd = Math.random();
  const t = Math.pow(Math.random(), 0.72);          // 底部更密
  const baseR = coneRadius(t);
  let angle, r;
  if (rnd < 0.68) {
    // 螺旋丝带：6 条主螺旋
    const strands = 6, turns = 7.5;
    const strand = i % strands;
    angle = t * turns * Math.PI * 2 + strand * (Math.PI * 2 / strands) + rand(-0.14, 0.14);
    r = baseR * (0.9 + 0.22 * Math.random());
  } else if (rnd < 0.9) {
    // 层叠圆环：13 个离散高度，每层一圈
    const layers = 13;
    const layer = Math.floor(t * layers) / (layers - 1);
    const lt = clamp(layer);
    angle = Math.random() * Math.PI * 2;
    r = coneRadius(lt) * (0.94 + 0.1 * Math.random());
    return { x: Math.cos(angle) * r, y: TREE_BOTTOM + lt * TREE_H + rand(-0.08, 0.08), z: Math.sin(angle) * r, t: lt };
  } else {
    // 飘散粒子：填充锥形内部
    angle = Math.random() * Math.PI * 2;
    r = baseR * Math.sqrt(Math.random());
  }
  return { x: Math.cos(angle) * r, y: TREE_BOTTOM + t * TREE_H + rand(-0.06, 0.06), z: Math.sin(angle) * r, t };
}

/* ============================================================
   三、发光粒子系统（GPU 插值，丝滑）
   ============================================================ */
const PARTICLE_COUNT = 28000;

const VERT = `
  attribute vec3 aTree;
  attribute vec3 aScatter;
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uSpread;
  uniform float uTime;
  uniform float uDpr;
  uniform float uFade;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 pos = mix(aTree, aScatter, uSpread);
    // 散开时的漂浮扰动
    float w = uSpread * 0.5;
    pos.x += sin(uTime * 0.7 + aPhase) * w;
    pos.y += cos(uTime * 0.55 + aPhase) * w;
    pos.z += sin(uTime * 0.65 + aPhase * 1.4) * w;
    vColor = aColor;
    // 闪烁 × 整体淡出（OK 文案时粒子隐去）
    vAlpha = (0.55 + 0.45 * sin(uTime * 2.2 + aPhase * 2.0)) * uFade;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aSize * uDpr * (72.0 / max(-mv.z, 0.1)) * (1.0 - 0.25 * uSpread);
    gl_Position = projectionMatrix * mv;
  }
`;
const FRAG = `
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    // 双层辉光：紧致亮核 + 柔和外晕，让粒子像真正的发光星点而非硬白点
    float core = smoothstep(0.17, 0.0, d);              // 中心亮点
    float halo = pow(smoothstep(0.5, 0.0, d), 1.35);    // 外围柔光
    float glow = core * 0.85 + halo * 0.6;
    // 亮核处微微提亮并偏白，边缘保留本色，层次更通透
    vec3 lit = mix(vColor, vec3(1.0), core * 0.35);
    gl_FragColor = vec4(lit, glow * clamp(vAlpha, 0.0, 1.0));
  }
`;

function treeColor(t) {
  // 圣诞配色：深松绿 → 翠绿 → 亮金绿 → 鎏金（顶部更暖）
  const deep = new THREE.Color(0x0f4a2e);
  const green = new THREE.Color(0x2e9e5b);
  const bright = new THREE.Color(0x7ed47a);
  const gold = new THREE.Color(0xffd27a);
  const c = new THREE.Color();
  if (t < 0.45) c.copy(deep).lerp(green, smoothstep(0, 0.45, t));
  else if (t < 0.8) c.copy(green).lerp(bright, smoothstep(0.45, 0.8, t));
  else c.copy(bright).lerp(gold, smoothstep(0.8, 1, t));
  // 一定比例的红 / 金 / 雪白饰球粒子，像挂满装饰的圣诞树
  const roll = Math.random();
  if (roll < 0.05) c.set(0xd42a3c);        // 圣诞红
  else if (roll < 0.10) c.set(0xffd27a);   // 鎏金
  else if (roll < 0.13) c.set(0xfff4d6);   // 雪白
  c.offsetHSL(rand(-0.012, 0.012), rand(-0.035, 0.035), rand(-0.05, 0.07));
  return c;
}

function buildTreeParticles() {
  const geo = new THREE.BufferGeometry();
  const tree = new Float32Array(PARTICLE_COUNT * 3);
  const scatter = new Float32Array(PARTICLE_COUNT * 3);
  const colors = new Float32Array(PARTICLE_COUNT * 3);
  const sizes = new Float32Array(PARTICLE_COUNT);
  const phases = new Float32Array(PARTICLE_COUNT);

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const tp = spiralTreePoint(i, PARTICLE_COUNT);
    const sc = scatterPoint();
    tree[i * 3] = tp.x; tree[i * 3 + 1] = tp.y; tree[i * 3 + 2] = tp.z;
    scatter[i * 3] = sc.x; scatter[i * 3 + 1] = sc.y; scatter[i * 3 + 2] = sc.z;
    const c = treeColor(tp.t ?? clamp((tp.y - TREE_BOTTOM) / TREE_H));
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    // 大小分层：多数细密星点 + 少量较大亮点，制造闪烁层次
    sizes[i] = Math.random() < 0.08 ? rand(2.2, 3.4) : rand(0.7, 1.7);
    phases[i] = rand(0, Math.PI * 2);
  }

  geo.setAttribute("position", new THREE.BufferAttribute(tree, 3)); // 占位，实际用 aTree
  geo.setAttribute("aTree", new THREE.BufferAttribute(tree, 3));
  geo.setAttribute("aScatter", new THREE.BufferAttribute(scatter, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));

  treeUniforms = {
    uSpread: { value: 0 },
    uTime: { value: 0 },
    uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) },
    uFade: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: treeUniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  treePoints = new THREE.Points(geo, mat);
  treePoints.frustumCulled = false;
  treeRoot.add(treePoints);
}

/** 底部同心光环 */
function buildGroundRings() {
  ringGroup = new THREE.Group();
  const radii = [2.6, 3.4, 4.3, 5.4];
  const glowTex = radialTexture("rgba(255,250,235,0.95)", "rgba(255,220,150,0.35)", "rgba(255,190,110,0)");
  radii.forEach((radius, ri) => {
    const count = 900 + ri * 250;
    const pos = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rand(-0.01, 0.01);
      const r = radius + rand(-0.12, 0.12);
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = TREE_BOTTOM - 0.15 + rand(-0.05, 0.05);
      pos[i * 3 + 2] = Math.sin(a) * r;
      sizes[i] = rand(0.7, 1.5);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
    const ringColors = [0xffd27a, 0x7ed47a, 0xffd27a, 0xd42a3c];
    const mat = new THREE.PointsMaterial({
      color: ringColors[ri % ringColors.length],
      size: 0.16, map: glowTex, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    });
    const ring = new THREE.Points(geo, mat);
    ring.userData.speed = (ri % 2 === 0 ? 1 : -1) * (0.03 + ri * 0.012);
    ringGroup.add(ring);
  });
  treeRoot.add(ringGroup);
}

/** 树顶金色五角星（圣诞树顶星） */
function buildTopStar() {
  topStarGroup = new THREE.Group();
  const pts = [];
  const OUTER = 1.0, INNER = 0.45;
  const vx = [], vy = [];
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? OUTER : INNER;
    vx.push(Math.cos(a) * rad); vy.push(Math.sin(a) * rad);
  }
  const edges = [];
  for (let i = 0; i < 10; i++) edges.push(Math.hypot(vx[(i + 1) % 10] - vx[i], vy[(i + 1) % 10] - vy[i]));
  const total = edges.reduce((a, b) => a + b, 0);
  for (let i = 0; i < 1400; i++) {
    let d = Math.random() * total, k = 0;
    while (k < 9 && d > edges[k]) { d -= edges[k]; k++; }
    const f = d / edges[k], j = (k + 1) % 10;
    const x = lerp(vx[k], vx[j], f), y = lerp(vy[k], vy[j], f);
    pts.push(x * 0.55 + rand(-0.02, 0.02), y * 0.55 + rand(-0.02, 0.02), rand(-0.06, 0.06));
  }
  const pos = new Float32Array(pts);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xffd86b, size: 0.13, map: radialTexture("rgba(255,255,240,1)", "rgba(255,210,110,0.4)", "rgba(255,170,60,0)"),
    transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  topStarGroup.add(new THREE.Points(geo, mat));
  topStarGroup.position.set(0, TREE_BOTTOM + TREE_H + 0.55, 0);

  topStarLight = new THREE.PointLight(0xffc85a, 3.5, 22, 1.8);
  topStarGroup.add(topStarLight);

  topStarGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: radialTexture("rgba(255,240,200,0.95)", "rgba(255,190,90,0.4)", "rgba(255,150,40,0)"),
    color: 0xffd98a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.85,
  }));
  topStarGlow.scale.set(3.6, 3.6, 1);
  topStarGroup.add(topStarGlow);

  // 第二层更大更淡的外晕，营造柔和光雾
  const topStarAura = new THREE.Sprite(new THREE.SpriteMaterial({
    map: radialTexture("rgba(255,220,170,0.5)", "rgba(255,180,90,0.18)", "rgba(255,150,60,0)"),
    color: 0xffe4b0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.5,
  }));
  topStarAura.scale.set(6.2, 6.2, 1);
  topStarGroup.add(topStarAura);

  treeRoot.add(topStarGroup);
}

function buildStars() {
  const N = 1600;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const warm = new THREE.Color(0xffe9c4), cool = new THREE.Color(0xdfe9ff), white = new THREE.Color(0xffffff);
  for (let i = 0; i < N; i++) {
    const r = rand(35, 100), th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
    pos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
    pos[i * 3 + 1] = Math.cos(ph) * r;
    pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r;
    // 冷暖色层次：多数冷白，少量暖金与淡蓝
    const roll = Math.random();
    const base = roll < 0.12 ? warm : roll < 0.3 ? cool : white;
    const w = rand(0.35, 1);
    col[i * 3] = base.r * w; col[i * 3 + 1] = base.g * w; col[i * 3 + 2] = base.b * w;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({
    size: 0.62, vertexColors: true, transparent: true, opacity: 0.78,
    sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending,
    map: radialTexture("rgba(255,255,255,1)", "rgba(255,255,255,0.25)", "rgba(255,255,255,0)"),
  })));
}

/* ---- 飘雪：圣诞夜的雪 ---- */
let snowPoints, snowSpeeds;
function snowflakeTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  ctx.translate(32, 32);
  ctx.strokeStyle = "rgba(255,255,255,0.95)";
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(0, -22);
    ctx.moveTo(0, -10); ctx.lineTo(-5, -15);
    ctx.moveTo(0, -10); ctx.lineTo(5, -15);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function buildSnow() {
  const N = 1400;
  const pos = new Float32Array(N * 3);
  snowSpeeds = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = rand(-16, 16);
    pos[i * 3 + 1] = rand(-6, 14);
    pos[i * 3 + 2] = rand(-12, 8);
    snowSpeeds[i] = rand(0.35, 1.1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  snowPoints = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xffffff, size: 0.26, map: snowflakeTexture(), transparent: true, opacity: 0.85,
    sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  snowPoints.frustumCulled = false;
  scene.add(snowPoints);
}

/* ---- 圣诞礼物盒：树脚一圈包好的礼物 ---- */
function giftMat(color, emissive, emissiveIntensity = 0.3) {
  const m = new THREE.MeshStandardMaterial({
    color, emissive, emissiveIntensity,
    roughness: 0.62, metalness: 0.08,
    transparent: true, opacity: 1,
  });
  giftMaterials.push(m);
  return m;
}

function makeGiftBox(w, h, d, bodyColor, emissiveColor, ribbonColor) {
  const g = new THREE.Group();
  const bodyMat = giftMat(bodyColor, emissiveColor, 0.3);
  g.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bodyMat));
  // 盒盖：略宽一圈，像真的礼物盒
  const lid = new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, h * 0.2, d * 1.06), bodyMat);
  lid.position.y = h * 0.5 - h * 0.1;
  g.add(lid);
  // 缎带十字：两条薄片绕盒子
  const ribbonMat = giftMat(ribbonColor, ribbonColor, 0.55);
  g.add(new THREE.Mesh(new THREE.BoxGeometry(w * 1.02, h * 1.01, Math.min(w, d) * 0.16), ribbonMat));
  g.add(new THREE.Mesh(new THREE.BoxGeometry(Math.min(w, d) * 0.16, h * 1.01, d * 1.02), ribbonMat));
  // 蝴蝶结：两片小椭圆 + 中心结
  const bowMat = giftMat(ribbonColor, ribbonColor, 0.65);
  const loopGeo = new THREE.SphereGeometry(h * 0.13, 8, 6);
  const loopL = new THREE.Mesh(loopGeo, bowMat);
  loopL.scale.set(1.45, 0.5, 0.9); loopL.position.set(-h * 0.19, h * 0.5 + h * 0.14, 0); loopL.rotation.z = 0.35;
  const loopR = loopL.clone(); loopR.position.x = h * 0.19; loopR.rotation.z = -0.35;
  const knot = new THREE.Mesh(new THREE.SphereGeometry(h * 0.075, 8, 6), bowMat);
  knot.position.set(0, h * 0.5 + h * 0.13, 0);
  g.add(loopL, loopR, knot);
  return g;
}

function buildGifts() {
  giftGroup = new THREE.Group();
  const groundY = TREE_BOTTOM - 0.15;
  const layout = [
    { a: 0.40, r: 4.55, w: 1.05, h: 0.82, d: 1.05, rot: 0.30, body: 0x9b2434, glow: 0x5a1018, ribbon: 0xe8b84e },
    { a: 1.95, r: 4.95, w: 1.20, h: 0.95, d: 1.00, rot: -0.45, body: 0x1e5f3e, glow: 0x0c2a1a, ribbon: 0xe8b84e },
    { a: 3.25, r: 4.30, w: 0.86, h: 0.70, d: 0.86, rot: 0.20, body: 0xa8402a, glow: 0x52200f, ribbon: 0xf0cf7d },
    { a: 4.55, r: 4.80, w: 1.08, h: 0.88, d: 1.08, rot: 0.70, body: 0x2a6a48, glow: 0x0e3222, ribbon: 0xe8b84e },
    { a: 5.65, r: 4.45, w: 0.78, h: 0.62, d: 0.78, rot: -0.30, body: 0x8c1f2d, glow: 0x4d0f17, ribbon: 0xf0cf7d },
  ];
  for (const it of layout) {
    const box = makeGiftBox(it.w, it.h, it.d, it.body, it.glow, it.ribbon);
    box.position.set(Math.cos(it.a) * it.r, groundY + it.h / 2, Math.sin(it.a) * it.r);
    box.rotation.y = it.rot;
    giftGroup.add(box);
  }
  // 场景原来只有树顶星一盏点光，树脚太远；补一盏柔和环境光（只影响 MeshStandard 的礼物盒）
  scene.add(new THREE.AmbientLight(0xffe9c8, 0.55));
  treeRoot.add(giftGroup);
}

/* ============================================================
   四、照片（相框 + 光晕 + 各自出场动效）
   ============================================================ */
const ENTRANCES = [
  (p) => ({ s: 0.25 + 0.75 * smoothstep(0, 1, p) + Math.sin(p * Math.PI) * 0.28, ry: 0, rz: 0, y: 0, o: smoothstep(0, 0.25, p) }),
  (p) => ({ s: smoothstep(0, 1, p), ry: (1 - p) * Math.PI, rz: 0, y: 0, o: smoothstep(0, 0.4, p) }),
  (p) => ({ s: smoothstep(0, 1, p), ry: 0, rz: (1 - p) * Math.PI * 2, y: (1 - p) * 5, o: smoothstep(0, 0.5, p) }),
  (p) => ({ s: 1, ry: p < 0.5 ? (0.5 - p) * Math.PI * 2 : 0, rz: 0, y: 0, o: smoothstep(0, 0.2, p) }),
  (p) => {
    const c = 1.70158, c3 = c + 1;
    const e = 1 + c3 * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2);
    return { s: clamp(e, 0, 1.45), ry: 0, rz: 0, y: (1 - p) * -2, o: smoothstep(0, 0.3, p) };
  },
  (p) => ({ s: smoothstep(0, 1, p) * (1 + Math.sin(p * Math.PI * 3) * 0.06), ry: 0, rz: (1 - p) * 0.5, y: (1 - p) * -3.5, o: smoothstep(0, 0.45, p) }),
];

function createPhotoObject(rec) {
  const glowTex = radialTexture("rgba(255,240,220,0.9)", "rgba(255,200,150,0.35)", "rgba(255,170,110,0)");
  const tex = frameTexture(rec.src, rec.caption);
  const group = new THREE.Group();
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.82, 1.02),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, toneMapped: false })
  );
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 2.1),
    new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  halo.position.z = -0.05;
  group.add(halo, plane);
  treeRoot.add(group);

  // 随机挂在树上（不同高度、不同角度）
  const t = rand(0.14, 0.88);
  const tree = treePoint(t, rand(0, Math.PI * 2), rand(0.15, 0.55));
  const sc = scatterPoint();
  const obj = {
    id: rec.id, group, plane, halo, tex,
    tx: tree.x, ty: tree.y, tz: tree.z,
    sx: sc.x, sy: sc.y, sz: sc.z,
    baseRotY: rand(-0.3, 0.3), phase: rand(0, 6.28),
    style: rec.id % ENTRANCES.length,
    enterStart: clock ? clock.getElapsedTime() : 0,
    enterDur: rand(0.85, 1.35),
    highlight: 0, highlightTarget: 0,
  };
  rec._obj = obj;
  photoObjects.push(obj);
  return obj;
}

export function addPhoto(src, caption) {
  const rec = { id: nextPhotoId(), src, caption: caption || "圣诞回忆" };
  photos.push(rec);
  if (booted) createPhotoObject(rec);
  bus.emit("photo:added", rec);
  return rec;
}
export function removePhoto(id) {
  const i = photos.findIndex(p => p.id === id);
  if (i >= 0) photos.splice(i, 1);
  const oi = photoObjects.findIndex(o => o.id === id);
  if (oi >= 0) {
    const o = photoObjects[oi];
    treeRoot.remove(o.group);
    o.plane.geometry.dispose(); o.plane.material.dispose();
    o.halo.geometry.dispose(); o.halo.material.map?.dispose(); o.halo.material.dispose();
    o.tex.dispose();
    photoObjects.splice(oi, 1);
  }
  bus.emit("photo:removed", id);
}
export function getScreenPhotos() {
  if (!booted) return [];
  treeRoot.updateMatrixWorld(true);
  const W = window.innerWidth, H = window.innerHeight;
  return photoObjects.map(o => {
    _v.copy(o.group.position); treeRoot.localToWorld(_v);
    const ndc = _v.clone().project(camera);
    return {
      id: o.id,
      x: (ndc.x * 0.5 + 0.5) * W, y: (-ndc.y * 0.5 + 0.5) * H,
      nx: ndc.x * 0.5 + 0.5, ny: -ndc.y * 0.5 + 0.5,
      visible: ndc.z < 1,
    };
  }).filter(p => p.visible);
}

/** 屏幕坐标 (nx, ny)（0..1 归一化）最近的一张照片 */
function pickPinchPhoto(nx = 0.5, ny = 0.5) {
  if (!photoObjects.length) return null;
  treeRoot.updateMatrixWorld(true);
  const W = window.innerWidth, H = window.innerHeight;
  const px = nx * W, py = ny * H;
  let best = null, bestD = Infinity;
  for (const o of photoObjects) {
    _v.copy(o.group.position);
    treeRoot.localToWorld(_v);
    _v.project(camera);
    if (_v.z >= 1) continue;
    const sx = (_v.x * 0.5 + 0.5) * W;
    const sy = (-_v.y * 0.5 + 0.5) * H;
    const d = Math.hypot(sx - px, sy - py);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}

/** 点击屏幕 (clientX, clientY) 命中的照片 id（射线检测照片平面）；没点中返回 null */
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
export function pickPhotoAtClient(clientX, clientY) {
  if (!booted || !photoObjects.length) return null;
  _ndc.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
  scene.updateMatrixWorld(true);
  _raycaster.setFromCamera(_ndc, camera);
  const hits = _raycaster.intersectObjects(photoObjects.map(o => o.plane), false);
  if (!hits.length) return null;
  const hit = photoObjects.find(o => o.plane === hits[0].object);
  return hit ? hit.id : null;
}
export function toggleClickZoom(id) { clickZoomId = clickZoomId === id ? null : id; }
export function clearClickZoom() { clickZoomId = null; }
export function getClickZoomId() { return clickZoomId; }

export function highlightPhoto(id, on) {
  const o = photoObjects.find(x => x.id === id);
  if (o) o.highlightTarget = on ? 1 : 0;
}
export function pulsePhoto(id) {
  const o = photoObjects.find(x => x.id === id);
  if (o) o.highlightTarget = 1;
}

/* ============================================================
   五、主循环
   ============================================================ */
let spreadCur = 0;
let scaleCur = 1;
let spinCur = 0;   // 手掌旋转驱动的角速度
let fadeCur = 1;   // 整体淡出：1=完整显示，≈0=隐去（OK文案时）

function updatePhotos(time, fade = 1) {
  for (const o of photoObjects) {
    let s = 1, ry = 0, rz = 0, oy = 0, opa = 1;
    if (o.enterStart >= 0) {
      const p = clamp((time - o.enterStart) / o.enterDur);
      const st = ENTRANCES[o.style](p);
      s = st.s; ry = st.ry; rz = st.rz; oy = st.y; opa = st.o;
      if (p >= 1) o.enterStart = -1;
    }
    o.highlight += (o.highlightTarget - o.highlight) * 0.12;
    const k = clamp(spreadCur, 0, 1);
    const bob = Math.sin(time * 0.9 + o.phase) * 0.12;
    o.group.position.set(
      lerp(o.tx, o.sx, k),
      lerp(o.ty, o.sy, k) + oy + bob,
      lerp(o.tz, o.sz, k)
    );
    let sc = s * (1 + 0.35 * o.highlight);
    let rotY = o.baseRotY + ry, rotZ = rz;

    // 捏合 / 点击放大：选中的照片飞到镜头前，其余照片变暗
    const zoomId = clickZoomId !== null ? clickZoomId : pinchZoomId;
    const zoomAmt = Math.max(clickZoomT, pinchZoomT);
    const zt = zoomId === o.id ? zoomAmt : 0;
    if (zt > 0.001) {
      camera.getWorldDirection(_zoomDir);
      _zoomTarget.copy(camera.position).addScaledVector(_zoomDir, ZOOM_DIST);
      treeRoot.worldToLocal(_zoomTarget);
      const visH = 2 * ZOOM_DIST * Math.tan((camera.fov * Math.PI / 180) / 2);
      const visW = visH * camera.aspect;
      const zoomScale = Math.min(0.62 * visH, 0.8 * visW) / 1.02 / Math.max(treeRoot.scale.x, 1e-3);
      o.group.position.set(
        lerp(o.group.position.x, _zoomTarget.x, zt),
        lerp(o.group.position.y, _zoomTarget.y, zt),
        lerp(o.group.position.z, _zoomTarget.z, zt)
      );
      sc = lerp(sc, zoomScale, zt);
      rotY *= 1 - zt; rotZ *= 1 - zt;
    }
    o.group.scale.setScalar(sc);
    o.group.lookAt(camera.position);
    o.group.rotateY(rotY);
    o.group.rotateZ(rotZ);
    const dim = (zoomId !== null && zoomId !== o.id) ? 1 - 0.72 * zoomAmt : 1;
    o.plane.material.opacity = opa * fade * dim;
    o.halo.material.opacity = ((0.28 + 0.14 * Math.sin(time * 1.8 + o.phase)) * opa + o.highlight * 0.45) * fade * dim;
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const time = clock.getElapsedTime();

  // 手势 → 形态
  let target = smoothstep(0.16, 0.82, gesture.openness);
  if (!gesture.handPresent) target = 0;
  if (gesture.pinch) target = Math.max(target, 0.9);   // 捏合：保持散开
  if (gesture.ok) target = 1;                          // OK：粒子彻底四散
  spreadCur += (target - spreadCur) * (1 - Math.exp(-dt * 4.2));

  // 捏合：把离捏合点最近的一张照片放大到镜头前（松手回位）
  const pinching = gesture.pinch && !gesture.ok && gesture.handPresent;
  if (pinching) clickZoomId = null;
  if (pinching && pinchZoomId === null) {
    const picked = pickPinchPhoto(gesture.pinchX, gesture.pinchY);
    if (picked) pinchZoomId = picked.id;
  }
  pinchZoomT += ((pinching && pinchZoomId !== null ? 1 : 0) - pinchZoomT) * (1 - Math.exp(-dt * 6));
  if (!pinching && pinchZoomT < 0.02) pinchZoomId = null;
  // 点击放大（切换式）：点照片 → 镜头前放大；再点一次 / Esc / 点空白收回
  clickZoomT += ((clickZoomId !== null ? 1 : 0) - clickZoomT) * (1 - Math.exp(-dt * 6));
  if (clickZoomId === null && clickZoomT < 0.02) clickZoomT = 0;

  // 整体淡出：OK 文案展示期间粒子几乎隐去，让文案成为绝对主角
  let fadeTarget = 1;
  if (gesture.wishActive) fadeTarget = 0.06;          // 文案：粒子隐去
  fadeCur += (fadeTarget - fadeCur) * (1 - Math.exp(-dt * (gesture.wishActive ? 4.5 : 3.2)));

  const sTarget = gesture.handPresent ? clamp(gesture.scale, 0.55, 1.75) : 1;
  scaleCur += (sTarget - scaleCur) * (1 - Math.exp(-dt * 4));
  treeRoot.scale.setScalar(scaleCur);

  // 旋转：基础缓慢旋转 + 手掌顺逆时针控制；OK 四散时轻微加速，营造绽放感
  spinCur += (gesture.spin - spinCur) * (1 - Math.exp(-dt * 6));
  const spinBoost = gesture.ok ? 0.5 : 0;
  treeRoot.rotation.y += dt * (0.06 + spreadCur * 0.12 + spinCur + spinBoost);
  treeRoot.position.y = Math.sin(time * 0.7) * 0.1;

  // 更新 shader uniform（位置插值全在 GPU）
  treeUniforms.uSpread.value = spreadCur;
  treeUniforms.uTime.value = time;
  treeUniforms.uFade.value = fadeCur * (1 - 0.55 * Math.max(pinchZoomT, clickZoomT));

  // 光环随散开淡入并反向缓慢旋转（跟随整体淡出）
  ringGroup.children.forEach(r => {
    r.rotation.y += dt * r.userData.speed * (1 + spreadCur);
    r.material.opacity = (0.35 + spreadCur * 0.4) * fadeCur;
  });

  // 飘雪：缓缓落下，落到底部后回到顶部
  if (snowPoints) {
    const sp = snowPoints.geometry.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      let y = sp.getY(i) - snowSpeeds[i] * dt;
      if (y < -6) { y = 14; sp.setX(i, rand(-16, 16)); sp.setZ(i, rand(-12, 8)); }
      sp.setY(i, y);
    }
    sp.needsUpdate = true;
    snowPoints.rotation.y = Math.sin(time * 0.1) * 0.05;
  }

  // 树顶星呼吸（跟随整体淡出）
  const pulse = 0.85 + 0.15 * Math.sin(time * 2.1);
  topStarLight.intensity = (2.8 + pulse * 1.2) * fadeCur;
  topStarGlow.material.opacity = (0.6 + pulse * 0.3) * fadeCur;
  topStarGlow.scale.setScalar(3.0 + pulse * 0.5);
  topStarGroup.rotation.z = Math.sin(time * 0.5) * 0.06;

  // 礼物盒：跟随整体淡出（OK 文案时一起隐去）
  if (giftGroup) {
    for (const m of giftMaterials) m.opacity = fadeCur;
    giftGroup.visible = fadeCur > 0.02;
  }

  updatePhotos(time, fadeCur);
  controls.update();
  composer.render();
}

/* ============================================================
   六、启动
   ============================================================ */
/** 屏幕越大，同样的 bloom 强度越糊成一片 —— 桌面单独压一档，手机保持原样 */
function applyBloomProfile() {
  if (!bloomPass) return;
  let strength, radius, threshold;
  if (window.innerWidth >= 1024) {
    strength = 0.22; radius = 0.35; threshold = 0.62;
  } else {
    strength = 0.7; radius = 0.6; threshold = 0.35;
  }
  bloomPass.strength = strength * bloomLevel;
  bloomPass.radius = radius;
  bloomPass.threshold = threshold;
}

/** 辉光强度用户倍率：0–2（1 = 屏宽默认观感）。app.js 的「辉光」面板调用它 */
export function setBloomLevel(v) {
  const n = Number(v);
  bloomLevel = clamp(Number.isFinite(n) ? n : 1, 0, 2);
  applyBloomProfile();
  return bloomLevel;
}
export function getBloomLevel() {
  return bloomLevel;
}

export function bootScene() {
  if (booted) return;
  booted = true;

  const canvas = document.getElementById("scene-canvas");
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02100a);
  scene.fog = new THREE.FogExp2(0x02100a, 0.006);

  camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 400);
  camera.position.set(0, 1.2, fitCameraDistance());

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 8;
  controls.maxDistance = 34;
  controls.maxPolarAngle = Math.PI * 0.88;
  controls.target.set(0, 0.4, 0);

  // —— Bloom 辉光后期：RenderPass → UnrealBloomPass → OutputPass（补 ACES + sRGB）——
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.7, 0.6, 0.35);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  applyBloomProfile();

  clock = new THREE.Clock();

  treeRoot = new THREE.Group();
  scene.add(treeRoot);

  buildStars();
  buildTreeParticles();
  buildGroundRings();
  buildTopStar();
  buildSnow();
  buildGifts();

  // 照片由 app.js 在启动时从 /api/photos 自动加载，这里不再塞默认示例图。
  // 若调用方已提前 addPhoto（如 localStorage 恢复），则正常创建其 3D 对象。
  photos.forEach(createPhotoObject);

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.position.setLength(fitCameraDistance());
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    if (composer) {
      composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      composer.setSize(window.innerWidth, window.innerHeight);
    }
    applyBloomProfile();
    if (treeUniforms) treeUniforms.uDpr.value = Math.min(window.devicePixelRatio || 1, 2);
  });

  animate();
  bus.emit("scene:ready");
  console.log("✅ 螺旋发光粒子场景就绪");
}
