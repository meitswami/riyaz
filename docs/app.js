'use strict';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const time = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const MSG = {
  nokey: 'नाम से खोजने के लिए एक बार मुफ़्त YouTube API key डालनी होगी. उसके बिना नीचे के गाने और YouTube link दोनों चलते हैं.',
  badkey: 'YouTube API key काम नहीं कर रही. तब तक YouTube link यहाँ पेस्ट करो.',
  full: 'Browser में जगह नहीं बची.',
  quota: 'आज की खोज की सीमा पूरी हो गई. YouTube link पेस्ट करोगे तो गाना चलेगा.',
  notfound: 'यह गाना YouTube पर नहीं मिला.', upstream: 'जवाब नहीं आया. थोड़ी देर में फिर कोशिश करो.'
};
/* सर्वर हो तो उसका डेटाबेस, नहीं तो सब कुछ इसी browser में */
let direct = null;
async function call(path, opt) {
  if (direct === null) direct = await fetch('/api/songs').then(r => !(r.ok && /json/.test(r.headers.get('content-type'))), () => true);
  return direct ? local(path, opt) : remote(path, opt);
}
async function remote(path, opt) {
  let r; try { r = await fetch('/api/' + path, opt); } catch { throw Error('upstream'); }
  const d = await r.json().catch(() => ({})); if (!r.ok) throw Error(d.error || 'upstream'); return d;
}
const box = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('riyaz.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('riyaz.' + k, JSON.stringify(v)); } catch { throw Error('full'); } }
};
async function getJson(url) {
  let r; try { r = await fetch(url, { signal: AbortSignal.timeout(12000) }); } catch { throw Error('upstream'); }
  if (r.ok) return r.json();
  const t = await r.text().catch(() => '');
  if (r.status === 429 || /quota|rateLimit/i.test(t)) throw Error('quota');
  if (/API key|API_KEY|accessNotConfigured|SERVICE_DISABLED|referer/i.test(t)) throw Error('badkey');
  throw Error('upstream');
}
const YT_API = 'https://www.googleapis.com/youtube/v3/', LRC = 'https://lrclib.net/api/', DAY = 864e5;
const seconds = iso => { const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '') || []; return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0); };
async function details(ids, key) {
  const d = await getJson(`${YT_API}videos?part=snippet,contentDetails&id=${ids.join(',')}&key=${encodeURIComponent(key)}`);
  return ids.map(id => d.items.find(v => v.id === id)).filter(Boolean).map(v => ({ video: v.id, title: v.snippet.title, channel: v.snippet.channelTitle, duration: seconds(v.contentDetails.duration) }));
}
const JUNK = /\b(full|official|lyrical|lyrics?|video|audio|song|songs|music|4k|8k|hd|hq|1080p|with|best|new|latest|jukebox|remastered)\b/gi;
const clean = t => t.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(JUNK, ' ').replace(/[^\p{L}\p{M}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim();
const tokens = t => clean(t.toLowerCase()).split(' ').filter(w => w.length > 1);
async function findLyrics(title, query, duration) {
  const segs = title.split(/[|:–—]|\s-\s/).map(clean).filter(p => p.length > 2);
  const qs = [...new Set([clean(query), ...segs.slice(0, 3)].filter(Boolean).map(t => t.toLowerCase()))].slice(0, 4);
  const got = await Promise.allSettled(qs.map(q => getJson(LRC + 'search?q=' + encodeURIComponent(q))));
  if (got.length && got.every(g => g.status === 'rejected')) throw Error('upstream');
  const seen = new Map(), have = new Set(tokens(title + ' ' + query));
  got.forEach((g, i) => g.status === 'fulfilled' && g.value.forEach(l => {
    if (seen.has(l.id) || (!l.syncedLyrics && !l.plainLyrics)) return;
    const text = l.syncedLyrics || l.plainLyrics, tw = tokens(l.trackName || ''), hindi = /[\u0900-\u097F]/.test(text);
    const match = tw.length ? tw.filter(w => have.has(w)).length / tw.length : 0;
    seen.set(l.id, { id: l.id, name: l.trackName, artist: l.artistName, duration: l.duration, hindi, synced: !!l.syncedLyrics, text,
      score: (l.syncedLyrics ? 40 : 0) + match * 40 + (tokens(l.artistName || '').some(w => have.has(w)) ? 8 : 0) + (hindi ? 6 : 0) - (duration ? Math.min(Math.abs(duration - l.duration), 60) : 0) * .6 - i * 3 });
  }));
  return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, 12);
}
async function local(path, opt = {}) {
  const u = new URL(path, 'http://x/'), key = box.get('key', ''), get = k => u.searchParams.get(k) || '', [, what, id] = u.pathname.split('/');
  if (what === 'search') {
    const q = get('q').toLowerCase().replace(/\s+/g, ' '), all = box.get('searches', {});
    for (const k in all) if (all[k].at < Date.now() - 7 * DAY) delete all[k];
    if (all[q]) return all[q].list;
    if (!key) throw Error('nokey');
    const d = await getJson(`${YT_API}search?part=id&type=video&videoEmbeddable=true&videoCategoryId=10&regionCode=IN&maxResults=10&q=${encodeURIComponent(q)}&key=${encodeURIComponent(key)}`);
    const ids = d.items.map(i => i.id.videoId), list = ids.length ? await details(ids, key) : [];
    all[q] = { at: Date.now(), list }; try { box.set('searches', all); } catch { } return list;
  }
  if (what === 'video') { if (!key) return { video: get('id'), title: '', channel: '', duration: 0 }; const [v] = await details([get('id')], key); if (!v) throw Error('notfound'); return v; }
  if (what === 'lyrics') return findLyrics(get('title'), get('q'), +get('duration') || 0);
  const mine = box.get('songs', []);
  if (!id) {
    const old = mine.filter(m => m.fetched < Date.now() - 25 * DAY).slice(0, 50);
    if (old.length) {                      // YouTube का नाम 30 दिन से ज़्यादा पुराना नहीं रखना
      const fresh = key ? await details(old.map(m => m.video), key).catch(() => []) : [];
      for (const m of old) { const f = fresh.find(x => x.video === m.video); if (f) Object.assign(m, f, { fetched: Date.now() }); else if (m.fetched < Date.now() - 30 * DAY) m.title = m.channel = ''; }
      box.set('songs', mine);
    }
    return mine;
  }
  const rest = mine.filter(m => m.video !== id), was = mine.find(m => m.video === id);
  if (opt.method === 'PUT') rest.unshift({ ...JSON.parse(opt.body), fetched: was?.title ? was.fetched : Date.now() });
  box.set('songs', rest.slice(0, 500)); return { ok: true };
}
const say = t => { $('say').textContent = t; };
const oops = e => { say(MSG[e.message] || MSG.upstream); $('kf').hidden = !(direct && /key/.test(e.message)); };

let want = false, want2 = false, asked = false, song = null, options = [], parts = [], active = null, looping = false, slow = false, player = null, job = 0, lineEls = [];

/* ---- खोज ---- */
const videoId = s => /(?:youtu\.be\/|[?&]v=|\/(?:shorts|embed|live)\/)([\w-]{11})/.exec(s)?.[1];
function show(view) {
  document.body.className = view === 'start' ? 'start' : '';
  $('found').hidden = view === 'start' || view === 'riyaz' || !$('results').children.length; $('found').className = view === 'song' ? 'strip' : ''; const prac = view === 'riyaz' && !!song && !want2; $('song').hidden = view !== 'song' && !prac; $('song').className = prac ? 'prac' : ''; $('riyaz').hidden = view !== 'riyaz'; $('modes').hidden = view !== 'start'; if (view !== 'riyaz') Training.close(); $('ready').hidden = view !== 'start'; $('saved').hidden = view !== 'start' || !$('mine').children.length;
  if (view !== 'song') player?.pauseVideo?.();
  if (view !== 'song' && !prac) { song = null; job++; }
  if (view !== 'song') scrollTo(0, 0);
}
function card(s, query, removable) {
  const b = el('button', { className: 'card', onclick: () => open({ ...s, query: s.query || query }) },
    el('img', { src: `https://i.ytimg.com/vi/${s.video}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
    el('span', {}, el('b', { textContent: s.title || 'YouTube गाना' }), el('small', { textContent: [s.channel, s.duration ? time(s.duration) : ''].filter(Boolean).join(', ') })));
  const li = el('li', {}, b);
  if (removable) li.append(el('button', { className: 'x', textContent: '×', ariaLabel: 'सूची से हटाओ', onclick: async () => { try { await call('songs/' + s.video, { method: 'DELETE' }); await library(); } catch (e) { oops(e); } } }));
  return li;
}
/* बिना key के तुरंत चलाने के लिए, official channel के गाने */
const STARTERS = [
  ['jcAn44985E0', 'Ye Tune Kya Kiya', 'Pritam, Javed Bashir'], ['NJAv_7lHUIU', 'Kesariya', 'Arijit Singh'], ['eMA6GHTQ4WA', 'Saathiya', 'YRF, Sonu Nigam'],
  ['IJq0yyWug1k', 'Tum Hi Ho', 'T-Series, Arijit Singh'], ['2Vv-BfVoq4g', 'Perfect', 'Ed Sheeran']
].map(([video, title, channel]) => ({ video, title, channel, duration: 0, query: title + ' ' + channel.split(', ').at(-1) }));
$('starters').replaceChildren(...STARTERS.map(s => card(s, s.query)));
async function library() {
  const list = await call('songs');
  $('mine').replaceChildren(...list.map(s => card(s, '', true)));
  $('ready').hidden = !document.body.classList.contains('start'); $('saved').hidden = !list.length || !document.body.classList.contains('start');
}
async function find(q) {
  q = q.trim(); if (!q) return $('q').focus();
  const id = videoId(q); say('ढूँढ रहे हैं…');
  try {
    if (id) { $('results').replaceChildren(); $('kf').hidden = true; return open({ ...await call('video?id=' + id), query: '' }); }
    const list = await call('search?q=' + encodeURIComponent(q));
    $('results').replaceChildren(...list.map(s => card(s, q)));
    show('found'); $('kf').hidden = true; say(list.length ? '' : 'कोई गाना नहीं मिला. नाम थोड़ा बदलकर देखो.');
    if (list[0]) { ytApi().catch(() => { }); lyricsFor(list[0].title, q, list[0].duration).catch(() => { }); }   // पहला गाना पहले से तैयार
  } catch (e) { oops(e); }
}
$('f').onsubmit = e => { e.preventDefault(); $('q').blur(); find($('q').value); };
$('kf').onsubmit = e => { e.preventDefault(); const k = $('key').value.trim(); if (!k) return; try { box.set('key', k); } catch { return say('Key इस browser में सेव नहीं हो पाई.'); } $('key').value = ''; $('kf').hidden = true; find($('q').value); };
$('home').onclick = () => { want = false; $('results').replaceChildren(); $('kf').hidden = true; $('q').value = ''; say(''); show('start'); library().catch(oops); };

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SR) {
  const r = new SR(); r.lang = 'hi-IN'; r.interimResults = true; let on = false;
  $('mic').hidden = false;
  $('mic').onclick = () => { if (on) return r.stop(); player?.pauseVideo?.(); try { r.start(); } catch { } };
  r.onstart = () => { on = true; $('mic').classList.add('on'); say('सुन रहे हैं, गाने का नाम बोलो…'); };
  r.onresult = e => { const x = e.results[e.results.length - 1]; $('q').value = x[0].transcript; if (x.isFinal) { r.stop(); find(x[0].transcript); } };
  r.onerror = e => say(e.error === 'not-allowed' ? 'माइक की इजाज़त नहीं मिली. नाम लिखकर खोजो.' : 'आवाज़ समझ नहीं आई. फिर से बोलो या लिखो.');
  r.onend = () => { on = false; $('mic').classList.remove('on'); if ($('say').textContent.startsWith('सुन रहे')) say(''); };
}

/* ---- YouTube player ---- */
let apiReady;
const ytApi = () => apiReady ||= new Promise((ok, no) => {
  window.onYouTubeIframeAPIReady = ok;
  const s = el('script', { src: 'https://www.youtube.com/iframe_api' });
  s.onerror = () => { apiReady = null; s.remove(); no(Error('upstream')); }; document.head.append(s);
});
async function load(id) {
  await ytApi(); if (song?.video !== id) return;
  if (player?.loadVideoById) { player.loadVideoById(id); return; }
  $('vid').replaceChildren(el('div', { id: 'yt' }));
  player = new YT.Player('yt', { videoId: id, playerVars: { playsinline: 1, autoplay: 1, rel: 0, origin: location.origin }, events: {
    onReady: () => { if (song && song.video !== id) player.loadVideoById(song.video); else named(); },
    onStateChange: e => {
      paint(); if (e.data !== 1 || !song) return; named();
      if ($('song').className === 'prac' && !asked) setTimeout(() => { if (!asked) player.pauseVideo(); }, 400);   // रियाज़ में गाना तभी बजे जब बारी हो
      player.setPlaybackRate(slow ? .75 : 1);
      const d = player.getDuration(); if (d && Math.abs(d - song.duration) > 2) { const first = !song.duration; song.duration = d; if (first && song.title) { if (!song.chosen) song.lyrics = null; words(song.query); } else if (options.length) build(); save(); }
    },
    onError: e => say([101, 150].includes(e.data) ? 'इस वीडियो के मालिक ने इसे दूसरे ऐप में चलाने की इजाज़त नहीं दी. इसी गाने का दूसरा वीडियो चुनो.' : 'यह वीडियो नहीं चल पाया. दूसरा वीडियो चुनो.')
  } });
}
/* link से खुला गाना: नाम player से मिलता है */
function named() {
  const t = !song?.title && player.getVideoData?.(); if (!t?.title || t.video_id !== song.video) return;
  song.title = t.title; song.channel = t.author || ''; song.duration ||= player.getDuration() || 0; $('title').textContent = song.title; words('');
}
document.addEventListener('visibilitychange', () => { if (document.hidden) player?.pauseVideo?.(); });

/* ---- गाना ---- */
let saving = Promise.resolve();
function save() {
  const s = { ...song };
  saving = saving.then(() => call('songs/' + s.video, { method: 'PUT', body: JSON.stringify(s) })).catch(() => say('गाना सूची में सेव नहीं हो पाया.'));
}
function open(s) {
  show('song'); say(''); job++;
  song = { ...s, shift: s.shift || 0, lyrics: s.lyrics || null }; active = null; options = []; parts = []; lineEls = [];
  $('title').textContent = song.title || 'YouTube गाना'; $('lq').value = ''; $('fix').open = false; setLoop(false);
  if (song.title) save(); load(song.video).catch(() => say('YouTube player नहीं खुला. internet देखकर फिर कोशिश करो.'));
  if (song.title) words(song.query); else $('parts').replaceChildren(el('p', { className: 'soft', textContent: 'गाना खुल रहा है…' }));
  $('song').scrollIntoView({ block: 'start' });
}
const ready = new Map();
function lyricsFor(title, q, duration) {
  const k = [title, q, Math.round(duration)].join('|');
  if (!ready.has(k)) { const p = call('lyrics?' + new URLSearchParams({ title, q, duration })); ready.set(k, p); p.catch(() => ready.delete(k)); }
  return ready.get(k);
}
async function words(query) {
  const mine = ++job;
  $('parts').replaceChildren(el('p', { className: 'soft', textContent: 'बोल ढूँढ रहे हैं…' }));
  let list;
  try { list = await lyricsFor($('lq').value ? '' : song.title, query || '', song.duration || 0); }
  catch { if (mine === job) { options = []; build('बोल अभी नहीं आ पाए. गाना फिर भी सुन सकते हो.'); } return; }
  if (mine !== job) return;
  options = list;
  $('pick').replaceChildren(...list.map(o => el('option', { value: o.id, textContent: `${o.name}, ${o.artist} (${time(o.duration)}, ${o.hindi ? 'हिंदी' : 'English / Roman'}${o.synced ? '' : ', बिना टाइमिंग'})` })));
  $('pick').disabled = !list.length;
  if (!list.some(o => o.id === song.lyrics)) { song.lyrics = list[0]?.id || null; song.shift = 0; }
  $('pick').value = song.lyrics || ''; save(); build();
}

/* टाइमिंग वाले बोल से हिस्से बनाना */
function split(text, total) {
  const all = [];
  for (const row of text.split('\n')) {
    const stamps = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)], t = row.replace(/\[[^\]]*\]|<[^>]*>/g, '').trim();
    for (const m of stamps) all.push({ at: m[1] * 60 + +m[2], t: /^[♪♫\s.]*$/.test(t) ? '' : t });
  }
  all.sort((a, b) => a.at - b.at);
  const lines = all.filter(l => l.t); if (!lines.length) return [];
  const gaps = lines.slice(1).map((l, i) => l.at - lines[i].at).sort((a, b) => a - b), mid = gaps[gaps.length >> 1] || 5, far = Math.max(10, mid * 2.5);
  lines.forEach(l => {
    const next = all.find(n => n.at > l.at), gap = next ? next.at - l.at : Infinity;
    l.end = l.at + (gap > far ? Math.max(4, mid * 1.5) : gap);
  });
  let groups = [[]];
  lines.forEach((l, i) => { if (i && l.at - lines[i - 1].end >= 4) groups.push([]); groups.at(-1).push(l); });
  const cut = g => {                       // लंबे हिस्से को सबसे बड़े ठहराव पर तोड़ो
    if (g.length <= 8) return [g];
    let best = 4, size = -1;
    for (let i = 3; i <= g.length - 3; i++) { const d = g[i].at - g[i - 1].at - Math.abs(i - g.length / 2) * .1; if (d > size) { size = d; best = i; } }
    return [...cut(g.slice(0, best)), ...cut(g.slice(best))];
  };
  groups = groups.flatMap(cut);
  const out = []; let at = 0, n = 0;
  for (const g of groups) {
    if (g[0].at - at >= 3) out.push({ name: out.length ? 'बीच का म्यूज़िक' : 'शुरू का म्यूज़िक', from: at, to: g[0].at, lines: [] });
    out.push({ name: 'भाग ' + ++n, from: g[0].at, to: g.at(-1).end, lines: g }); at = g.at(-1).end;
  }
  if (total - at >= 5) out.push({ name: 'आख़िर का म्यूज़िक', from: at, to: total, lines: [] });
  return out;
}
const svg = d => `<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`, PLAY = svg('M5 2v16l13-8z'), PAUSE = svg('M4 2h4v16H4zM12 2h4v16h-4z');
const clock = () => (player?.getCurrentTime?.() || 0) - song.shift, running = () => player?.getPlayerState?.() === 1;
const inside = (p, t) => t >= p.from - .3 && t < p.to;
function toggle(p) {
  const t = clock(), here = inside(p, t);
  if (here && running()) return player.pauseVideo();
  active = p; if (here && player?.getPlayerState?.() === 2) player.playVideo(); else go(p.from);
}
function rewind(p, n) { const t = clock(); active = p; go(inside(p, t) ? Math.max(p.from, t - n) : p.from); }
function paint() {
  if (!song || !player?.getCurrentTime) return; const t = clock(), on = running();
  for (const p of parts) {
    const len = p.to - p.from, d = Math.max(0, Math.min(len, t - p.from)), k = d.toFixed(1);
    if (p.k !== k) { p.k = k; p.bar.value = k; p.bar.style.setProperty('--p', d / len * 100 + '%'); p.pos.textContent = time(d) + ' / ' + time(len); }
    const v = on && inside(p, t); if (p.playing !== v) { p.playing = v; p.icon.innerHTML = v ? PAUSE : PLAY; p.head.ariaLabel = p.name + (v ? ' रोको' : ' चलाओ'); }
  }
}
function build(note) {
  const o = options.find(x => x.id === song.lyrics), box = $('parts'); lineEls = []; parts = []; active = null; $('whole').hidden = true;
  $('shift').textContent = song.shift ? `${Math.abs(song.shift).toFixed(1)} सेकंड ${song.shift > 0 ? 'देर से' : 'जल्दी'}` : '';
  if (!o) { box.replaceChildren(el('p', { textContent: note || 'इस गाने के बोल नहीं मिले. गाने का सही नाम लिखकर "बोल ढूँढो" दबाओ.' })); if (!note) $('fix').open = true; return; }
  if (!o.synced) { box.replaceChildren(el('p', { className: 'soft', textContent: 'इन बोल में टाइमिंग नहीं है, इसलिए लाइन अपने आप आगे नहीं बढ़ेगी.' }), el('div', { className: 'plain', textContent: o.text })); return; }
  const total = song.duration || o.duration; parts = split(o.text, total - song.shift);
  box.replaceChildren(...parts.map(p => {
    const len = p.to - p.from;
    p.bar = el('input', { type: 'range', className: 'seek', min: 0, max: len.toFixed(1), step: .1, value: 0, ariaLabel: p.name + ' में आगे-पीछे करो', oninput: e => { active = p; player?.seekTo?.(Math.max(0, Math.min(p.from + +e.target.value, p.to - .1) + song.shift), true); } });
    p.pos = el('span', { className: 'soft pos', textContent: '0:00 / ' + time(len) });
    const i = p.icon = el('i', { innerHTML: PLAY });
    const head = p.head = el('button', { className: 'head', ariaLabel: p.name + ' चलाओ', onclick: () => toggle(p) }, i, el('b', { textContent: p.name }),
      el('span', { className: 'soft', textContent: `${time(p.from + song.shift)}, ${Math.round(p.to - p.from)} सेकंड` }));
    p.el = el('section', { className: 'part' + (p.lines.length ? '' : ' music') }, head, el('div', { className: 'lane' }, p.bar, p.pos), el('div', { className: 'rew' }, ...[2, 5, 10].map(n => el('button', { textContent: `↺ ${n} सेकंड`, ariaLabel: `${p.name}, ${n} सेकंड पीछे`, onclick: () => rewind(p, n) })), ...(p.lines.length ? [el('button', { className: 'sing', textContent: 'रियाज़ करो', ariaLabel: p.name + ' का रियाज़ करो', onclick: () => practise(p) })] : [])));
    if (p.lines.length) p.el.append(el('div', { className: 'lines' }, ...p.lines.map(l => { const b = el('button', { className: 'ln', textContent: l.t, onclick: () => { active = p; go(l.at); } }); lineEls.push({ ...l, b }); return b; })));
    return p.el;
  }));
  $('whole').hidden = !lineEls.length; if (want && lineEls.length) { want = false; whole(); }
}
function go(t) { player?.seekTo?.(Math.max(0, t + song.shift), true); player?.playVideo?.(); }

/* ---- रियाज़ ---- */
const hook = {
  speak: t => new Promise(ok => { if (!window.speechSynthesis) return ok(); const u = new SpeechSynthesisUtterance(t); u.lang = 'hi-IN'; u.onend = u.onerror = ok; speechSynthesis.cancel(); speechSynthesis.speak(u); }),
  hush: () => window.speechSynthesis?.cancel()
};
/* रियाज़ में गाना YouTube player से ही बजता है, जो सामने दिखता रहता है */
hook.song = {
  pause: () => { asked = false; player?.pauseVideo?.(); },
  async cue(at, alive) {
    if (!player?.seekTo) return false; asked = true; player.setPlaybackRate(slow ? .75 : 1); player.seekTo(Math.max(0, at + song.shift - 2.5), true); player.playVideo();
    for (let i = 0; i < 400 && alive(); i++) { await new Promise(r => setTimeout(r, 25)); const t = clock(); if (running() && t >= at && t < at + 3) return true; }
    if (alive()) hook.song.pause(); return false;
  },
  async play(at, end, alive) {
    if (!player?.seekTo) return false; asked = true; player.setPlaybackRate(slow ? .75 : 1); player.seekTo(Math.max(0, at + song.shift - .3), true); player.playVideo(); let ran = false; const till = Date.now() + ((end - at) / (slow ? .75 : 1) + 10) * 1000;
    while (alive() && Date.now() < till) { await new Promise(r => setTimeout(r, 25)); if (!running()) continue; const t = clock(); if (t >= at - 1 && t < end + 1) ran = true; if (ran && t >= end) break; }
    if (alive()) hook.song.pause(); return ran;
  }
};
function practise(p) { show('riyaz'); Training.open($('riyaz'), { lines: p.lines, name: p.name, hook, back: () => { show('song'); p.el.scrollIntoView(); } }); }
/* पूरा गाना, लाइन दर लाइन; जो हिस्सा चल रहा था वहीं से */
function whole() { const all = parts.flatMap(p => p.lines), first = active?.lines[0]; show('riyaz'); Training.open($('riyaz'), { lines: all, name: 'गाने', start: Math.max(0, all.indexOf(first)), hook, back: () => { show('song'); } }); }
$('whole').onclick = whole;
$('songbtn').onclick = () => { want = true; say('कौन सा गाना? नाम लिखो या बोलो, फिर गाना चुनो.'); $('q').focus(); };
$('surbtn').onclick = () => { want = false; say(''); want2 = true; show('riyaz'); want2 = false; Training.open($('riyaz'), { hook: { ...hook, song: null }, back: () => show('start') }); };

let last = null, lastPart = null;
setInterval(() => {
  if (!song || $('song').hidden || $('song').className || !parts.length || !player?.getCurrentTime) return;
  paint(); let t = player.getCurrentTime() - song.shift; const playing = player.getPlayerState?.() === 1;
  if (looping && active && playing && t >= active.to - .05) { if (t < active.to + 2) { go(active.from); return; } active = null; }
  const p = parts.find(x => t >= x.from - .05 && t < x.to) || null;
  if (p && !(looping && active)) active = p;
  if (p !== lastPart) { lastPart?.el.classList.remove('on'); p?.el.classList.add('on'); lastPart = p; }
  const now = lineEls.findLast(l => t >= l.at - .1 && t < l.end) || null;
  if (now?.b === last) return;
  last?.classList.remove('now'); now?.b.classList.add('now'); last = now?.b || null;
  if (last && playing) { const r = last.getBoundingClientRect(), top = innerWidth < 900 ? $('vid').offsetHeight + 20 : 80; if (r.top < top || r.bottom > innerHeight - 90) scrollBy({ top: r.top - top - 60, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }
}, 100);

const setLoop = v => { looping = v; $('loop').setAttribute('aria-pressed', v); };
$('loop').onclick = () => setLoop(!looping);
$('slow').onclick = () => { slow = !slow; $('slow').setAttribute('aria-pressed', slow); player?.setPlaybackRate?.(slow ? .75 : 1); };
const move = v => { song.shift = Math.round(v * 10) / 10; save(); build(); };
$('early').onclick = () => move(song.shift - .5);
$('late').onclick = () => move(song.shift + .5);
$('tap').onclick = () => { if (lineEls.length && player?.getCurrentTime) move(player.getCurrentTime() - lineEls[0].at); };
$('pick').onchange = e => { song.chosen = true; song.lyrics = +e.target.value; song.shift = 0; save(); build(); };
$('lf').onsubmit = e => { e.preventDefault(); const q = $('lq').value.trim(); if (q) { song.query = q; song.lyrics = null; words(q); } };
$('share').onclick = () => { $('link').textContent = 'https://youtu.be/' + song.video; $('send').textContent = 'link भेजो'; $('dlg').showModal(); };
$('close').onclick = () => $('dlg').close();
$('send').onclick = async () => {
  const url = $('link').textContent;
  try { if (navigator.share) await navigator.share({ title: song.title, url }); else { await navigator.clipboard.writeText(url); $('send').textContent = 'link कॉपी हो गया'; } } catch { }
};
library().catch(oops);
