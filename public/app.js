import { DiceTable } from './dice3d.js';
/* DiceMarvel: a dice-combo game with bonus rolls, a random Red Surge, a Dice Genie and a Second Chance. */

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
  { id: 'ones', name: 'Pair of 1s', sub: 'Two 1s · 2', face: 1 },
  { id: 'twos', name: 'Pair of 2s', sub: 'Two 2s · 4', face: 2 },
  { id: 'threes', name: 'Pair of 3s', sub: 'Two 3s · 6', face: 3 },
  { id: 'fours', name: 'Pair of 4s', sub: 'Two 4s · 8', face: 4 },
  { id: 'fives', name: 'Pair of 5s', sub: 'Two 5s · 10', face: 5 },
  { id: 'sixes', name: 'Pair of 6s', sub: 'Two 6s · 12', face: 6 },
];
const LOWER = [
  { id: 'three', name: 'Three Alike', sub: 'Total of all dice' },
  { id: 'four', name: 'Four Alike', sub: 'Total of all dice' },
  { id: 'house', name: 'Full House', sub: '3 + 2 · 25' },
  { id: 'short', name: 'Short Run', sub: '4 in a row · 30' },
  { id: 'long', name: 'Long Run', sub: '5 in a row · 40' },
  { id: 'marvel', name: 'Marvel', sub: '5 alike · 50' },
  { id: 'any', name: 'Hot Mess', sub: 'Total of all dice' },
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
      const face = CAT[id].face; return counts[face] >= 2 ? face * 2 : 0;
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
// with 6 dice (Red Surge) pick the best 5. The red die is an ordinary die (stored with `golden: true` for its colour).
function readings(dice) {
  const out = [];
  const idx = dice.map((_, i) => i);
  const subsets = dice.length === 6 ? idx.map(skip => idx.filter(i => i !== skip)) : [idx];
  for (const sub of subsets) {
    out.push(sub.map(i => dice[i].v));
  }
  return out;
}
function bestScore(id, dice) {
  let best = 0;
  for (const r of readings(dice)) best = Math.max(best, score5(id, r));
  return best;
}


const ICON = { three: '3×', four: '4×', house: 'FH', short: 'SR', long: 'LR', marvel: '★', any: 'Σ' };
const SHORT = { ones: 'Pair 1s', twos: 'Pair 2s', threes: 'Pair 3s', fours: 'Pair 4s', fives: 'Pair 5s', sixes: 'Pair 6s',
  three: '3 Alike', four: '4 Alike', house: 'Full Hse', short: 'Short Run', long: 'Long Run', marvel: 'Marvel', any: 'Hot Mess' };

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
const pairsMade = () => UPPER.filter(c => S.scores[c.id] > 0).length;
const pairsMissed = () => UPPER.some(c => S.scores[c.id] === 0);
const upperBonus = () => (pairsMade() === UPPER.length ? 35 : 0); // only if every pair is made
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
const btnSecond = $('btn-second');
const feltEl = $('felt');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- 3D table (see dice3d.js) ----------
let table = null;
function buildDice() { table && table.setDice(S.t.dice, S.t.held, rolled()); }
function layout() {
  if (!table) return;
  table.interactive = rolled() && !busy && !S.over;
  table.setCupReady(canRoll());
  table.setCupTappable(canRoll());
  table.setSurge(S.t.surge);
  if (!busy) table.setHeld(S.t.held);
}
async function throwDice(indices) { if (table) await table.roll(indices, indices.map(i => S.t.dice[i].v)); }
async function sweepDice() { if (table) await table.sweep(); }

// ---------- Marquee bulbs around the gilded board ----------
function buildMarquee() {
  const m = $('marquee'), board = $('board');
  const w = board.clientWidth, h = board.clientHeight;
  const small = w < 420;
  const inset = small ? 5 : 8, r = small ? 14 : 22, gap = small ? 16 : 24;
  const W = w - 2 * inset, H = h - 2 * inset;
  const straight = 2 * (W - 2 * r) + 2 * (H - 2 * r), arc = 2 * Math.PI * r, per = straight + arc;
  const n = Math.max(8, Math.round(per / gap));
  const pts = [];
  for (let k = 0; k < n; k++) {
    let d = (k / n) * per;
    const segs = [
      [W - 2 * r, t => [inset + r + t, inset]],
      [Math.PI * r / 2, t => { const a = -Math.PI / 2 + t / r; return [inset + W - r + r * Math.cos(a), inset + r + r * Math.sin(a)]; }],
      [H - 2 * r, t => [inset + W, inset + r + t]],
      [Math.PI * r / 2, t => { const a = t / r; return [inset + W - r + r * Math.cos(a), inset + H - r + r * Math.sin(a)]; }],
      [W - 2 * r, t => [inset + W - r - t, inset + H]],
      [Math.PI * r / 2, t => { const a = Math.PI / 2 + t / r; return [inset + r + r * Math.cos(a), inset + H - r + r * Math.sin(a)]; }],
      [H - 2 * r, t => [inset, inset + H - r - t]],
      [Math.PI * r / 2, t => { const a = Math.PI + t / r; return [inset + r + r * Math.cos(a), inset + r + r * Math.sin(a)]; }],
    ];
    for (const [len, f] of segs) { if (d <= len) { pts.push(f(d)); break; } d -= len; }
  }
  m.innerHTML = pts.map(([x, y], k) => `<span class="bulb${k % 2 ? ' b' : ''}" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px"></span>`).join('');
}
function winFlash() { const b = $('board'); b.classList.add('win'); setTimeout(() => b.classList.remove('win'), 1600); }

// Slot-machine style count-up for the score meters
const shownScore = { v: 0 };
function countUp(target) {
  const from = shownScore.v;
  if (from === target) { $('stat-score').textContent = target; $('total').textContent = target; return; }
  const t0 = performance.now(), dur = Math.min(1200, 300 + Math.abs(target - from) * 12);
  const step = now => {
    const k = Math.min(1, (now - t0) / dur);
    const v = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
    $('stat-score').textContent = v; $('total').textContent = v;
    if (k < 1) requestAnimationFrame(step);
  };
  shownScore.v = target;
  requestAnimationFrame(step);
}

// ---------- Rail ----------
// Heraldic shields for the bottom section: jewel colour + engraved symbol + gold ribbon.
const JEWEL = { three: '#c3123a', four: '#1f47c9', house: '#11a466', short: '#8a2fd6', long: '#e0761c', marvel: '#b8860b', any: '#d0306a' };
const SYMBOL = {
  three: '<path d="M24 6l6 8-6 8-6-8z"/><path d="M13 24l6 8-6 8-6-8z"/><path d="M35 24l6 8-6 8-6-8z"/>',
  four: '<path d="M15 6l6 8-6 8-6-8z"/><path d="M33 6l6 8-6 8-6-8z"/><path d="M15 26l6 8-6 8-6-8z"/><path d="M33 26l6 8-6 8-6-8z"/>',
  house: '<path d="M6 42V18h5v5h5v-5h5v5h6v-5h5v5h5v-5h5v24H28V32a4 4 0 0 0-8 0v10z"/><path d="M22 6h4v8h-4z"/><path d="M26 6l8 3-8 3z"/>',
  short: '<path d="M6 42v-8h9v-8h9v-8h9v-8h9v32z"/>',
  long: '<path d="M4 44v-7h8v-7h8v-7h8v-7h8v-7h8v35z"/>',
  marvel: '<path d="M6 36L8 12l9 10 7-14 7 14 9-10 2 24z"/><rect x="6" y="38" width="36" height="5" rx="1.5"/>',
  any: '<path d="M24 4c3 9 13 13 13 25a13 13 0 0 1-26 0c0-6 3-9 5-12 1 4 3 6 5 6-1-8 1-14 3-19z"/>',
};
const shieldArt = (id, uid = id) => `<svg class="crest" viewBox="0 0 92 104" aria-hidden="true">
  <defs><linearGradient id="gb-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4c4"/><stop offset=".5" stop-color="#c8902c"/><stop offset="1" stop-color="#7a4a0e"/></linearGradient>
  <radialGradient id="jw-${uid}" cx=".35" cy=".28" r=".85"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".4" stop-color="${JEWEL[id]}" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient></defs>
  <path d="M6 6h80v44c0 26-20 42-40 50C26 92 6 76 6 50z" fill="url(#gb-${uid})"/>
  <path d="M12 12h68v38c0 22-17 36-34 43C29 86 12 72 12 50z" fill="${JEWEL[id]}"/>
  <path d="M12 12h68v38c0 22-17 36-34 43C29 86 12 72 12 50z" fill="url(#jw-${uid})"/>
  <g transform="translate(22 20) scale(1)" fill="#fff4c4" style="filter:drop-shadow(0 1px 0 rgba(0,0,0,.45))">${SYMBOL[id]}</g>
</svg>`;

function buildLegend() {
  const el = document.getElementById('crest-legend');
  if (!el) return;
  el.innerHTML = LOWER.map(c => `<div class="lg"><span class="lg-crest">${shieldArt(c.id, 'lg-' + c.id)}</span><span><b>${c.name}</b><br><small>${c.sub}</small></span></div>`).join('');
}
function buildRail() {
  for (const [groupId, list] of [['rail-upper', UPPER], ['rail-lower', LOWER]]) {
    const g = $(groupId);
    g.innerHTML = '';
    for (const c of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'slot';
      b.dataset.id = c.id;
      if (!c.face) {
        // Bottom section: a picture of the combo instead of an icon + text
        b.className = 'slot shield';
        b.dataset.label = c.name;
        b.title = `${c.name} (${c.sub})`;
        b.setAttribute('aria-label', `${c.name}, ${c.sub}`);
        b.innerHTML = `<span class="crest-wrap">${shieldArt(c.id)}<span class="val"></span></span><span class="rib"><span class="long">${c.name}</span><span class="short">${SHORT[c.id]}</span></span>`;
        b.addEventListener('click', () => onPick(c.id));
        g.appendChild(b);
        continue;
      }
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
  countUp(total());
  $('stat-best').textContent = best;
  $('bonus-count').textContent = S.bonusRolls;
  $('surge-count').textContent = S.surges;
  $('chance-count').textContent = S.secondChance;
  $('perk-bonus').classList.toggle('spent', S.bonusRolls === 0);
  $('perk-surge').classList.toggle('spent', S.surges === 0 && !S.t.surge);
  $('surge-label').textContent = S.t.surge ? 'Surge now!' : 'Surges';
  $('perk-surge').classList.toggle('live', S.t.surge);
  $('perk-chance').classList.toggle('spent', S.secondChance === 0);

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
  // Rolls-left counter on the board (the cup is the roll button)
  const rs = $('roll-status');
  let pips = '';
  for (let k = 0; k < 3; k++) pips += `<span class="rp${k < S.t.rolls ? ' used' : ''}"></span>`;
  for (let k = 0; k < S.t.bonusUsed; k++) pips += '<span class="rp bonus used"></span>';
  const label = S.over ? '' : regularLeft() > 0 ? `${regularLeft()} roll${regularLeft() === 1 ? '' : 's'} left`
    : S.bonusRolls > 0 ? `Bonus roll ready (${S.bonusRolls})` : 'No rolls left: pick a slot';
  rs.innerHTML = `<span class="rp-row">${pips}</span><span class="rs-l">${label}</span>`;
  rs.classList.toggle('bonus', regularLeft() === 0 && S.bonusRolls > 0);
  rs.classList.toggle('done', !canRoll() && !busy);


  btnSecond.classList.toggle('hidden', !secondChanceOffer());

  // Board hint
  const waiting = !rolled() && !busy && !S.over;
  const bh = $('board-hint');
  bh.textContent = S.over ? 'Game over' : 'Tap the cup to roll';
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
  $('upper-progress').textContent = upperBonus() ? '+35' : pairsMissed() ? 'missed' : `${pairsMade()}/6`;
  $('marvel-bonus').textContent = S.marvelBonus;
  $('hint').textContent = hintText();
  layout();
}

function hintText() {
  if (S.over) return 'Game over. Tap ↻ for a new game.';
  if (busy) return '';
  if (selected) return `Tap ${CAT[selected].name} again to score ${bestScore(selected, S.t.dice)}.`;
  if (!rolled()) return S.t.surge ? 'Red Surge: 6 dice this turn. Your best 5 count.' : 'Tap the cup to start your turn.';
  if (secondChanceOffer()) return `You already filled ${repeatedCombos().map(id => CAT[id].name).join(', ')}. Second Chance can restart this turn.`;
  if (regularLeft() > 0) return 'Tap dice to keep them, tap the cup to roll again, or pick a slot.';
  if (S.bonusRolls > 0) return 'Out of regular rolls. Tap the cup to spend a bonus roll, or pick a slot.';
  return 'Pick a slot to score.';
}

// ---------- Actions ----------
function toggleHold(i) {
  if (!rolled() || busy || S.over) return;
  const h = S.t.held;
  const k = h.indexOf(i);
  if (k >= 0) {
    h.splice(k, 1);
  } else h.push(i);
  sfx.click();
  selected = null;
  save(); render();
}

// The Red Surge reveal: a red 6th die drops into the cup before the turn's first roll.
async function surgeReveal() {
  S.t.surgePending = false;
  S.surges--;
  S.t.surge = true;
  S.t.dice = makeDice(true);
  S.t.held = [];
  save();
  buildDice();
  render();
  const banner = $('surge-banner');
  banner.classList.remove('hidden', 'go'); void banner.offsetWidth; banner.classList.add('go');
  bump('perk-surge');
  sfx.surge();
  burstConfetti(160);
  if (table) await table.dropSurgeDie(S.t.dice.length - 1, () => { sfx.fanfare(); burstConfetti(120, table.cupScreenPos()); });
  else await wait(1200);
  await wait(250);
  banner.classList.add('hidden');
}

async function roll() {
  if (!canRoll()) return;
  selected = null;
  let usedBonus = false;
  busy = true;
  if (S.t.rolls === 0 && S.t.surgePending) await surgeReveal();
  busy = false;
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
  const finalChoice = regularLeft() === 0 && S.bonusRolls === 0; // out of rolls: one tap commits
  if (selected !== id && !finalChoice) { selected = id; sfx.click(); render(); return; }
  selected = null;
  const v = bestScore(id, S.t.dice);
  if (isMarvelRoll() && S.scores.marvel === 50) {
    S.marvelBonus += 100;
    toast('Extra Marvel! +100 bonus');
    burstConfetti(140);
    sfx.fanfare();
  }
  const bonusBefore = upperBonus(), missedBefore = pairsMissed();
  S.scores[id] = v;
  sfx.score(v);
  if (id === 'marvel' && v === 50) { burstConfetti(220); toast('MARVEL! 50 points'); sfx.fanfare(); }
  if (!bonusBefore && upperBonus()) { toast('All six pairs! +35 bonus'); burstConfetti(160); sfx.fanfare(); }
  else if (!missedBefore && pairsMissed()) toast('Pairs bonus lost: a pair was scored as 0.');
  const slot = document.querySelector(`.slot[data-id="${id}"]`);
  slot.classList.remove('just'); void slot.offsetWidth; slot.classList.add('just');
  if (v > 0) { burstConfetti(Math.min(70, 12 + v), slot); winFlash(); }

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
      offerLeaderboard(tot);
    }, 600);
    return;
  }
  S.turn++;
  S.t = freshTurn(false);
  // Red Surge: exactly twice per game, on turns 2-13. Each turn draws (crypto) with chance
  // surges left / turns left, so both are guaranteed to happen and neither is known in advance.
  if (S.surges > 0 && randInt(TURNS - S.turn + 1) < S.surges) S.t.surgePending = true;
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
const PAR = { ones: 0, twos: 1, threes: 2, fours: 3, fives: 4, sixes: 5, three: 17, four: 12, house: 14, short: 18, long: 14, marvel: 12, any: 22 };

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

  // The chosen die rises, spins with a golden glow and lands showing its new face, then goes to the keep tray.
  S.t.dice[pick.i].v = pick.f;
  sfx.sparkle();
  if (table) {
    setTimeout(() => burstConfetti(100, table.screenPos(pick.i)), 700);
    await table.genie(pick.i, pick.f);
  }
  if (!S.t.held.includes(pick.i)) S.t.held.push(pick.i);
  busy = false;
  save(); render();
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
  const colors = ['#f4cf6a', '#fff4c4', '#c8902c', '#c3123a', '#8a2fd6', '#ffffff', '#1f47c9'];
  let ox = innerWidth / 2, oy = innerHeight * 0.45;
  if (fromEl && fromEl.getBoundingClientRect) { const r = fromEl.getBoundingClientRect(); ox = r.left + r.width / 2; oy = r.top + r.height / 2; }
  else if (fromEl) { ox = fromEl.x; oy = fromEl.y; }
  for (let k = 0; k < n; k++) {
    const a = Math.random() * Math.PI * 2, sp = 4 + Math.random() * 9;
    parts.push({ x: ox, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 5, r: 3 + Math.random() * 6,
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
    if (p.star) { ctx.font = `${p.r * 4 * d}px serif`; ctx.fillStyle = '#f4cf6a'; ctx.fillText(p.r > 6 ? '♛' : '✦', 0, 0); }
    else if (p.r > 5) { // gold coin, spinning edge-on
      const sx = Math.abs(Math.cos(p.rot * 3)) * p.r * d + 1;
      const g = ctx.createLinearGradient(-sx, 0, sx, 0); g.addColorStop(0, '#9c6a1c'); g.addColorStop(.5, '#fff4c4'); g.addColorStop(1, '#c8902c');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, sx, p.r * d, 0, 0, Math.PI * 2); ctx.fill();
    }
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
    rattle() { for (let i = 0; i < 16; i++) noise(i * 0.042 + Math.random() * 0.02, 0.05, 0.16 + Math.random() * 0.12); },
    clack(delay, vol = 1) { noise(delay, 0.045, 0.5 * vol); tone(160 + Math.random() * 80, delay, 0.05, 'triangle', 0.06 * vol); },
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


// ---------- Global leaderboard (Cloudflare Pages Function + KV) ----------
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function fetchBoard() {
  const r = await fetch('/api/scores', { cache: 'no-store' });
  if (!r.ok) throw new Error('board ' + r.status);
  return (await r.json()).top || [];
}
function renderBoard(el, top, hi = 0) {
  if (!top.length) { el.innerHTML = '<li class="empty">No scores yet. Be the first monarch!</li>'; return; }
  el.innerHTML = top.map((e, k) => `<li class="${k + 1 === hi ? 'me' : ''}"><span class="rk">${['♛', '♚', '♜'][k] || k + 1}</span><span class="nm">${esc(e.n)}</span><span class="sc">${e.s}</span></li>`).join('');
}
async function showBoard() {
  const el = $('board-list');
  el.innerHTML = '<li class="empty">Unrolling the ledger…</li>';
  $('dlg-board').showModal();
  try { renderBoard(el, await fetchBoard()); } catch (e) { el.innerHTML = '<li class="empty">The ledger is unavailable right now.</li>'; }
}
async function offerLeaderboard(tot) {
  const claim = $('claim'), list = $('over-board');
  claim.classList.add('hidden'); list.innerHTML = '';
  let top;
  try { top = await fetchBoard(); } catch (e) { return; }
  renderBoard(list, top);
  const qualifies = tot > 0 && (top.length < 10 || tot > top[top.length - 1].s);
  if (!qualifies) return;
  claim.classList.remove('hidden');
  const inp = $('initials');
  inp.value = localStorage.getItem('dicemarvel.initials') || '';
  setTimeout(() => inp.focus(), 50);
  const submit = async () => {
    const n = inp.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    if (!n) { inp.focus(); return; }
    localStorage.setItem('dicemarvel.initials', n);
    $('btn-claim').disabled = true;
    try {
      const r = await fetch('/api/scores', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ n, s: tot }) });
      const d = await r.json();
      renderBoard(list, d.top || [], d.rank || 0);
      claim.classList.add('hidden');
      if (d.rank) { toast(d.rank === 1 ? '♛ You hold the crown! #1 in the realm' : `Entered the Royal Ledger at #${d.rank}`); burstConfetti(200); sfx.fanfare(); }
    } catch (e) { toast('Could not reach the ledger. Try again.'); }
    $('btn-claim').disabled = false;
  };
  $('btn-claim').onclick = submit;
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
  inp.oninput = () => { inp.value = inp.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3); };
}

