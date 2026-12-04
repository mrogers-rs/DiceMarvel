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

// ---------- State ----------
const SAVE_KEY = 'dicemarvel.game.v1';
const BEST_KEY = 'dicemarvel.best';
const SOUND_KEY = 'dicemarvel.sound';

function newGame() {
  return {
    scores: {},          // id -> number
    bonusRolls: 3,
    surges: 2,
    secondChance: 1,
    genieUsed: false,
    marvelBonus: 0,
    turn: 1,
    over: false,
    t: freshTurn(false),
  };
}
function freshTurn(surge) {
  return {
    surge,               // Golden Surge active this turn
    rolls: 0,            // regular rolls used (max 3)
    bonusUsed: 0,        // bonus rolls spent this turn
    dice: makeDice(surge),
    held: [],
    sixAwarded: false,
    restarted: false,
  };
}
function makeDice(surge) {
  const n = surge ? 6 : 5;
  return Array.from({ length: n }, (_, i) => ({ v: 0, golden: surge && i === n - 1 }));
}

let S = load() || newGame();
let best = Number(localStorage.getItem(BEST_KEY) || 0);
let soundOn = localStorage.getItem(SOUND_KEY) !== 'off';
let busy = false;        // animation in progress
let selected = null;     // category awaiting confirm tap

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

// Lower boxes already filled whose combo the dice currently show (Chance-style "Anything" never counts).
function repeatedCombos() {
  if (!rolled()) return [];
  return LOWER_IDS.filter(id => id !== 'any' && id in S.scores && bestScore(id, S.t.dice) > 0);
}
const secondChanceOffer = () => S.secondChance > 0 && !busy && !S.over && repeatedCombos().length > 0;

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const tray = $('tray');
const btnRoll = $('btn-roll');
const btnSurge = $('btn-surge');
const btnSecond = $('btn-second');

function buildSheet() {
  for (const [tableId, list] of [['sheet-upper', UPPER], ['sheet-lower', LOWER]]) {
    const t = $(tableId);
    t.innerHTML = '';
    for (const c of list) {
      const tr = document.createElement('tr');
      tr.dataset.id = c.id;
      tr.innerHTML = `<td>${c.name}${c.sub ? `<span class="cat-sub">${c.sub}</span>` : ''}</td><td></td>`;
      tr.addEventListener('click', () => onPick(c.id));
      t.appendChild(tr);
    }
  }
}

function dieEl(d, i) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `die f${d.v}` + (d.v ? '' : ' blank') + (d.golden ? ' golden' : '') + (S.t.held.includes(i) ? ' held' : '');
  b.setAttribute('aria-label', (d.golden ? 'Golden die ' : 'Die ') + (d.v || 'not rolled') + (S.t.held.includes(i) ? ', held' : ''));
  b.disabled = !rolled() || busy || S.over;
  for (let p = 1; p <= 9; p++) { const s = document.createElement('span'); s.className = `pip p${p}`; b.appendChild(s); }
  b.addEventListener('click', () => toggleHold(i));
  return b;
}

function renderDice(rollingIdx = []) {
  tray.innerHTML = '';
  tray.classList.toggle('six', S.t.dice.length === 6);
  S.t.dice.forEach((d, i) => {
    const el = dieEl(d, i);
    if (rollingIdx.includes(i)) el.classList.add('rolling');
    tray.appendChild(el);
  });
}

