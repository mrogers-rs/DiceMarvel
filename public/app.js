'use strict';
/* DiceMarvel: a dice-combo game with bonus rolls, Golden Surge, a Dice Genie and a Second Chance. */

// ---------- Randomness (crypto, unbiased) ----------
function randInt(n) {
  // uniform integer in [0, n)
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / n) * n;
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return x % n;
}
const rollFace = () => randInt(6) + 1;

// ---------- Categories ----------
const UPPER = [
  { id: 'ones', name: 'Ones', face: 1 },
  { id: 'twos', name: 'Twos', face: 2 },
  { id: 'threes', name: 'Threes', face: 3 },
  { id: 'fours', name: 'Fours', face: 4 },
  { id: 'fives', name: 'Fives', face: 5 },
  { id: 'sixes', name: 'Sixes', face: 6 },
];
const LOWER = [
  { id: 'three', name: 'Three Alike', sub: 'Total of all dice' },
  { id: 'four', name: 'Four Alike', sub: 'Total of all dice' },
  { id: 'house', name: 'Full House', sub: '3 + 2 · 25' },
  { id: 'short', name: 'Short Run', sub: '4 in a row · 30' },
  { id: 'long', name: 'Long Run', sub: '5 in a row · 40' },
  { id: 'marvel', name: 'Marvel', sub: '5 alike · 50' },
  { id: 'any', name: 'Anything', sub: 'Total of all dice' },
];
const ALL = [...UPPER, ...LOWER];
const CAT = Object.fromEntries(ALL.map(c => [c.id, c]));
const LOWER_IDS = LOWER.map(c => c.id);
const TURNS = ALL.length; // 13

// Score exactly five plain faces in a category.
function score5(id, f) {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (const v of f) { counts[v]++; sum += v; }
  const max = Math.max(...counts);
  const has = v => counts[v] > 0;
  const run = (a, len) => { for (let i = 0; i < len; i++) if (!has(a + i)) return false; return true; };
  switch (id) {
    case 'ones': case 'twos': case 'threes': case 'fours': case 'fives': case 'sixes': {
      const face = CAT[id].face; return counts[face] * face;
    }
    case 'three': return max >= 3 ? sum : 0;
    case 'four': return max >= 4 ? sum : 0;
    case 'house': return counts.includes(3) && counts.includes(2) ? 25 : 0;
    case 'short': return run(1, 4) || run(2, 4) || run(3, 4) ? 30 : 0;
    case 'long': return run(1, 5) || run(2, 5) ? 40 : 0;
    case 'marvel': return max === 5 ? 50 : 0;
    case 'any': return sum;
  }
  return 0;
}

// Every way to read the current dice as five plain faces:
// with 6 dice pick any 5, and the golden die (wild) can be read as any face.
function readings(dice) {
  const out = [];
  const idx = dice.map((_, i) => i);
  const subsets = dice.length === 6 ? idx.map(skip => idx.filter(i => i !== skip)) : [idx];
  for (const sub of subsets) {
    const g = sub.find(i => dice[i].golden);
    if (g === undefined) out.push(sub.map(i => dice[i].v));
    else for (let w = 1; w <= 6; w++) out.push(sub.map(i => (i === g ? w : dice[i].v)));
  }
  return out;
}
function bestScore(id, dice) {
  let best = 0;
  for (const r of readings(dice)) best = Math.max(best, score5(id, r));
  return best;
}


const ICON = { three: '3×', four: '4×', house: 'FH', short: 'SR', long: 'LR', marvel: '★', any: 'Σ' };
const SHORT = { ones: 'Ones', twos: 'Twos', threes: 'Threes', fours: 'Fours', fives: 'Fives', sixes: 'Sixes',
  three: '3 Alike', four: '4 Alike', house: 'Full Hse', short: 'Short Run', long: 'Long Run', marvel: 'Marvel', any: 'Anything' };

// ---------- State ----------
const SAVE_KEY = 'dicemarvel.game.v1';
const BEST_KEY = 'dicemarvel.best';
const SOUND_KEY = 'dicemarvel.sound';

function newGame() {
  return { scores: {}, bonusRolls: 3, surges: 2, secondChance: 1, genieUsed: false, marvelBonus: 0, turn: 1, over: false, t: freshTurn(false) };
}
function freshTurn(surge) {
  return { surge, rolls: 0, bonusUsed: 0, dice: makeDice(surge), held: [], sixAwarded: false };
}
function makeDice(surge) {
  const n = surge ? 6 : 5;
  return Array.from({ length: n }, (_, i) => ({ v: 0, golden: surge && i === n - 1 }));
}

