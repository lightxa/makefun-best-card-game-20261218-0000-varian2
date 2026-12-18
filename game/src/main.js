// Lanternfall Keeper — an original card game.
// You keep the last lantern tower lit through eight storm nights. Each turn the storm
// shows its hand face up (gusts, hail, rain that will strike at end of turn), and you
// spend Sparks to play Flame / Oil / Wind / Glass cards from your hand: burn the Storm
// Heart, raise glass shields, mend the wick, jar the strongest gust, or chain three
// different suits in one turn for the Triad Glow bonus. Win by snuffing the Storm Heart
// or by still burning at dawn after night eight; lose if your Flame reaches zero.
// Mouse: click a card to play it, click END TURN. Keys: 1-6 play, Space end turn,
// Enter start, R restart. No network, no assets: everything is drawn and sounded here.

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
let scale = 1, ox = 0, oy = 0;
function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  scale = Math.min(canvas.width / W, canvas.height / H);
  ox = (canvas.width - W * scale) / 2;
  oy = (canvas.height - H * scale) / 2;
}
addEventListener('resize', resize); resize();

// Seeded RNG so screenshot scenes and replays are reproducible.
let seed = 1;
function rng() { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
const ri = (a, b) => a + Math.floor(rng() * (b - a + 1));
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// ---- Card catalogue -------------------------------------------------------
const SUITS = {
  Flame: { color: '#ff9a3c', dark: '#7a2d10', glyph: '▲' },
  Oil:   { color: '#ffd94d', dark: '#7a5b10', glyph: '●' },
  Wind:  { color: '#7fe3d0', dark: '#14524a', glyph: '≈' },
  Glass: { color: '#a8c8ff', dark: '#2c4470', glyph: '◆' },
};
const CARDS = {
  dart:   { name: 'Ember Dart',   suit: 'Flame', cost: 1, text: 'Deal 6 to the Storm Heart.', art: 'dart' },
  flare:  { name: 'Bright Flare', suit: 'Flame', cost: 2, text: 'Deal 10. If shielded, deal 14.', art: 'flare' },
  oil:    { name: 'Lantern Oil',  suit: 'Oil',   cost: 0, text: 'Gain 2 Sparks.', art: 'oil' },
  mend:   { name: 'Mend the Wick',suit: 'Oil',   cost: 2, text: 'Restore 6 Flame.', art: 'mend' },
  shield: { name: 'Glass Shield', suit: 'Glass', cost: 1, text: 'Gain 7 Shield.', art: 'shield' },
  mirror: { name: 'Mirror Pane',  suit: 'Glass', cost: 1, text: 'Gain 4 Shield. Reflect 4 back.', art: 'mirror' },
  tail:   { name: 'Tailwind',     suit: 'Wind',  cost: 1, text: 'Draw 2 cards.', art: 'tail' },
  jar:    { name: 'Storm Jar',    suit: 'Wind',  cost: 2, text: 'Cancel the strongest storm card. Deal 4.', art: 'jar' },
};
const DECK_RECIPE = ['dart','dart','dart','dart','flare','flare','oil','oil','oil','mend','mend','shield','shield','shield','mirror','mirror','tail','tail','jar','jar'];
const STORM = [
  { name: 'Gust',      kind: 'hit',  base: 4, text: 'Strikes the tower.', glyph: '≋' },
  { name: 'Hail',      kind: 'hit',  base: 6, text: 'Ice on the glass.', glyph: '✳' },
  { name: 'Cold Rain', kind: 'rain', base: 2, text: 'Douses: lose 2 Flame, ignore Shield.', glyph: '☂' },
  { name: 'Crosswind', kind: 'hit',  base: 3, text: 'Shakes the flame.', glyph: '↯' },
  { name: 'Downpour',  kind: 'rain', base: 3, text: 'Douses: lose 3 Flame, ignore Shield.', glyph: '☔' },
];

// ---- State ----------------------------------------------------------------
let S;
function newGame(s) {
  seed = s >>> 0 || 1;
  S = {
    screen: 'title', night: 1, turn: 1,
    flame: 30, flameMax: 30, shield: 0, sparks: 3, score: 0,
    heart: 58, heartMax: 58,
    deck: shuffle(DECK_RECIPE.slice()), hand: [], discard: [], stormHand: [],
    suitsPlayed: new Set(), triadDone: false, log: [], floats: [], parts: [],
    hover: -1, anim: 0, shake: 0, glow: 0, reflect: 0, best: +(localStorage.getItem('lanternfall-best') || 0),
  };
  drawCards(5); dealStorm();
  log('Night 1: the storm shows its hand. Keep the light alive.');
}
function log(t) { S.log.unshift(t); S.log = S.log.slice(0, 4); statusEl.textContent = t; }
function drawCards(n) {
  for (let i = 0; i < n; i++) {
    if (!S.deck.length) { S.deck = shuffle(S.discard); S.discard = []; if (!S.deck.length) return; log('Discard reshuffled into the deck.'); }
    if (S.hand.length < 7) S.hand.push(S.deck.pop());
  }
}
function dealStorm() {
  const count = S.night >= 6 ? 3 : 2;
  S.stormHand = [];
  for (let i = 0; i < count; i++) {
    const t = STORM[ri(0, Math.min(STORM.length - 1, 1 + S.night))];
    S.stormHand.push({ ...t, value: t.base + Math.floor((S.night - 1) / 2) + (rng() < 0.3 ? 1 : 0), cancelled: false });
  }
}
function incoming() { return S.stormHand.filter(c => !c.cancelled).reduce((a, c) => a + c.value, 0); }

// ---- Sound (WebAudio, created on first gesture) ---------------------------
let AC = null;
function beep(f, d = 0.12, type = 'sine', g = 0.05) {
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), v = AC.createGain();
    o.type = type; o.frequency.value = f;
    v.gain.setValueAtTime(g, AC.currentTime);
    v.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + d);
    o.connect(v).connect(AC.destination); o.start(); o.stop(AC.currentTime + d);
  } catch (e) { /* silent is fine */ }
}

