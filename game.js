'use strict';
/* Rolling Sky-like music level
 * Music: 4:04, ~130 BPM, beat = 60/130 = 0.461538s.
 * Obstacles are generated deterministically on the beat grid, difficulty
 * follows the measured RMS sections of the track. Sync uses
 * audio.currentTime (song position), never wall-clock drift.
 */
const BPM = 130;
const BEAT = 60 / BPM;            // 0.461538s per beat
const SONG_LEN = 244.1;           // seconds
const LANES = [-1, 0, 1];
const LOOKAHEAD = 2.4;            // seconds of track visible ahead

// Sections measured from the actual track (RMS energy per 10s)
const SECTIONS = [
  { name: 'Intro',      start: 0,   end: 12,  speed: 8.0,  density: 0.16, gems: 0.75 },
  { name: 'Build',      start: 12,  end: 20,  speed: 9.0,  density: 0.34, gems: 0.6 },
  { name: 'Main A',     start: 20,  end: 90,  speed: 12.0, density: 0.55, gems: 0.45 },
  { name: 'Breakdown',  start: 90,  end: 120, speed: 9.0,  density: 0.30, gems: 0.7 },
  { name: 'Main B',     start: 120, end: 190, speed: 13.0, density: 0.58, gems: 0.45 },
  { name: 'Breakdown 2',start: 190, end: 230, speed: 9.5,  density: 0.32, gems: 0.7 },
  { name: 'Outro',      start: 230, end: 244.1,speed: 8.0, density: 0.14, gems: 0.8 },
];
const CHECKPOINTS = [0, 12, 20, 90, 120, 190, 230];

function sectionAt(t) {
  for (const s of SECTIONS) if (t >= s.start && t < s.end) return s;
  return SECTIONS[SECTIONS.length - 1];
}

// Deterministic RNG so the chart is identical every run
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- Chart generation: one entry per beat, obstacle and/or gems ---- */
function buildChart() {
  const rng = mulberry32(20261130);
  const chart = [];
  const totalBeats = Math.floor(SONG_LEN / BEAT);
  let prevGapLane = null;
  for (let i = 0; i <= totalBeats; i++) {
    const t = i * BEAT;
    if (t < 3.5) continue; // let the player settle in
    const sec = sectionAt(t);
    const isMain = sec.name === 'Main A' || sec.name === 'Main B';
    const roll = rng();
    if (roll < sec.density) {
      // Obstacle type: block (jumpable / dodge), gap (must jump),
      // wall (must dodge, cannot jump), hammer (time your jump)
      let typeRoll = rng();
      let type = 'block';
      if (typeRoll < 0.40) type = 'block';
      else if (typeRoll < 0.68) type = 'gap';
      else if (typeRoll < 0.88) type = 'wall';
      else type = isMain ? 'hammer' : 'block';
      const lane = LANES[Math.floor(rng() * 3)];
      chart.push({ t, type, lane, hit: false });
      // In main sections, sometimes block a second lane (never all 3)
      if (isMain && rng() < 0.28) {
        const other = LANES.filter(l => l !== lane)[Math.floor(rng() * 2)];
        chart.push({ t, type: 'block', lane: other, hit: false });
      }
      if (type === 'gap') prevGapLane = lane; else prevGapLane = null;
    } else if (rng() < sec.gems) {
      // Gem run: 1-3 gems on consecutive beats, same lane
      const lane = LANES[Math.floor(rng() * 3)];
      const run = 1 + Math.floor(rng() * 3);
      for (let k = 0; k < run; k++) {
        chart.push({ t: t + k * BEAT, type: 'gem', lane, got: false });
      }
    }
    void prevGapLane;
  }
  return chart;
}

const CHART = buildChart();