let S = load() || newGame();
let best = Number(localStorage.getItem(BEST_KEY) || 0);
let soundOn = localStorage.getItem(SOUND_KEY) !== 'off';
let busy = false;
let selected = null;

function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* ignore */ } }
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s && s.t && !s.over) { s.t.held = s.t.held || []; return s; }
  } catch (e) { /* ignore */ }
  return null;
}

// ---------- Derived ----------
const rolled = () => S.t.rolls > 0;
const regularLeft = () => 3 - S.t.rolls;
const canRoll = () => !S.over && !busy && (regularLeft() > 0 || S.bonusRolls > 0) && !(rolled() && S.t.held.length === S.t.dice.length);
const upperSum = () => UPPER.reduce((a, c) => a + (S.scores[c.id] || 0), 0);
const upperBonus = () => (upperSum() >= 63 ? 35 : 0);
const lowerSum = () => LOWER.reduce((a, c) => a + (S.scores[c.id] || 0), 0);
const total = () => upperSum() + upperBonus() + lowerSum() + S.marvelBonus;
const isMarvelRoll = () => rolled() && bestScore('marvel', S.t.dice) === 50;
function repeatedCombos() {
  if (!rolled()) return [];
  return LOWER_IDS.filter(id => id !== 'any' && id in S.scores && bestScore(id, S.t.dice) > 0);
}
const secondChanceOffer = () => S.secondChance > 0 && !busy && !S.over && repeatedCombos().length > 0;

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const btnRoll = $('btn-roll');
const btnSurge = $('btn-surge');
const btnSecond = $('btn-second');
const boardEl = $('board');
const feltEl = $('felt');
const keepEl = $('keep');
const cupEl = $('cup');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(r => setTimeout(r, ms));
const rnd = () => randInt(1 << 30) / (1 << 30);

// ---------- Board: cup, felt, 3D dice ----------
let ds = 60;          // die size in px
let dieEls = [];      // one element per die
let pos = [];         // landing spot per die on the felt, as fractions {x, y, r}; null = still in the cup

const FACE_ROT = { 0: [0, 0], 1: [0, 0], 6: [0, 180], 2: [0, -90], 5: [0, 90], 3: [-90, 0], 4: [90, 0] };
const cubeT = (x, y, z = 0) => `rotateX(${x}deg) rotateY(${y}deg) rotateZ(${z}deg)`;
const faceT = v => cubeT(...FACE_ROT[v]);
const boxT = (x, y, r = 0, s = 1) => `translate(${(x - ds / 2).toFixed(1)}px, ${(y - ds / 2).toFixed(1)}px) rotate(${r.toFixed(1)}deg) scale(${s})`;

function rel(el) {
  const b = boardEl.getBoundingClientRect(), r = el.getBoundingClientRect();
  return { x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height };
}
function sizeBoard() {
  const b = boardEl.getBoundingClientRect();
  ds = Math.round(Math.max(30, Math.min(72, b.width / 6.8, b.height / 4.6)));
  boardEl.style.setProperty('--ds', ds + 'px');
}
function cupCenter() { const c = rel(cupEl); return { x: c.x + c.w / 2, y: c.y + c.h * 0.4 }; }

function buildDice() {
  dieEls.forEach(e => e.remove());
  dieEls = S.t.dice.map((d, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'die3d instant' + (d.golden ? ' golden' : '');
    let faces = '';
    for (const f of [1, 2, 3, 4, 5, 6]) {
      faces += `<div class="face f${f}">` + Array.from({ length: 9 }, (_, p) => `<span class="pip p${p + 1}"></span>`).join('') + '</div>';
    }
    b.innerHTML = `<div class="shadow"></div><div class="cube">${faces}</div>`;
    b.addEventListener('click', () => toggleHold(i));
    boardEl.appendChild(b);
    return b;
  });
  pos = S.t.dice.map(() => null);
  if (rolled()) { // restoring a saved turn: scatter the loose dice without animation
    const g = rel(feltEl);
    const free = S.t.dice.map((_, i) => i).filter(i => !S.t.held.includes(i));
    pickSpots(free, g);
  }
  layout(true);
  requestAnimationFrame(() => dieEls.forEach(e => e.classList.remove('instant')));
}

