/**
 * ══════════════════════════════════════════════════════════════
 *  VOIDGATE — Cyber Strategy  |  script.js
 *  Quoridor-inspired 9×9 board game
 *  Canvas rendering + DOM UI overlay
 * ══════════════════════════════════════════════════════════════
 *
 *  BOARD COORDINATES
 *    Cells:  (col, row)  col 0-8, row 0-8
 *    H-walls: placed between row r and r+1, at col c..c+1
 *              stored as `H_r_c` (blocks top edge of row r+1)
 *    V-walls: placed between col c and c+1, at row r..r+1
 *              stored as `V_r_c` (blocks right edge of col c)
 *
 *  PLAYER GOALS
 *    P1 (cyan)   starts (4,8) — row 8, bottom — goal row 0
 *    P2 (magenta) starts (4,0) — row 0, top  — goal row 8
 */

'use strict';

// ────────────────────────────────── CONSTANTS ──────────────────
const BOARD_SIZE  = 9;
const WALL_COUNT  = 10;
const CELL_COLOR  = '#0d0b22';
const GRID_COLOR  = 'rgba(100,60,255,0.25)';
const P1_COLOR    = '#00f5ff';
const P2_COLOR    = '#ff3cac';
const MOVE_COLOR  = 'rgba(0,245,255,0.18)';
const MOVE_BORDER = 'rgba(0,245,255,0.7)';
const WALL_PREVIEW_COLOR = 'rgba(255,255,100,0.65)';

// AI think delay (ms) so it feels natural
const AI_DELAY = { easy: 600, medium: 500, hard: 400 };

// ────────────────────────────────── STATE ──────────────────────
let state = {};             // live game state (see initState)
let gameMode  = 'pvp';      // 'pvp' | 'ai'
let aiDiff    = 'medium';   // 'easy' | 'medium' | 'hard'
let soundOn   = true;
let aiThinking = false;

// Canvas context + dimensions
const canvas = document.getElementById('board-canvas');
const ctx    = canvas.getContext('2d');
let CELL, WALL_W, OFFSET_X, OFFSET_Y, BOARD_PX;

// Particle canvas (cosmetic only)
let pCanvas, pCtx, particles = [];

// ────────────────────────────────── AUDIO ──────────────────────
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;

function getAudio() {
  if (!audioCtx) audioCtx = new AudioCtx();
  return audioCtx;
}