/* ---- DOM / canvas ---- */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const audio = document.getElementById('music');
const $ = id => document.getElementById(id);
const els = {
  score: $('score'), gems: $('gems'), hearts: $('hearts'),
  section: $('section-name'), bar: $('progress-bar'), time: $('progress-time'),
  start: $('start-screen'), pause: $('pause-screen'), end: $('end-screen'),
  endTitle: $('end-title'), stats: $('result-stats'),
  audioStatus: $('audio-status'), notice: $('notice'), flash: $('flash'),
  btnCheckpoint: $('btn-checkpoint'),
};

let W = 0, H = 0;
function resize() {
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = r.width; H = r.height;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);

/* ---- Game state ---- */
const S = {
  state: 'menu',           // menu | playing | paused | over | win
  lane: 0,                 // -1, 0, 1 (target lane)
  ballX: 0,                // smoothed x offset in lane units
  jumpY: 0,                // jump height 0..1
  jumpV: 0,
  grounded: true,
  hearts: 3,
  score: 0,
  gems: 0,
  hits: 0,                 // obstacles hit
  gemsTotal: 0,
  invincibleUntil: 0,      // song-time until which hits are ignored
  startOffset: 0,          // song time where this run started (checkpoint)
  lastCheckpoint: 0,
  fallback: false,         // true when music.mp3 failed -> generated beat
  fallbackT: 0,            // wall-clock based song time in fallback mode
  fallbackLast: 0,
  stars: [],
  lastFrame: 0,
};

S.gemsTotal = CHART.filter(c => c.type === 'gem').length;

for (let i = 0; i < 120; i++) {
  S.stars.push({ x: Math.random(), y: Math.random() * 0.6, r: Math.random() * 1.6 + 0.4, tw: Math.random() * 6.28 });
}

function songTime() {
  if (S.fallback) return S.fallbackT;
  return audio.currentTime || 0;
}
function speedAt(t) { return sectionAt(t).speed; }

/* z-distance (world units ahead of the ball) for an object at song time t */
function zOf(t, now) {
  // integrate speed from now to t; approximate with speed at midpoint
  const mid = (t + now) / 2;
  return (t - now) * speedAt(mid);
}
function sectionSpeedNow(now) { return speedAt(now); }

/* ---- Audio ---- */
let audioReady = false;
audio.addEventListener('canplaythrough', () => {
  audioReady = true;
  els.audioStatus.textContent = '音乐已加载 ✔ 点击开始，跟上 130 BPM 的节拍！';
});
audio.addEventListener('error', () => {
  S.fallback = true;
  els.audioStatus.textContent = 'music.mp3 未找到，将使用生成的 130 BPM 节拍音代替（请把 music.mp3 放在同目录）。';
  showNotice('音乐文件未找到，使用生成节拍代替');
});
audio.volume = 0.85;

// Fallback beat: short blips on each beat via Web Audio
let actx = null, beepTimer = null;
function startFallbackBeats() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    let nextBeat = 0;
    beepTimer = setInterval(() => {
      if (S.state !== 'playing') return;
      const beatIdx = Math.floor(S.fallbackT / BEAT);
      if (beatIdx !== nextBeat) {
        nextBeat = beatIdx;
        const o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = beatIdx % 4 === 0 ? 880 : 660;
        g.gain.setValueAtTime(0.12, actx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.09);
        o.connect(g).connect(actx.destination);
        o.start(); o.stop(actx.currentTime + 0.1);
      }
    }, 30);
  } catch (e) { /* audio not available: game still runs silently */ }
}

function showNotice(msg) {
  els.notice.textContent = msg;
  els.notice.style.display = 'block';
  setTimeout(() => { els.notice.style.display = 'none'; }, 3500);
}
function flashRed() {
  els.flash.style.background = 'rgba(255,40,70,.35)';
  setTimeout(() => { els.flash.style.background = 'rgba(255,40,70,0)'; }, 150);
}

