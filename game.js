'use strict';
/* Rolling Sky — TRUE 3D music level (Three.js)
 * Music: 4:04, ~130 BPM, beat = 60/130 = 0.461538s.
 * Chart is generated deterministically on the beat grid; difficulty follows
 * the measured RMS sections of the track. Sync uses audio.currentTime.
 *
 * Rolling Sky-authentic design:
 * - Track is 5 tiles wide; the ball moves FREELY left/right (hold to slide,
 *   smooth acceleration, clamped to the track) — NOT fixed lanes.
 * - Floor is square tiles (gaps, sliding tiles, per-section colours).
 * - Classic traps: swinging hammers, rotating bars, sliding blocks,
 *   laser gates, falling tiles / gaps.
 * - Glowing jump pads launch the ball (auto-jump on pad) + manual jump.
 * - One-hit fail, like real Rolling Sky. Minimal HUD: score / % / gems.
 */
var BPM = 130;
var BEAT = 60 / BPM;              // 0.461538s per beat
var SONG_LEN = 244.1;             // seconds
var TILE = 1;                     // tile size (world units)
var TRACK_COLS = 5;               // Rolling Sky track is 5 tiles wide
var COLS = [-2, -1, 0, 1, 2];     // tile-centre x positions
var HALF_W = 2.15;                // ball x clamp (track edge minus ball radius)

var SECTIONS = [
  { name: 'Intro',       start: 0,   end: 12,  speed: 9,    color: 0x2c4a8f, obstacleP: 0.12, gemP: 0.50 },
  { name: 'Build',       start: 12,  end: 20,  speed: 11,   color: 0x1f7a8c, obstacleP: 0.40, gemP: 0.60 },
  { name: 'Main A',      start: 20,  end: 90,  speed: 13.5, color: 0x5a3fae, obstacleP: 0.68, gemP: 0.75 },
  { name: 'Breakdown',   start: 90,  end: 120, speed: 10.5, color: 0x2f8f5b, obstacleP: 0.35, gemP: 0.70 },
  { name: 'Main B',      start: 120, end: 190, speed: 15,   color: 0xa83a6e, obstacleP: 0.70, gemP: 0.75 },
  { name: 'Breakdown 2', start: 190, end: 230, speed: 10.5, color: 0x1f8fa8, obstacleP: 0.35, gemP: 0.70 },
  { name: 'Outro',       start: 230, end: 244.1,speed: 9.5,  color: 0xb08a2e, obstacleP: 0.20, gemP: 0.50 }
];
var CHECKPOINTS = [0, 12, 20, 90, 120, 190, 230];

function sectionAt(t) {
  for (var i = 0; i < SECTIONS.length; i++) {
    if (t >= SECTIONS[i].start && t < SECTIONS[i].end) return SECTIONS[i];
  }
  return SECTIONS[SECTIONS.length - 1];
}
function sectionIndexAt(t) {
  for (var i = 0; i < SECTIONS.length; i++) {
    if (t >= SECTIONS[i].start && t < SECTIONS[i].end) return i;
  }
  return SECTIONS.length - 1;
}