/** Play a simple synthesized sound */
function playSound(type) {
  if (!soundOn) return;
  try {
    const ac = getAudio();
    const osc  = ac.createOscillator();
    const gain = ac.createGain();
    osc.connect(gain); gain.connect(ac.destination);

    const t = ac.currentTime;
    switch (type) {
      case 'move':
        osc.frequency.setValueAtTime(440, t);
        osc.frequency.exponentialRampToValueAtTime(660, t + 0.08);
        gain.gain.setValueAtTime(0.15, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
        osc.start(t); osc.stop(t + 0.12);
        break;
      case 'wall':
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(200, t);
        osc.frequency.exponentialRampToValueAtTime(120, t + 0.15);
        gain.gain.setValueAtTime(0.12, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        osc.start(t); osc.stop(t + 0.2);
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => {
          const o2 = ac.createOscillator();
          const g2 = ac.createGain();
          o2.connect(g2); g2.connect(ac.destination);
          const ts = t + i * 0.12;
          o2.frequency.setValueAtTime(f, ts);
          g2.gain.setValueAtTime(0.18, ts);
          g2.gain.exponentialRampToValueAtTime(0.001, ts + 0.28);
          o2.start(ts); o2.stop(ts + 0.3);
        });
        break;
      case 'error':
        osc.type = 'square';
        osc.frequency.setValueAtTime(120, t);
        gain.gain.setValueAtTime(0.08, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
        osc.start(t); osc.stop(t + 0.1);
        break;
      case 'hover':
        osc.frequency.setValueAtTime(880, t);
        gain.gain.setValueAtTime(0.03, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
        osc.start(t); osc.stop(t + 0.06);
        break;
    }
  } catch(e) {}
}

// ────────────────────────────────── GAME STATE ─────────────────
function initState() {
  state = {
    players: [
      { col: 4, row: 8, walls: WALL_COUNT, goalRow: 0 },   // P1 — bottom, goes up
      { col: 4, row: 0, walls: WALL_COUNT, goalRow: 8 },   // P2 — top, goes down
    ],
    walls: new Set(),      // placed wall keys  e.g. "H_3_2"
    turn: 0,               // 0 = P1, 1 = P2
    phase: 'move',         // 'move' | 'wall'  (not really used but kept for clarity)
    wallOrient: ['H','H'], // preferred orient per player
    validMoves: [],        // precomputed valid move cells
    wallPreview: null,     // { key, cells } being hovered
    moveCount: 0,
    history: [],           // array of { player, action, label }
    animQueue: [],         // smooth piece movement
    gameOver: false,
  };
  precomputeMoves();
}

// ────────────────────────────────── CANVAS SIZING ──────────────
function resizeCanvas() {
  const wrapper  = document.querySelector('.board-wrapper');
  const layout   = document.querySelector('.game-layout');
  if (!wrapper || !layout) return;

  // Available space
  const headerH  = document.querySelector('.game-header').offsetHeight;
  const panelW   = document.querySelector('.player-panel')?.offsetWidth || 0;
  const histW    = window.innerWidth > 700 ? 110 : 0;
  const gap      = 16;
  const padding  = 24;

  const availW = window.innerWidth  - 2 * panelW - 2 * gap - histW - padding;
  const availH = window.innerHeight - headerH - 70;

  const size = Math.min(availW, availH, 580);

  // Board is 9 cells + 8 gap slots
  // Layout: CELL WALL CELL WALL ... CELL  = 9*CELL + 8*WALL_W = size
  WALL_W = Math.round(size / 30);
  CELL   = Math.round((size - 8 * WALL_W) / 9);
  BOARD_PX = 9 * CELL + 8 * WALL_W;
  OFFSET_X = Math.round((size - BOARD_PX) / 2);
  OFFSET_Y = OFFSET_X;

  canvas.width  = size;
  canvas.height = size;
  canvas.style.width  = size + 'px';
  canvas.style.height = size + 'px';
}

/** Convert grid col/row to canvas pixel center */
function cellCenter(col, row) {
  const x = OFFSET_X + col * (CELL + WALL_W) + CELL / 2;
  const y = OFFSET_Y + row * (CELL + WALL_W) + CELL / 2;
  return { x, y };
}

/** Convert col/row to canvas top-left pixel */
function cellTL(col, row) {
  const x = OFFSET_X + col * (CELL + WALL_W);
  const y = OFFSET_Y + row * (CELL + WALL_W);
  return { x, y };
}

/** Convert canvas pixel to closest cell */
function pixelToCell(px, py) {
  const cx = px - OFFSET_X;
  const cy = py - OFFSET_Y;
  const stride = CELL + WALL_W;
  const col = Math.floor(cx / stride);
  const row = Math.floor(cy / stride);
  return { col, row };
}

/** Convert canvas pixel to wall slot (between cells) */
function pixelToWall(px, py, orient) {
  const cx = px - OFFSET_X;
  const cy = py - OFFSET_Y;
  const stride = CELL + WALL_W;

  if (orient === 'H') {
    // H wall between row r and r+1: click near the gap
    const row = Math.round(cy / stride) - 1;
    const col = Math.floor(cx / stride);
    return { row, col, orient: 'H' };
  } else {
    // V wall between col c and c+1
    const col = Math.round(cx / stride) - 1;
    const row = Math.floor(cy / stride);
    return { row, col, orient: 'V' };
  }
}

// ────────────────────────────────── WALL HELPERS ───────────────
/** Get the wall key */
function wallKey(orient, row, col) {
  return `${orient}_${row}_${col}`;
}

/**
 * Does a wall block movement from (c1,r1) → (c2,r2)?
 * Moving right (+col): V wall at row=min(r1,r2), col=min(c1,c2)
 * Moving down  (+row): H wall at row=min(r1,r2), col=min(c1,c2)
 */
function isBlockedByWall(c1, r1, c2, r2) {
  const dc = c2 - c1, dr = r2 - r1;

  if (dc === 1 && dr === 0) {
    // moving right: check V wall to the right of c1
    const k1 = wallKey('V', r1,   c1);
    const k2 = wallKey('V', r1-1, c1); // wall can span r1-1..r1
    return state.walls.has(k1) || state.walls.has(k2);
  }
  if (dc === -1 && dr === 0) {
    // moving left: check V wall to the right of c2 (= left of c1)
    const k1 = wallKey('V', r1,   c2);
    const k2 = wallKey('V', r1-1, c2);
    return state.walls.has(k1) || state.walls.has(k2);
  }
  if (dc === 0 && dr === 1) {
    // moving down: check H wall below r1
    const k1 = wallKey('H', r1,   c1);
    const k2 = wallKey('H', r1, c1-1);
    return state.walls.has(k1) || state.walls.has(k2);
  }
  if (dc === 0 && dr === -1) {
    // moving up: check H wall above r1 (below r2)
    const k1 = wallKey('H', r2,   c1);
    const k2 = wallKey('H', r2, c1-1);
    return state.walls.has(k1) || state.walls.has(k2);
  }
  return false;
}

/** All orthogonal neighbours reachable from (col,row) ignoring players */
function neighbours(col, row, wallSet) {
  const dirs = [[0,-1],[0,1],[-1,0],[1,0]];
  const result = [];
  for (const [dc, dr] of dirs) {
    const nc = col + dc, nr = row + dr;
    if (nc < 0 || nc >= BOARD_SIZE || nr < 0 || nr >= BOARD_SIZE) continue;
    // check walls using either live state or provided set
    if (wallSet) {
      if (_isBlockedByWallSet(wallSet, col, row, nc, nr)) continue;
    } else {
      if (isBlockedByWall(col, row, nc, nr)) continue;
    }
    result.push([nc, nr]);
  }
  return result;
}

/** Same as isBlockedByWall but takes an explicit Set */
function _isBlockedByWallSet(ws, c1, r1, c2, r2) {
  const dc = c2 - c1, dr = r2 - r1;
  if (dc === 1)  return ws.has(wallKey('V', r1, c1))   || ws.has(wallKey('V', r1-1, c1));
  if (dc === -1) return ws.has(wallKey('V', r1, c2))   || ws.has(wallKey('V', r1-1, c2));
  if (dr === 1)  return ws.has(wallKey('H', r1, c1))   || ws.has(wallKey('H', r1, c1-1));
  if (dr === -1) return ws.has(wallKey('H', r2, c1))   || ws.has(wallKey('H', r2, c1-1));
  return false;
}

/**
 * BFS from (startCol, startRow) to any cell where goalFn returns true.
 * Returns path length or Infinity if unreachable.
 */
function bfsDistance(startCol, startRow, goalFn, wallSet) {
  const queue = [[startCol, startRow, 0]];
  const visited = new Set();
  visited.add(`${startCol},${startRow}`);
  while (queue.length) {
    const [c, r, d] = queue.shift();
    if (goalFn(c, r)) return d;
    for (const [nc, nr] of neighbours(c, r, wallSet)) {
      const k = `${nc},${nr}`;
      if (!visited.has(k)) {
        visited.add(k);
        queue.push([nc, nr, d + 1]);
      }
    }
  }
  return Infinity;
}

/** Check that both players still have a path to their goal after hypothetical wallSet */
function pathsExist(wallSet) {
  const p0 = state.players[0];
  const p1 = state.players[1];
  const d0 = bfsDistance(p0.col, p0.row, (_c, r) => r === p0.goalRow, wallSet);
  const d1 = bfsDistance(p1.col, p1.row, (_c, r) => r === p1.goalRow, wallSet);
  return d0 < Infinity && d1 < Infinity;
}

/**
 * Compute all valid walls for given orientation starting at (row,col).
 * A wall occupies 2 consecutive slots.
 */
function wallCells(orient, row, col) {
  if (orient === 'H') return [{ row, col }, { row, col: col + 1 }];
  else                return [{ row, col }, { row: row + 1, col }];
}

function canPlaceWall(orient, row, col) {
  if (row < 0 || row >= BOARD_SIZE - 1) return false;
  if (col < 0 || col >= BOARD_SIZE - 1) return false;

  const cells = wallCells(orient, row, col);
  // Check no overlap with existing walls
  for (const { row: r, col: c } of cells) {
    const k = wallKey(orient, r, c);
    if (state.walls.has(k)) return false;
  }
  // Also check perpendicular center overlap
  const centerKey = wallKey(orient === 'H' ? 'V' : 'H', row, col);
  if (state.walls.has(centerKey)) return false;

  // Clone walls and test paths
  const newWalls = new Set(state.walls);
  for (const { row: r, col: c } of cells) newWalls.add(wallKey(orient, r, c));
  return pathsExist(newWalls);
}

function placeWall(orient, row, col) {
  const cells = wallCells(orient, row, col);
  for (const { row: r, col: c } of cells) {
    state.walls.add(wallKey(orient, r, c));
  }
}

// ────────────────────────────────── MOVEMENT ───────────────────
/**
 * Compute valid moves for current player (including jump-overs).
 */
function getValidMoves(playerIdx) {
  const me = state.players[playerIdx];
  const opp = state.players[1 - playerIdx];
  const moves = [];
  const dirs = [[0,-1],[0,1],[-1,0],[1,0]];

  for (const [dc, dr] of dirs) {
    const nc = me.col + dc, nr = me.row + dr;
    if (nc < 0 || nc >= BOARD_SIZE || nr < 0 || nr >= BOARD_SIZE) continue;
    if (isBlockedByWall(me.col, me.row, nc, nr)) continue;

    // Is opponent on this square?
    if (nc === opp.col && nr === opp.row) {
      // Try to jump straight over
      const jc = nc + dc, jr = nr + dr;
      const wallBehind = (jc < 0 || jc >= BOARD_SIZE || jr < 0 || jr >= BOARD_SIZE)
        || isBlockedByWall(nc, nr, jc, jr);

      if (!wallBehind) {
        moves.push([jc, jr]);
      } else {
        // Diagonal jumps
        for (const [sc, sr] of dirs) {
          if (sc === dc && sr === dr) continue;  // same direction
          if (sc === -dc && sr === -dr) continue; // backwards
          const diag_c = nc + sc, diag_r = nr + sr;
          if (diag_c < 0 || diag_c >= BOARD_SIZE || diag_r < 0 || diag_r >= BOARD_SIZE) continue;
          if (isBlockedByWall(nc, nr, diag_c, diag_r)) continue;
          moves.push([diag_c, diag_r]);
        }
      }
    } else {
      moves.push([nc, nr]);
    }
  }
  return moves;
}

function precomputeMoves() {
  state.validMoves = getValidMoves(state.turn);
}

function movePlayer(playerIdx, col, row) {
  const prev = { col: state.players[playerIdx].col, row: state.players[playerIdx].row };
  // Animate
  state.animQueue.push({
    player: playerIdx,
    from: prev,
    to: { col, row },
    progress: 0,
    duration: 0.18, // seconds
  });

  state.players[playerIdx].col = col;
  state.players[playerIdx].row = row;
  state.moveCount++;

  logMove(playerIdx, `M (${col},${row})`);
  playSound('move');
  spawnParticles(col, row, playerIdx === 0 ? P1_COLOR : P2_COLOR);

  // Check win
  const p = state.players[playerIdx];
  if (p.row === p.goalRow) {
    setTimeout(() => triggerWin(playerIdx), 300);
    return;
  }

  nextTurn();
}

function nextTurn() {
  state.turn = 1 - state.turn;
  updateActivePanel();
  updateTurnIndicator();
  precomputeMoves();
  renderBoard();

  if (gameMode === 'ai' && state.turn === 1 && !state.gameOver) {
    setTimeout(aiTakeTurn, AI_DELAY[aiDiff]);
  }
}

// ────────────────────────────────── WIN ────────────────────────
function triggerWin(playerIdx) {
  state.gameOver = true;
  playSound('win');

  const title = document.getElementById('victory-title');
  const stats = document.getElementById('victory-stats');
  const names = ['PLAYER 1', gameMode === 'ai' ? 'AI' : 'PLAYER 2'];

  title.textContent = `${names[playerIdx]} WINS!`;
  title.style.textShadow = playerIdx === 0
    ? '0 0 20px #00f5ff, 0 0 50px rgba(0,245,255,0.5)'
    : '0 0 20px #ff3cac, 0 0 50px rgba(255,60,172,0.5)';

  const p0 = state.players[0], p1 = state.players[1];
  stats.innerHTML =
    `Moves played: <b>${state.moveCount}</b><br>` +
    `P1 walls left: <b>${p0.walls}</b><br>` +
    `P2 walls left: <b>${p1.walls}</b>`;

  spawnBurst(playerIdx === 0 ? P1_COLOR : P2_COLOR);
  showScreen('screen-victory');
}

// ────────────────────────────────── LOG ────────────────────────
function logMove(playerIdx, label) {
  const entry = { player: playerIdx, label };
  state.history.push(entry);

  const list = document.getElementById('history-list');
  const div  = document.createElement('div');
  div.className = `history-entry p${playerIdx + 1}`;
  div.textContent = `P${playerIdx + 1} ${label}`;
  list.appendChild(div);
  list.scrollTop = list.scrollHeight;
}

// ────────────────────────────────── DRAWING ────────────────────
let lastTime = 0;
let animFrameId;

function renderLoop(ts) {
  const dt = Math.min((ts - lastTime) / 1000, 0.05);
  lastTime = ts;

  // Advance animations
  state.animQueue = state.animQueue.filter(a => {
    a.progress += dt / a.duration;
    return a.progress < 1;
  });

  renderBoard();
  updateParticles(dt);

  animFrameId = requestAnimationFrame(renderLoop);
}

function renderBoard() {
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  drawBackground();
  drawGrid();
  drawWalls();
  if (state.wallPreview) drawWallPreview(state.wallPreview);
  drawValidMoves();
  drawPlayers();
}

function drawBackground() {
  // Board background
  ctx.fillStyle = '#08061a';
  ctx.beginPath();
  ctx.roundRect(OFFSET_X - 4, OFFSET_Y - 4, BOARD_PX + 8, BOARD_PX + 8, 10);
  ctx.fill();
}

function drawGrid() {
  // Draw all cells
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const { x, y } = cellTL(c, r);
      // Cell fill
      ctx.fillStyle = CELL_COLOR;
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, CELL - 2, CELL - 2, 3);
      ctx.fill();

      // Subtle inner border
      ctx.strokeStyle = GRID_COLOR;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, CELL - 2, CELL - 2, 3);
      ctx.stroke();
    }
  }

  // Goal rows
  drawGoalRow(0, P2_COLOR, 0.07);  // P2's goal at top
  drawGoalRow(8, P1_COLOR, 0.07);  // P1's goal at bottom
}