function pickSpots(indices, g) {
  const c = rel(cupEl);
  const m = ds * 0.75;
  const placed = [];
  for (const i of indices) {
    let bestSpot = null, bestD = -1;
    for (let tries = 0; tries < 60; tries++) {
      const x = m + rnd() * (g.w - 2 * m), y = m + rnd() * (g.h - 2 * m);
      const ax = g.x + x, ay = g.y + y;
      if (ax > c.x - ds * 0.6 && ay < c.y + c.h + ds * 0.4) continue; // keep clear of the cup
      let dmin = Infinity;
      for (const p of placed) dmin = Math.min(dmin, Math.hypot(p.x - x, p.y - y));
      if (dmin > ds * 1.45) { bestSpot = { x, y }; break; }
      if (dmin > bestD) { bestD = dmin; bestSpot = { x, y }; }
    }
    if (!bestSpot) bestSpot = { x: g.w * 0.4, y: g.h * 0.5 };
    placed.push(bestSpot);
    pos[i] = { x: bestSpot.x / g.w, y: bestSpot.y / g.h, r: (rnd() - 0.5) * 50 };
  }
}

function target(i) {
  if (S.t.held.includes(i)) {
    const k = rel(keepEl);
    const order = [...S.t.held].sort((a, b) => a - b);
    const n = order.indexOf(i), gap = ds * 1.08;
    return { x: k.x + k.w / 2 + (n - (order.length - 1) / 2) * gap, y: k.y + k.h / 2, r: 0, show: true };
  }
  if (pos[i]) { const f = rel(feltEl); return { x: f.x + pos[i].x * f.w, y: f.y + pos[i].y * f.h, r: pos[i].r, show: true }; }
  const c = cupCenter();
  return { x: c.x, y: c.y, r: 0, show: false };
}

function layout(instant) {
  dieEls.forEach((el, i) => {
    if (instant) el.classList.add('instant');
    const t = target(i);
    el.style.transform = boxT(t.x, t.y, t.r, t.show ? 1 : 0.3);
    el.style.opacity = t.show ? 1 : 0;
    el.style.zIndex = S.t.held.includes(i) ? 4 : 3;
    el.querySelector('.cube').style.transform = faceT(S.t.dice[i].v);
    el.classList.toggle('held', S.t.held.includes(i));
    el.disabled = !rolled() || busy || S.over;
    el.setAttribute('aria-label', `${S.t.dice[i].golden ? 'Golden die' : 'Die'} ${S.t.dice[i].v || 'in cup'}${S.t.held.includes(i) ? ', kept' : ''}`);
    if (instant) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('instant')));
  });
}

