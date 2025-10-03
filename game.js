const gameCanvas = document.getElementById('gameCanvas');
const ctx = gameCanvas?.getContext('2d');
const bgCanvas = document.getElementById('bgCanvas');
const bgCtx = bgCanvas?.getContext('2d');

const startMenu = document.getElementById('startMenu');
const gameOverScreen = document.getElementById('gameOverScreen');
const finalScoreText = document.getElementById('finalScore');
const gameContainer = document.getElementById('gameContainer');
const scoreDisplay = document.getElementById('scoreDisplay') || document.createElement('div');
const endBtn = document.getElementById('endBtn');
const countdownEl = document.getElementById('countdown');

// collision helper (was missing and caused ReferenceError)
function rectsOverlap(a, b) {
  if (!a || !b) return false;
  const ax1 = Number(a.x) || 0;
  const ay1 = Number(a.y) || 0;
  const ax2 = ax1 + (Number(a.width) || 0);
  const ay2 = ay1 + (Number(a.height) || 0);

  const bx1 = Number(b.x) || 0;
  const by1 = Number(b.y) || 0;
  const bx2 = bx1 + (Number(b.width) || 0);
  const by2 = by1 + (Number(b.height) || 0);

  return ax1 < bx2 && ax2 > bx1 && ay1 < by2 && ay2 > by1;
}

// Load Images
const playerImg = new Image();
playerImg.src = 'assets/character.png';

const playerSprite = new Image();
playerSprite.src = 'assets/character_run.png'; // <-- put your downloaded sprite here
let spriteLoaded = false;
playerSprite.onload = () => {
  spriteLoaded = true;
  // compute frame size once loaded (adjust SPRITE_FRAMES below)
  spriteFrameWidth = Math.floor(playerSprite.naturalWidth / SPRITE_FRAMES);
  spriteFrameHeight = playerSprite.naturalHeight;
};

// --- ADDED: define asset Image objects so spawn/draw code can't throw ---
const asteroidImg = new Image();
asteroidImg.src = 'assets/asteroid.png';
asteroidImg.onload = () => console.debug('[asset] asteroid loaded');
asteroidImg.onerror = () => console.warn('[asset] asteroid.png missing — using fallback drawing');

const shieldBubbleImg = new Image();
shieldBubbleImg.src = 'assets/shield.png';
shieldBubbleImg.onload = () => console.debug('[asset] shield loaded');
shieldBubbleImg.onerror = () => console.warn('[asset] shield.png missing — using fallback drawing');

// Sprite config - set SPRITE_FRAMES to frames across in your sheet
const SPRITE_FRAMES = 9;    // change to match your sprite sheet frames
const SPRITE_FPS = 12;
let spriteFrameIndex = 0;
let spriteFrameTimer = 0;
const spriteFrameInterval = 1000 / SPRITE_FPS;
let spriteFrameWidth = 0;
let spriteFrameHeight = 0;
let spriteLastTime = performance.now();

// Load Sounds
const jumpSound = new Audio('assets/powerup.mp3');
const crashSound = new Audio('assets/crash.mp3');
const powerUpSound = new Audio('assets/jump.mp3');

const bgMusic = new Audio('assets/music.mp3'); // <-- put your background music file here
bgMusic.loop = true;
bgMusic.volume = 0.45; // adjust volume 0.0 - 1.0
bgMusic.preload = 'auto';

async function playBackgroundMusic() {
  try {
    if (!bgMusic.paused) return;
    await bgMusic.play();
    console.debug('[bgMusic] playing');
  } catch (err) {
    // autoplay blocked — will wait for user interaction
    console.debug('[bgMusic] play blocked, waiting for user interaction', err);
  }
}

function pauseBackgroundMusic() {
  try { bgMusic.pause(); } catch (e) { console.debug('[bgMusic] pause failed', e); }
}

// add bottom padding so player is fully visible
const BOTTOM_PADDING = 80;

// Game Variables
let player = { x: 100, y: 300, width: 64, height: 64, dy: 0, isJumping: false, doubleJumped: false };
let gravity = 0.8;
let jumpStrength = -20;
let groundLevel = (gameCanvas?.height || 480) - player.height - BOTTOM_PADDING;
let obstacles = [];
let stars = [];
let hasShield = false;
let score = 0;
let gameRunning = false;
let obstacleTimer = null;
let lastJumpTime = 0;
let animationFrameId;
let gameEnded = false; // new flag to prevent multiple endGame runs

