import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const DIR = import.meta.dirname, DAY = 864e5;
const KEY = process.env.YOUTUBE_API_KEY || '';
const PORT = process.env.PORT || 3000;
const YT = process.env.YT_BASE || 'https://www.googleapis.com/youtube/v3';
const OEMBED = process.env.OEMBED_BASE || 'https://www.youtube.com/oembed';
const LRC = process.env.LRC_BASE || 'https://lrclib.net/api';
const DATA = process.env.DATA_DIR || path.join(DIR, 'data');
fs.mkdirSync(DATA, { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'riyaz.db'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS songs(owner TEXT, video TEXT, title TEXT, channel TEXT, duration REAL,
  query TEXT, lyrics INTEGER, shift REAL DEFAULT 0, opened INTEGER, fetched INTEGER, PRIMARY KEY(owner,video));
CREATE TABLE IF NOT EXISTS searches(q TEXT PRIMARY KEY, body TEXT, at INTEGER);`);

class Fail extends Error { constructor(status, code) { super(code); this.status = status; } }

async function getJson(url) {
  let r;
  try { r = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Riyaz/0.1 (singing practice web app)' } }); }
  catch { throw new Fail(502, 'upstream'); }
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    if (/quota|rateLimit/i.test(t) || r.status === 429) throw new Fail(429, 'quota');
    if (/API key|API_KEY|accessNotConfigured|SERVICE_DISABLED/i.test(t)) throw new Fail(503, 'badkey');
    throw new Fail(r.status === 404 ? 404 : 502, r.status === 404 ? 'notfound' : 'upstream');
  }
  return r.json();
}

const seconds = iso => { const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '') || []; return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0); };

async function details(ids) {
  if (!ids.length) return [];
  const d = await getJson(`${YT}/videos?part=snippet,contentDetails&id=${ids.join(',')}&key=${KEY}`);
  return d.items.map(v => ({ video: v.id, title: v.snippet.title, channel: v.snippet.channelTitle, duration: seconds(v.contentDetails.duration) }));
}
async function oneVideo(id) {
  if (KEY) { const [v] = await details([id]); if (!v) throw new Fail(404, 'notfound'); return v; }
  const o = await getJson(`${OEMBED}?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
  return { video: id, title: o.title, channel: o.author_name, duration: 0 };
}

const hits = new Map();
function limit(ip) {
  const day = Math.floor(Date.now() / DAY);
  if (hits.get('day') !== day) { hits.clear(); hits.set('day', day); }
  const n = (hits.get(ip) || 0) + 1; hits.set(ip, n);
  if (n > 30) throw new Fail(429, 'quota');
}

async function search(q, ip) {
  q = q.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
  if (!q) throw new Fail(400, 'empty');
  db.prepare('DELETE FROM searches WHERE at<?').run(Date.now() - 7 * DAY);
  const hit = db.prepare('SELECT body FROM searches WHERE q=?').get(q);
  if (hit) return JSON.parse(hit.body);
  if (!KEY) throw new Fail(503, 'nokey');
  limit(ip);
  const s = await getJson(`${YT}/search?part=id&type=video&videoEmbeddable=true&videoCategoryId=10&regionCode=IN&maxResults=10&q=${encodeURIComponent(q)}&key=${KEY}`);
  const ids = s.items.map(i => i.id.videoId), list = await details(ids);
  list.sort((a, b) => ids.indexOf(a.video) - ids.indexOf(b.video));
  db.prepare('INSERT OR REPLACE INTO searches VALUES(?,?,?)').run(q, JSON.stringify(list), Date.now());
  return list;
}

/* ---- बोल ---- */
const JUNK = /\b(full|official|lyrical|lyrics?|video|audio|song|songs|music|4k|8k|hd|hq|1080p|with|best|new|latest|jukebox|remastered)\b/gi;
const clean = s => s.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(JUNK, ' ').replace(/[^\p{L}\p{M}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim();
const words = s => clean(s.toLowerCase()).split(' ').filter(w => w.length > 1);

async function lyricsList(title, query, duration) {
  const parts = title.split(/[|:–—]|\s-\s/).map(clean).filter(p => p.length > 2);
  const qs = [...new Set([clean(query), ...parts.slice(0, 3)].filter(Boolean).map(s => s.toLowerCase()))].slice(0, 4);
  const got = await Promise.allSettled(qs.map(q => getJson(`${LRC}/search?q=${encodeURIComponent(q)}`)));
  if (got.length && got.every(g => g.status === 'rejected')) throw new Fail(502, 'upstream');
  const seen = new Map(), have = new Set(words(title + ' ' + query));
  got.forEach((g, i) => g.status === 'fulfilled' && g.value.forEach(l => {
    if (seen.has(l.id) || (!l.syncedLyrics && !l.plainLyrics)) return;
    const text = l.syncedLyrics || l.plainLyrics, tw = words(l.trackName || '');
    const hindi = /[\u0900-\u097F]/.test(text);
    const match = tw.length ? tw.filter(w => have.has(w)).length / tw.length : 0;
    const artist = words(l.artistName || '').some(w => have.has(w)) ? 8 : 0;
    const off = duration ? Math.min(Math.abs(duration - l.duration), 60) : 0;
    seen.set(l.id, { id: l.id, name: l.trackName, artist: l.artistName, duration: l.duration, hindi, synced: !!l.syncedLyrics, text,
      score: (l.syncedLyrics ? 40 : 0) + match * 40 + artist + (hindi ? 6 : 0) - off * .6 - i * 3 });
  }));
  return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, 12);
}

/* ---- सेव गाने ---- */
async function refresh(owner) {
  const old = db.prepare('SELECT video FROM songs WHERE owner=? AND fetched<? LIMIT 50').all(owner, Date.now() - 25 * DAY).map(r => r.video);
  if (!old.length) return;
  const fresh = KEY ? await details(old).catch(() => []) : (await Promise.allSettled(old.map(oneVideo))).filter(r => r.value).map(r => r.value);
  for (const v of fresh) db.prepare('UPDATE songs SET title=?,channel=?,fetched=? WHERE owner=? AND video=?').run(v.title, v.channel, Date.now(), owner, v.video);
  db.prepare("UPDATE songs SET title='',channel='' WHERE owner=? AND fetched<?").run(owner, Date.now() - 30 * DAY);
}

async function body(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 5000) throw new Fail(413, 'big'); }
  try { return JSON.parse(s); } catch { throw new Fail(400, 'bad'); }
}