async function throwDice(indices) {
  const f = rel(feltEl);
  indices.forEach(i => { pos[i] = null; });
  pickSpots(indices, f);
  if (reduced) { layout(true); sfx.roll(indices.length); return; }

  // 0. Scoop any loose dice being rerolled back into the cup
  const cc = cupCenter();
  const scoop = indices.filter(i => dieEls[i].style.opacity !== '0').map((i, k) => {
    const el = dieEls[i];
    return el.animate([{ transform: el.style.transform, opacity: 1 }, { transform: boxT(cc.x, cc.y, 0, 0.3), opacity: 0 }],
      { duration: 300, delay: k * 25, easing: 'cubic-bezier(.5,0,.7,1)', fill: 'forwards' });
  });
  if (scoop.length) { sfx.sweep(); await Promise.all(scoop.map(a => a.finished)); }
  indices.forEach(i => { dieEls[i].style.opacity = 0; });
  scoop.forEach(a => a.cancel());

  // 1. Shake the cup
  sfx.rattle();
  await cupEl.animate([
    { transform: 'rotate(0) translate(0,0)' }, { transform: 'rotate(-12deg) translate(-4px,-6px)' },
    { transform: 'rotate(10deg) translate(4px,-10px)' }, { transform: 'rotate(-14deg) translate(-5px,-4px)' },
    { transform: 'rotate(8deg) translate(3px,-8px)' }, { transform: 'rotate(0) translate(0,0)' },
  ], { duration: 480, easing: 'ease-in-out' }).finished;

  // 2. Tip it over and pour the dice out of the mouth
  const TILT = -115;
  cupEl.animate([
    { transform: 'rotate(0deg)' }, { transform: `rotate(${TILT}deg)`, offset: 0.3 },
    { transform: `rotate(${TILT}deg)`, offset: 0.65 }, { transform: 'rotate(0deg)' },
  ], { duration: 1150, easing: 'cubic-bezier(.4,.1,.3,1)' });
  const c = rel(cupEl);
  const ox = c.x + c.w * 0.5, oy = c.y + c.h * 0.85, L = c.h * 0.78, th = TILT * Math.PI / 180;
  const mouth = { x: ox + L * Math.sin(th), y: oy - L * Math.cos(th) };
  await wait(300);

  let longest = 0;
  indices.forEach((i, k) => {
    const el = dieEls[i];
    el.classList.add('instant');
    el.classList.remove('held');
    const t = target(i);
    const dur = 760 + rnd() * 260, delay = k * 60;
    longest = Math.max(longest, dur + delay);
    const midX = (mouth.x + t.x) / 2, midY = Math.min(mouth.y, t.y) - ds * (0.6 + rnd() * 0.7);
    const hop = ds * 0.16;
    el.style.transform = boxT(t.x, t.y, t.r, 1);
    el.style.opacity = 1;
    el.animate([
      { transform: boxT(mouth.x, mouth.y, -90, 0.35), opacity: 0, offset: 0 },
      { transform: boxT(mouth.x + (t.x - mouth.x) * 0.1, mouth.y - ds * 0.2, -40, 0.7), opacity: 1, offset: 0.1 },
      { transform: boxT(midX, midY, t.r * 0.5 + 120, 1.35), opacity: 1, offset: 0.45 },
      { transform: boxT(t.x, t.y, t.r, 1), opacity: 1, offset: 0.76 },
      { transform: boxT(t.x + (t.x - mouth.x) * 0.03, t.y - hop, t.r, 1.08), opacity: 1, offset: 0.87 },
      { transform: boxT(t.x, t.y, t.r, 1), opacity: 1, offset: 1 },
    ], { duration: dur, delay, easing: 'cubic-bezier(.3,.5,.4,1)', fill: 'backwards' });
    const [fx, fy] = FACE_ROT[S.t.dice[i].v];
    const sx = fx + (rnd() < 0.5 ? -1 : 1) * 360 * (2 + randInt(2)) + rnd() * 90;
    const sy = fy + (rnd() < 0.5 ? -1 : 1) * 360 * (1 + randInt(2)) + rnd() * 90;
    const cube = el.querySelector('.cube');
    cube.style.transform = faceT(S.t.dice[i].v);
    cube.animate([
      { transform: cubeT(sx, sy, rnd() * 180), offset: 0 },
      { transform: cubeT(fx + (sx - fx) * 0.25, fy + (sy - fy) * 0.25, 20), offset: 0.55 },
      { transform: cubeT(fx, fy, 0), offset: 0.78 },
      { transform: cubeT(fx, fy, 0), offset: 1 },
    ], { duration: dur, delay, easing: 'cubic-bezier(.2,.6,.3,1)', fill: 'backwards' });
    sfx.clack((delay + dur * 0.76) / 1000);
  });
  await wait(longest + 30);
  indices.forEach(i => dieEls[i].classList.remove('instant'));
}

async function sweepDice() {
  if (reduced) return;
  const c = cupCenter();
  const anims = [];
  dieEls.forEach((el, i) => {
    if (el.style.opacity === '0') return;
    const from = el.style.transform;
    anims.push(el.animate([
      { transform: from, opacity: 1 },
      { transform: boxT(c.x, c.y - ds * 0.4, 0, 0.6), opacity: 1, offset: 0.7 },
      { transform: boxT(c.x, c.y, 0, 0.3), opacity: 0 },
    ], { duration: 420, delay: i * 35, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'forwards' }).finished);
  });
  if (anims.length) sfx.sweep();
  await Promise.all(anims);
}

// ---------- Rail ----------
function buildRail() {
  for (const [groupId, list] of [['rail-upper', UPPER], ['rail-lower', LOWER]]) {
    const g = $(groupId);
    g.innerHTML = '';
    for (const c of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'slot';
      b.dataset.id = c.id;
      const ico = c.face
        ? `<span class="ico mini f${c.face}">${Array.from({ length: 9 }, (_, p) => `<span class="pip p${p + 1}"></span>`).join('')}</span>`
        : `<span class="ico low">${ICON[c.id]}</span>`;
      b.innerHTML = `${ico}<span class="nm"><span class="long">${c.name}</span><span class="short">${SHORT[c.id]}</span>${c.sub ? `<span class="sub">${c.sub}</span>` : ''}</span><span class="val"></span>`;
      b.addEventListener('click', () => onPick(c.id));
      g.appendChild(b);
    }
  }
}