// ---- Rules ----------------------------------------------------------------
function floatText(x, y, text, color) { S.floats.push({ x, y, text, color, t: 0 }); }
function burst(x, y, color, n = 16) { for (let i = 0; i < n; i++) S.parts.push({ x, y, vx: (rng() - .5) * 260, vy: -rng() * 220, t: 0, color }); }
function damageHeart(n, why) {
  S.heart -= n; S.score += n * 10; S.shake = Math.max(S.shake, 6);
  floatText(640, 210, '-' + n + ' Storm Heart', '#ffb3a0'); burst(640, 190, '#ff9a3c', 18);
  log(why + ' Storm Heart at ' + Math.max(0, S.heart) + '.');
  if (S.heart <= 0) endGame(true, 'The Storm Heart gutters out. The coast wakes to your light.');
}
function playCard(i) {
  if (S.screen !== 'play') return;
  const id = S.hand[i]; if (!id) return;
  const c = CARDS[id];
  if (c.cost > S.sparks) { log('Not enough Sparks for ' + c.name + ' (cost ' + c.cost + ').'); beep(160, .15, 'square', .03); return; }
  S.sparks -= c.cost; S.hand.splice(i, 1); S.discard.push(id); S.score += 15;
  beep(420 + c.cost * 120, .12, 'triangle', .06);
  if (id === 'dart') damageHeart(6, 'Ember Dart streaks out.');
  else if (id === 'flare') damageHeart(S.shield > 0 ? 14 : 10, 'Bright Flare blinds the squall.');
  else if (id === 'oil') { S.sparks += 2; floatText(300, 560, '+2 Sparks', '#ffd94d'); log('Lantern Oil: +2 Sparks.'); }
  else if (id === 'mend') { S.flame = Math.min(S.flameMax, S.flame + 6); floatText(180, 330, '+6 Flame', '#ffd94d'); log('Wick mended: Flame ' + S.flame + '.'); }
  else if (id === 'shield') { S.shield += 7; floatText(180, 360, '+7 Shield', '#a8c8ff'); log('Glass Shield up: ' + S.shield + '.'); }
  else if (id === 'mirror') { S.shield += 4; S.reflect += 4; log('Mirror Pane angled: reflect ' + S.reflect + '.'); }
  else if (id === 'tail') { drawCards(2); log('Tailwind: drew 2 cards.'); }
  else if (id === 'jar') {
    const live = S.stormHand.filter(x => !x.cancelled).sort((a, b) => b.value - a.value);
    if (live[0]) { live[0].cancelled = true; log('Storm Jar traps the ' + live[0].name + ' (' + live[0].value + ')!'); }
    damageHeart(4, 'The jar rattles.');
  }
  S.suitsPlayed.add(c.suit);
  if (S.suitsPlayed.size >= 3 && !S.triadDone) {
    S.triadDone = true; S.score += 120; S.glow = 1; drawCards(1); S.sparks += 1;
    floatText(640, 420, 'TRIAD GLOW +120, draw 1, +1 Spark', '#ffe9a8'); beep(880, .3, 'sine', .07);
    log('Triad Glow! Three suits in one turn.');
  }
  if (S.screen === 'play') checkEnd();
}
function endTurn() {
  if (S.screen !== 'play') return;
  let total = 0;
  for (const c of S.stormHand) {
    if (c.cancelled) continue;
    if (c.kind === 'rain') { S.flame -= c.value; total += c.value; log(c.name + ' douses ' + c.value + ' Flame through the glass.'); }
    else {
      const blocked = Math.min(S.shield, c.value); S.shield -= blocked;
      const through = c.value - blocked; S.flame -= through; total += through;
      log(c.name + ' hits ' + c.value + (blocked ? ', shield blocks ' + blocked : '') + '.');
    }
  }
  if (total > 0) { S.shake = 10; beep(110, .3, 'sawtooth', .05); floatText(180, 300, '-' + total + ' Flame', '#ff8a8a'); }
  else { S.score += 60; log('The tower shrugs off the whole storm hand. +60'); }
  if (S.reflect > 0 && S.heart > 0) { const r = S.reflect; S.reflect = 0; damageHeart(r, 'Mirror Pane throws the storm back.'); }
  if (checkEnd()) return;
  S.discard.push(...S.hand); S.hand = [];
  S.turn++;
  if (S.turn > 3) {
    S.turn = 1; S.night++;
    if (S.night > 8) { endGame(true, 'Dawn breaks on night eight. Your lantern still burns.'); return; }
    S.score += 150; log('— Night ' + S.night + ' of 8. The storm gathers strength. +150');
  }
  S.shield = Math.floor(S.shield / 2);
  S.sparks = 3; S.suitsPlayed = new Set(); S.triadDone = false;
  drawCards(5); dealStorm();
  log('Incoming this turn: ' + incoming() + '. Shield ' + S.shield + ', Flame ' + S.flame + '.');
}
function checkEnd() {
  if (S.flame <= 0) { endGame(false, 'The flame drowns in cold rain. The coast goes dark.'); return true; }
  if (S.heart <= 0 && S.screen === 'play') { endGame(true, 'The Storm Heart gutters out.'); return true; }
  return false;
}
function endGame(won, why) {
  if (S.screen === 'win' || S.screen === 'lose') return;
  S.screen = won ? 'win' : 'lose'; S.endWhy = why;
  if (won) S.score += S.flame * 20 + 400;
  S.best = Math.max(S.best, S.score);
  try { localStorage.setItem('lanternfall-best', S.best); } catch (e) {}
  beep(won ? 784 : 196, .5, 'sine', .07);
  log(why + ' Score ' + S.score + '.');
}