// --- POWER-UP state & timer ---
let powerUps = [];
let powerUpTimer = null;

// ensure canvases are sized and update ground level
function resizeCanvases() {
  if (!gameCanvas || !bgCanvas || !gameContainer) {
    console.warn('Canvas or container missing');
    return;
  }

  const isFull = gameContainer.classList.contains('game-full');
  const w = isFull ? window.innerWidth : Math.min(window.innerWidth - 40, 1024);
  const h = isFull ? window.innerHeight : Math.max(480, Math.min(Math.floor(window.innerHeight * 0.7), 768));

  [gameCanvas, bgCanvas].forEach(c => {
    c.width = w;
    c.height = h;
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    c.style.position = 'absolute';
    c.style.top = '0';
    c.style.left = '0';
  });

  // update derived values (subtract bottom padding so player is visible)
  groundLevel = (gameCanvas.height || 480) - player.height - BOTTOM_PADDING;

  // re-init stars for new size
  initStars();
}

// call resize on load and window resize
window.addEventListener('resize', resizeCanvases);
window.addEventListener('load', () => {
  resizeCanvases();
  // keep menu visible until player starts
  scoreDisplay.style.display = 'none';
});

function initStars() {
  stars = [];
  const w = bgCanvas.width || 800;
  const h = bgCanvas.height || 600;
  for (let i = 0; i < 100; i++) {
    stars.push({
      x: Math.random() * w,
      y: Math.random() * h,
      size: Math.random() * 2,
      speed: Math.random() * 0.5 + 0.2
    });
  }
}

// make draw functions safe if context missing
function drawStars() {
  if (!bgCtx) return;
  bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
  bgCtx.fillStyle = 'white';
  stars.forEach(star => {
    star.x -= star.speed;
    if (star.x < 0) star.x = bgCanvas.width;
    bgCtx.fillRect(star.x, star.y, star.size, star.size);
  });
}

// spawnObstacle: clamp / scale sizes so obstacles never cover whole screen
function spawnObstacle() {
  if (!gameCanvas) return;
  if (!gameRunning) return;

  const defaultSize = 64;

  // use natural sizes only if > 0
  let obsW = (asteroidImg && asteroidImg.naturalWidth) > 0 ? asteroidImg.naturalWidth : defaultSize;
  let obsH = (asteroidImg && asteroidImg.naturalHeight) > 0 ? asteroidImg.naturalHeight : defaultSize;

  // scale down to a reasonable portion of canvas height
  const maxObsHeight = Math.max(32, Math.floor(gameCanvas.height * 0.18));
  const scale = obsH > maxObsHeight ? (maxObsHeight / obsH) : 1;
  obsW = Math.round(obsW * scale);
  obsH = Math.round(obsH * scale);

  // clamp sizes
  obsW = Math.max(32, Math.min(obsW, Math.floor(gameCanvas.width * 0.25)));
  obsH = Math.max(32, Math.min(obsH, Math.floor(gameCanvas.height * 0.4)));

  const startX = gameCanvas.width + 50;
  const y = Math.max(0, gameCanvas.height - obsH - BOTTOM_PADDING);

  const speed = 4 + Math.random() * 3 + (score * 0.01 || 0);
  obstacles.push({ x: startX, y, width: obsW, height: obsH, speed });

  console.debug('[spawnObstacle]', { x: startX, y, width: obsW, height: obsH, speed, total: obstacles.length });
}