// ---------- Render ----------
function render() {
  $('stat-turn').textContent = `${Math.min(S.turn, TURNS)}/${TURNS}`;
  $('stat-score').textContent = total();
  $('stat-best').textContent = best;
  $('bonus-count').textContent = S.bonusRolls;
  $('surge-count').textContent = S.surges;
  $('chance-count').textContent = S.secondChance;
  $('perk-bonus').classList.toggle('spent', S.bonusRolls === 0);
  $('perk-surge').classList.toggle('spent', S.surges === 0 && !S.t.surge);
  $('perk-surge').classList.toggle('live', S.t.surge);
  $('perk-chance').classList.toggle('spent', S.secondChance === 0);
  $('perk-genie').classList.toggle('spent', S.genieUsed);
  $('genie-text').textContent = S.genieUsed ? 'Granted' : 'Lurking…';

  // Roll button
  if (regularLeft() > 0) {
    $('roll-main').textContent = rolled() ? 'ROLL AGAIN' : 'ROLL';
    $('roll-sub').textContent = `${regularLeft()} of 3 left`;
    btnRoll.classList.remove('bonus');
  } else {
    $('roll-main').textContent = S.bonusRolls > 0 ? '🎲 BONUS ROLL' : 'NO ROLLS LEFT';
    $('roll-sub').textContent = S.bonusRolls > 0 ? `${S.bonusRolls} bonus left` : 'pick a slot';
    btnRoll.classList.add('bonus');
  }
  btnRoll.disabled = !canRoll();

  btnSurge.classList.toggle('active', S.t.surge);
  btnSurge.querySelector('.btn-main').textContent = S.t.surge ? '✨ SURGE ON' : '✨ SURGE';
  $('surge-sub').textContent = S.t.surge ? '6 dice · 1 wild' : `${S.surges} left`;
  btnSurge.disabled = busy || S.over || rolled() || (!S.t.surge && S.surges === 0);

  btnSecond.classList.toggle('hidden', !secondChanceOffer());

  // Cup + board hint
  const waiting = !rolled() && !busy && !S.over;
  cupEl.classList.toggle('ready', waiting);
  cupEl.classList.toggle('surge', S.t.surge);
  cupEl.disabled = !canRoll();
  const bh = $('board-hint');
  bh.textContent = S.over ? 'Game over' : S.t.surge ? 'Golden Surge loaded! Tap the cup' : 'Tap the cup to roll';
  bh.classList.toggle('off', !(waiting || S.over));

  // Rail
  let topId = null, topV = 0;
  if (rolled()) for (const c of ALL) if (!(c.id in S.scores)) { const v = bestScore(c.id, S.t.dice); if (v > topV) { topV = v; topId = c.id; } }
  for (const c of ALL) {
    const el = document.querySelector(`.slot[data-id="${c.id}"]`);
    const val = el.querySelector('.val');
    const filled = c.id in S.scores;
    el.classList.toggle('filled', filled);
    el.classList.toggle('zeroed', filled && S.scores[c.id] === 0);
    el.classList.toggle('selected', selected === c.id);
    el.classList.toggle('best', !filled && c.id === topId);
    el.classList.remove('preview', 'zero');
    el.disabled = filled || S.over;
    if (filled) val.textContent = S.scores[c.id];
    else if (rolled()) {
      const v = bestScore(c.id, S.t.dice);
      val.textContent = v;
      el.classList.add(v > 0 ? 'preview' : 'zero');
    } else val.textContent = '';
  }
  $('upper-progress').textContent = upperBonus() ? '+35' : `${upperSum()}/63`;
  $('marvel-bonus').textContent = S.marvelBonus;
  $('total').textContent = total();
  $('hint').textContent = hintText();
  layout(false);
}

function hintText() {
  if (S.over) return 'Game over. Tap ↻ for a new game.';
  if (busy) return '';
  if (selected) return `Tap ${CAT[selected].name} again to score ${bestScore(selected, S.t.dice)}.`;
  if (!rolled()) return S.t.surge ? 'Golden Surge: 6 dice, the golden one is wild.' : 'Shake the cup to start your turn.';
  if (secondChanceOffer()) return `You already filled ${repeatedCombos().map(id => CAT[id].name).join(', ')}. Second Chance can restart this turn.`;
  if (regularLeft() > 0) return 'Tap dice to keep them, roll again, or pick a slot.';
  if (S.bonusRolls > 0) return 'Out of regular rolls. Spend a bonus roll, or pick a slot.';
  return 'Pick a slot to score.';
}

// ---------- Actions ----------
function toggleHold(i) {
  if (!rolled() || busy || S.over) return;
  const h = S.t.held;
  const k = h.indexOf(i);
  if (k >= 0) {
    h.splice(k, 1);
    if (!pos[i]) pickSpots([i], rel(feltEl));
  } else h.push(i);
  sfx.click();
  selected = null;
  save(); render();
}

function toggleSurge() {
  if (rolled() || busy || S.over) return;
  if (S.t.surge) { S.t.surge = false; S.surges++; }
  else if (S.surges > 0) { S.t.surge = true; S.surges--; sfx.surge(); burstConfetti(40, cupEl); }
  S.t.dice = makeDice(S.t.surge);
  S.t.held = [];
  buildDice();
  save(); render();
}