/* ---- Run control ---- */
function startRun(fromTime) {
  // reset chart flags
  for (const c of CHART) { c.hit = false; c.got = false; }
  S.state = 'playing';
  S.lane = 0; S.ballX = 0; S.jumpY = 0; S.jumpV = 0; S.grounded = true;
  S.hearts = 3; S.score = 0; S.gems = 0; S.hits = 0;
  S.startOffset = fromTime;
  S.invincibleUntil = fromTime + 1.0;
  S.lastCheckpoint = fromTime;
  S.fallbackT = fromTime; S.fallbackLast = performance.now();
  els.start.classList.add('hidden');
  els.pause.classList.add('hidden');
  els.end.classList.add('hidden');
  if (S.fallback) {
    startFallbackBeats();
  } else {
    audio.currentTime = fromTime;
    audio.play().catch(() => {
      S.fallback = true;
      showNotice('音乐播放被阻止，使用生成节拍代替');
      startFallbackBeats();
    });
  }
  S.lastFrame = performance.now();
  requestAnimationFrame(frame);
}

function endRun(win) {
  S.state = win ? 'win' : 'over';
  if (!S.fallback) audio.pause();
  if (beepTimer) clearInterval(beepTimer);
  const t = songTime();
  const pct = Math.min(100, Math.round((t / SONG_LEN) * 100));
  els.endTitle.textContent = win ? '🎉 通关！你跟完了整首歌！' : '💥 游戏结束';
  els.btnCheckpoint.classList.toggle('hidden', win || S.lastCheckpoint <= 0);
  els.stats.innerHTML =
    `分数 <b>${S.score}</b> &nbsp;·&nbsp; 宝石 <b>${S.gems} / ${S.gemsTotal}</b><br>` +
    `进度 <b>${pct}%</b> &nbsp;·&nbsp; 到达 <b>${fmtTime(t)}</b> / 4:04<br>` +
    `撞到障碍 <b>${S.hits}</b> 次 &nbsp;·&nbsp; 段落 <b>${sectionAt(t).name}</b>`;
  els.end.classList.remove('hidden');
}

function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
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
  if (!S.fallback) audio.play().catch(() => {});
  S.lastFrame = performance.now();
  requestAnimationFrame(frame);
}

/* ---- Input ---- */
function moveLane(dir) {
  if (S.state !== 'playing') return;
  S.lane = Math.max(-1, Math.min(1, S.lane + dir));
}
function jump() {
  if (S.state !== 'playing') return;
  if (S.grounded) { S.jumpV = 1.9; S.grounded = false; }
}
window.addEventListener('keydown', e => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') { moveLane(-1); e.preventDefault(); }
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') { moveLane(1); e.preventDefault(); }
  else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') { jump(); e.preventDefault(); }
  else if (e.code === 'KeyP') { S.state === 'playing' ? pauseGame() : resumeGame(); }
  else if (e.code === 'KeyR') { if (S.state !== 'menu') startRun(0); }
});
$('btn-left').addEventListener('click', () => moveLane(-1));
$('btn-right').addEventListener('click', () => moveLane(1));
$('btn-jump').addEventListener('click', () => jump());
// Swipe on canvas: horizontal swipe = lane, tap = jump
let touchStart = null;
canvas.addEventListener('touchstart', e => {
  touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now() };
  e.preventDefault();
}, { passive: false });
canvas.addEventListener('touchend', e => {
  if (!touchStart) return;
  const dx = e.changedTouches[0].clientX - touchStart.x;
  const dy = e.changedTouches[0].clientY - touchStart.y;
  if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy)) moveLane(dx > 0 ? 1 : -1);
  else if (performance.now() - touchStart.t < 300) jump();
  touchStart = null;
  e.preventDefault();
}, { passive: false });
canvas.addEventListener('mousedown', () => { if (S.state === 'playing') jump(); });

$('btn-start').addEventListener('click', () => startRun(0));
$('btn-resume').addEventListener('click', resumeGame);
$('btn-restart2').addEventListener('click', () => startRun(0));
$('btn-retry').addEventListener('click', () => startRun(0));
$('btn-checkpoint').addEventListener('click', () => startRun(S.lastCheckpoint));
audio.addEventListener('ended', () => { if (S.state === 'playing') endRun(true); });