// ---------- Wiring ----------
$('btn-board').addEventListener('click', showBoard);
btnRoll.addEventListener('click', roll);
btnSecond.addEventListener('click', useSecondChance);
$('btn-help').addEventListener('click', () => openHelp());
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
  if (e.target.closest && (e.target.closest('dialog') || e.target.tagName === 'INPUT')) return;
  if (e.key === 'r' || (e.code === 'Space' && e.target.tagName !== 'BUTTON')) { e.preventDefault(); roll(); }
  if (/^[1-6]$/.test(e.key)) toggleHold(Number(e.key) - 1);
});

$('btn-sound').textContent = soundOn ? '🔊' : '🔇';
buildRail();
buildLegend();
buildMarquee();
new ResizeObserver(() => buildMarquee()).observe($('board'));
try { await Promise.race([document.fonts.load('900 40px "Cinzel Decorative"'), wait(1500)]); } catch (e) { /* fonts optional */ }
try {
  table = new DiceTable(feltEl, {
    onDieClick: i => toggleHold(i),
    onCupClick: () => roll(),
    onShake: () => sfx.rattle(),
    onImpact: v => sfx.clack(0, Math.min(1, v / 9)),
  });
} catch (e) {
  console.error(e);
  $('board-hint').textContent = 'Your browser could not start 3D graphics.';
}
buildDice();
render();
if (!localStorage.getItem('dicemarvel.seenHelp')) {
  localStorage.setItem('dicemarvel.seenHelp', '1');
  openHelp();
}

// Open the rules at the top, not scrolled down to the button that takes focus.
function openHelp() {
  const d = $('dlg-help');
  d.showModal();
  d.scrollTop = 0;
  d.focus({ preventScroll: true });
  requestAnimationFrame(() => { d.scrollTop = 0; });
}

// Exposed for automated checks only.
window.__dm = { score5, bestScore, get state() { return S; }, get busy() { return busy; },
  // value showing on top of each 3D die, for automated checks
  shown() { return table ? table.dice.map(d => d.group.visible ? table.topValue(d) : 0) : []; },
  diePos(i) { return table.screenPos(i); }, cupPos() { return table.cupScreenPos(); },
  cupGap() { const c = table.cupRest; return Math.min(...table.dice.filter(d => d.state === "table" && d.group.visible).map(d => Math.hypot(d.group.position.x - c.x, d.group.position.z - c.z))); } };