function drawGoalRow(targetRow, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  for (let c = 0; c < BOARD_SIZE; c++) {
    const { x, y } = cellTL(c, targetRow);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x + 1, y + 1, CELL - 2, CELL - 2, 3);
    ctx.fill();
  }
  ctx.restore();
}

function drawWalls() {
  for (const key of state.walls) {
    const [orient, rowStr, colStr] = key.split('_');
    const r = parseInt(rowStr), c = parseInt(colStr);

    // Determine color by who placed it (simple heuristic: we track this separately)
    const color = state.wallOwnership?.get(key) === 1 ? P2_COLOR : P1_COLOR;
    drawWallSegment(orient, r, c, color, 0.9);
  }
}

function drawWallSegment(orient, row, col, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;

  let x, y, w, h;
  if (orient === 'H') {
    // Horizontal: spans full width of cell, sits in the gap below this row
    const tl = cellTL(col, row);
    x = tl.x;
    y = tl.y + CELL;
    w = CELL;
    h = WALL_W;
  } else {
    // Vertical: spans full height of cell, sits in gap to right of col
    const tl = cellTL(col, row);
    x = tl.x + CELL;
    y = tl.y;
    w = WALL_W;
    h = CELL;
  }

  // Shadow / glow
  ctx.shadowColor  = color;
  ctx.shadowBlur   = 10;
  ctx.fillStyle    = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 2);
  ctx.fill();
  ctx.restore();
}