/* ---- Main loop ---- */
function frame(nowMs) {
  if (S.state !== 'playing') return;
  const dt = Math.min(0.05, (nowMs - S.lastFrame) / 1000);
  S.lastFrame = nowMs;

  // Advance fallback song clock
  if (S.fallback) S.fallbackT += dt;

  const now = songTime();
  if (!S.fallback && audio.ended) { endRun(true); return; }
  if (now >= SONG_LEN) { endRun(true); return; }

  // Checkpoint tracking: last section boundary passed
  for (const cp of CHECKPOINTS) if (now >= cp) S.lastCheckpoint = cp;

  // Ball physics: jump with gravity (jumpY in 0..1, peak ~1)
  if (!S.grounded) {
    S.jumpV -= 5.2 * dt;
    S.jumpY += S.jumpV * dt;
    if (S.jumpY <= 0) { S.jumpY = 0; S.jumpV = 0; S.grounded = true; }
  }
  // Smooth lane movement
  S.ballX += (S.lane - S.ballX) * Math.min(1, dt * 14);

  // Score grows with distance
  S.score += dt * 10 * (sectionSpeedNow(now) / 10);

  // Collisions + gem collection
  const inv = now < S.invincibleUntil;
  for (const c of CHART) {
    const d = c.t - now;
    if (d < -0.25 || d > LOOKAHEAD) continue;
    const sameLane = Math.abs(c.lane - S.ballX) < 0.55;
    if (c.type === 'gem') {
      if (!c.got && sameLane && Math.abs(d) < 0.16) {
        c.got = true; S.gems++; S.score += 50;
      }
      continue;
    }
    if (c.hit || inv) continue;
    if (Math.abs(d) < 0.11 && sameLane) {
      let cleared = false;
      if (c.type === 'block') cleared = S.jumpY > 0.45;          // jump over it
      else if (c.type === 'gap') cleared = S.jumpY > 0.15;       // must be airborne
      else if (c.type === 'wall') cleared = false;               // must dodge
      else if (c.type === 'hammer') cleared = S.jumpY > 0.55;    // time the jump
      if (!cleared) {
        c.hit = true;
        S.hits++; S.hearts--;
        flashRed();
        S.invincibleUntil = now + 1.5;
        if (S.hearts <= 0) { updateHUD(now); render(now); endRun(false); return; }
      }
    }
  }

  updateHUD(now);
  render(now);
  requestAnimationFrame(frame);
}

function updateHUD(now) {
  els.score.textContent = Math.floor(S.score);
  els.gems.textContent = S.gems;
  els.hearts.textContent = '♥'.repeat(Math.max(0, S.hearts)) + '♡'.repeat(Math.max(0, 3 - S.hearts));
  els.section.textContent = sectionAt(now).name;
  els.bar.style.width = (Math.min(100, (now / SONG_LEN) * 100)) + '%';
  els.time.textContent = fmtTime(now) + ' / 4:04';
}