// ---- Drawing helpers ------------------------------------------------------
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function text(t, x, y, size, color = '#f4ecd8', align = 'center', bold = false) {
  ctx.fillStyle = color; ctx.font = (bold ? '700 ' : '') + size + 'px Georgia, serif';
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(t, x, y);
}
function wrap(t, x, y, maxW, lh, size, color) {
  ctx.font = size + 'px Georgia, serif'; ctx.fillStyle = color; ctx.textAlign = 'center';
  const words = t.split(' '); let line = '', yy = y;
  for (const w of words) { if (ctx.measureText(line + w).width > maxW && line) { ctx.fillText(line, x, yy); yy += lh; line = ''; } line += w + ' '; }
  ctx.fillText(line.trim(), x, yy);
}
function bar(x, y, w, frac, color, label) {
  ctx.fillStyle = 'rgba(0,0,0,.45)'; rr(x, y, w, 18, 9); ctx.fill();
  ctx.fillStyle = color; if (frac > 0) { rr(x, y, Math.max(18, w * Math.min(1, frac)), 18, 9); ctx.fill(); }
  text(label, x + w / 2, y + 9, 13, frac > 0.45 ? '#10142a' : '#f4ecd8', 'center', true);
}
function drawCardArt(kind, cx, cy, s, color) {
  ctx.save(); ctx.translate(cx, cy); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 3;
  if (kind === 'dart' || kind === 'flare') { ctx.beginPath(); ctx.moveTo(0, -s); ctx.quadraticCurveTo(s * .8, 0, 0, s); ctx.quadraticCurveTo(-s * .8, 0, 0, -s); ctx.fill(); ctx.fillStyle = '#fff3c4'; ctx.beginPath(); ctx.arc(0, s * .25, s * .32, 0, 7); ctx.fill(); }
  else if (kind === 'oil' || kind === 'mend') { ctx.beginPath(); ctx.moveTo(0, -s); ctx.quadraticCurveTo(s * .9, s * .4, 0, s); ctx.quadraticCurveTo(-s * .9, s * .4, 0, -s); ctx.fill(); }
  else if (kind === 'shield' || kind === 'mirror') { ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 - Math.PI / 2; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * s, Math.sin(a) * s); } ctx.closePath(); ctx.globalAlpha = .35; ctx.fill(); ctx.globalAlpha = 1; ctx.stroke(); }
  else if (kind === 'tail') { for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(-s, i * s * .45); ctx.quadraticCurveTo(0, i * s * .45 - s * .5, s, i * s * .45); ctx.stroke(); } }
  else if (kind === 'jar') { rr(-s * .6, -s * .8, s * 1.2, s * 1.7, 10); ctx.globalAlpha = .3; ctx.fill(); ctx.globalAlpha = 1; ctx.stroke(); ctx.beginPath(); ctx.moveTo(-s * .3, 0); ctx.quadraticCurveTo(0, -s * .6, s * .3, 0); ctx.quadraticCurveTo(0, s * .6, -s * .3, 0); ctx.stroke(); }
  ctx.restore();
}
function drawPlayerCard(id, x, y, w, h, i) {
  const c = CARDS[id], suit = SUITS[c.suit];
  const afford = c.cost <= S.sparks && S.screen === 'play';
  const lift = S.hover === i ? -18 : 0;
  ctx.save(); ctx.translate(0, lift);
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 6;
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, '#fdf6df'); g.addColorStop(1, '#e8d9b0');
  ctx.fillStyle = g; rr(x, y, w, h, 14); ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; ctx.shadowColor = 'transparent'; ctx.lineWidth = S.hover === i ? 4 : 2; ctx.strokeStyle = suit.dark; rr(x, y, w, h, 14); ctx.stroke();
  ctx.fillStyle = suit.color; rr(x, y, w, 40, 14); ctx.fill(); ctx.fillRect(x, y + 26, w, 14);
  text(c.name, x + w / 2, y + 20, 16, '#241a08', 'center', true);
  // cost orb
  ctx.fillStyle = afford ? '#ffb52e' : '#8d8574'; ctx.beginPath(); ctx.arc(x + 22, y + 58, 16, 0, 7); ctx.fill();
  ctx.strokeStyle = '#6b4a08'; ctx.lineWidth = 2; ctx.stroke();
  text(String(c.cost), x + 22, y + 58, 18, '#241a08', 'center', true);
  text(suit.glyph + ' ' + c.suit, x + w - 8, y + 58, 14, suit.dark, 'right', true);
  drawCardArt(c.art, x + w / 2, y + 108, 30, suit.dark);
  wrap(c.text, x + w / 2, y + 152, w - 22, 17, 14, '#3a2c14');
  text('[' + (i + 1) + ']', x + w / 2, y + h - 14, 13, '#8a7648');
  if (!afford && S.screen === 'play') { ctx.fillStyle = 'rgba(20,16,8,.38)'; rr(x, y, w, h, 14); ctx.fill(); }
  ctx.restore();
}
function drawStormCard(c, x, y, w, h) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, '#33415e'); g.addColorStop(1, '#1b2740');
  ctx.fillStyle = g; rr(x, y, w, h, 12); ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; ctx.shadowColor = 'transparent'; ctx.strokeStyle = '#7f9cc4'; ctx.lineWidth = 2; rr(x, y, w, h, 12); ctx.stroke();
  text(c.name, x + w / 2, y + 20, 16, '#dbe9ff', 'center', true);
  text(c.glyph, x + w / 2, y + 56, 34, '#a8c8ff');
  ctx.fillStyle = c.kind === 'rain' ? '#4db2ff' : '#ff7a6b';
  ctx.beginPath(); ctx.arc(x + w / 2, y + 92, 17, 0, 7); ctx.fill();
  text(String(c.value), x + w / 2, y + 92, 19, '#10142a', 'center', true);
  wrap(c.text, x + w / 2, y + 122, w - 18, 15, 12.5, '#b9cbe8');
  if (c.cancelled) {
    ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(x + 8, y + 8); ctx.lineTo(x + w - 8, y + h - 8); ctx.moveTo(x + w - 8, y + 8); ctx.lineTo(x + 8, y + h - 8); ctx.stroke();
    text('JARRED', x + w / 2, y + h / 2, 18, '#ffd94d', 'center', true);
  }
  ctx.restore();
}
function drawScene(t) {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0a1026'); sky.addColorStop(.6, '#16224a'); sky.addColorStop(1, '#24365e');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  // stars + moon
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 90; i++) { const x = (i * 173) % W, y = (i * 97) % 300; ctx.globalAlpha = .25 + .55 * Math.abs(Math.sin(t / 900 + i)); ctx.fillRect(x, y, 2, 2); }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#f2ead0'; ctx.beginPath(); ctx.arc(952, 70, 30, 0, 7); ctx.fill();
  ctx.fillStyle = '#0d1531'; ctx.beginPath(); ctx.arc(940, 61, 26, 0, 7); ctx.fill();
  // sea + rocks
  ctx.fillStyle = '#10203f'; ctx.fillRect(0, 612, W, 108);
  ctx.strokeStyle = 'rgba(140,190,255,.35)'; ctx.lineWidth = 2;
  for (let i = 0; i < 7; i++) { ctx.beginPath(); for (let x = 0; x <= W; x += 32) ctx.lineTo(x, 626 + i * 14 + Math.sin(x / 70 + t / 500 + i) * 3); ctx.stroke(); }
  ctx.fillStyle = '#1c2438';
  ctx.beginPath(); ctx.moveTo(40, 640); ctx.lineTo(150, 560); ctx.lineTo(300, 640); ctx.closePath(); ctx.fill();
  // storm cloud with heart
  const cx = 640 + Math.sin(t / 1400) * 14;
  ctx.fillStyle = '#2a3854';
  for (const [dx, dy, r] of [[-110, 10, 62], [-40, -16, 78], [40, -20, 84], [115, 8, 60], [0, 22, 80]]) { ctx.beginPath(); ctx.arc(cx + dx, 118 + dy, r, 0, 7); ctx.fill(); }
  ctx.fillStyle = '#3a4c70';
  for (const [dx, dy, r] of [[-60, -6, 52], [30, -14, 58], [95, 4, 42]]) { ctx.beginPath(); ctx.arc(cx + dx, 112 + dy, r, 0, 7); ctx.fill(); }
  const pulse = 1 + Math.sin(t / 260) * .08;
  ctx.save(); ctx.translate(cx, 128); ctx.scale(pulse, pulse);
  ctx.fillStyle = '#ff5a4d'; ctx.beginPath();
  ctx.moveTo(0, 26); ctx.bezierCurveTo(-42, -6, -24, -38, 0, -16); ctx.bezierCurveTo(24, -38, 42, -6, 0, 26); ctx.fill();
  ctx.restore();
  text('STORM HEART', cx, 52, 15, '#b9cbe8', 'center', true);
  // rain streaks
  ctx.strokeStyle = 'rgba(150,195,255,.4)'; ctx.lineWidth = 2; ctx.beginPath();
  for (let i = 0; i < 60; i++) { const x = ((i * 211 + t * .35) % (W + 80)) - 40, y = (i * 131 + t * .9) % 620; ctx.moveTo(x, y); ctx.lineTo(x - 7, y + 22); }
  ctx.stroke();
  drawTower(t);
}
function drawTower(t) {
  const x = 172, base = 612;
  // light beam toward the storm
  const flick = .75 + Math.sin(t / 130) * .12 + S.glow * .5;
  const beam = ctx.createLinearGradient(x, 300, 640, 140);
  beam.addColorStop(0, 'rgba(255,214,110,' + (.34 * flick) + ')'); beam.addColorStop(1, 'rgba(255,214,110,0)');
  ctx.fillStyle = beam;
  ctx.beginPath(); ctx.moveTo(x, 288); ctx.lineTo(660, 70); ctx.lineTo(660, 210); ctx.closePath(); ctx.fill();
  // tower body
  ctx.fillStyle = '#4a3b2c'; ctx.beginPath(); ctx.moveTo(x - 52, base); ctx.lineTo(x - 34, 360); ctx.lineTo(x + 34, 360); ctx.lineTo(x + 52, base); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 2;
  for (let y = 400; y < base; y += 42) { ctx.beginPath(); ctx.moveTo(x - 46 + (y - 360) * .07, y); ctx.lineTo(x + 46 - (y - 360) * .07, y); ctx.stroke(); }
  ctx.fillStyle = '#5d4a36'; ctx.fillRect(x - 46, 344, 92, 18);
  // lantern room
  const glowR = 90 + S.flame * 2.2;
  const gl = ctx.createRadialGradient(x, 300, 6, x, 300, glowR);
  gl.addColorStop(0, 'rgba(255,220,130,' + (.75 * flick) + ')'); gl.addColorStop(1, 'rgba(255,220,130,0)');
  ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, 300, glowR, 0, 7); ctx.fill();
  ctx.fillStyle = '#2c2118'; ctx.fillRect(x - 34, 262, 68, 82);
  ctx.fillStyle = '#ffd970'; ctx.fillRect(x - 26, 270, 52, 66);
  drawCardArt('flare', x, 303, 24 + Math.sin(t / 110) * 3, '#e06a12');
  ctx.strokeStyle = '#2c2118'; ctx.lineWidth = 4; ctx.strokeRect(x - 26, 270, 52, 66);
  ctx.beginPath(); ctx.moveTo(x, 270); ctx.lineTo(x, 336); ctx.stroke();
  ctx.fillStyle = '#33261a'; ctx.beginPath(); ctx.moveTo(x - 44, 264); ctx.lineTo(x, 224); ctx.lineTo(x + 44, 264); ctx.closePath(); ctx.fill();
  if (S.shield > 0) { ctx.strokeStyle = 'rgba(168,200,255,.8)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, 430, 118, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke(); text('Shield ' + S.shield, x, 500, 16, '#a8c8ff', 'center', true); }
}
function drawHUD() {
  ctx.fillStyle = 'rgba(8,12,28,.72)'; rr(14, 12, 330, 118, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,217,112,.5)'; ctx.lineWidth = 2; rr(14, 12, 330, 118, 14); ctx.stroke();
  text('Night ' + Math.min(8, S.night) + ' / 8 · Turn ' + S.turn + ' / 3', 30, 34, 17, '#ffe9a8', 'left', true);
  bar(30, 48, 298, S.flame / S.flameMax, '#ffb52e', 'Flame ' + Math.max(0, S.flame) + ' / ' + S.flameMax);
  bar(30, 72, 298, S.heart / S.heartMax, '#ff7a6b', 'Storm Heart ' + Math.max(0, S.heart) + ' / ' + S.heartMax);
  text('Score ' + S.score + '   Best ' + S.best, 30, 112, 15, '#dbe9ff', 'left', true);
  // sparks
  text('Sparks', 1062, 34, 16, '#ffe9a8', 'left', true);
  for (let i = 0; i < Math.max(3, S.sparks); i++) {
    ctx.fillStyle = i < S.sparks ? '#ffb52e' : 'rgba(255,255,255,.18)';
    ctx.beginPath(); ctx.arc(1080 + i * 34, 66, 13, 0, 7); ctx.fill();
    if (i < S.sparks) text('✦', 1080 + i * 34, 66, 15, '#5a3a05', 'center', true);
  }
  text('Deck ' + S.deck.length + ' · Discard ' + S.discard.length, 1062, 104, 15, '#b9cbe8', 'left');
  text('Suits this turn: ' + ([...S.suitsPlayed].join(' + ') || 'none') + (S.triadDone ? ' ✓ Triad' : ' (3 suits = Triad Glow)'), 640, 452, 15, '#ffe9a8');
  // log
  ctx.fillStyle = 'rgba(8,12,28,.66)'; rr(348, 388, 584, 58, 12); ctx.fill();
  S.log.slice(0,3).forEach((l, i) => text(l, 640, 403 + i * 17, 14.5, i ? 'rgba(219,233,255,.62)' : '#f4ecd8'));
}
const CARD_W = 150, CARD_H = 212, HAND_Y = 478;
function handX(i) { const total = S.hand.length * (CARD_W + 14) - 14; return 640 - total / 2 + i * (CARD_W + 14); }
function drawTable() {
  // opponent (storm) hand, face up
  text("THE STORM'S HAND — strikes when you end turn (incoming " + incoming() + ')', 640, 228, 15, '#b9cbe8', 'center', true);
  const sw = 128, sh = 138, total = S.stormHand.length * (sw + 16) - 16;
  S.stormHand.forEach((c, i) => drawStormCard(c, 640 - total / 2 + i * (sw + 16), 244 - 0, sw, sh));
  drawHUD();
  S.hand.forEach((id, i) => drawPlayerCard(id, handX(i), HAND_Y, CARD_W, CARD_H, i));
  // end turn button
  const bx = 1108, by = 560;
  ctx.fillStyle = '#ffb52e'; rr(bx, by, 150, 56, 14); ctx.fill();
  ctx.strokeStyle = '#6b4a08'; ctx.lineWidth = 3; rr(bx, by, 150, 56, 14); ctx.stroke();
  text('END TURN', bx + 75, by + 20, 19, '#241a08', 'center', true);
  text('[Space]', bx + 75, by + 42, 13, '#6b4a08');
  text('Click a card or press 1–' + S.hand.length + ' · R restart', 640, 706, 14, 'rgba(219,233,255,.75)');
}
function panel(title, lines, foot, color) {
  ctx.fillStyle = 'rgba(6,9,22,.62)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(14,20,42,.94)'; rr(290, 96, 700, 528, 24); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 3; rr(290, 96, 700, 528, 24); ctx.stroke();
  text(title, 640, 168, 52, color, 'center', true);
  lines.forEach((l, i) => text(l, 640, 238 + i * 34, 19, '#f4ecd8'));
  ctx.fillStyle = '#ffb52e'; rr(490, 532, 300, 58, 16); ctx.fill();
  text(foot, 640, 561, 21, '#241a08', 'center', true);
}
function draw(t) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0a1026'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const shx = S.shake ? (rng() - .5) * S.shake : 0, shy = S.shake ? (rng() - .5) * S.shake : 0;
  ctx.setTransform(scale, 0, 0, scale, ox + shx * scale, oy + shy * scale);
  drawScene(t);
  if (S.screen === 'title') {
    // show a sample table behind the panel: storm hand + player hand
    drawTable();
    panel('LANTERNFALL KEEPER', [
      'Eight storm nights. One lantern tower. Your hand of cards.',
      "The storm shows its hand face up — it strikes at end of turn.",
      'Spend Sparks on Flame, Oil, Wind and Glass cards:',
      'burn the Storm Heart (58), shield the glass, mend the wick,',
      'jar the strongest gust, chain 3 suits for Triad Glow.',
      'Win: snuff the Storm Heart, or still burn at dawn of night 8.',
      'Lose: your Flame reaches 0.   Best score: ' + S.best,
    ], '▶  LIGHT THE LAMP  [Enter]', '#ffd970');
  } else if (S.screen === 'play') {
    drawTable();
  } else {
    drawTable();
    const won = S.screen === 'win';
    panel(won ? '☀ DAWN — YOU WIN' : '☂ THE LIGHT DIES', [
      S.endWhy || '',
      '',
      'Final score: ' + S.score + '      Best: ' + S.best,
      'Nights survived: ' + Math.min(8, S.night) + ' / 8',
      'Flame left: ' + Math.max(0, S.flame) + '      Storm Heart left: ' + Math.max(0, S.heart),
      won ? 'Ships find the harbour by your light.' : 'Somewhere, a keeper relights the wick…',
    ], '↻  PLAY AGAIN  [R]', won ? '#ffe9a8' : '#ff9a8a');
  }
  // particles + floats
  for (const p of S.parts) { ctx.globalAlpha = 1 - p.t; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  for (const f of S.floats) { ctx.globalAlpha = 1 - f.t; text(f.text, f.x, f.y - f.t * 56, 21, f.color, 'center', true); }
  ctx.globalAlpha = 1;
}
let last = performance.now();
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  S.shake = Math.max(0, S.shake - dt * 26);
  S.glow = Math.max(0, S.glow - dt * .6);
  S.floats = S.floats.filter(f => (f.t += dt * .8) < 1);
  S.parts = S.parts.filter(p => { p.t += dt * 1.1; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 300 * dt; return p.t < 1; });
  draw(now);
  requestAnimationFrame(frame);
}