function drawWallPreview(preview) {
  if (!preview) return;
  const { orient, row, col, valid } = preview;
  const color = valid ? WALL_PREVIEW_COLOR : 'rgba(255,50,50,0.6)';

  for (const cell of wallCells(orient, row, col)) {
    if (cell.row < 0 || cell.row >= BOARD_SIZE - 1) continue;
    if (cell.col < 0 || cell.col >= BOARD_SIZE - 1) continue;
    drawWallSegment(orient, cell.row, cell.col, color, 0.55);
  }
}

function drawValidMoves() {
  if (state.gameOver) return;
  for (const [c, r] of state.validMoves) {
    const { x, y } = cellTL(c, r);
    ctx.save();
    ctx.fillStyle   = MOVE_COLOR;
    ctx.strokeStyle = MOVE_BORDER;
    ctx.lineWidth   = 1.5;
    ctx.shadowColor = MOVE_BORDER;
    ctx.shadowBlur  = 8;
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 2, CELL - 4, CELL - 4, 5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawPlayers() {
  for (let i = 0; i < 2; i++) {
    const p     = state.players[i];
    const color = i === 0 ? P1_COLOR : P2_COLOR;
    let col = p.col, row = p.row;

    // Interpolate if animating
    const anim = state.animQueue.find(a => a.player === i);
    if (anim) {
      const t = easeInOut(anim.progress);
      col = anim.from.col + (anim.to.col - anim.from.col) * t;
      row = anim.from.row + (anim.to.row - anim.from.row) * t;
    }

    const { x, y } = cellCenter(col, row);
    const r = CELL * 0.36;

    ctx.save();
    // Outer glow
    ctx.shadowColor = color;
    ctx.shadowBlur  = 18;

    // Body circle
    const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
    grad.addColorStop(0, '#fff');
    grad.addColorStop(0.4, color);
    grad.addColorStop(1, shadeColor(color, -60));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    // Direction indicator
    const arrowDir = i === 0 ? -1 : 1; // P1 up, P2 down
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.beginPath();
    ctx.moveTo(x, y + arrowDir * r * 0.55);
    ctx.lineTo(x - r * 0.3, y - arrowDir * r * 0.2);
    ctx.lineTo(x + r * 0.3, y - arrowDir * r * 0.2);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }
}

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
}

function shadeColor(hex, pct) {
  const n = parseInt(hex.replace('#',''), 16);
  const r = Math.max(0, Math.min(255, (n>>16) + pct));
  const g = Math.max(0, Math.min(255, ((n>>8)&0xff) + pct));
  const b = Math.max(0, Math.min(255, (n&0xff) + pct));
  return `rgb(${r},${g},${b})`;
}

// ────────────────────────────────── PARTICLES ──────────────────
function initParticleCanvas() {
  pCanvas = document.createElement('canvas');
  pCanvas.id = 'particle-canvas';
  pCanvas.width  = window.innerWidth;
  pCanvas.height = window.innerHeight;
  document.body.appendChild(pCanvas);
  pCtx = pCanvas.getContext('2d');
  window.addEventListener('resize', () => {
    pCanvas.width  = window.innerWidth;
    pCanvas.height = window.innerHeight;
  });
}

function spawnParticles(col, row, color) {
  const rect = canvas.getBoundingClientRect();
  const { x, y } = cellCenter(col, row);
  const px = rect.left + x, py = rect.top + y;

  for (let i = 0; i < 10; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 40 + Math.random() * 80;
    particles.push({
      x: px, y: py,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1, decay: 1.8 + Math.random() * 1.2,
      size: 2 + Math.random() * 3,
      color,
    });
  }
}

function spawnBurst(color) {
  const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
  for (let i = 0; i < 60; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 80 + Math.random() * 200;
    particles.push({
      x: cx, y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1, decay: 0.7 + Math.random() * 0.5,
      size: 2 + Math.random() * 5,
      color,
    });
  }
}

function updateParticles(dt) {
  if (!pCtx) return;
  pCtx.clearRect(0, 0, pCanvas.width, pCanvas.height);
  particles = particles.filter(p => {
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= 0.95; p.vy *= 0.95;
    p.life -= p.decay * dt;
    if (p.life <= 0) return false;
    pCtx.save();
    pCtx.globalAlpha = p.life;
    pCtx.fillStyle = p.color;
    pCtx.shadowColor = p.color;
    pCtx.shadowBlur = 6;
    pCtx.beginPath();
    pCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    pCtx.fill();
    pCtx.restore();
    return true;
  });
}

// ────────────────────────────────── UI UPDATES ─────────────────
function updateWallPips() {
  for (let i = 0; i < 2; i++) {
    const el = document.getElementById(`walls-p${i + 1}`);
    el.innerHTML = '';
    for (let w = 0; w < WALL_COUNT; w++) {
      const pip = document.createElement('div');
      pip.className = 'wall-pip' + (w >= state.players[i].walls ? ' used' : '');
      el.appendChild(pip);
    }
  }
}

function updateTurnIndicator() {
  const el  = document.getElementById('turn-indicator');
  const names = ['PLAYER 1', gameMode === 'ai' ? 'AI' : 'PLAYER 2'];
  const p   = state.turn;
  el.textContent = `${names[p]}'S TURN`;
  el.className   = `turn-indicator t${p + 1}`;
}

function updateActivePanel() {
  document.getElementById('panel-p1').classList.toggle('active-panel', state.turn === 0);
  document.getElementById('panel-p2').classList.toggle('active-panel', state.turn === 1);
}

// ────────────────────────────────── INPUT ──────────────────────
function getCanvasPos(e) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width  / rect.width;
  const scaleY = canvas.height / rect.height;
  let cx, cy;

  if (e.touches) {
    cx = (e.touches[0].clientX - rect.left) * scaleX;
    cy = (e.touches[0].clientY - rect.top)  * scaleY;
  } else {
    cx = (e.clientX - rect.left) * scaleX;
    cy = (e.clientY - rect.top)  * scaleY;
  }
  return { cx, cy };
}