// drawObstacles: ensure safe draw and reliable collision detection
function drawObstacles() {
  if (!ctx) return;
  for (let i = obstacles.length - 1; i >= 0; i--) {
    const o = obstacles[i];
    // ensure numeric fields
    o.x = Number(o.x) || 0;
    o.y = Number(o.y) || 0;
    o.width = Math.max(8, Number(o.width) || 32);
    o.height = Math.max(8, Number(o.height) || 32);
    o.speed = Number(o.speed) || 4;

    o.x -= o.speed;

    // remove off-screen
    if (o.x + o.width < -50) {
      obstacles.splice(i, 1);
      continue;
    }

    // draw asteroid (image fallback)
    if (asteroidImg && asteroidImg.complete && asteroidImg.naturalWidth) {
      ctx.drawImage(asteroidImg, o.x, o.y, o.width, o.height);
    } else {
      ctx.fillStyle = '#8b5e3c';
      ctx.fillRect(o.x, o.y, o.width, o.height);
    }

    // collision detection
    if (player && rectsOverlap(player, o)) {
      console.debug('[collision] player hit obstacle', { player, obstacle: o, hasShield });
      if (!hasShield) {
        // clear obstacles to avoid repeated collisions and call endGame once
        obstacles = [];
        endGame();
        return;
      } else {
        hasShield = false;
        obstacles.splice(i, 1);
      }
    }
  }
}

// --- POWER-UP: spawn and draw ---
function spawnPowerUp() {
  if (!gameCanvas || !gameRunning) return;

  const types = ['shield', 'score'];
  const type = types[Math.floor(Math.random() * types.length)];

  const size = Math.max(28, Math.round((gameCanvas.height || 480) * 0.06));
  const startX = (gameCanvas.width || 800) + 40;
  const y = Math.max(24, (groundLevel || (gameCanvas.height - BOTTOM_PADDING)) - size - Math.random() * 80);

  const speed = 3 + Math.random() * 2 + (score * 0.005 || 0);
  powerUps.push({ x: startX, y, width: size, height: size, speed, type });
  console.debug('[spawnPowerUp]', { type, x: startX, y, size, speed, total: powerUps.length });
}

function drawPowerUps() {
  if (!ctx) return;
  for (let i = powerUps.length - 1; i >= 0; i--) {
    const p = powerUps[i];
    p.x = Number(p.x) || 0;
    p.y = Number(p.y) || 0;
    p.width = Math.max(16, Number(p.width) || 32);
    p.height = Math.max(16, Number(p.height) || 32);
    p.speed = Number(p.speed) || 3;

    p.x -= p.speed;

    // remove off-screen
    if (p.x + p.width < -50) {
      powerUps.splice(i, 1);
      continue;
    }

    // draw visuals (image fallback)
    if (p.type === 'shield') {
      if (shieldBubbleImg && shieldBubbleImg.complete && shieldBubbleImg.naturalWidth) {
        ctx.drawImage(shieldBubbleImg, p.x, p.y, p.width, p.height);
      } else {
        ctx.fillStyle = 'rgba(0,200,255,0.9)';
        ctx.beginPath();
        ctx.arc(p.x + p.width/2, p.y + p.height/2, p.width/2, 0, Math.PI*2);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(p.x, p.y, p.width, p.height);
      ctx.fillStyle = '#111';
      ctx.font = 'bold 12px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+5', p.x + p.width/2, p.y + p.height/2);
    }

    // collision with player
    if (rectsOverlap(player, p)) {
      console.debug('[powerup] collected', p.type);
      if (p.type === 'shield') {
        hasShield = true;
        try { powerUpSound.currentTime = 0; powerUpSound.play(); } catch(e){ }
      } else {
        score += 5;
        if (scoreDisplay) scoreDisplay.textContent = 'Score: ' + score;
        try { powerUpSound.currentTime = 0; powerUpSound.play(); } catch(e){ }
      }
      powerUps.splice(i, 1);
    }
  }
}

