// Global top-10 leaderboard for DiceMarvel, stored in Cloudflare KV (binding: SCORES).
// GET  /api/scores            -> { top: [{ n, s, d }] }
// POST /api/scores {n, s}     -> { top, rank }   (rank is 1-based, or null if it didn't make the board)
const KEY = 'top10';
const MAX_SCORE = 2000; // far above any realistic game; rejects obvious junk

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

async function readTop(env) {
  const raw = await env.SCORES.get(KEY);
  try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}

export async function onRequestGet({ env }) {
  if (!env.SCORES) return json({ error: 'leaderboard not configured' }, 503);
  return json({ top: await readTop(env) });
}

export async function onRequestPost({ request, env }) {
  if (!env.SCORES) return json({ error: 'leaderboard not configured' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const n = String(body.n || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  const s = Number(body.s);
  if (n.length < 1 || !Number.isInteger(s) || s < 0 || s > MAX_SCORE) return json({ error: 'invalid entry' }, 400);
  const top = await readTop(env);
  const entry = { n, s, d: new Date().toISOString().slice(0, 10) };
  top.push(entry);
  top.sort((a, b) => b.s - a.s);
  const trimmed = top.slice(0, 10);
  const idx = trimmed.indexOf(entry);
  if (idx >= 0) await env.SCORES.put(KEY, JSON.stringify(trimmed));
  return json({ top: trimmed, rank: idx >= 0 ? idx + 1 : null });
}