canvas.addEventListener('mousemove', e => {
  if (state.gameOver) return;
  if (gameMode === 'ai' && state.turn === 1) return;
  const { cx, cy } = getCanvasPos(e);
  handlePointerMove(cx, cy);
});

canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  if (state.gameOver) return;
  const { cx, cy } = getCanvasPos(e);
  handlePointerMove(cx, cy);
}, { passive: false });

canvas.addEventListener('click', e => {
  if (state.gameOver) return;
  if (gameMode === 'ai' && state.turn === 1) return;
  if (aiThinking) return;
  const { cx, cy } = getCanvasPos(e);
  handleClick(cx, cy);
});

canvas.addEventListener('touchend', e => {
  e.preventDefault();
  if (state.gameOver) return;
  if (gameMode === 'ai' && state.turn === 1) return;
  if (aiThinking) return;
  const rect   = canvas.getBoundingClientRect();
  const scaleX = canvas.width  / rect.width;
  const scaleY = canvas.height / rect.height;
  const cx = (e.changedTouches[0].clientX - rect.left) * scaleX;
  const cy = (e.changedTouches[0].clientY - rect.top)  * scaleY;
  handleClick(cx, cy);
}, { passive: false });

canvas.addEventListener('mouseleave', () => {
  state.wallPreview = null;
  renderBoard();
});