/* ---- Rendering: pseudo-3D scrolling track under a galaxy sky ---- */
function render(now) {
  const horizonY = H * 0.22;
  const ballY = H * 0.80;
  const cx = W / 2;
  const laneW = Math.min(W * 0.24, 130); // lane width at the ball
  const beatPhase = (now / BEAT) % 1;
  const pulse = 1 - beatPhase; // 1 on each beat, decays after

  // Sky: deep blue galaxy + beat pulse glow
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0a1038');
  sky.addColorStop(0.5, '#141b4d');
  sky.addColorStop(1, '#050514');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Stars (twinkle with beat)
  for (const st of S.stars) {
    const a = 0.35 + 0.45 * Math.abs(Math.sin(now * 2 + st.tw)) + pulse * 0.2;
    ctx.globalAlpha = Math.min(1, a);
    ctx.fillStyle = '#cfe8ff';
    ctx.beginPath();
    ctx.arc(st.x * W, st.y * H, st.r, 0, 6.283);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Nebula glow, pulsing on the beat
  const neb = ctx.createRadialGradient(cx, horizonY, 10, cx, horizonY, W * 0.55);
  neb.addColorStop(0, `rgba(90,140,255,${0.20 + pulse * 0.15})`);
  neb.addColorStop(1, 'rgba(90,140,255,0)');
  ctx.fillStyle = neb;
  ctx.fillRect(0, 0, W, H * 0.6);

  // Track: trapezoid from horizon to bottom
  const topW = laneW * 3 * 0.28;
  const botW = laneW * 3;
  ctx.beginPath();
  ctx.moveTo(cx - topW / 2, horizonY);
  ctx.lineTo(cx + topW / 2, horizonY);
  ctx.lineTo(cx + botW / 2, H);
  ctx.lineTo(cx - botW / 2, H);
  ctx.closePath();
  const trackGrad = ctx.createLinearGradient(0, horizonY, 0, H);
  trackGrad.addColorStop(0, '#1b2450');
  trackGrad.addColorStop(1, '#2c3a7d');
  ctx.fillStyle = trackGrad;
  ctx.fill();
  ctx.strokeStyle = `rgba(125,216,255,${0.55 + pulse * 0.35})`;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Lane dividers (perspective)
  ctx.strokeStyle = 'rgba(125,216,255,.28)';
  ctx.lineWidth = 1.5;
  for (const lx of [-0.5, 0.5]) {
    ctx.beginPath();
    ctx.moveTo(cx + lx * topW / 3 * 2, horizonY);
    ctx.lineTo(cx + lx * botW / 3 * 2, H);
    ctx.stroke();
  }

  // Moving track tiles: chevrons scrolling with song position
  const tileSpacing = 0.35; // seconds between tile rows
  const startBeat = Math.floor(now / tileSpacing);
  ctx.strokeStyle = 'rgba(160,220,255,.16)';
  for (let k = 0; k < 14; k++) {
    const tt = (startBeat + k) * tileSpacing;
    const z = zOf(tt, now);
    if (z < 0 || z > speedAt(now) * LOOKAHEAD) continue;
    const p = 1 - z / (speedAt(now) * LOOKAHEAD); // 0 far -> 1 near
    const y = horizonY + (H - horizonY) * Math.pow(p, 1.4);
    const w = (topW + (botW - topW) * Math.pow(p, 1.4)) * 0.92;
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, y);
    ctx.lineTo(cx + w / 2, y);
    ctx.stroke();
  }

  // World objects, far -> near so near ones draw on top
  const visible = CHART.filter(c => {
    const d = c.t - now;
    return d > -0.25 && d < LOOKAHEAD;
  }).sort((a, b) => b.t - a.t);

  for (const c of visible) {
    if (c.type === 'gem' && c.got) continue;
    if (c.type !== 'gem' && c.hit) continue;
    const z = zOf(c.t, now);
    const maxZ = speedAt(now) * LOOKAHEAD;
    const p = Math.max(0, Math.min(1, 1 - z / maxZ)); // 0 far -> 1 near
    const y = horizonY + (ballY - horizonY) * Math.pow(p, 1.5);
    const scale = 0.25 + 0.75 * Math.pow(p, 1.5);
    const x = cx + c.lane * laneW * (0.25 + 0.75 * Math.pow(p, 1.5)) * 0.92;
    drawObject(c, x, y, scale, p, now);
  }

  drawBall(cx, ballY, laneW, now);
}