async function api(req, url, owner) {
  const p = url.pathname, get = k => (url.searchParams.get(k) || '').slice(0, 300);
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
  if (req.method === 'GET') {
    if (p === '/api/search') return search(get('q'), ip);
    if (p === '/api/video') { if (!/^[\w-]{11}$/.test(get('id'))) throw new Fail(400, 'bad'); return oneVideo(get('id')); }
    if (p === '/api/lyrics') return lyricsList(get('title'), get('q'), +get('duration') || 0);
    if (p === '/api/songs') { await refresh(owner); return db.prepare('SELECT video,title,channel,duration,query,lyrics,shift FROM songs WHERE owner=? ORDER BY opened DESC LIMIT 500').all(owner); }
  }
  const id = /^\/api\/songs\/([\w-]{11})$/.exec(p)?.[1];
  if (id && req.method === 'DELETE') { db.prepare('DELETE FROM songs WHERE owner=? AND video=?').run(owner, id); return { ok: true }; }
  if (id && req.method === 'PUT') {
    const b = await body(req), num = v => Number.isFinite(v) ? v : null, str = v => String(v ?? '').slice(0, 300);
    db.prepare(`INSERT INTO songs VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET
      duration=excluded.duration,query=excluded.query,lyrics=excluded.lyrics,shift=excluded.shift,opened=excluded.opened`)
      .run(owner, id, str(b.title), str(b.channel), num(b.duration) ?? 0, str(b.query), num(b.lyrics), num(b.shift) ?? 0, Date.now(), Date.now());
    return { ok: true };
  }
  throw new Fail(404, 'notfound');
}

const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/flow.js': ['flow.js', 'text/javascript'], '/training.js': ['training.js', 'text/javascript'], '/icon.svg': ['icon.svg', 'image/svg+xml'], '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'] };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (url.pathname.startsWith('/api/')) {
      let owner = /(?:^|; )riyaz=([\w-]{36})/.exec(req.headers.cookie || '')?.[1];
      if (!owner) {
        owner = randomUUID();
        res.setHeader('Set-Cookie', `riyaz=${owner}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
      }
      const out = JSON.stringify(await api(req, url, owner));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(out);
      return;
    }
    const f = FILES[url.pathname];
    if (!f) throw new Fail(404, 'notfound');
    res.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8', 'Cache-Control': 'no-cache' }).end(fs.readFileSync(path.join(DIR, 'docs', f[0])));
  } catch (e) {
    if (!(e instanceof Fail)) console.error(e);
    res.writeHead(e.status || 500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.status ? e.message : 'server' }));
  }
}).listen(PORT, () => console.log(`रियाज़: http://localhost:${PORT}${KEY ? '' : '  (YOUTUBE_API_KEY नहीं है, सिर्फ़ YouTube link चलेगा)'}`));