function handlePointerMove(cx, cy) {
  const orient = state.wallOrient[state.turn];
  const wp = pixelToWall(cx, cy, orient);

  if (wp.row >= 0 && wp.row < BOARD_SIZE - 1 && wp.col >= 0 && wp.col < BOARD_SIZE - 1) {
    const valid = canPlaceWall(orient, wp.row, wp.col)
                  && state.players[state.turn].walls > 0;
    const newPreview = { orient, row: wp.row, col: wp.col, valid };
    // Only update if changed
    if (!state.wallPreview ||
        state.wallPreview.row !== newPreview.row ||
        state.wallPreview.col !== newPreview.col ||
        state.wallPreview.orient !== newPreview.orient) {
      state.wallPreview = newPreview;
      renderBoard();
    }
  } else {
    if (state.wallPreview) { state.wallPreview = null; renderBoard(); }
  }
}

function handleClick(cx, cy) {
  // Try move click first
  const { col, row } = pixelToCell(cx, cy);
  if (col >= 0 && col < BOARD_SIZE && row >= 0 && row < BOARD_SIZE) {
    // Is it a valid move?
    const isMove = state.validMoves.some(([c, r]) => c === col && r === row);
    if (isMove) {
      movePlayer(state.turn, col, row);
      state.wallPreview = null;
      updateWallPips();
      return;
    }
  }

  // Try wall placement
  const orient = state.wallOrient[state.turn];
  const wp     = pixelToWall(cx, cy, orient);

  if (state.players[state.turn].walls > 0 &&
      canPlaceWall(orient, wp.row, wp.col)) {
    // Track ownership
    if (!state.wallOwnership) state.wallOwnership = new Map();
    const cells = wallCells(orient, wp.row, wp.col);
    cells.forEach(({ row: r, col: c }) => {
      state.wallOwnership.set(wallKey(orient, r, c), state.turn);
    });

    placeWall(orient, wp.row, wp.col);
    state.players[state.turn].walls--;
    logMove(state.turn, `W ${orient}(${wp.col},${wp.row})`);
    playSound('wall');
    updateWallPips();
    state.wallPreview = null;
    nextTurn();
  } else {
    playSound('error');
  }
}

// ────────────────────────────────── WALL ORIENTATION BUTTONS ───
function setupOrientButtons() {
  for (let p = 1; p <= 2; p++) {
    const pi = p - 1;
    document.getElementById(`p${p}-h`).addEventListener('click', () => setOrient(pi, 'H'));
    document.getElementById(`p${p}-v`).addEventListener('click', () => setOrient(pi, 'V'));
  }
}