/* Distance travelled along the track at song time t (piecewise speeds). */
var CUM_DIST = [0];
for (var si = 1; si < SECTIONS.length; si++) {
  CUM_DIST.push(CUM_DIST[si - 1] + (SECTIONS[si - 1].end - SECTIONS[si - 1].start) * SECTIONS[si - 1].speed);
}
function distAt(t) {
  if (t <= 0) return 0;
  var i = sectionIndexAt(Math.min(t, SONG_LEN));
  return CUM_DIST[i] + (Math.min(t, SONG_LEN) - SECTIONS[i].start) * SECTIONS[i].speed;
}
function timeOfDist(d) {
  for (var i = 0; i < SECTIONS.length; i++) {
    var dEnd = CUM_DIST[i] + (SECTIONS[i].end - SECTIONS[i].start) * SECTIONS[i].speed;
    if (d < dEnd) return SECTIONS[i].start + (d - CUM_DIST[i]) / SECTIONS[i].speed;
  }
  return SONG_LEN;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- Chart: deterministic, on the beat grid, 5 columns wide ---- */
function buildChart() {
  var rng = mulberry32(20261130);
  var obstacles = [], gaps = [], pads = [], gems = [];
  var totalBeats = Math.floor(SONG_LEN / BEAT);
  for (var k = 0; k <= totalBeats; k++) {
    var t = k * BEAT;
    if (t < 3.5) continue; // let the player settle in
    var sec = sectionAt(t);
    var isMain = sec.name === 'Main A' || sec.name === 'Main B';
    if (rng() < sec.gemP) {
      gems.push({ t: t, x: COLS[Math.floor(rng() * 5)], got: false });
    }
    if (rng() < sec.obstacleP) {
      var roll = rng(), type;
      if (roll < 0.28) type = 'hammer';
      else if (roll < 0.50) type = 'bar';
      else if (roll < 0.72) type = 'block';
      else if (roll < 0.87) type = 'laser';
      else type = 'gap';
      if (type === 'gap') {
        var full = rng() < 0.6;
        var cols, startCol;
        if (full) { cols = [0, 1, 2, 3, 4]; }
        else { startCol = Math.floor(rng() * 3); cols = [startCol, startCol + 1, startCol + 2]; }
        var d0 = distAt(t);
        gaps.push({ t: t, d0: d0, d1: d0 + 2.4, cols: cols });
        obstacles.push({ t: t, type: 'gap', x: 0, cols: cols, hit: false });
        if (rng() < 0.7) { // jump pad one beat before the gap, over its centre
          pads.push({ t: Math.max(0, t - BEAT), x: full ? 0 : (-2 + cols[1]), used: false });
        }
      } else if (type === 'laser') {
        obstacles.push({ t: t, type: 'laser', x: 0, gapCol: Math.floor(rng() * 5), hit: false });
      } else {
        var ox = COLS[Math.floor(rng() * 5)];
        obstacles.push({ t: t, type: type, x: ox, phase: rng() * 6.28, hit: false });
        if (isMain && rng() < 0.12) { // second trap on the same beat, far column
          var others = COLS.filter(function (c) { return Math.abs(c - ox) >= 2; });
          var ox2 = others[Math.floor(rng() * others.length)];
          obstacles.push({ t: t, type: rng() < 0.5 ? 'block' : 'bar', x: ox2, phase: rng() * 6.28, hit: false });
        }
      }
    }
    if (isMain && k % 14 === 0) {
      pads.push({ t: t, x: COLS[Math.floor(rng() * 5)], used: false });
    }
  }
  return { obstacles: obstacles, gaps: gaps, pads: pads, gems: gems };
}

var CHART = buildChart();
var COUNTS = {
  obstacles: CHART.obstacles.length,
  gaps: CHART.gaps.length,
  pads: CHART.pads.length,
  gems: CHART.gems.length,
  hammers: CHART.obstacles.filter(function (o) { return o.type === 'hammer'; }).length,
  bars: CHART.obstacles.filter(function (o) { return o.type === 'bar'; }).length,
  blocks: CHART.obstacles.filter(function (o) { return o.type === 'block'; }).length,
  lasers: CHART.obstacles.filter(function (o) { return o.type === 'laser'; }).length
};

function tileExists(d, col) {
  for (var i = 0; i < CHART.gaps.length; i++) {
    var g = CHART.gaps[i];
    if (d >= g.d0 && d < g.d1 && g.cols.indexOf(col) !== -1) return false;
  }
  return true;
}

if (typeof window !== 'undefined') {
  window.__RS = {
    BEAT: BEAT, SONG_LEN: SONG_LEN, SECTIONS: SECTIONS, CHECKPOINTS: CHECKPOINTS,
    chart: CHART, counts: COUNTS, distAt: distAt, timeOfDist: timeOfDist,
    sectionAt: sectionAt, tileExists: tileExists
  };
}

/* ============================ Browser / Three.js ============================ */
function initGame() {
  if (typeof THREE === 'undefined') {
    var st = document.getElementById('audio-status');
    if (st) st.textContent = 'Three.js 加载失败，请检查网络后刷新页面再试。';
    return;
  }
  var $ = function (id) { return document.getElementById(id); };
  var audio = $('music');
  var els = {
    score: $('score'), gems: $('gems'), progressLabel: $('progress-label'),
    bar: $('progress-bar'), toast: $('section-toast'), notice: $('notice'),
    start: $('start-screen'), pause: $('pause-screen'), end: $('end-screen'),
    endTitle: $('end-title'), stats: $('result-stats'),
    audioStatus: $('audio-status'), btnCheckpoint: $('btn-checkpoint')
  };

  /* ---------- Renderer / scene / camera ---------- */
  var wrap = $('game-wrap');
  var renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(wrap.clientWidth, wrap.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  wrap.insertBefore(renderer.domElement, wrap.firstChild);

  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070a24);
  scene.fog = new THREE.FogExp2(0x070a24, 0.014);

  var camera = new THREE.PerspectiveCamera(62, wrap.clientWidth / wrap.clientHeight, 0.1, 500);
  camera.position.set(0, 5.1, 7.2);

  var hemi = new THREE.HemisphereLight(0x8fb8ff, 0x1a1040, 0.75);
  scene.add(hemi);
  var sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -12; sun.shadow.camera.right = 12;
  sun.shadow.camera.top = 14; sun.shadow.camera.bottom = -14;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 45;
  scene.add(sun); scene.add(sun.target);

  // Galaxy: star points + nebula sprites
  (function addSky() {
    var n = 1200, pos = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, e = Math.random() * Math.PI * 0.55 + 0.05;
      var r = 130 + Math.random() * 160;
      pos[i * 3] = Math.cos(a) * Math.cos(e) * r;
      pos[i * 3 + 1] = Math.sin(e) * r * 0.6 + 4;
      pos[i * 3 + 2] = -Math.abs(Math.sin(a)) * r * 0.9 - 20;
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    var stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xcfe8ff, size: 1.6, fog: false, transparent: true, opacity: 0.9 }));
    scene.add(stars);
    try {
      var cv = document.createElement('canvas'); cv.width = cv.height = 128;
      var c2 = cv.getContext('2d');
      var grad = c2.createRadialGradient(64, 64, 4, 64, 64, 64);
      grad.addColorStop(0, 'rgba(150,110,255,0.55)');
      grad.addColorStop(0.5, 'rgba(80,120,255,0.18)');
      grad.addColorStop(1, 'rgba(80,120,255,0)');
      c2.fillStyle = grad; c2.fillRect(0, 0, 128, 128);
      var tex = new THREE.CanvasTexture(cv);
      var nebCols = [[-55, 26, -190, 150], [60, 20, -230, 180], [0, 34, -280, 200], [-90, 12, -140, 110]];
      for (var j = 0; j < nebCols.length; j++) {
        var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.5, fog: false, depthWrite: false }));
        sp.position.set(nebCols[j][0], nebCols[j][1], nebCols[j][2]);
        sp.scale.set(nebCols[j][3], nebCols[j][3] * 0.6, 1);
        scene.add(sp);
      }
    } catch (e) { /* nebula is decoration only */ }
  })();

  // Dark void plane far below the tiles so gaps read as holes
  var voidPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(500, 500),
    new THREE.MeshBasicMaterial({ color: 0x03030c })
  );
  voidPlane.rotation.x = -Math.PI / 2; voidPlane.position.set(0, -0.6, -120);
  scene.add(voidPlane);

  /* ---------- Ball ---------- */
  var ball = new THREE.Mesh(
    new THREE.SphereGeometry(0.36, 32, 24),
    new THREE.MeshStandardMaterial({ color: 0x3ec5ff, emissive: 0x1b6dff, emissiveIntensity: 0.75, roughness: 0.15, metalness: 0.1 })
  );
  ball.castShadow = true;
  scene.add(ball);
  var ballLight = new THREE.PointLight(0x66ccff, 14, 10, 2);
  scene.add(ballLight);

  /* ---------- Tiles: 5-wide square tile floor ---------- */
  var tileGeo = new THREE.BoxGeometry(0.96, 0.14, 0.96);
  var tileMats = [], tileEdgeMats = [];
  for (var mi = 0; mi < SECTIONS.length; mi++) {
    tileMats.push(new THREE.MeshLambertMaterial({ color: SECTIONS[mi].color }));
    tileEdgeMats.push(new THREE.MeshLambertMaterial({
      color: SECTIONS[mi].color, emissive: SECTIONS[mi].color, emissiveIntensity: 0.55
    }));
  }
  var tilePool = {};   // key "row:col" -> mesh
  var fallingTiles = []; // {mesh, vy, life}
  function updateTiles(D, now) {
    var rMin = Math.floor(D) - 3, rMax = Math.floor(D) + 95;
    var keep = {};
    for (var r = rMin; r <= rMax; r++) {
      var d = r + 0.5;
      var secIdx = sectionIndexAt(timeOfDist(d));
      var isMain = SECTIONS[secIdx].name === 'Main A' || SECTIONS[secIdx].name === 'Main B';
      for (var c = 0; c < TRACK_COLS; c++) {
        if (!tileExists(d, c)) continue;
        var key = r + ':' + c;
        keep[key] = true;
        var mesh = tilePool[key];
        if (!mesh) {
          mesh = new THREE.Mesh(tileGeo, (c === 0 || c === TRACK_COLS - 1) ? tileEdgeMats[secIdx] : tileMats[secIdx]);
          mesh.receiveShadow = true;
          mesh.userData = { sec: secIdx };
          tilePool[key] = mesh;
          scene.add(mesh);
        } else if (mesh.userData.sec !== secIdx) {
          mesh.material = (c === 0 || c === TRACK_COLS - 1) ? tileEdgeMats[secIdx] : tileMats[secIdx];
          mesh.userData.sec = secIdx;
        }
        // Sliding tiles (Rolling Sky moving floor): some Main-section rows slide
        var slide = (isMain && ((r % 19) < 2)) ? Math.sin(now * 2 + r) * 0.3 : 0;
        mesh.position.set(-2 + c + slide, 0, D - d);
      }
    }
    for (var k2 in tilePool) {
      if (!keep[k2]) {
        var m = tilePool[k2];
        delete tilePool[k2];
        // Tiles the ball just passed fall away, Rolling Sky style
        var row = parseInt(k2.split(':')[0], 10);
        if (row >= Math.floor(D) - 3 && row < Math.floor(D)) {
          fallingTiles.push({ mesh: m, vy: 0, life: 0.7 });
        } else {
          scene.remove(m);
        }
      }
    }
    for (var fi = fallingTiles.length - 1; fi >= 0; fi--) {
      var f = fallingTiles[fi];
      f.vy += 22 * 0.016; f.mesh.position.y -= f.vy * 0.016; f.life -= 0.016;
      if (f.life <= 0) { scene.remove(f.mesh); fallingTiles.splice(fi, 1); }
    }
  }

  /* ---------- Particles ---------- */
  var P_MAX = 240;
  var pGeo = new THREE.BufferGeometry();
  var pPos = new Float32Array(P_MAX * 3);
  var pVel = [], pLife = new Float32Array(P_MAX), pCol = new Float32Array(P_MAX * 3);
  for (var pi = 0; pi < P_MAX; pi++) { pPos[pi * 3 + 1] = -999; pVel.push([0, 0, 0]); }
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  var points = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.22, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
  points.frustumCulled = false;
  scene.add(points);
  var pCursor = 0;
  function burst(x, y, z, color, count, speed) {
    var col = new THREE.Color(color);
    for (var i = 0; i < count; i++) {
      var idx = pCursor; pCursor = (pCursor + 1) % P_MAX;
      pPos[idx * 3] = x; pPos[idx * 3 + 1] = y; pPos[idx * 3 + 2] = z;
      var a = Math.random() * Math.PI * 2, b = Math.random() * Math.PI - Math.PI / 2;
      pVel[idx] = [Math.cos(a) * Math.cos(b) * speed, Math.abs(Math.sin(b)) * speed + 1.5, Math.sin(a) * Math.cos(b) * speed];
      pLife[idx] = 0.5 + Math.random() * 0.4;
      pCol[idx * 3] = col.r; pCol[idx * 3 + 1] = col.g; pCol[idx * 3 + 2] = col.b;
    }
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;
  }
  function updateParticles(dt) {
    for (var i = 0; i < P_MAX; i++) {
      if (pLife[i] <= 0) continue;
      pLife[i] -= dt;
      pVel[i][1] -= 12 * dt;
      pPos[i * 3] += pVel[i][0] * dt;
      pPos[i * 3 + 1] += pVel[i][1] * dt;
      pPos[i * 3 + 2] += pVel[i][2] * dt;
      if (pLife[i] <= 0) pPos[i * 3 + 1] = -999;
    }
    pGeo.attributes.position.needsUpdate = true;
  }

  /* ---------- Obstacle / gem / pad meshes ---------- */
  function mat(color, emissive, ei) {
    return new THREE.MeshStandardMaterial({ color: color, emissive: emissive, emissiveIntensity: ei || 0.6, roughness: 0.4, metalness: 0.2 });
  }
  var blockMat = mat(0xff5d4d, 0xaa2200, 0.7);
  var hammerMat = mat(0xffd76a, 0xaa7700, 0.7);
  var barMat = mat(0xff8c42, 0x993300, 0.6);
  var laserMat = new THREE.MeshBasicMaterial({ color: 0xff2244 });
  var postMat = mat(0x3a3f5c, 0x111133, 0.4);
  var gemMat = new THREE.MeshStandardMaterial({ color: 0x6ff2ff, emissive: 0x1b9dff, emissiveIntensity: 1.1, roughness: 0.1, metalness: 0.6 });
  var padMat = new THREE.MeshBasicMaterial({ color: 0x37ffe0 });
  var padRingMat = new THREE.MeshBasicMaterial({ color: 0x9ffff0, transparent: true, opacity: 0.7 });

  function createObstacleMesh(ob) {
    var g = new THREE.Group();
    if (ob.type === 'hammer') {
      var pivot = new THREE.Group(); pivot.position.set(0, 2.3, 0);
      var arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.9, 0.16), hammerMat);
      arm.position.y = -0.95; arm.castShadow = true; pivot.add(arm);
      var head = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.65, 0.65), hammerMat);
      head.position.y = -1.9; head.castShadow = true; pivot.add(head);
      var cap = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), postMat);
      pivot.add(cap);
      g.add(pivot); g.userData.pivot = pivot;
      var base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.5), postMat);
      base.position.y = 2.3; g.add(base);
    } else if (ob.type === 'bar') {
      var bar = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.16, 0.16), barMat);
      bar.position.y = 0.55; bar.castShadow = true; g.add(bar);
      var hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.7, 12), postMat);
      hub.position.y = 0.35; g.add(hub);
      g.userData.bar = bar;
    } else if (ob.type === 'block') {
      var box = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.0, 1.0), blockMat);
      box.position.y = 0.5; box.castShadow = true; g.add(box);
      var top = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 1.1), mat(0xff8a70, 0xcc3300, 0.8));
      top.position.y = 1.05; g.add(top);
      g.userData.box = box;
    } else if (ob.type === 'laser') {
      var gapX = -2 + ob.gapCol;
      var postL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.6, 0.18), postMat);
      postL.position.set(-2.55, 0.8, 0); g.add(postL);
      var postR = postL.clone(); postR.position.x = 2.55; g.add(postR);
      // Beam segments on both sides of the safe column
      var segL = gapX - 0.55 - (-2.5), segR = 2.5 - (gapX + 0.55);
      if (segL > 0.1) {
        var b1 = new THREE.Mesh(new THREE.BoxGeometry(segL, 0.1, 0.1), laserMat);
        b1.position.set(-2.5 + segL / 2, 0.8, 0); g.add(b1);
      }
      if (segR > 0.1) {
        var b2 = new THREE.Mesh(new THREE.BoxGeometry(segR, 0.1, 0.1), laserMat);
        b2.position.set(gapX + 0.55 + segR / 2, 0.8, 0); g.add(b2);
      }
      var warn = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), padRingMat);
      warn.position.set(gapX, 0.08, 0); g.add(warn);
    } else if (ob.type === 'gap') {
      // Gap warning frame at the gap start (tiles themselves are missing)
      var frame = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.06, 0.18),
        new THREE.MeshBasicMaterial({ color: 0xff9a3d }));
      frame.position.y = 0.08; g.add(frame);
    }
    return g;
  }

  var obPool = {};   // chart index -> group
  var gemPool = {};  // gem index -> mesh
  var padPool = {};  // pad index -> group
  function clearPools() {
    Object.keys(obPool).forEach(function (k) { scene.remove(obPool[k]); });
    Object.keys(gemPool).forEach(function (k) { scene.remove(gemPool[k]); });
    Object.keys(padPool).forEach(function (k) { scene.remove(padPool[k]); });
    obPool = {}; gemPool = {}; padPool = {};
    Object.keys(tilePool).forEach(function (k) { scene.remove(tilePool[k]); });
    tilePool = {};
  }
  function updateWorld(D, now) {
    var i, ob, dd, z;
    // Obstacles: spawn ahead (<=95), remove behind (<-5)
    for (i = 0; i < CHART.obstacles.length; i++) {
      ob = CHART.obstacles[i];
      dd = distAt(ob.t) - D;
      if (dd > 95 || dd < -5) {
        if (obPool[i]) { scene.remove(obPool[i]); delete obPool[i]; }
        continue;
      }
      var grp = obPool[i];
      if (!grp) { grp = createObstacleMesh(ob); obPool[i] = grp; scene.add(grp); }
      z = -dd;
      if (ob.type === 'block') {
        grp.position.set(Math.max(-2, Math.min(2, ob.x + Math.sin(now * 1.8 + ob.phase) * 1.4)), 0, z);
      } else {
        grp.position.set(ob.x, 0, z);
      }
      if (ob.type === 'hammer' && grp.userData.pivot) {
        grp.userData.pivot.rotation.z = Math.sin(now * 3 + ob.phase) * 1.05;
      }
      if (ob.type === 'bar') {
        grp.rotation.y = now * 2.2 + ob.phase;
      }
    }
    // Gems
    for (i = 0; i < CHART.gems.length; i++) {
      var gm = CHART.gems[i];
      dd = distAt(gm.t) - D;
      if (gm.got || dd > 95 || dd < -5) {
        if (gemPool[i]) { scene.remove(gemPool[i]); delete gemPool[i]; }
        continue;
      }
      var mesh = gemPool[i];
      if (!mesh) {
        mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.3), gemMat);
        gemPool[i] = mesh; scene.add(mesh);
      }
      mesh.position.set(gm.x, 0.7 + Math.sin(now * 3 + i) * 0.12, -dd);
      mesh.rotation.y = now * 3 + i;
    }
    // Jump pads
    for (i = 0; i < CHART.pads.length; i++) {
      var pd = CHART.pads[i];
      dd = distAt(pd.t) - D;
      if (dd > 95 || dd < -5) {
        if (padPool[i]) { scene.remove(padPool[i]); delete padPool[i]; }
        continue;
      }
      var pg = padPool[i];
      if (!pg) {
        pg = new THREE.Group();
        var plate = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 0.95), padMat.clone());
        plate.position.y = 0.08; pg.add(plate); pg.userData.plate = plate;
        var ring = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.04, 1.05), padRingMat);
        ring.position.y = 0.05; pg.add(ring);
        var arrow = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.35, 4), padRingMat);
        arrow.position.y = 0.3; arrow.rotation.x = 0; pg.add(arrow); pg.userData.arrow = arrow;
        padPool[i] = pg; scene.add(pg);
      }
      pg.position.set(pd.x, 0, -dd);
      var pulse = 0.75 + 0.25 * Math.sin(now * 5 + i);
      pg.userData.plate.material.color.setHex(pd.used ? 0x226655 : 0x37ffe0);
      pg.scale.set(pulse, 1, pulse);
      pg.userData.arrow.position.y = 0.3 + Math.sin(now * 4 + i) * 0.08;
    }
  }

  /* ---------- State ---------- */
  var S = {
    state: 'menu', x: 0, vx: 0, y: 0, vy: 0, grounded: true, falling: false,
    score: 0, gems: 0, hits: 0, lastCheckpoint: 0, lastSection: '',
    fallback: false, fallbackT: 0, menuT: 0, lastFrame: 0, beatIdx: -1,
    holdLeft: false, holdRight: false, dragging: false, dragStartX: 0,
    dragStartBallX: 0, dragTargetX: null, dragMoved: 0, dragStartT: 0
  };
  var gemsTotal = CHART.gems.length;

  function songTime() { return S.fallback ? S.fallbackT : (audio.currentTime || 0); }
  function fmtTime(s) {
    s = Math.max(0, Math.floor(s));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function showNotice(msg) {
    els.notice.textContent = msg;
    els.notice.style.display = 'block';
    setTimeout(function () { els.notice.style.display = 'none'; }, 3500);
  }
  function showToast(name) {
    els.toast.textContent = name;
    els.toast.classList.add('show');
    setTimeout(function () { els.toast.classList.remove('show'); }, 1700);
  }

  /* ---------- Audio / fallback beat ---------- */
  var audioReady = false, actx = null, beepTimer = null;
  audio.addEventListener('canplaythrough', function () {
    audioReady = true;
    els.audioStatus.textContent = '音乐已加载 ✔ 点击开始，跟着 130 BPM 滚起来！';
  });
  audio.addEventListener('error', function () {
    S.fallback = true;
    els.audioStatus.textContent = 'music.mp3 未找到，将使用生成的 130 BPM 节拍音代替。';
    showNotice('音乐文件未找到，使用生成节拍代替');
  });
  audio.addEventListener('ended', function () { if (S.state === 'playing') endRun(true, ''); });
  audio.volume = 0.85;
  function startFallbackBeats() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var nextBeat = -1;
      beepTimer = setInterval(function () {
        if (S.state !== 'playing') return;
        var bi = Math.floor(S.fallbackT / BEAT);
        if (bi !== nextBeat) {
          nextBeat = bi;
          var o = actx.createOscillator(), g = actx.createGain();
          o.frequency.value = bi % 4 === 0 ? 880 : 660;
          g.gain.setValueAtTime(0.12, actx.currentTime);
          g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.09);
          o.connect(g); g.connect(actx.destination);
          o.start(); o.stop(actx.currentTime + 0.1);
        }
      }, 30);
    } catch (e) { /* silent fallback */ }
  }

  /* ---------- Run control (one-hit fail, Rolling Sky style) ---------- */
  function startRun(fromTime) {
    CHART.obstacles.forEach(function (o) { o.hit = false; });
    CHART.gems.forEach(function (g) { g.got = false; });
    CHART.pads.forEach(function (p) { p.used = false; });
    clearPools();
    S.state = 'playing';
    S.x = 0; S.vx = 0; S.y = 0; S.vy = 0; S.grounded = true; S.falling = false;
    S.score = 0; S.gems = 0; S.hits = 0; S.lastCheckpoint = fromTime;
    S.lastSection = ''; S.beatIdx = -1;
    S.fallbackT = fromTime;
    els.start.classList.add('hidden');
    els.pause.classList.add('hidden');
    els.end.classList.add('hidden');
    if (S.fallback) {
      startFallbackBeats();
    } else {
      audio.currentTime = fromTime;
      audio.play().catch(function () {
        S.fallback = true;
        showNotice('音乐播放被阻止，使用生成节拍代替');
        startFallbackBeats();
      });
    }
    S.lastFrame = performance.now();
  }

  function endRun(win, cause) {
    if (S.state !== 'playing') return;
    S.state = win ? 'win' : 'over';
    if (!S.fallback) audio.pause();
    if (beepTimer) clearInterval(beepTimer);
    var t = songTime();
    var pct = Math.min(100, Math.round((t / SONG_LEN) * 100));
    if (win) {
      els.endTitle.textContent = '🎉 通关！你跟完了整首歌！';
    } else if (cause === 'fall') {
      els.endTitle.textContent = '🕳️ 掉下去了！';
    } else {
      els.endTitle.textContent = '💥 碰到机关了！';
    }
    els.btnCheckpoint.classList.toggle('hidden', win || S.lastCheckpoint <= 0);
    els.stats.innerHTML =
      '分数 <b>' + Math.floor(S.score) + '</b> &nbsp;·&nbsp; 宝石 <b>' + S.gems + ' / ' + gemsTotal + '</b><br>' +
      '进度 <b>' + pct + '%</b> &nbsp;·&nbsp; 到达 <b>' + fmtTime(t) + '</b> / 4:04';
    els.end.classList.remove('hidden');
  }

  function die(cause) {
    if (S.state !== 'playing') return;
    S.hits++;
    burst(S.x, Math.max(0.4, S.y), 0, 0xff5566, 36, 6);
    endRun(false, cause);
  }

  function pauseGame() {
    if (S.state !== 'playing') return;
    S.state = 'paused';
    if (!S.fallback) audio.pause();
    els.pause.classList.remove('hidden');
  }
  function resumeGame() {
    if (S.state !== 'paused') return;
    S.state = 'playing';
    els.pause.classList.add('hidden');
    if (!S.fallback) audio.play().catch(function () {});
    S.lastFrame = performance.now();
  }

  /* ---------- Input: free sliding, no lanes ---------- */
  function doJump() {
    if (S.state !== 'playing' || !S.grounded) return;
    S.vy = 9.2; S.grounded = false; // short, snappy Rolling Sky jump
  }
  window.addEventListener('keydown', function (e) {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') { S.holdLeft = true; e.preventDefault(); }
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') { S.holdRight = true; e.preventDefault(); }
    else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') { doJump(); e.preventDefault(); }
    else if (e.code === 'KeyP') { S.state === 'playing' ? pauseGame() : resumeGame(); }
    else if (e.code === 'KeyR') { if (S.state !== 'menu') startRun(0); }
  });
  window.addEventListener('keyup', function (e) {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') S.holdLeft = false;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') S.holdRight = false;
  });
  function bindHold(el, on, off) {
    el.addEventListener('touchstart', function (e) { on(); e.preventDefault(); }, { passive: false });
    el.addEventListener('touchend', function (e) { off(); e.preventDefault(); }, { passive: false });
    el.addEventListener('mousedown', on);
    el.addEventListener('mouseup', off);
    el.addEventListener('mouseleave', off);
  }
  bindHold($('btn-left'), function () { S.holdLeft = true; }, function () { S.holdLeft = false; });
  bindHold($('btn-right'), function () { S.holdRight = true; }, function () { S.holdRight = false; });
  $('btn-jump').addEventListener('click', doJump);

  var cvs = renderer.domElement;
  cvs.addEventListener('pointerdown', function (e) {
    S.dragging = true; S.dragStartX = e.clientX; S.dragStartBallX = S.x;
    S.dragTargetX = S.x; S.dragMoved = 0; S.dragStartT = performance.now();
  });
  cvs.addEventListener('pointermove', function (e) {
    if (!S.dragging) return;
    var dx = e.clientX - S.dragStartX;
    S.dragMoved = Math.max(S.dragMoved, Math.abs(dx));
    S.dragTargetX = Math.max(-HALF_W, Math.min(HALF_W, S.dragStartBallX + dx * 0.02));
  });
  cvs.addEventListener('pointerup', function () {
    if (!S.dragging) return;
    S.dragging = false; S.dragTargetX = null;
    if (S.dragMoved < 12 && performance.now() - S.dragStartT < 300) doJump();
  });
  cvs.addEventListener('pointercancel', function () { S.dragging = false; S.dragTargetX = null; });

  $('btn-start').addEventListener('click', function () { startRun(0); });
  $('btn-resume').addEventListener('click', resumeGame);
  $('btn-restart2').addEventListener('click', function () { startRun(0); });
  $('btn-retry').addEventListener('click', function () { startRun(0); });
  $('btn-checkpoint').addEventListener('click', function () { startRun(S.lastCheckpoint); });

  window.addEventListener('resize', function () {
    camera.aspect = wrap.clientWidth / wrap.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(wrap.clientWidth, wrap.clientHeight);
  });
  setTimeout(function () {
    if (!audioReady && !S.fallback) {
      els.audioStatus.textContent = '音乐还在加载…若一直卡住，点开始后会用生成节拍代替。';
    }
  }, 4000);

  /* ---------- Collision helpers ---------- */
  function checkTraps(D, now) {
    for (var i = 0; i < CHART.obstacles.length; i++) {
      var ob = CHART.obstacles[i];
      if (ob.hit || ob.type === 'gap') continue;
      var dd = distAt(ob.t) - D;
      if (dd < -1 || dd > 1) continue;
      if (ob.type === 'hammer') {
        var a = Math.sin(now * 3 + ob.phase) * 1.05;
        var headX = ob.x + 1.9 * Math.sin(a);
        var headY = 2.3 - 1.9 * Math.cos(a);
        if (Math.abs(dd) < 0.7 && Math.abs(headX - S.x) < 0.85 && headY < 1.35 && S.y < headY + 0.55) { ob.hit = true; die('trap'); return; }
      } else if (ob.type === 'bar') {
        var th = now * 2.2 + ob.phase;
        var reachX = 1.5 * Math.abs(Math.cos(th)), reachZ = 1.5 * Math.abs(Math.sin(th));
        if (Math.abs(dd) < 0.55 + reachZ && Math.abs(S.x - ob.x) < reachX + 0.35 && S.y < 0.85) { ob.hit = true; die('trap'); return; }
      } else if (ob.type === 'block') {
        var bx = Math.max(-2, Math.min(2, ob.x + Math.sin(now * 1.8 + ob.phase) * 1.4));
        if (Math.abs(dd) < 0.85 && Math.abs(bx - S.x) < 0.9 && S.y < 1.0) { ob.hit = true; die('trap'); return; }
      } else if (ob.type === 'laser') {
        var gapX = -2 + ob.gapCol;
        if (Math.abs(dd) < 0.6 && S.y < 0.85 && Math.abs(S.x - gapX) >= 0.5) { ob.hit = true; die('trap'); return; }
      }
    }
  }
  function checkGemsAndPads(D) {
    var i, dd;
    for (i = 0; i < CHART.gems.length; i++) {
      var gm = CHART.gems[i];
      if (gm.got) continue;
      dd = distAt(gm.t) - D;
      if (dd < -0.6 || dd > 0.6) continue;
      if (Math.abs(gm.x - S.x) < 0.65 && S.y < 1.4) {
        gm.got = true; S.gems++; S.score += 50;
        burst(gm.x, 0.8, 0, 0x6ff2ff, 14, 3.5);
      }
    }
    for (i = 0; i < CHART.pads.length; i++) {
      var pd = CHART.pads[i];
      if (pd.used) continue;
      dd = distAt(pd.t) - D;
      if (dd < -0.6 || dd > 0.6) continue;
      if (Math.abs(pd.x - S.x) < 0.65 && S.y < 0.15) {
        pd.used = true;
        S.vy = 14.5; S.grounded = false; // jump pad: auto high launch
        burst(S.x, 0.3, 0, 0x37ffe0, 22, 4.5);
      }
    }
  }

  /* ---------- HUD ---------- */
  function updateHUD(now) {
    els.score.textContent = Math.floor(S.score);
    els.gems.textContent = S.gems;
    var pct = Math.min(100, Math.round((now / SONG_LEN) * 100));
    els.progressLabel.textContent = pct + '%';
    els.bar.style.width = pct + '%';
    var sec = sectionAt(now);
    if (sec.name !== S.lastSection) {
      S.lastSection = sec.name;
      if (S.state === 'playing') showToast(sec.name);
    }
  }

  /* ---------- Main loop ---------- */
  function animate() {
    requestAnimationFrame(animate);
    var nowMs = performance.now();
    var dt = Math.min(0.05, (nowMs - (S.lastFrame || nowMs)) / 1000);
    S.lastFrame = nowMs;

    var now, D;
    if (S.state === 'menu') {
      S.menuT += dt;
      now = 0.5; D = S.menuT * 6; // idle camera drift behind the start screen
      updateTiles(D, now);
      ball.position.set(Math.sin(S.menuT * 0.7) * 0.8, 0.36, 0);
      ball.rotation.x -= dt * 6;
      ballLight.position.set(ball.position.x, 2, 1);
      sun.position.set(ball.position.x + 5, 12, 4); sun.target.position.set(ball.position.x, 0, -8);
      camera.position.set(ball.position.x * 0.5, 5.1, 7.2);
      camera.lookAt(ball.position.x * 0.7, 1.0, -16);
      renderer.render(scene, camera);
      return;
    }
    if (S.state !== 'playing') { renderer.render(scene, camera); return; }

    if (S.fallback) S.fallbackT += dt;
    now = songTime();
    if (now >= SONG_LEN) { endRun(true, ''); renderer.render(scene, camera); return; }
    D = distAt(now);

    for (var ci = 0; ci < CHECKPOINTS.length; ci++) {
      if (now >= CHECKPOINTS[ci]) S.lastCheckpoint = CHECKPOINTS[ci];
    }

    // Free sliding: acceleration toward held direction, friction otherwise
    var targetVx = 0;
    if (S.dragging && S.dragTargetX !== null) {
      targetVx = Math.max(-11, Math.min(11, (S.dragTargetX - S.x) * 12));
      S.vx += (targetVx - S.vx) * Math.min(1, dt * 14);
    } else if (S.holdLeft && !S.holdRight) {
      S.vx += (-9.5 - S.vx) * Math.min(1, dt * 10);
    } else if (S.holdRight && !S.holdLeft) {
      S.vx += (9.5 - S.vx) * Math.min(1, dt * 10);
    } else {
      S.vx *= Math.max(0, 1 - 6 * dt);
    }
    S.x += S.vx * dt;
    if (S.x < -HALF_W) { S.x = -HALF_W; S.vx = 0; }
    if (S.x > HALF_W) { S.x = HALF_W; S.vx = 0; }

    // Jump / gravity (short snappy jump; pads launch higher)
    if (!S.grounded) {
      S.vy -= 30 * dt;
      S.y += S.vy * dt;
      if (S.y <= 0) {
        var col = Math.max(0, Math.min(4, Math.round(S.x) + 2));
        if (tileExists(D, col)) { S.y = 0; S.vy = 0; S.grounded = true; S.falling = false; }
        else { S.falling = true; } // over a gap: keep falling
      }
    }
    if (S.falling) {
      S.vy -= 30 * dt;
      S.y += S.vy * dt;
      if (S.y < -3.5) { die('fall'); renderer.render(scene, camera); return; }
    }

    S.score = Math.floor(D) * 2 + S.gems * 50;
    checkGemsAndPads(D);
    checkTraps(D, now);
    if (S.state !== 'playing') { renderer.render(scene, camera); return; }

    // Beat pulse: light + FOV breathe on every beat
    var beatPhase = (now / BEAT) % 1;
    var pulse = 1 - beatPhase;
    var bi = Math.floor(now / BEAT);
    if (bi !== S.beatIdx) S.beatIdx = bi;
    sun.intensity = 1.7 + pulse * 0.5;
    camera.fov = 62 + pulse * 3;
    camera.updateProjectionMatrix();

    // Ball + camera follow (ball stays centred, camera behind/above)
    ball.position.set(S.x, 0.36 + S.y, 0);
    ball.rotation.x -= (sectionAt(now).speed * dt) / 0.36;
    ball.rotation.z = -S.vx * 0.06;
    ballLight.position.set(S.x, 1.6 + S.y, 1);
    sun.position.set(S.x + 5, 12, 4);
    sun.target.position.set(S.x, 0, -8);
    camera.position.set(S.x * 0.55, 5.1 + S.y * 0.3, 7.2);
    camera.lookAt(S.x * 0.75, 1.0, -16);

    updateTiles(D, now);
    updateWorld(D, now);
    updateParticles(dt);
    updateHUD(now);
    renderer.render(scene, camera);
  }

  S.lastFrame = performance.now();
  animate();
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initGame);
  } else {
    initGame();
  }
}