async function roll() {
  if (!canRoll()) return;
  selected = null;
  let usedBonus = false;
  if (regularLeft() > 0) S.t.rolls++;
  else { S.bonusRolls--; S.t.bonusUsed++; usedBonus = true; bump('perk-bonus'); }

  const toRoll = S.t.dice.map((_, i) => i).filter(i => !S.t.held.includes(i));
  for (const i of toRoll) S.t.dice[i].v = rollFace();
  save();

  busy = true;
  render();
  // render() lays dice out at their old spots; throwDice moves the rolled ones through the air.
  await throwDice(toRoll);
  busy = false;

  if (S.t.surge && !S.t.sixAwarded && S.t.dice.every(d => d.v === S.t.dice[0].v)) {
    S.t.sixAwarded = true;
    S.bonusRolls++;
    save();
    bump('perk-bonus');
    sfx.fanfare();
    burstConfetti(180);
    toast('SIX OF A KIND! +1 bonus roll 🎲');
  } else if (usedBonus) {
    toast(`Bonus roll used. ${S.bonusRolls} left.`);
  }
  render();
  await maybeGenie();
}

async function onPick(id) {
  if (busy || S.over || !rolled() || id in S.scores) return;
  if (selected !== id) { selected = id; sfx.click(); render(); return; }
  selected = null;
  const v = bestScore(id, S.t.dice);
  if (isMarvelRoll() && S.scores.marvel === 50) {
    S.marvelBonus += 100;
    toast('Extra Marvel! +100 bonus');
    burstConfetti(140);
    sfx.fanfare();
  }
  const upperBefore = upperSum();
  S.scores[id] = v;
  sfx.score(v);
  if (id === 'marvel' && v === 50) { burstConfetti(220); toast('MARVEL! 50 points'); sfx.fanfare(); }
  if (upperBefore < 63 && upperSum() >= 63) { toast('Upper bonus earned! +35'); burstConfetti(120); }
  const slot = document.querySelector(`.slot[data-id="${id}"]`);
  slot.classList.remove('just'); void slot.offsetWidth; slot.classList.add('just');
  if (v > 0) burstConfetti(Math.min(60, 10 + v), slot);

  busy = true;
  render();
  await sweepDice();
  busy = false;
  nextTurn();
}

function nextTurn() {
  if (Object.keys(S.scores).length >= TURNS) {
    S.over = true;
    S.t = freshTurn(false);
    buildDice();
    const tot = total();
    const isBest = tot > best;
    if (isBest) { best = tot; localStorage.setItem(BEST_KEY, String(best)); }
    localStorage.removeItem(SAVE_KEY);
    render();
    setTimeout(() => {
      $('final-score').textContent = tot;
      $('final-note').textContent = isBest ? 'New personal best! 🏆' : `Your best is ${best}.`;
      if (isBest) { burstConfetti(260); sfx.fanfare(); }
      $('dlg-over').showModal();
    }, 600);
    return;
  }
  S.turn++;
  S.t = freshTurn(false);
  buildDice();
  save(); render();
}

async function useSecondChance() {
  if (!secondChanceOffer()) return;
  S.secondChance--;
  const surge = S.t.surge;
  selected = null;
  bump('perk-chance');
  sfx.rewind();
  toast('Second Chance! Your turn starts over with 3 fresh rolls.');
  busy = true; render();
  await sweepDice();
  busy = false;
  S.t = freshTurn(surge);
  buildDice();
  save(); render();
}

// ---------- The Dice Genie ----------
// Visits exactly once per game. After every roll we draw from crypto randomness with probability
// 1 / (regular rolls still possible this game), so each roll slot is equally likely and nothing is
// decided in advance. If it still hasn't come by the final turn, it arrives on that turn's first roll.
const PAR = { ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18, three: 17, four: 12, house: 14, short: 18, long: 14, marvel: 12, any: 22 };

function genieShouldAppear() {
  if (S.genieUsed) return false;
  const turnsAfter = TURNS - S.turn;
  if (turnsAfter === 0) return true;
  const slotsLeft = turnsAfter * 3 + Math.max(0, 3 - S.t.rolls) + 1;
  return randInt(slotsLeft) === 0;
}

function positionValue(dice) {
  let bestV = -Infinity, sumV = 0;
  for (const c of ALL) {
    if (c.id in S.scores) continue;
    const s = bestScore(c.id, dice);
    const v = s - PAR[c.id] + (c.id === 'marvel' && s ? 40 : 0);
    bestV = Math.max(bestV, v);
    sumV += Math.max(0, v);
  }
  if (S.scores.marvel === 50 && bestScore('marvel', dice) === 50) bestV += 100;
  return bestV * 100 + sumV;
}

