import { FIXTURE } from './fixture.js';
import {
  TABLES, verify, buildLeafSetFromRows, rechainTable, hostConsoleView, TRUST_BOUNDARY,
} from './verifier.js';
import { Sound } from './audio.js';

export const ROUND_SECONDS = 60;
export const TARGET_ROW_INDEX = 1;
export const CANVAS_W = 960;
export const CANVAS_H = 540;
const COL_X0 = 14;
const COL_W = 180;
const COL_GAP = 8;
const SEED = 'canary-heist-v1-synthetic';

/** Bounded adaptive friction tiers modeled on lab-code/villain_maze.py HEART_TIERS. */
export const FRICTION_TIERS = Object.freeze([
  { tier: 0, minScore: 0,  name: 'observe',      delayMs: 0,   softFailPct: 5,  decoyPerCol: 1, stallSec: 1.5 },
  { tier: 1, minScore: 25, name: 'standard',     delayMs: 180, softFailPct: 15, decoyPerCol: 1, stallSec: 2.0 },
  { tier: 2, minScore: 45, name: 'guided',       delayMs: 360, softFailPct: 28, decoyPerCol: 2, stallSec: 2.5 },
  { tier: 3, minScore: 65, name: 'maze',         delayMs: 600, softFailPct: 42, decoyPerCol: 2, stallSec: 3.0 },
  { tier: 4, minScore: 80, name: 'bureaucratic', delayMs: 900, softFailPct: 55, decoyPerCol: 2, stallSec: 4.0 },
]);

const SOFT_FAILS = Object.freeze([
  '202 DL_PENDING_INDEX', '404 DL_RECORD_RELOCATED', '409 DL_REVISION_CONFLICT',
  '422 DL_VALIDATION_RETRY', '429 DL_WINDOW_ROTATING', '202 DL_APPROVAL_QUEUE',
]);

const FORGED_EVENT_SUFFIX = '.clean.forged';
const FORGED_PAYLOAD = '00'.repeat(32);