// ---- Input ----------------------------------------------------------------
function toGame(e) { return { x: (e.clientX * devicePixelRatio - ox) / scale, y: (e.clientY * devicePixelRatio - oy) / scale }; }
canvas.addEventListener('pointermove', e => {
  const p = toGame(e); S.hover = -1;
  if (S.screen === 'play') S.hand.forEach((_, i) => { if (p.x >= handX(i) && p.x <= handX(i) + CARD_W && p.y >= HAND_Y - 20 && p.y <= HAND_Y + CARD_H) S.hover = i; });
});
canvas.addEventListener('pointerdown', e => {
  const p = toGame(e); beep(660, .05, 'sine', .02);
  if (S.screen === 'title') { S.screen = 'play'; log('Night 1 begins. Incoming ' + incoming() + ' — play your cards.'); return; }
  if (S.screen === 'win' || S.screen === 'lose') { newGame((Math.random() * 1e9) | 0); S.screen = 'play'; return; }
  if (p.x >= 1108 && p.x <= 1258 && p.y >= 560 && p.y <= 616) { endTurn(); return; }
  for (let i = 0; i < S.hand.length; i++) if (p.x >= handX(i) && p.x <= handX(i) + CARD_W && p.y >= HAND_Y - 20 && p.y <= HAND_Y + CARD_H) { playCard(i); return; }
});
addEventListener('keydown', e => {
  if (e.key === 'Enter' && S.screen === 'title') { S.screen = 'play'; }
  else if ((e.key === 'r' || e.key === 'R') && S.screen !== 'title') { newGame((Math.random() * 1e9) | 0); S.screen = 'play'; }
  else if (e.key === ' ' && S.screen === 'play') { e.preventDefault(); endTurn(); }
  else if (/^[1-7]$/.test(e.key) && S.screen === 'play') playCard(+e.key - 1);
});