function genieChoice() {
  let pick = null;
  S.t.dice.forEach((d, i) => {
    if (d.golden) return;
    for (let f = 1; f <= 6; f++) {
      if (f === d.v) continue;
      const trial = S.t.dice.map((x, j) => (j === i ? { ...x, v: f } : x));
      const val = positionValue(trial) + randInt(10) / 100;
      if (!pick || val > pick.val) pick = { i, f, from: d.v, val };
    }
  });
  return pick;
}

async function maybeGenie() {
  if (!genieShouldAppear()) return;
  const pick = genieChoice();
  if (!pick) return;
  S.genieUsed = true;
  busy = true;
  save(); render();

  const overlay = $('genie');
  $('genie-line').textContent = `Your ${pick.from} becomes a ${pick.f}!`;
  overlay.classList.remove('hidden');
  sfx.genie();
  burstConfetti(220);
  setTimeout(() => burstConfetti(160), 900);

  await new Promise(resolve => {
    let ready = false;
    setTimeout(() => { ready = true; }, 1600);
    const auto = setTimeout(() => { ready = true; close(); }, 6000);
    function close() {
      if (!ready) return;
      clearTimeout(auto);
      overlay.removeEventListener('click', close);
      overlay.classList.add('hidden');
      resolve();
    }
    overlay.addEventListener('click', close);
  });

  // The chosen die spins in place to its new face, glows, then hops into the keep tray.
  const el = dieEls[pick.i];
  S.t.dice[pick.i].v = pick.f;
  el.classList.add('wished');
  const [fx, fy] = FACE_ROT[pick.f];
  const cube = el.querySelector('.cube');
  cube.style.transform = faceT(pick.f);
  if (!reduced) {
    cube.animate([{ transform: cubeT(fx + 720, fy + 360, 0) }, { transform: faceT(pick.f) }], { duration: 1100, easing: 'cubic-bezier(.2,.8,.3,1)' });
  }
  sfx.sparkle();
  burstConfetti(100, el);
  await wait(reduced ? 0 : 1100);
  if (!S.t.held.includes(pick.i)) S.t.held.push(pick.i);
  busy = false;
  save(); render();
  setTimeout(() => el.classList.remove('wished'), 1600);
  toast(`🧞 The Genie turned a ${pick.from} into a ${pick.f} and kept it for you.`);
}
// ---------- Effects ----------
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}
function bump(id) { const el = $(id); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }

// Confetti
const cv = $('confetti');
const ctx = cv.getContext('2d');
let parts = [];
let animating = false;
function sizeCanvas() { cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio; }
addEventListener('resize', sizeCanvas); sizeCanvas();
function burstConfetti(n, fromEl) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#ffd166', '#8b6cff', '#29d8c7', '#ff6b8b', '#ffffff', '#f4a93b'];
  let ox = innerWidth / 2, oy = innerHeight * 0.45;
  if (fromEl) { const r = fromEl.getBoundingClientRect(); ox = r.left + r.width / 2; oy = r.top + r.height / 2; }
  for (let k = 0; k < n; k++) {
    const a = Math.random() * Math.PI * 2, sp = 4 + Math.random() * 9;
    parts.push({ x: ox, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 5, r: 3 + Math.random() * 5,
      c: colors[k % colors.length], rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, life: 120 + Math.random() * 60, star: Math.random() < 0.25 });
  }
  if (!animating) { animating = true; requestAnimationFrame(tick); }
}
function tick() {
  const d = devicePixelRatio;
  ctx.clearRect(0, 0, cv.width, cv.height);
  parts = parts.filter(p => p.life > 0 && p.y < innerHeight + 40);
  for (const p of parts) {
    p.vy += 0.22; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life--;
    ctx.save(); ctx.translate(p.x * d, p.y * d); ctx.rotate(p.rot); ctx.globalAlpha = Math.min(1, p.life / 40);
    ctx.fillStyle = p.c;
    if (p.star) { ctx.font = `${p.r * 4 * d}px sans-serif`; ctx.fillText('✦', 0, 0); }
    else ctx.fillRect(-p.r * d, -p.r * 0.5 * d, p.r * 2 * d, p.r * d);
    ctx.restore();
  }
  if (parts.length) requestAnimationFrame(tick); else { animating = false; ctx.clearRect(0, 0, cv.width, cv.height); }
}