function drawPlayer() {
  if (!ctx) return;

  if (spriteLoaded && spriteFrameWidth > 0) {
    const now = performance.now();
    const dt = Math.min(100, now - spriteLastTime); // clamp large deltas
    spriteLastTime = now;

    spriteFrameTimer += dt;
    while (spriteFrameTimer >= spriteFrameInterval) {
      spriteFrameTimer -= spriteFrameInterval;
      spriteFrameIndex = (spriteFrameIndex + 1) % SPRITE_FRAMES;
    }

    const sx = spriteFrameIndex * spriteFrameWidth;
    ctx.drawImage(
      playerSprite,
      sx, 0, spriteFrameWidth, spriteFrameHeight,
      player.x, player.y, player.width, player.height
    );
  } else {
    // fallback to single PNG if sprite not loaded yet
    ctx.drawImage(playerImg, player.x, player.y, player.width, player.height);
  }

  if (hasShield) {
    ctx.strokeStyle = 'cyan';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(player.x + player.width / 2, player.y + player.height / 2, player.width, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function jump() {
  player.dy = jumpStrength;
  player.isJumping = true;
  jumpSound.currentTime = 0;
  jumpSound.play();
}

function updateGame() {
  if (!gameRunning) return;

  drawStars();

  player.dy += gravity;
  player.y += player.dy;

  if (player.y >= groundLevel) {
    player.y = groundLevel;
    player.dy = 0;
    player.isJumping = false;
    player.doubleJumped = false;
  }

  obstacles.forEach(obs => obs.x -= 3);

  ctx.clearRect(0, 0, gameCanvas.width, gameCanvas.height);

  // draw power-ups first so they can be collected and appear under obstacles
  drawPowerUps();

  drawObstacles();
  drawPlayer();

  obstacles = obstacles.filter(obs => {
    if (obs.x + obs.width < 0) {
      score++;
      scoreDisplay.textContent = 'Score: ' + score;
      return false;
    }
    if (isColliding(player, obs)) {
      if (hasShield) {
        hasShield = false;
        return false;
      } else {
        endGame();
        return false;
      }
    }
    return true;
  });

  powerUps = powerUps.filter(p => {
    if (p.x + p.width < 0) return false;
    if (isColliding(player, p)) {
      if (p.type === 'shield') {
        hasShield = true;
        try { powerUpSound.currentTime = 0; powerUpSound.play(); } catch(e){ }
      } else {
        score += 5;
        if (scoreDisplay) scoreDisplay.textContent = 'Score: ' + score;
        try { powerUpSound.currentTime = 0; powerUpSound.play(); } catch(e){ }
      }
      return false;
    }
    return true;
  });
}

function isColliding(p, obj) {
  const buffer = 8;
  return (
    p.x + buffer < obj.x + obj.width &&
    p.x + p.width - buffer > obj.x &&
    p.y + buffer < obj.y + obj.height &&
    p.y + p.height - buffer > obj.y
  );
}

function gameLoop() {
  if (!gameRunning) return;
  updateGame();
  animationFrameId = requestAnimationFrame(gameLoop);
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// startGame now shows countdown then actually starts
async function startGame() {
  // prepare UI for start
  startMenu.classList.add('hidden');
  gameOverScreen.classList.add('hidden');

  // make the game container fullscreen and resize canvases
  gameContainer.classList.remove('hidden');
  gameContainer.classList.add('game-full');
  resizeCanvases();

  // show countdown (3,2,1)
  if (countdownEl) {
    countdownEl.classList.remove('hidden');
    for (let n = 3; n >= 1; n--) {
      countdownEl.textContent = n;
      // restart CSS animation if present
      countdownEl.style.animation = 'none';
      // force reflow
      // eslint-disable-next-line no-unused-expressions
      countdownEl.offsetWidth;
      countdownEl.style.animation = '';
      await sleep(1000);
    }
    countdownEl.classList.add('hidden');
  }

  // ensure music plays when starting the game
  playBackgroundMusic();

  // actual start logic
  player.y = Math.max(50, groundLevel - player.height); // place player just above ground
  player.dy = 0;
  player.isJumping = false;
  player.doubleJumped = false;
  obstacles = [];
  score = 0;
  hasShield = false;
  scoreDisplay.textContent = 'Score: 0';
  scoreDisplay.style.display = 'block';
  gameRunning = true;

  // show End Game button
  endBtn.style.display = 'block';

  initStars();

  // spawn one immediately so player sees obstacles right away
  spawnObstacle();

  // clear any previous timer and set a persistent one
  if (obstacleTimer) clearInterval(obstacleTimer);
  obstacleTimer = setInterval(() => {
    if (gameRunning) spawnObstacle();
  }, 2000);

  // power-ups every ~6-10s (start fresh)
  if (powerUpTimer) clearInterval(powerUpTimer);
  powerUpTimer = setInterval(() => {
    if (gameRunning && Math.random() < 0.95) spawnPowerUp();
  }, 7000 + Math.random() * 3000);

  cancelAnimationFrame(animationFrameId);
  gameLoop();
}

// stop the game and return to home (used by End Game)
function returnToHome() {
  // stop running game if active
  if (gameRunning) {
    gameRunning = false;
    clearInterval(obstacleTimer);
    clearInterval(powerUpTimer);
    cancelAnimationFrame(animationFrameId);
  }

  // pause background music when going back to home/menu
  pauseBackgroundMusic();

  // hide overlays and canvases, show main menu
  scoreDisplay.style.display = 'none';
  endBtn.style.display = 'none';
  gameContainer.classList.remove('game-full');
  // small delay to ensure class changes applied
  setTimeout(() => {
    gameContainer.classList.add('hidden');
    startMenu.classList.remove('hidden');
    gameOverScreen.classList.add('hidden');
    // re-check login state so start button reflects auth
    if (typeof checkLoginStatus === 'function') checkLoginStatus();
    // resize to revert sizes
    resizeCanvases();
  }, 50);
}

// End Game button now returns to home directly
endBtn?.addEventListener('click', () => {
  returnToHome();
});

// wire start and restart (ensure elements exist)
document.getElementById('startBtn')?.addEventListener('click', startGame);
document.getElementById('restartBtn')?.addEventListener('click', startGame);

// Controls
document.addEventListener('keydown', function(e) {
  if (e.code === 'ArrowUp' && gameRunning) {
    const currentTime = new Date().getTime();

    if (!player.isJumping) {
      jump();
      lastJumpTime = currentTime;
    } else if (!player.doubleJumped && currentTime - lastJumpTime <= 300) {
      jump();
      player.doubleJumped = true;
    }
  }
});

// Controls (keyboard already present above)
// Add touch / pointer support for mobile tap -> jump
function handleTapJump(e) {
  try {
    // only allow when game is running
    if (!gameRunning) return;

    // prevent page scroll/zoom on touch
    if (e.cancelable) e.preventDefault();

    const currentTime = Date.now();

    // If player not in jumping state -> normal jump
    if (!player.isJumping) {
      jump();
      lastJumpTime = currentTime;
    // Allow quick double-jump (same timing as keyboard)
    } else if (!player.doubleJumped && currentTime - lastJumpTime <= 300) {
      jump();
      player.doubleJumped = true;
    }
  } catch (err) {
    console.error('handleTapJump error', err);
  }
}

// Attach listeners to canvas elements (passive:false to allow preventDefault)
gameCanvas?.addEventListener('touchstart', handleTapJump, { passive: false });
bgCanvas?.addEventListener('touchstart', handleTapJump, { passive: false });

// Pointer events cover touch/pen/mouse on modern browsers
gameCanvas?.addEventListener('pointerdown', handleTapJump, { passive: false });
bgCanvas?.addEventListener('pointerdown', handleTapJump, { passive: false });

// unified leaderboard fetch + render (accepts target element id)
async function fetchLeaderboard(targetId = 'leaderboardContainer') {
  try {
    const res = await fetch(`${API_BASE}/api/leaderboard`, { credentials: 'include' });
    if (!res.ok) {
      console.error('Leaderboard fetch failed', res.status);
      return;
    }
    const data = await res.json();
    const container = document.getElementById(targetId);
    if (!container) return;

    container.innerHTML = '';
    if (!Array.isArray(data) || data.length === 0) {
      container.textContent = 'No scores yet';
      return;
    }

    const list = document.createElement('ol');
    list.className = 'list-group list-group-numbered w-100';
    data.forEach(row => {
      const li = document.createElement('li');
      li.className = 'list-group-item d-flex justify-content-between align-items-center';
      const name = document.createElement('span');
      name.textContent = row.username || 'anonymous';
      const scoreEl = document.createElement('span');
      scoreEl.className = 'badge bg-primary rounded-pill';
      scoreEl.textContent = row.score;
      li.appendChild(name);
      li.appendChild(scoreEl);
      list.appendChild(li);
    });
    container.appendChild(list);
  } catch (err) {
    console.error('fetchLeaderboard error', err);
  }
}

// update endGame to populate Game Over leaderboard immediately
async function endGame() {
  if (gameEnded) return;
  gameEnded = true;
  console.debug('[endGame] called, score=', score);

  // stop loops/timers
  gameRunning = false;
  if (obstacleTimer) { clearInterval(obstacleTimer); obstacleTimer = null; }
  if (powerUpTimer) { clearInterval(powerUpTimer); powerUpTimer = null; }
  if (animationFrameId) { cancelAnimationFrame(animationFrameId); animationFrameId = null; }

  try { if (finalScoreText) finalScoreText.textContent = 'Your Score: ' + score; } catch (err) { console.error(err); }

  // Submit score (best-effort) then refresh leaderboard shown on Game Over
  try {
    await fetch(`${API_BASE}/api/leaderboard/submit`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ score })
    });
  } catch (err) {
    console.error('Failed to submit score:', err);
  }

  // populate the Game Over leaderboard so player sees updated ranks immediately
  await fetchLeaderboard('gameOverLeaderboard');

  // Force show Game Over UI
  if (gameOverScreen) {
    gameOverScreen.classList.remove('hidden');
    gameOverScreen.style.display = 'flex';
    gameOverScreen.style.zIndex = '99999';
    gameOverScreen.style.pointerEvents = 'auto';
  }

  if (scoreDisplay) scoreDisplay.style.display = 'none';
  if (endBtn) endBtn.style.display = 'none';
  if (gameContainer) gameContainer.classList.remove('game-full');
  gameContainer.classList.add('hidden');

  // allow subsequent games after a short pause so UI settles
  setTimeout(() => { gameEnded = false; }, 300);
}

// wire Back to Home on Game Over screen
document.getElementById('backHomeBtn')?.addEventListener('click', () => {
  // hide game over and show main menu
  if (gameOverScreen) {
    gameOverScreen.classList.add('hidden');
    gameOverScreen.style.display = '';
  }
  startMenu.classList.remove('hidden');
  // refresh main leaderboard panel if you have one
  fetchLeaderboard('leaderboardContainer').catch(() => {});
});

// ensure other places that show leaderboard use the shared function
// e.g. when opening the leaderboard from the main menu:
document.getElementById('viewLeaderboardBtn')?.addEventListener('click', async () => {
  await fetchLeaderboard('leaderboardContainer');
  const lb = document.getElementById('leaderboardContainer');
  lb.classList.remove('hidden');
});


window.onload = checkLoginStatus;

fetch('http://localhost:5000/api/leaderboard', {
  credentials: 'include'
});

console.log('game.js loaded');

window.addEventListener('error', (ev) => {
  console.error('Global error:', ev.message, 'at', ev.filename + ':' + ev.lineno + ':' + ev.colno);
});

window.addEventListener('unhandledrejection', (ev) => {
  console.error('Unhandled promise rejection:', ev.reason);
});

// ensure start button always has a click handler wired (debug-safe)
function safeWireStartButton() {
  const startBtn = document.getElementById('startBtn');
  if (!startBtn) {
    console.warn('startBtn missing');
    return;
  }
  // remove previous to avoid duplicate handlers in dev reloads
  startBtn.replaceWith(startBtn.cloneNode(true));
  const newStart = document.getElementById('startBtn');
  newStart.addEventListener('click', async () => {
    try {
      console.log('Start button clicked');
      // attempt to start; if checkLoginStatus logic disables start, log state
      if (newStart.disabled) console.warn('Start button is disabled (check login state)');
      await startGame();
    } catch (err) {
      console.error('Error while starting game:', err);
    }
  });
}

// wire on load
window.addEventListener('load', () => {
  try {
    safeWireStartButton();
    // also wire restart and end if present
    document.getElementById('restartBtn')?.addEventListener('click', startGame);
    document.getElementById('endBtn')?.addEventListener('click', returnToHome);
    console.log('UI handlers wired');
  } catch (err) {
    console.error('Error wiring UI handlers:', err);
  }
});

// Replace or add this checkLoginStatus to populate modal/profile UI
async function checkLoginStatus() {
  try {
    const res = await fetch(`${API_BASE}/auth/status`, { credentials: 'include' });
    const data = await res.json();

    const modalProfile = document.getElementById('modalProfile');
    const modalAvatar = document.getElementById('modalAvatar');
    const modalUsername = document.getElementById('modalUsername');
    const loginWithX = document.getElementById('loginWithX');
    const playAsUserBtn = document.getElementById('playAsUserBtn');
    const logoutModalBtn = document.getElementById('logoutModalBtn');
    const startBtnHidden = document.getElementById('startBtn');

    if (data?.loggedIn) {
      // show profile in modal
      modalProfile.classList.remove('hidden');
      modalAvatar.src = data.user?.avatar || '';
      if (data.user?.avatar) modalAvatar.style.display = 'block';
      modalUsername.textContent = data.user?.username || data.user?.name || 'Player';

      // show user buttons, hide login
      loginWithX.classList.add('hidden');
      playAsUserBtn.classList.remove('hidden');
      logoutModalBtn.classList.remove('hidden');

      // enable hidden start so game.js start gating (if used)
      if (startBtnHidden) startBtnHidden.disabled = false;

      // wire Play as User to trigger start
      playAsUserBtn.onclick = () => { startBtnHidden?.click(); };
      logoutModalBtn.onclick = async () => {
        await fetch(`${API_BASE}/logout`, { method: 'POST', credentials: 'include' });
        // refresh status/UI
        await checkLoginStatus();
      };
    } else {
      // not logged in
      modalProfile.classList.add('hidden');
      if (modalAvatar) { modalAvatar.style.display = 'none'; modalAvatar.src = ''; }
      modalUsername.textContent = '';

      loginWithX.classList.remove('hidden');
      playAsUserBtn.classList.add('hidden');
      logoutModalBtn.classList.add('hidden');

      if (startBtnHidden) startBtnHidden.disabled = true;
    }
  } catch (err) {
    console.error('checkLoginStatus error', err);
  }
}

// ensure check runs on load and after auth actions
window.addEventListener('load', checkLoginStatus);
window.addEventListener('focus', checkLoginStatus);

async function endGame() {
  if (gameEnded) return;
  gameEnded = true;
  console.debug('[endGame] called, score=', score);

  // stop loops/timers
  gameRunning = false;
  if (obstacleTimer) { clearInterval(obstacleTimer); obstacleTimer = null; }
  if (powerUpTimer) { clearInterval(powerUpTimer); powerUpTimer = null; }
  if (animationFrameId) { cancelAnimationFrame(animationFrameId); animationFrameId = null; }

  try { if (finalScoreText) finalScoreText.textContent = 'Your Score: ' + score; } catch (err) { console.error(err); }

  // Submit score (best-effort) then refresh leaderboard shown on Game Over
  try {
    await fetch(`${API_BASE}/api/leaderboard/submit`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ score })
    });
  } catch (err) {
    console.error('Failed to submit score:', err);
  }

  // populate the Game Over leaderboard so player sees updated ranks immediately
  await fetchLeaderboard('gameOverLeaderboard');

  // Force show Game Over UI
  if (gameOverScreen) {
    gameOverScreen.classList.remove('hidden');
    gameOverScreen.style.display = 'flex';
    gameOverScreen.style.zIndex = '99999';
    gameOverScreen.style.pointerEvents = 'auto';
  }

  if (scoreDisplay) scoreDisplay.style.display = 'none';
  if (endBtn) endBtn.style.display = 'none';
  if (gameContainer) gameContainer.classList.remove('game-full');
  gameContainer.classList.add('hidden');

  // allow subsequent games after a short pause so UI settles
  setTimeout(() => { gameEnded = false; }, 300);
}

// ensure restart button wired to hide Game Over and start
const restartBtn = document.getElementById('restartBtn');
if (restartBtn) {
  restartBtn.removeEventListener?.('click', startGame);
  restartBtn.addEventListener('click', () => {
    // hide game over UI
    if (gameOverScreen) {
      gameOverScreen.classList.add('hidden');
      gameOverScreen.style.display = '';
    }
    // restart
    startGame();
  });
}

// Try to start background music on page load; if blocked, start on first user interaction
window.addEventListener('load', () => {
  playBackgroundMusic();
  const startOnInteraction = () => {
    playBackgroundMusic();
    document.removeEventListener('pointerdown', startOnInteraction);
    document.removeEventListener('touchstart', startOnInteraction);
  };
  document.addEventListener('pointerdown', startOnInteraction, { once: true });
  document.addEventListener('touchstart', startOnInteraction, { once: true });
});