// ---- Screenshot staging: ?shot=start|play|win|lose&seed=N ----------------
const q = new URLSearchParams(location.search);
newGame(+(q.get('seed') || 7));
const shot = q.get('shot');
if (shot === 'play' || shot === 'win' || shot === 'lose') {
  S.screen = 'play';
  // play a few real turns with a simple policy so the frame is a genuine mid-game
  for (let step = 0; step < 40 && S.screen === 'play'; step++) {
    if (shot === 'play' && step >= 3) break;
    let acted = true;
    while (acted && S.screen === 'play') {
      acted = false;
      const order = ['oil', 'shield', 'jar', 'flare', 'dart', 'mirror', 'tail', 'mend'];
      for (const want of order) {
        const i = S.hand.indexOf(want);
        if (i >= 0 && CARDS[want].cost <= S.sparks && !(want === 'mend' && S.flame > 22)) { playCard(i); acted = true; break; }
      }
    }
    if (S.screen !== 'play') break;
    endTurn();
    if (shot === 'lose') { S.flame = Math.min(S.flame, 3); S.shield = 0; }
  }
  if (shot === 'win' && S.screen === 'play') { S.heart = 4; const i = S.hand.findIndex(id => CARDS[id].cost <= S.sparks && (id === 'dart' || id === 'flare')); if (i >= 0) playCard(i); else damageHeart(4, 'Final ember.'); }
  if (shot === 'lose' && S.screen === 'play') { S.flame = 1; S.shield = 0; endTurn(); if (S.screen === 'play') { S.flame = 0; checkEnd(); } }
  S.floats = []; S.parts = []; S.shake = 0;
}
requestAnimationFrame(frame);