// Sound (synthesized with Web Audio, no files)
const sfx = (() => {
  let ac = null;
  const ctxA = () => {
    if (!soundOn) return null;
    if (!ac) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; ac = new AC(); }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  };
  function tone(freq, start, dur, type = 'sine', vol = 0.18, slideTo) {
    const a = ctxA(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, a.currentTime + start);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + start + dur);
    g.gain.setValueAtTime(0.0001, a.currentTime + start);
    g.gain.exponentialRampToValueAtTime(vol, a.currentTime + start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
    o.connect(g).connect(a.destination);
    o.start(a.currentTime + start); o.stop(a.currentTime + start + dur + 0.05);
  }
  function noise(start, dur, vol = 0.25) {
    const a = ctxA(); if (!a) return;
    const len = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = a.createBufferSource(), g = a.createGain(), f = a.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 1800 + Math.random() * 1500; f.Q.value = 1.5;
    g.gain.value = vol; src.buffer = buf;
    src.connect(f).connect(g).connect(a.destination);
    src.start(a.currentTime + start);
  }
  return {
    click() { tone(660, 0, 0.06, 'triangle', 0.08); },
    roll(n) { for (let i = 0; i < 4 + n * 2; i++) noise(i * 0.05 + Math.random() * 0.03, 0.06, 0.3); },
    rattle() { for (let i = 0; i < 10; i++) noise(i * 0.045 + Math.random() * 0.02, 0.05, 0.22); },
    clack(delay) { noise(delay, 0.05, 0.45); noise(delay + 0.11, 0.04, 0.2); tone(180, delay, 0.06, 'triangle', 0.05); },
    sweep() { noise(0, 0.35, 0.12); },
    score(v) { tone(520, 0, 0.12, 'triangle', 0.15); tone(v > 0 ? 780 : 330, 0.1, 0.18, 'triangle', 0.15); },
    surge() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.07, 0.25, 'sine', 0.14)); },
    rewind() { tone(900, 0, 0.5, 'sawtooth', 0.06, 200); },
    sparkle() { [1568, 2093, 2637, 3136].forEach((f, i) => tone(f, i * 0.06, 0.3, 'sine', 0.07)); },
    fanfare() { [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.36], [784, 0.52], [1047, 0.64]].forEach(([f, t]) => tone(f, t, 0.3, 'square', 0.07)); },
    genie() {
      tone(110, 0, 1.6, 'sawtooth', 0.05, 440);                 // whoosh up
      for (let i = 0; i < 6; i++) noise(i * 0.12, 0.25, 0.12);  // magic smoke
      const notes = [392, 494, 587, 740, 880, 988, 1175, 1480];
      notes.forEach((f, i) => tone(f, 0.5 + i * 0.09, 0.6, 'sine', 0.12));
      [[587, 1.4], [740, 1.4], [880, 1.4], [1175, 1.4]].forEach(([f, t]) => tone(f, t, 1.4, 'triangle', 0.08));
    },
  };
})();


// ---------- Wiring ----------
btnRoll.addEventListener('click', roll);
cupEl.addEventListener('click', roll);
btnSurge.addEventListener('click', toggleSurge);
btnSecond.addEventListener('click', useSecondChance);
$('btn-help').addEventListener('click', () => $('dlg-help').showModal());
$('btn-sound').addEventListener('click', () => {
  soundOn = !soundOn;
  localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off');
  $('btn-sound').textContent = soundOn ? '🔊' : '🔇';
  if (soundOn) sfx.click();
});
function restart() { S = newGame(); selected = null; buildDice(); save(); render(); }
$('btn-new').addEventListener('click', () => {
  if (busy) return;
  if (!S.over && Object.keys(S.scores).length > 0 && !confirm('Start a new game? Your current game will be lost.')) return;
  restart();
});
$('btn-again').addEventListener('click', restart);
addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('dialog')) return;
  if (e.key === 'r' || (e.code === 'Space' && e.target.tagName !== 'BUTTON')) { e.preventDefault(); roll(); }
  if (/^[1-6]$/.test(e.key)) toggleHold(Number(e.key) - 1);
});
let resizeT;
const relayout = () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (busy) return; sizeBoard(); layout(true); }, 60); };
addEventListener('resize', relayout);
if (window.ResizeObserver) new ResizeObserver(relayout).observe(feltEl);

$('btn-sound').textContent = soundOn ? '🔊' : '🔇';
buildRail();
sizeBoard();
buildDice();
render();
if (!localStorage.getItem('dicemarvel.seenHelp')) {
  localStorage.setItem('dicemarvel.seenHelp', '1');
  $('dlg-help').showModal();
}

// Exposed for automated checks only.
window.__dm = { score5, bestScore, get state() { return S; }, get busy() { return busy; } };