function setOrient(playerIdx, orient) {
  state.wallOrient[playerIdx] = orient;
  const pfx = `p${playerIdx + 1}`;
  document.getElementById(`${pfx}-h`).classList.toggle('active', orient === 'H');
  document.getElementById(`${pfx}-v`).classList.toggle('active', orient === 'V');
  state.wallPreview = null;
  renderBoard();
}

// ────────────────────────────────── AI ────────────────────────
function aiTakeTurn() {
  if (state.gameOver || state.turn !== 1) return;
  aiThinking = true;

  const move = computeAiMove();

  setTimeout(() => {
    if (move.type === 'move') {
      movePlayer(1, move.col, move.row);
    } else {
      // Track ownership
      if (!state.wallOwnership) state.wallOwnership = new Map();
      const cells = wallCells(move.orient, move.row, move.col);
      cells.forEach(({ row: r, col: c }) => {
        state.wallOwnership.set(wallKey(move.orient, r, c), 1);
      });

      placeWall(move.orient, move.row, move.col);
      state.players[1].walls--;
      logMove(1, `W ${move.orient}(${move.col},${move.row})`);
      playSound('wall');
      updateWallPips();
      nextTurn();
    }
    aiThinking = false;
    updateWallPips();
  }, 80);
}

function computeAiMove() {
  const ai  = state.players[1];
  const opp = state.players[0];

  // BFS distances
  const aiDist  = bfsDistance(ai.col,  ai.row,  (_c, r) => r === ai.goalRow);
  const oppDist = bfsDistance(opp.col, opp.row, (_c, r) => r === opp.goalRow);

  // ── EASY: mostly random ─────────────────────────────────────
  if (aiDiff === 'easy') {
    // 80% chance just move forward
    if (Math.random() < 0.8 || state.players[1].walls === 0) {
      return bestMoveForPlayer(1);
    }
    return randomValidWall() || bestMoveForPlayer(1);
  }

  // ── MEDIUM: BFS-based ──────────────────────────────────────
  if (aiDiff === 'medium') {
    // If AI is very close to winning, just move
    if (aiDist <= 2) return bestMoveForPlayer(1);

    // If opponent is close, consider blocking
    if (oppDist <= 3 && state.players[1].walls > 2) {
      const wall = bestBlockingWall(opp, opp.goalRow);
      if (wall) return wall;
    }
    return bestMoveForPlayer(1);
  }

  // ── HARD: minimax-lite ─────────────────────────────────────
  // Always try to maximize (AI dist improvement) - (Opp dist penalty)
  let bestScore = -Infinity;
  let bestAction = null;

  // Evaluate moves
  const moves = getValidMoves(1);
  for (const [c, r] of moves) {
    const newAiDist  = bfsDistance(c, r, (_c2, r2) => r2 === ai.goalRow);
    const score      = (aiDist - newAiDist) * 2 - oppDist;
    if (score > bestScore) { bestScore = score; bestAction = { type:'move', col:c, row:r }; }
  }

  // Evaluate walls (only if we have them and it's strategically worth it)
  if (state.players[1].walls > 1 && oppDist < aiDist + 3) {
    const wall = bestBlockingWall(opp, opp.goalRow, aiDist);
    if (wall) {
      // Wall score: how much does it slow opponent?
      const fakeWalls = new Set(state.walls);
      const cells = wallCells(wall.orient, wall.row, wall.col);
      cells.forEach(({ row: r, col: c }) => fakeWalls.add(wallKey(wall.orient, r, c)));
      const newOppDist = bfsDistance(opp.col, opp.row, (_c, r) => r === opp.goalRow, fakeWalls);
      const wallScore  = (newOppDist - oppDist) * 2.5 - aiDist;
      if (wallScore > bestScore) { bestScore = wallScore; bestAction = wall; }
    }
  }

  return bestAction || bestMoveForPlayer(1);
}

/** Simple greedy: pick the move that gets closest to goal */
function bestMoveForPlayer(idx) {
  const p    = state.players[idx];
  const moves = getValidMoves(idx);
  if (moves.length === 0) return { type:'move', col: p.col, row: p.row };

  let best = null, bestDist = Infinity;
  for (const [c, r] of moves) {
    const d = bfsDistance(c, r, (_c, gr) => gr === p.goalRow);
    if (d < bestDist) { bestDist = d; best = [c, r]; }
  }
  return { type:'move', col: best[0], row: best[1] };
}