function drawObject(c, x, y, scale, p, now) {
  const s = scale;
  ctx.save();
  ctx.globalAlpha = 0.35 + 0.65 * p;
  if (c.type === 'gem') {
    // Spinning diamond
    const r = 11 * s;
    const spin = Math.sin(now * 4 + c.t);
    ctx.translate(x, y - 14 * s);
    ctx.scale(0.6 + 0.4 * Math.abs(spin), 1);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#6ff2ff';
    ctx.shadowColor = '#3ec5ff'; ctx.shadowBlur = 12 * s;
    ctx.fillRect(-r / 2, -r / 2, r, r);
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillRect(-r / 4, -r / 4, r / 2, r / 2);
  } else if (c.type === 'block') {
    const w = 58 * s, h = 34 * s;
    ctx.fillStyle = '#ff5d7a';
    ctx.shadowColor = '#ff2e63'; ctx.shadowBlur = 10 * s;
    roundRect(x - w / 2, y - h, w, h, 6 * s);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.fillRect(x - w / 2, y - h, w, 5 * s);
  } else if (c.type === 'gap') {
    const w = 64 * s, h = 12 * s;
    ctx.fillStyle = '#02020a';
    ctx.strokeStyle = '#ff9a3d'; ctx.lineWidth = 2;
    roundRect(x - w / 2, y - h / 2, w, h, 6 * s);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ff9a3d';
    ctx.font = `bold ${Math.max(9, 11 * s)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('跳!', x, y - h);
  } else if (c.type === 'wall') {
    const w = 58 * s, h = 78 * s;
    ctx.fillStyle = '#8a7cff';
    ctx.shadowColor = '#6a5cff'; ctx.shadowBlur = 10 * s;
    roundRect(x - w / 2, y - h, w, h, 6 * s);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,.3)';
    for (let i = 1; i < 4; i++) ctx.fillRect(x - w / 2 + 4 * s, y - h + (h / 4) * i, w - 8 * s, 2);
  } else if (c.type === 'hammer') {
    // Swinging bar: rotates, must jump when it sweeps low
    const ang = Math.sin(now * 3.2 + c.t) * 0.9;
    const len = 70 * s;
    ctx.translate(x, y - 46 * s);
    ctx.rotate(ang);
    ctx.fillStyle = '#ffd76a';
    ctx.shadowColor = '#ffb700'; ctx.shadowBlur = 10 * s;
    roundRect(-len / 2, -7 * s, len, 14 * s, 7 * s);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.arc(0, 0, 5 * s, 0, 6.283); ctx.fillStyle = '#fff'; ctx.fill();
  }
  ctx.restore();
}

function drawBall(cx, ballY, laneW, now) {
  const x = cx + S.ballX * laneW;
  const jumpPx = S.jumpY * H * 0.16;
  const y = ballY - jumpPx;
  const r = Math.min(22, W * 0.045);

  // Shadow stays on the track
  const shScale = 1 - S.jumpY * 0.45;
  ctx.fillStyle = 'rgba(0,0,0,.4)';
  ctx.beginPath();
  ctx.ellipse(x, ballY + 8, r * shScale, r * 0.35 * shScale, 0, 0, 6.283);
  ctx.fill();

  // Crystal-blue ball with glow
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, '#dff6ff');
  g.addColorStop(0.45, '#5ecfff');
  g.addColorStop(1, '#1b6dff');
  ctx.fillStyle = g;
  ctx.shadowColor = '#3ec5ff'; ctx.shadowBlur = 18;
  ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,.75)';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(x, y, r * 0.62, Math.PI * 1.05, Math.PI * 1.55); ctx.stroke();

  // Invincibility blink
  if (now < S.invincibleUntil && Math.floor(now * 10) % 2 === 0) {
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ---- Boot: draw an idle track behind the start screen ---- */
resize();
(function idle() {
  if (S.state === 'menu') {
    render(0.5);
    requestAnimationFrame(idle);
  }
})();
setTimeout(() => {
  if (!audioReady && !S.fallback) {
    els.audioStatus.textContent = '音乐还在加载…若一直卡住，点开始后会用生成节拍代替。';
  }
}, 4000);