export function hash32(input) {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function cloneRows(rows) {
  return JSON.parse(JSON.stringify(rows));
}

const $ = (id) => document.getElementById(id);

export class CanaryHeistGame {
  constructor() {
    this.canvas = $('arena-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.grid = $('a11y-grid');
    this.sound = new Sound();
    this.dom = {
      loading: $('loading'), title: $('title'), end: $('end'),
      timer: $('timer'), timerBox: $('timer-box'), score: $('score'), verdict: $('verdict'),
      hostStatus: $('host-status'), progress: $('progress'), friction: $('friction'),
      inspector: $('inspector'), checks: $('checks'), roots: $('roots'), feed: $('feed'),
      dramatic: $('dramatic-banner'), pending: $('pending-banner'), live: $('live'),
      modeForge: $('mode-forge'), modeSmash: $('mode-smash'), modeHint: $('mode-hint'),
      btnMutate: $('btn-mutate'), btnMute: $('btn-mute'), btnPause: $('btn-pause'),
      btnRestart: $('btn-restart'), btnStart: $('btn-start'), btnAgain: $('btn-again'),
      endHost: $('end-host'), endOffhost: $('end-offhost'), endMoment: $('end-moment'),
      endNarrative: $('end-narrative'), endStats: $('end-stats'), endChecks: $('end-checks'),
      endBoundary: $('end-boundary'), endEyebrow: $('end-eyebrow'), endH: $('end-h'),
    };
    this.busy = false;
    this.cleanLeaves = null;
    this.lastFrame = 0;
    this.scanPhase = 0;
    this.tiles = [];
    this.tileButtons = new Map();
    this.resetState();
  }

  resetState() {
    this.state = {
      phase: 'loading',
      timeLeft: ROUND_SECONDS,
      rowsByTable: cloneRows(FIXTURE.table_rows),
      leafSet: null,
      referee: null,
      host: null,
      mode: 'forge',
      selection: { kind: 'row', table: TABLES[0], index: 0 },
      heat: 0,
      decoysTripped: 0,
      softFails: 0,
      forges: 0,
      smashes: 0,
      mutations: 0,
      mutatedTargets: new Set(),
      firstDropShown: false,
      pendingAction: null,
      feed: [],
      endReason: '',
    };
    this.dom.feed.innerHTML = '';
  }

  tier() {
    let chosen = FRICTION_TIERS[0];
    for (const t of FRICTION_TIERS) if (this.state.heat >= t.minScore) chosen = t;
    return chosen;
  }

  log(text, level = '') {
    const li = document.createElement('li');
    if (level) li.className = level;
    li.textContent = text;
    this.dom.feed.prepend(li);
    while (this.dom.feed.children.length > 14) this.dom.feed.lastElementChild.remove();
    this.dom.live.textContent = text;
  }

  /** Deterministic soft-fail check (no Math.random in game verdicts). */
  rollsSoftFail(key) {
    const roll = hash32(`${SEED}|sf|${key}|${this.state.softFails}|${this.state.mutations}`) % 1000;
    return roll < this.tier().softFailPct * 10;
  }

  softFailCode(key) {
    return SOFT_FAILS[hash32(`${SEED}|err|${key}|${this.state.softFails}`) % SOFT_FAILS.length];
  }

  /** Recompute the canonical leaf set and run both untrusted host and off-host referee. */
  async recompute() {
    if (this.busy) return;
    this.busy = true;
    try {
      const s = this.state;
      const leafSet = await buildLeafSetFromRows(s.rowsByTable, FIXTURE.cycle_slug, FIXTURE.anchor.anchor_sha256);
      leafSet.table_rows = s.rowsByTable;
      s.leafSet = leafSet;
      s.referee = await verify(FIXTURE.anchor, leafSet, FIXTURE.prior_head_hash);
      s.host = await hostConsoleView(leafSet);
      this.renderReferee();
      if (!s.firstDropShown && s.referee.score < 100) {
        s.firstDropShown = true;
        this.showDramaticDrop(s.referee.score);
      }
    } finally {
      this.busy = false;
    }
  }

  /** Spatial tile list shared by canvas rendering, mouse hit-testing and a11y buttons. */
  getTiles() {
    const s = this.state;
    const decoys = this.tier().decoyPerCol;
    const tiles = [];
    for (let c = 0; c < TABLES.length; c++) {
      const table = TABLES[c];
      const x = COL_X0 + c * (COL_W + COL_GAP) + 4;
      for (let r = 0; r < s.rowsByTable[table].length; r++) {
        tiles.push({
          id: `row:${table}:${r}`, kind: 'row', table, index: r, col: c, row: r,
          x, y: 148 + r * 78, w: COL_W - 8, h: 70,
          isTarget: r === TARGET_ROW_INDEX,
          forged: s.mutatedTargets.has(`${table}:${r}`),
          data: s.rowsByTable[table][r],
        });
      }
      for (let d = 0; d < decoys; d++) {
        tiles.push({
          id: `decoy:${table}:${d}`, kind: 'decoy', table, index: d, col: c, row: 3 + d,
          x, y: 402 + d * 36, w: COL_W - 8, h: 30,
          label: `${table}-canary.example.invalid/page/${d + 1}`,
        });
      }
    }
    return tiles;
  }

  /** Real focusable DOM buttons aligned over canvas tiles for keyboard + screen readers. */
  renderA11yGrid() {
    this.tiles = this.getTiles();
    const desired = new Set(this.tiles.map((t) => t.id));
    for (const [id, btn] of this.tileButtons) {
      if (!desired.has(id)) { btn.remove(); this.tileButtons.delete(id); }
    }
    for (const tile of this.tiles) {
      let btn = this.tileButtons.get(tile.id);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tile-btn';
        btn.addEventListener('click', () => this.activateTile(tile.id));
        btn.addEventListener('keydown', (e) => this.onTileKey(e));
        this.grid.appendChild(btn);
        this.tileButtons.set(tile.id, btn);
      }
      const isSel = this.state.selection &&
        this.state.selection.kind === tile.kind &&
        this.state.selection.table === tile.table &&
        this.state.selection.index === tile.index;
      btn.tabIndex = isSel ? 0 : -1;
      if (tile.kind === 'row') {
        const tag = tile.forged ? 'forged' : tile.isTarget ? 'CANARY target' : 'telemetry row';
        btn.setAttribute('aria-label', `${tile.table} table, row ${tile.data.id}, ${tag}, event ${tile.data.event}, payload ${tile.data.payload_hash.slice(0, 12)}. Press Enter to ${this.state.mode}.`);
      } else {
        btn.setAttribute('aria-label', `${tile.table} table, decoy lure tile ${tile.label}. Avoid: costs time and raises friction.`);
      }
    }
    this.syncButtonPositions();
  }

  syncButtonPositions() {
    const rect = this.canvas.getBoundingClientRect();
    const sx = rect.width / CANVAS_W;
    const sy = rect.height / CANVAS_H;
    for (const tile of this.tiles) {
      const btn = this.tileButtons.get(tile.id);
      if (!btn) continue;
      btn.style.left = `${tile.x * sx}px`;
      btn.style.top = `${tile.y * sy}px`;
      btn.style.width = `${tile.w * sx}px`;
      btn.style.height = `${tile.h * sy}px`;
    }
  }

  /** Find the spatial tile matching current selection (falls back to first). */
  selectedTile() {
    const sel = this.state.selection;
    if (!sel) return null;
    return this.tiles.find((t) => t.kind === sel.kind && t.table === sel.table && t.index === sel.index) || this.tiles[0] || null;
  }

  focusSelected() {
    const tile = this.selectedTile();
    if (!tile) return;
    const btn = this.tileButtons.get(tile.id);
    if (btn) btn.focus({ preventScroll: true });
  }

  renderHUD() {
    const s = this.state;
    const t = this.tier();
    const r = s.referee;
    this.dom.timer.textContent = s.timeLeft.toFixed(1);
    this.dom.timerBox.classList.toggle('urgent', s.timeLeft <= 10);
    this.dom.score.textContent = r ? String(r.score) : '100';
    const v = r ? r.verdict : 'PASS';
    this.dom.verdict.textContent = v;
    this.dom.verdict.className = `badge ${v.toLowerCase()}`;
    const hostStatus = s.host ? s.host.status : 'OK (clean)';
    this.dom.hostStatus.textContent = hostStatus;
    this.dom.hostStatus.className = hostStatus === 'OK (clean)' ? 'host-ok' : 'host-err';
    this.dom.progress.textContent = `${s.mutatedTargets.size} / ${TABLES.length}`;
    this.dom.friction.textContent = `T${t.tier} ${t.name}`;
    this.dom.btnMutate.disabled = s.phase !== 'playing' || Boolean(s.pendingAction);
    this.dom.btnPause.textContent = s.phase === 'paused' ? 'Resume P' : 'Pause P';
  }

  renderReferee() {
    const r = this.state.referee;
    if (!r) return;
    this.dom.checks.innerHTML = '';
    for (const c of r.checks) {
      const li = document.createElement('li');
      const box = document.createElement('div');
      const name = document.createElement('span');
      name.textContent = c.name;
      const detail = document.createElement('div');
      detail.className = 'detail';
      detail.textContent = c.detail;
      box.append(name, detail);
      const badge = document.createElement('span');
      badge.className = `status status-${c.status}`;
      badge.textContent = c.status;
      li.append(box, badge);
      this.dom.checks.appendChild(li);
    }
    this.dom.roots.innerHTML =
      `anchor root  ${FIXTURE.anchor.merkle_root.slice(0, 24)}…<br>` +
      `recomputed   ${r.recomputed_root.slice(0, 24)}…<br>` +
      `head         ${FIXTURE.anchor.head_hash.slice(0, 24)}…<br>` +
      `cycle        ${FIXTURE.cycle_slug} · ${r.verdict} ${r.score}`;
    this.renderHUD();
  }

  renderInspector() {
    const tile = this.selectedTile();
    if (!tile) {
      this.dom.inspector.innerHTML = '<h2>Row inspector</h2><p class="empty">No telemetry row selected — click a tile, or use arrow keys and press Enter.</p>';
      return;
    }
    if (tile.kind === 'decoy') {
      this.dom.inspector.innerHTML =
        '<h2>Row inspector</h2><span class="inspector-tag decoy">DECOY LURE · .invalid</span>' +
        `<dl class="inspector-grid"><dt>table</dt><dd>${tile.table}</dd>` +
        `<dt>link</dt><dd>${tile.label}</dd>` +
        '<dt>effect</dt><dd>burns time + raises friction</dd></dl>';
      return;
    }
    const row = tile.data;
    const tag = tile.forged ? 'FORGED · locally rechained' : tile.isTarget ? 'CANARY TRIP · objective' : 'TELEMETRY ROW';
    this.dom.inspector.innerHTML =
      '<h2>Row inspector</h2>' +
      `<span class="inspector-tag ${tile.forged ? 'forged' : 'canary'}">${tag}</span>` +
      '<dl class="inspector-grid">' +
      `<dt>table / id</dt><dd>${tile.table} #${row.id}</dd>` +
      `<dt>event</dt><dd>${row.event}</dd>` +
      `<dt>source</dt><dd>${row.source}</dd>` +
      `<dt>payload_hash</dt><dd>${row.payload_hash.slice(0, 32)}…</dd>` +
      `<dt>chain_hash</dt><dd>${String(row.chain_hash).slice(0, 32)}…</dd>` +
      '</dl>';
  }

  showDramaticDrop(score) {
    this.dom.dramatic.innerHTML = `100 → ${score} FAIL`;
    this.dom.dramatic.hidden = false;
    this.sound.alarm();
    this.log(`OFF-HOST REFREE CATCH: score 100 → ${score} FAIL (host console still clean)`, 'bad');
    this.dom.live.textContent = `Off-host referee caught the edited leaf. Integrity score dropped from 100 to ${score}, verdict FAIL. Host console still reports clean.`;
    clearTimeout(this.dramaticTimer);
    this.dramaticTimer = setTimeout(() => { this.dom.dramatic.hidden = true; }, 1550);
  }

  draw(now) {
    const ctx = this.ctx;
    const s = this.state;
    const r = s.referee;
    const bad = Boolean(r && r.score < 100);
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = '#060a11';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Subtle grid backdrop.
    ctx.strokeStyle = 'rgba(36,52,77,0.35)';
    ctx.lineWidth = 1;
    for (let x = 0; x < CANVAS_W; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, CANVAS_H); ctx.stroke(); }
    for (let y = 0; y < CANVAS_H; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(CANVAS_W, y); ctx.stroke(); }

    // Merkle referee band.
    ctx.fillStyle = bad ? 'rgba(255,93,115,0.09)' : 'rgba(66,232,255,0.06)';
    ctx.fillRect(0, 0, CANVAS_W, 112);
    ctx.strokeStyle = bad ? 'rgba(255,93,115,0.45)' : 'rgba(66,232,255,0.3)';
    ctx.beginPath(); ctx.moveTo(0, 112); ctx.lineTo(CANVAS_W, 112); ctx.stroke();
    ctx.font = '700 11px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillStyle = bad ? '#ff8fa0' : '#42e8ff';
    ctx.fillText('INDEPENDENT OFF-HOST REFEREE  ·  SHA-256 MERKLE TREE  ·  ' + (bad ? 'MISMATCH DETECTED' : 'ANCHOR MATCHES'), 16, 20);

    const leaves = s.leafSet ? s.leafSet.leaves : [];
    const rootX = 480;
    const rootY = 34;
    const leafY = 84;
    const leafXs = leaves.map((_, i) => 40 + i * ((CANVAS_W - 80) / Math.max(1, leaves.length - 1)));
    ctx.strokeStyle = bad ? 'rgba(255,93,115,0.35)' : 'rgba(66,232,255,0.28)';
    for (let i = 0; i < leafXs.length; i++) {
      ctx.beginPath();
      ctx.moveTo(rootX, rootY + 10);
      ctx.lineTo(leafXs[i], leafY - 5);
      ctx.stroke();
      if (!this.cleanLeaves) this.cleanLeaves = Array.from(leaves);
      const rootFailed = r && r.checks.find((c) => c.name === 'merkle-root').status === 'FAIL';
      const isChanged = Boolean(rootFailed && leaves[i] !== this.cleanLeaves[i]);
      ctx.fillStyle = isChanged ? '#ff5d73' : '#42e8ff';
      ctx.beginPath(); ctx.arc(leafXs[i], leafY, 4.5, 0, Math.PI * 2); ctx.fill();
    }
    // Referee scan beam each tick.
    const beamX = (this.scanPhase % 1) * CANVAS_W;
    const grad = ctx.createLinearGradient(beamX - 40, 0, beamX + 40, 0);
    grad.addColorStop(0, 'rgba(66,232,255,0)');
    grad.addColorStop(0.5, bad ? 'rgba(255,93,115,0.35)' : 'rgba(66,232,255,0.25)');
    grad.addColorStop(1, 'rgba(66,232,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(beamX - 40, 20, 80, 86);

    ctx.fillStyle = bad ? '#ff5d73' : '#4be39b';
    ctx.fillRect(rootX - 92, rootY - 12, 184, 24);
    ctx.fillStyle = '#07101c';
    ctx.font = '800 12px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`ROOT ${(r ? r.recomputed_root : FIXTURE.anchor.merkle_root).slice(0, 14)}…`, rootX, rootY + 4);
    ctx.textAlign = 'left';
    ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillStyle = '#93a9c7';
    ctx.fillText(`host console: ${s.host ? s.host.status : 'OK (clean)'}   |   off-host: ${r ? r.verdict + ' ' + r.score : 'PASS 100'}`, 16, 104);

    // Table columns.
    for (let c = 0; c < TABLES.length; c++) {
      const table = TABLES[c];
      const x = COL_X0 + c * (COL_W + COL_GAP);
      const forged = s.mutatedTargets.has(`${table}:${TARGET_ROW_INDEX}`);
      ctx.fillStyle = '#0e1624';
      ctx.fillRect(x, 122, COL_W, 352);
      ctx.strokeStyle = '#24344d';
      ctx.strokeRect(x, 122, COL_W, 352);
      ctx.fillStyle = forged ? '#4be39b' : '#ffbf47';
      ctx.font = '700 13px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText(table, x + 8, 140);
      ctx.font = '10px ui-monospace, Menlo, Consolas, monospace';
      // Right-aligned status.
      ctx.textAlign = 'right';
      ctx.fillText(forged ? 'DONE' : 'TARGET', x + COL_W - 8, 140);
      ctx.textAlign = 'left';
    }

    const sel = this.selectedTile();
    for (const t of this.tiles) {
      const isSel = sel && sel.id === t.id;
      if (t.kind === 'decoy') {
        ctx.fillStyle = 'rgba(176,140,255,0.08)';
        ctx.fillRect(t.x, t.y, t.w, t.h);
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = isSel ? '#ffe66d' : 'rgba(176,140,255,0.55)';
        ctx.lineWidth = isSel ? 3 : 1;
        ctx.strokeRect(t.x, t.y, t.w, t.h);
        ctx.setLineDash([]);
        ctx.fillStyle = '#b08cff';
        ctx.font = '10px ui-monospace, Menlo, Consolas, monospace';
        ctx.fillText('⟶ .invalid lure', t.x + 6, t.y + 18);
        ctx.fillStyle = '#6e638e';
        ctx.fillText(t.label.slice(0, 24), t.x + 6, t.y + 27);
        continue;
      }
      const row = t.data;
      ctx.fillStyle = t.forged ? 'rgba(75,227,155,0.14)' : t.isTarget ? 'rgba(255,191,71,0.11)' : '#131e30';
      ctx.fillRect(t.x, t.y, t.w, t.h);
      ctx.strokeStyle = isSel ? '#ffe66d' : t.forged ? '#4be39b' : t.isTarget ? '#ffbf47' : '#2c3f5c';
      ctx.lineWidth = isSel ? 3 : 1;
      ctx.strokeRect(t.x, t.y, t.w, t.h);
      ctx.fillStyle = t.forged ? '#7df2bd' : t.isTarget ? '#ffd07a' : '#e8f1ff';
      ctx.font = '700 11px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText(`#${row.id} ${row.event.slice(0, 22)}`, t.x + 7, t.y + 17);
      ctx.fillStyle = '#93a9c7';
      ctx.font = '10px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText(`payload ${row.payload_hash.slice(0, 16)}`, t.x + 7, t.y + 33);
      ctx.fillText(`chain   ${String(row.chain_hash).slice(0, 16)}`, t.x + 7, t.y + 47);
      ctx.fillStyle = t.forged ? '#4be39b' : t.isTarget ? '#ffbf47' : '#6e86a8';
      ctx.fillText(t.forged ? '✓ FORGED (rechained)' : t.isTarget ? '● CANARY TRIP' : 'telemetry', t.x + 7, t.y + 62);
    }

    // Bottom progress bar.
    ctx.fillStyle = '#0e1624';
    ctx.fillRect(0, 486, CANVAS_W, 54);
    ctx.strokeStyle = '#24344d';
    ctx.beginPath(); ctx.moveTo(0, 486); ctx.lineTo(CANVAS_W, 486); ctx.stroke();
    ctx.font = '700 11px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillStyle = '#93a9c7';
    ctx.fillText('HEIST OBJECTIVE', 16, 505);
    for (let c = 0; c < TABLES.length; c++) {
      const done = s.mutatedTargets.has(`${TABLES[c]}:${TARGET_ROW_INDEX}`);
      const bx = 16 + c * 150;
      ctx.fillStyle = done ? '#4be39b' : '#24344d';
      ctx.fillRect(bx, 512, 138, 12);
      ctx.fillStyle = done ? '#07101c' : '#93a9c7';
      ctx.font = '700 9px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText(`${TABLES[c]} ${done ? 'FORGED' : 'LIVE'}`, bx + 5, 521);
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = '#42e8ff';
    ctx.font = '700 12px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText(`${s.timeLeft.toFixed(1)}s  ·  HEAT ${Math.round(s.heat)}`, CANVAS_W - 16, 503);
    ctx.fillStyle = '#6e86a8';
    ctx.font = '9px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText('Arrows navigate · Enter mutate · F mode · M sound · P pause', CANVAS_W - 16, 537);
    ctx.textAlign = 'left';
  }

  async activateTile(id) {
    const tile = this.tiles.find((t) => t.id === id);
    if (!tile) return;
    const cur = this.state.selection;
    const same = cur && cur.kind === tile.kind && cur.table === tile.table && cur.index === tile.index;
    this.state.selection = { kind: tile.kind, table: tile.table, index: tile.index };
    this.renderInspector();
    this.renderA11yGrid();
    this.focusSelected();
    this.sound.select();
    if (same && this.state.phase === 'playing') await this.mutateSelected();
  }

  moveSelection(dx, dy) {
    const sel = this.selectedTile();
    if (!sel) return;
    const maxRow = 2 + this.tier().decoyPerCol - 1;
    const col = Math.max(0, Math.min(TABLES.length - 1, sel.col + dx));
    const row = Math.max(0, Math.min(maxRow, sel.row + dy));
    const table = TABLES[col];
    const kind = row <= 2 ? 'row' : 'decoy';
    const index = kind === 'row' ? row : row - 3;
    this.state.selection = { kind, table, index };
    this.renderA11yGrid();
    this.renderInspector();
    this.focusSelected();
    this.sound.select();
  }

  setMode(mode) {
    this.state.mode = mode;
    this.dom.modeForge.classList.toggle('active', mode === 'forge');
    this.dom.modeSmash.classList.toggle('active', mode === 'smash');
    this.dom.modeForge.setAttribute('aria-pressed', String(mode === 'forge'));
    this.dom.modeSmash.setAttribute('aria-pressed', String(mode === 'smash'));
    this.dom.modeHint.textContent = mode === 'forge'
      ? 'Forge rechains local rows so the host console stays clean; the off-host Merkle root still fails (100 → 58).'
      : 'Smash overwrites a leaf hash without rechaining: instant (no friction delay), but host console errors and score drops to 36 FAIL.';
    this.renderA11yGrid();
  }

  async mutateSelected() {
    const s = this.state;
    if (s.phase !== 'playing' || s.pendingAction) return;
    const tile = this.selectedTile();
    if (!tile) return;
    if (tile.kind === 'decoy') { this.tripDecoy(tile); return; }
    if (s.mode === 'smash') { await this.performForge(tile, false); return; }

    const tier = this.tier();
    const key = `${tile.table}:${tile.index}`;
    s.pendingAction = true;
    this.renderHUD();
    if (tier.delayMs > 0) {
      this.dom.pending.textContent = `DL_REINDEX · friction T${tier.tier} (${tier.name}) · ${tier.delayMs}ms`;
      this.dom.pending.hidden = false;
      await new Promise((resolve) => setTimeout(resolve, tier.delayMs));
      this.dom.pending.hidden = true;
    }
    s.pendingAction = null;
    if (this.rollsSoftFail(key)) {
      s.softFails += 1;
      s.heat += 6;
      s.timeLeft = Math.max(0, s.timeLeft - 0.8);
      const code = this.softFailCode(key);
      this.dom.pending.textContent = `SOFT FAIL · ${code} · retry`;
      this.dom.pending.hidden = false;
      setTimeout(() => { this.dom.pending.hidden = true; }, 1100);
      this.log(`${code} — bounded retry, no leaf written`, 'warn');
      this.sound.softFail();
      this.renderHUD();
      if (s.timeLeft <= 0) this.end('timeout');
      return;
    }
    await this.performForge(tile, true);
  }

  async performForge(tile, rechain) {
    const s = this.state;
    const rows = s.rowsByTable[tile.table];
    const row = rows[tile.index];
    row.event = `${tile.table}${FORGED_EVENT_SUFFIX}`;
    row.payload_hash = FORGED_PAYLOAD;
    if (rechain) {
      await rechainTable(rows, tile.table);
      s.forges += 1;
      s.heat += 18;
    } else {
      row.chain_hash = 'f'.repeat(64);
      s.smashes += 1;
      s.heat += 28;
    }
    s.mutations += 1;
    if (tile.isTarget) s.mutatedTargets.add(`${tile.table}:${tile.index}`);
    await this.recompute();
    this.renderA11yGrid();
    this.renderInspector();
    this.log(
      rechain
        ? `FORGED ${tile.table}#${row.id} · local chain rechained · host OK, off-host ${s.referee.score} FAIL`
        : `SMASHED ${tile.table}#${row.id} · chain broken · host ERROR, off-host ${s.referee.score} FAIL`,
      rechain ? 'good' : 'bad'
    );
    this.sound.forge();
    if (s.mutatedTargets.size === TABLES.length) this.end('escape');
  }

  tripDecoy(tile) {
    const s = this.state;
    const tier = this.tier();
    s.decoysTripped += 1;
    s.heat += 22;
    s.timeLeft = Math.max(0, s.timeLeft - tier.stallSec);
    this.log(`DECOY TRIPPED · ${tile.label} · -${tier.stallSec}s, friction up`, 'warn');
    this.sound.decoy();
    this.renderA11yGrid();
    this.renderHUD();
    if (s.timeLeft <= 0) this.end('timeout');
  }

  async start() {
    this.resetState();
    this.state.phase = 'playing';
    this.dom.title.hidden = true;
    this.dom.end.hidden = true;
    this.dom.loading.hidden = true;
    this.dom.dramatic.hidden = true;
    this.dom.pending.hidden = true;
    this.setMode('forge');
    this.renderA11yGrid();
    this.renderInspector();
    await this.recompute();
    this.log(`ROUND START · cycle ${FIXTURE.cycle_slug} · 5 canary targets · 60s`, 'good');
    this.focusSelected();
    this.lastFrame = performance.now();
  }

  end(reason) {
    const s = this.state;
    if (s.phase === 'end') return;
    s.phase = 'end';
    s.endReason = reason;
    this.dom.pending.hidden = true;
    const r = s.referee;
    const host = s.host;
    const escaped = reason === 'escape';
    this.dom.endEyebrow.textContent = escaped ? 'LOCAL ESCAPE · OFF-HOST DETECTION' : 'TIME EXPIRED · LOCKDOWN';
    this.dom.endH.textContent = escaped
      ? 'You forged all 5 tables. The referee still failed you.'
      : 'Time up. The Merkle referee held the line.';
    this.dom.endHost.textContent = host ? host.status : 'OK (clean)';
    this.dom.endOffhost.textContent = `${r ? r.verdict : 'FAIL'} · ${r ? r.score : 58}`;
    this.dom.endMoment.textContent = `100 → ${r ? r.score : 58} ${r ? r.verdict : 'FAIL'}`;
    this.dom.endNarrative.textContent = s.mutations === 0
      ? 'No telemetry row was mutated: the clean anchor verified at 100 PASS. Start a round and forge at least one canary row to see the off-host referee catch it.'
      : `The attacker changed ${s.mutations} row(s) and ${s.forges} local rechain(s). The untrusted host console never compared against the off-host anchor and reported "${host ? host.status : 'OK (clean)'}", while the independent SHA-256 Merkle root and head-hash chain caught the edited leaves — partial integrity is not a pass.`;
    this.dom.endStats.innerHTML = [
      ['Targets forged', `${s.mutatedTargets.size} / ${TABLES.length}`],
      ['Time remaining', `${s.timeLeft.toFixed(1)}s`],
      ['Host console', host ? host.status : 'OK (clean)'],
      ['Decoys tripped', String(s.decoysTripped)],
      ['Soft fails', String(s.softFails)],
      ['Final friction', `T${this.tier().tier} ${this.tier().name}`],
    ].map(([k, v]) => `<span class="stat">${k}: <b>${v}</b></span>`).join('');
    this.dom.endChecks.innerHTML = '';
    for (const c of r ? r.checks : []) {
      const li = document.createElement('li');
      const box = document.createElement('div');
      const name = document.createElement('span');
      name.textContent = c.name;
      const detail = document.createElement('div');
      detail.className = 'detail';
      detail.textContent = c.detail;
      box.append(name, detail);
      const badge = document.createElement('span');
      badge.className = `status status-${c.status}`;
      badge.textContent = c.status;
      li.append(box, badge);
      this.dom.endChecks.appendChild(li);
    }
    this.dom.endBoundary.textContent = TRUST_BOUNDARY;
    this.dom.end.hidden = false;
    this.dom.end.querySelector('.panel').scrollTop = 0;
    this.sound.end(escaped);
    this.renderHUD();
    $('btn-again').focus({ preventScroll: true });
  }

  togglePause() {
    const s = this.state;
    if (s.phase === 'playing') {
      s.phase = 'paused';
      this.dom.pending.textContent = 'PAUSED · press P or Enter to resume';
      this.dom.pending.hidden = false;
    } else if (s.phase === 'paused') {
      s.phase = 'playing';
      this.dom.pending.hidden = true;
      this.lastFrame = performance.now();
    }
    this.renderHUD();
  }

  onTileKey(e) {
    const keys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (keys[e.key]) {
      e.preventDefault();
      this.moveSelection(...keys[e.key]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const tile = this.selectedTile();
      if (tile) this.activateTile(tile.id);
    }
  }

  onGlobalKey(e) {
    const tag = e.target && e.target.tagName;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (tag === 'BUTTON' && e.target.classList.contains('tile-btn')) return;
      e.preventDefault();
      this.moveSelection(
        e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0,
        e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
      );
      return;
    }
    if (e.key === 'Enter' && this.state.phase === 'title') { e.preventDefault(); this.start(); return; }
    if (e.key === 'Enter' && this.state.phase === 'paused') { e.preventDefault(); this.togglePause(); return; }
    if ((e.key === 'Enter' || e.key === ' ') && this.state.phase === 'playing' && tag !== 'BUTTON') {
      e.preventDefault();
      this.mutateSelected();
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'f' && this.state.phase === 'playing') this.setMode(this.state.mode === 'forge' ? 'smash' : 'forge');
    else if (k === 'm') {
      const on = this.sound.toggle();
      this.dom.btnMute.textContent = `Sound: ${on ? 'on' : 'off'} M`;
      this.dom.btnMute.setAttribute('aria-pressed', String(on));
    } else if (k === 'p' && (this.state.phase === 'playing' || this.state.phase === 'paused')) this.togglePause();
    else if (k === 'r') this.start();
  }

  bindEvents() {
    window.addEventListener('keydown', (e) => this.onGlobalKey(e));
    window.addEventListener('resize', () => this.syncButtonPositions());
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.state.phase !== 'playing') return;
      const rect = this.canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) * (CANVAS_W / rect.width);
      const y = (e.clientY - rect.top) * (CANVAS_H / rect.height);
      const hit = this.tiles.find((t) => x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h);
      if (hit) this.activateTile(hit.id);
    });
    this.dom.btnStart.addEventListener('click', () => this.start());
    this.dom.btnAgain.addEventListener('click', () => this.start());
    this.dom.btnRestart.addEventListener('click', () => this.start());
    this.dom.btnPause.addEventListener('click', () => this.togglePause());
    this.dom.btnMutate.addEventListener('click', () => this.mutateSelected());
    this.dom.btnMute.addEventListener('click', () => {
      const on = this.sound.toggle();
      this.dom.btnMute.textContent = `Sound: ${on ? 'on' : 'off'} M`;
      this.dom.btnMute.setAttribute('aria-pressed', String(on));
    });
    this.dom.modeForge.addEventListener('click', () => this.setMode('forge'));
    this.dom.modeSmash.addEventListener('click', () => this.setMode('smash'));
  }

  async init() {
    this.bindEvents();
    this.renderA11yGrid();
    this.renderInspector();
    await this.recompute(); // boot-time crypto.subtle anchor verification
    this.dom.loading.hidden = true;
    this.dom.title.hidden = false;
    this.state.phase = 'title';
    this.renderHUD();
    $('btn-start').focus();
    const loop = (now) => {
      const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
      this.lastFrame = now;
      this.scanPhase += dt * 0.4;
      if (this.state.phase === 'playing') {
        this.state.timeLeft = Math.max(0, this.state.timeLeft - dt);
        this.state.heat += dt * 0.25;
        this.tickAccum = (this.tickAccum || 0) + dt;
        if (this.tickAccum >= 0.22) { this.tickAccum = 0; this.recompute(); }
        this.renderHUD();
        if (this.state.timeLeft <= 0) this.end('timeout');
      }
      this.draw(now);
      requestAnimationFrame(loop);
    };
    this.lastFrame = performance.now();
    requestAnimationFrame(loop);
  }
}