function render() {
  $('stat-turn').textContent = `${Math.min(S.turn, TURNS)}/${TURNS}`;
  $('stat-score').textContent = total();
  $('stat-best').textContent = Math.max(best, 0);
  $('bonus-count').textContent = S.bonusRolls;
  $('surge-count').textContent = S.surges;
  $('chance-count').textContent = S.secondChance;
  $('perk-bonus').classList.toggle('spent', S.bonusRolls === 0);
  $('perk-surge').classList.toggle('spent', S.surges === 0 && !S.t.surge);
  $('perk-surge').classList.toggle('live', S.t.surge);
  $('perk-chance').classList.toggle('spent', S.secondChance === 0);
  $('perk-genie').classList.toggle('spent', S.genieUsed);
  $('genie-text').textContent = S.genieUsed ? 'Genie: granted' : 'Genie: lurking…';

  renderDice();

  // Roll button
  if (regularLeft() > 0) {
    btnRoll.textContent = rolled() ? `Roll again (${regularLeft()} left)` : 'Roll';
    btnRoll.classList.remove('bonus');
  } else {
    btnRoll.textContent = S.bonusRolls > 0 ? `🎲 Bonus roll (${S.bonusRolls} left)` : 'No rolls left';
    btnRoll.classList.add('bonus');
  }
  btnRoll.disabled = !canRoll();

  // Surge button
  btnSurge.classList.toggle('active', S.t.surge);
  btnSurge.textContent = S.t.surge ? '✨ Surge on' : `✨ Golden Surge (${S.surges})`;
  btnSurge.disabled = busy || S.over || rolled() || (!S.t.surge && S.surges === 0);

  // Second chance
  btnSecond.classList.toggle('hidden', !secondChanceOffer());

  // Roll pips
  const pips = $('roll-pips');
  pips.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const s = document.createElement('span'); if (i < S.t.rolls) s.className = 'used'; pips.appendChild(s);
  }
  for (let i = 0; i < S.t.bonusUsed; i++) { const s = document.createElement('span'); s.className = 'bonus used'; pips.appendChild(s); }

  // Sheet
  for (const c of ALL) {
    const tr = document.querySelector(`tr[data-id="${c.id}"]`);
    const cell = tr.lastElementChild;
    const filled = c.id in S.scores;
    tr.classList.toggle('filled', filled);
    tr.classList.toggle('open', !filled);
    tr.classList.toggle('selected', selected === c.id);
    tr.classList.remove('has-preview', 'zero');
    if (filled) cell.textContent = S.scores[c.id];
    else if (rolled()) {
      const v = bestScore(c.id, S.t.dice);
      cell.textContent = v;
      tr.classList.add(v > 0 ? 'has-preview' : 'zero');
    } else cell.textContent = '';
  }
  $('upper-progress').textContent = upperBonus() ? '+35' : `${upperSum()}/63`;
  $('marvel-bonus').textContent = S.marvelBonus;
  $('total').textContent = total();

  // Hint
  $('hint').textContent = hintText();
}

function hintText() {
  if (S.over) return 'Game over. Tap ↻ for a new game.';
  if (busy) return '…';
  if (selected) return `Tap ${CAT[selected].name} again to score ${bestScore(selected, S.t.dice)}.`;
  if (!rolled()) return S.t.surge ? 'Golden Surge ready: 6 dice, the golden one is wild.' : 'Tap Roll to start your turn.';
  if (secondChanceOffer()) {
    const names = repeatedCombos().map(id => CAT[id].name).join(', ');
    return `You already filled ${names}. Second Chance can restart this turn.`;
  }
  if (regularLeft() > 0) return 'Tap dice to hold them, roll again, or pick a box to score.';
  if (S.bonusRolls > 0) return 'Out of regular rolls. Spend a bonus roll, or pick a box.';
  return 'Pick a box to score.';
}

// ---------- Actions ----------
function toggleHold(i) {
  if (!rolled() || busy || S.over) return;
  const h = S.t.held;
  const k = h.indexOf(i);
  if (k >= 0) h.splice(k, 1); else h.push(i);
  sfx.click();
  selected = null;
  save(); render();
}

function toggleSurge() {
  if (rolled() || busy || S.over) return;
  if (S.t.surge) { S.t.surge = false; S.surges++; }
  else if (S.surges > 0) { S.t.surge = true; S.surges--; sfx.surge(); }
  S.t.dice = makeDice(S.t.surge);
  S.t.held = [];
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
  sfx.roll(toRoll.length);
  render();
  renderDice(toRoll);
  await wait(650);
  busy = false;

  // Six of a kind (Golden Surge turns): all six faces show the same number.
  if (S.t.surge && !S.t.sixAwarded && S.t.dice.every(d => d.v === S.t.dice[0].v)) {
    S.t.sixAwarded = true;
    S.bonusRolls++;
    save();
    bump('perk-bonus');
    sfx.fanfare();
    burstConfetti(160);
    toast('SIX OF A KIND! +1 bonus roll 🎲');
  } else if (usedBonus) {
    toast(`Bonus roll used. ${S.bonusRolls} left.`);
  }

  render();
  await maybeGenie();
}

function onPick(id) {
  if (busy || S.over || !rolled() || id in S.scores) return;
  if (selected !== id) { selected = id; sfx.click(); render(); return; }
  selected = null;
  const v = bestScore(id, S.t.dice);
  // Extra Marvel: dice show five alike and Marvel already scored 50.
  if (isMarvelRoll() && S.scores.marvel === 50) {
    S.marvelBonus += 100;
    toast('Extra Marvel! +100 bonus');
    burstConfetti(120);
    sfx.fanfare();
  }
  const upperBefore = upperSum();
  S.scores[id] = v;
  sfx.score(v);
  if (id === 'marvel' && v === 50) { burstConfetti(200); toast('MARVEL! 50 points'); sfx.fanfare(); }
  if (upperBefore < 63 && upperSum() >= 63) { toast('Upper bonus earned! +35'); burstConfetti(120); }
  nextTurn();
  const tr = document.querySelector(`tr[data-id="${id}"]`);
  tr.classList.remove('just'); void tr.offsetWidth; tr.classList.add('just');
}