/** Try to find a wall that maximally extends opp's BFS distance */
function bestBlockingWall(opp, goalRow, _aiDist) {
  let bestWall = null, bestDelta = 1; // require at least +1

  // Sample candidate positions near opponent's path
  for (let r = 0; r < BOARD_SIZE - 1; r++) {
    for (let c = 0; c < BOARD_SIZE - 1; c++) {
      for (const orient of ['H', 'V']) {
        if (!canPlaceWall(orient, r, c)) continue;
        const fakeWalls = new Set(state.walls);
        const cells = wallCells(orient, r, c);
        cells.forEach(({ row: wr, col: wc }) => fakeWalls.add(wallKey(orient, wr, wc)));
        const newDist = bfsDistance(opp.col, opp.row, (_c, gr) => gr === goalRow, fakeWalls);
        const delta   = newDist - bfsDistance(opp.col, opp.row, (_c, gr) => gr === goalRow);
        if (delta > bestDelta) {
          bestDelta = delta;
          bestWall  = { type:'wall', orient, row: r, col: c };
        }
      }
    }
  }
  return bestWall;
}

function randomValidWall() {
  const candidates = [];
  for (let r = 0; r < BOARD_SIZE - 1; r++) {
    for (let c = 0; c < BOARD_SIZE - 1; c++) {
      for (const orient of ['H', 'V']) {
        if (canPlaceWall(orient, r, c)) {
          candidates.push({ type:'wall', orient, row: r, col: c });
        }
      }
    }
  }
  if (!candidates.length) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

// ────────────────────────────────── UNDO ───────────────────────
function undoLastMove() {
  // Simplified undo: restart game but don't pop history properly
  // (Full state-snapshot undo omitted for brevity but structure is here)
  playSound('error');
  // TODO: full snapshot-based undo
}

// ────────────────────────────────── SCREEN NAVIGATION ──────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// ────────────────────────────────── GAME START ─────────────────
function startGame() {
  initState();
  updateWallPips();
  updateTurnIndicator();
  updateActivePanel();

  // History clear
  document.getElementById('history-list').innerHTML = '';

  // Orient defaults
  setOrient(0, 'H');
  setOrient(1, 'H');

  showScreen('screen-game');
  resizeCanvas();
  renderBoard();

  if (!animFrameId) {
    lastTime = performance.now();
    animFrameId = requestAnimationFrame(renderLoop);
  }

  if (gameMode === 'ai' && state.turn === 1) {
    setTimeout(aiTakeTurn, AI_DELAY[aiDiff]);
  }
}

// ────────────────────────────────── EVENT WIRING ───────────────
document.addEventListener('DOMContentLoaded', () => {
  initParticleCanvas();
  setupOrientButtons();

  // ── Menu ─────────────────────────────────────────────────────
  document.getElementById('btn-pvp').addEventListener('click', () => {
    gameMode = 'pvp';
    document.getElementById('ai-options').classList.add('hidden');
    // Update P2 label
    document.querySelector('#panel-p2 .player-name').textContent = 'PLAYER 2';
    startGame();
  });

  document.getElementById('btn-ai').addEventListener('click', () => {
    gameMode = 'ai';
    document.getElementById('ai-options').classList.toggle('hidden');
    document.querySelector('#panel-p2 .player-name').textContent = 'AI';
  });

  // Difficulty buttons
  document.querySelectorAll('.btn-diff').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.btn-diff').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      aiDiff = btn.dataset.diff;
    });
  });

  // Start AI game when difficulty is chosen and AI mode is active
  document.querySelectorAll('.btn-diff').forEach(btn => {
    btn.addEventListener('dblclick', () => {
      if (gameMode === 'ai') startGame();
    });
  });

  // Add a "START" button to AI options
  const aiOpts = document.getElementById('ai-options');
  const startAiBtn = document.createElement('button');
  startAiBtn.className = 'btn-neon';
  startAiBtn.innerHTML = '<span class="btn-icon">▶</span><span>START GAME</span>';
  startAiBtn.addEventListener('click', () => {
    document.querySelector('#panel-p2 .player-name').textContent = 'AI';
    startGame();
  });
  aiOpts.appendChild(startAiBtn);

  document.getElementById('btn-how').addEventListener('click', () => {
    showScreen('screen-howto');
  });
  document.getElementById('btn-back-menu').addEventListener('click', () => {
    showScreen('screen-menu');
  });

  // ── Sound toggles ─────────────────────────────────────────────
  document.getElementById('sound-toggle').addEventListener('change', e => {
    soundOn = e.target.checked;
    document.getElementById('sound-toggle-game').checked = soundOn;
  });
  document.getElementById('sound-toggle-game').addEventListener('change', e => {
    soundOn = e.target.checked;
    document.getElementById('sound-toggle').checked = soundOn;
  });

  // ── In-game buttons ───────────────────────────────────────────
  document.getElementById('btn-menu-exit').addEventListener('click', () => {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
    showScreen('screen-menu');
  });

  document.getElementById('btn-restart').addEventListener('click', () => {
    startGame();
  });

  document.getElementById('btn-undo').addEventListener('click', undoLastMove);

  // ── Victory screen ────────────────────────────────────────────
  document.getElementById('btn-play-again').addEventListener('click', () => {
    startGame();
  });
  document.getElementById('btn-to-menu').addEventListener('click', () => {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
    showScreen('screen-menu');
  });

  // ── Resize ────────────────────────────────────────────────────
  window.addEventListener('resize', () => {
    resizeCanvas();
    renderBoard();
  });

  // Start on menu
  showScreen('screen-menu');
});