function nextTurn() {
  if (Object.keys(S.scores).length >= TURNS) {
    S.over = true;
    S.t = freshTurn(false);
    const tot = total();
    const isBest = tot > best;
    if (isBest) { best = tot; localStorage.setItem(BEST_KEY, String(best)); }
    localStorage.removeItem(SAVE_KEY);
    render();
    setTimeout(() => {
      $('final-score').textContent = tot;
      $('final-note').textContent = isBest ? 'New personal best! 🏆' : `Your best is ${best}.`;
      if (isBest) { burstConfetti(250); sfx.fanfare(); }
      $('dlg-over').showModal();
    }, 700);
    return;
  }
  S.turn++;
  S.t = freshTurn(false);
  save(); render();
}

function useSecondChance() {
  if (!secondChanceOffer()) return;
  S.secondChance--;
  const surge = S.t.surge;
  S.t = freshTurn(surge);
  S.t.restarted = true;
  selected = null;
  bump('perk-chance');
  sfx.rewind();
  toast('Second Chance! Your turn starts over with 3 fresh rolls.');
  save(); render();
}

// ---------- The Dice Genie ----------
// The genie visits exactly once per game. After every regular roll we draw from crypto randomness
// with probability 1 / (regular rolls still possible this game), so every roll slot is equally likely
// and nothing is decided in advance. If the player skips rolls and the genie still hasn't come by
// the final turn, it arrives on that turn's first roll.
const PAR = { ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18, three: 17, four: 12, house: 14, short: 18, long: 14, marvel: 12, any: 22 };

function genieShouldAppear() {
  if (S.genieUsed) return false;
  const turnsAfter = TURNS - S.turn;
  if (turnsAfter === 0) return true; // last chance
  const slotsLeft = turnsAfter * 3 + (3 - S.t.rolls) + 1; // includes this roll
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
    if (d.golden) return; // the golden die is already wild
    for (let f = 1; f <= 6; f++) {
      if (f === d.v) continue;
      const trial = S.t.dice.map((x, j) => (j === i ? { ...x, v: f } : x));
      const val = positionValue(trial) + randInt(10) / 100; // random tie-break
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
    const auto = setTimeout(close, 6000);
    function close() {
      if (!ready) return;
      clearTimeout(auto);
      overlay.removeEventListener('click', close);
      overlay.classList.add('hidden');
      resolve();
    }
    overlay.addEventListener('click', close);
  });

  S.t.dice[pick.i].v = pick.f;
  if (!S.t.held.includes(pick.i)) S.t.held.push(pick.i); // keep the gift
  busy = false;
  save(); render();
  const el = tray.children[pick.i];
  if (el) { el.classList.add('wished'); }
  sfx.sparkle();
  burstConfetti(90, el);
  toast(`🧞 The Genie turned a ${pick.from} into a ${pick.f} and held it for you.`);
}

// ---------- Effects ----------
const wait = ms => new Promise(r => setTimeout(r, ms));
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
btnSurge.addEventListener('click', toggleSurge);
btnSecond.addEventListener('click', useSecondChance);
$('btn-help').addEventListener('click', () => $('dlg-help').showModal());
$('btn-sound').addEventListener('click', () => {
  soundOn = !soundOn;
  localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off');
  $('btn-sound').textContent = soundOn ? '🔊' : '🔇';
  if (soundOn) sfx.click();
});
$('btn-new').addEventListener('click', () => {
  if (!S.over && Object.keys(S.scores).length > 0 && !confirm('Start a new game? Your current game will be lost.')) return;
  S = newGame(); selected = null; save(); render();
});
$('btn-again').addEventListener('click', () => { S = newGame(); selected = null; save(); render(); });
addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('dialog')) return;
  if (e.key === 'r' || (e.code === 'Space' && e.target.tagName !== 'BUTTON')) { e.preventDefault(); roll(); }
  if (/^[1-6]$/.test(e.key)) toggleHold(Number(e.key) - 1);
});

$('btn-sound').textContent = soundOn ? '🔊' : '🔇';
buildSheet();
render();
if (!localStorage.getItem('dicemarvel.seenHelp')) {
  localStorage.setItem('dicemarvel.seenHelp', '1');
  $('dlg-help').showModal();
}

// Exposed for automated checks only.
window.__dm = { score5, bestScore, get state() { return S; } };
