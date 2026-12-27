'use strict';
/* साथ गाओ: गाना बिना रुके चलता है, गाने की धुन और आपकी आवाज़ एक ही ग्राफ़ पर.
   धुन माइक से सुनकर इसी device पर निकाली जाती है. ऑडियो सेव या अपलोड नहीं होता, सिर्फ़ सुर के नंबर रहते हैं. */
const Flow = (() => {
  const { mk, midi, pitch } = Training.kit, STEP = .04, LO = 45, HI = 82, BIN = 5;       // 45..82 = करीब 110 से 930 Hz
  const wait = ms => new Promise(r => setTimeout(r, ms)), slot = t => Math.round(t / STEP);
  const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0;
  let root, hook, lines = [], parts = [], pick = -1, tune = {}, job = 0, busy = false, ctx, stream, ana, buf, spec, rec, url, trail = [], shift = 0, lag = .12, view = null, playhead = 0, talk = true, results = [], shades = {}, shadeAt = 0, key = '';
  const ui = {};

  /* ---- गाने की धुन पहचानना: हर harmonic का जोड़, फिर सबसे सहज रास्ता ---- */
  function candidates(db, rate, n = db.length) {
    const hz = rate / (n * 2), top = Math.min(db.length - 2, Math.floor(5000 / hz)), peaks = [];
    for (let i = Math.ceil(90 / hz); i < top; i++) if (db[i] > db[i - 1] && db[i] >= db[i + 1] && db[i] > -95) {
      const a = db[i - 1], b = db[i], c = db[i + 1], q = a - 2 * b + c, d = q ? .5 * (a - c) / q : 0; peaks.push([(i + d) * hz, b]);
    }
    if (!peaks.length) return [];
    const max = Math.max(...peaks.map(p => p[1])), sal = new Float32Array((HI - LO) * BIN + 1);
    for (const [f, d] of peaks) {
      if (d < max - 45) continue; const a = 10 ** (d / 20 * .7);
      for (let h = 1; h <= 10; h++) { const x = (midi(f / h) - LO) * BIN; if (x < -2) break; for (let j = Math.max(0, Math.ceil(x - 2)); j <= Math.min(sal.length - 1, x + 2); j++) sal[j] += a * .82 ** (h - 1) * Math.cos((j - x) * Math.PI / 5) ** 2; }
    }
    const out = [];
    for (let i = 1; i < sal.length - 1; i++) if (sal[i] > sal[i - 1] && sal[i] >= sal[i + 1]) { const a = sal[i - 1], b = sal[i], c = sal[i + 1], q = a - 2 * b + c; out.push([LO + (i + (q ? .5 * (a - c) / q : 0)) / BIN, b]); }
    return out.sort((a, b) => b[1] - a[1]).slice(0, 6);
  }
  /* जो सुर दो सेकंड तक टिका रहे वह ज़्यादातर बाजा है: उसे घटाओ, बदलती हुई आवाज़ बचती है */
  function lift(raw) {
    const n = raw[0][1].length, lin = raw.map(([, d]) => d.map(x => 10 ** (x / 20))), out = [];
    let bg = null;
    raw.forEach(([t], i) => {
      if (i % 8 === 0) {
        let a = i, b = i; while (a > 0 && t - raw[a - 1][0] < 1) a--; while (b < raw.length - 1 && raw[b + 1][0] - t < 1) b++; const hop = Math.max(1, (b - a) / 18 | 0), pickd = []; for (let j = a; j <= b; j += hop) pickd.push(lin[j]);
        bg = new Float32Array(n); const v = new Float32Array(pickd.length); for (let k = 0; k < n; k++) { for (let j = 0; j < v.length; j++) v[j] = pickd[j][k]; bg[k] = v.slice().sort()[v.length * .35 | 0]; }
      }
      out.push([t, lin[i].map((x, k) => 20 * Math.log10(Math.max(1e-7, x - 1.3 * Math.max(bg[k], .7 * (bg[k - 1] || 0), .7 * (bg[k + 1] || 0)))))]);
    });
    return out;
  }
  function track(frames) {                                  // frames: [t, [[midi, salience]...]]
    const f = frames.filter(x => x[1].length); if (f.length < 8) return [];
    const ref = median(f.map(x => x[1][0][1])) || 1, cost = [], back = [];
    f.forEach(([t, c], i) => {
      cost[i] = []; back[i] = [];
      c.forEach(([m, s], j) => {
        let best = 0, from = -1;
        if (i) { const dt = t - f[i - 1][0]; best = -Infinity; f[i - 1][1].forEach(([pm], k) => { const jump = Math.max(0, Math.abs(m - pm) - .5), v = cost[i - 1][k] - Math.min(1.6, jump * .22) * (dt < .2 ? 1 : .3); if (v > best) { best = v; from = k; } }); }
        cost[i][j] = best + Math.min(2, s / ref); back[i][j] = from;
      });
    });
    let j = cost.at(-1).indexOf(Math.max(...cost.at(-1))); const path = [];
    for (let i = f.length - 1; i >= 0; i--) { path.unshift([f[i][0], f[i][1][j][0], f[i][1][j][1]]); j = back[i][j]; }
    const loud = [...path].map(p => p[2]).sort((a, b) => a - b)[path.length * .8 | 0], ok = path.map(p => p[2] > loud * .38);
    let run = [], runs = [];                                 // बहुत छोटे टुकड़े शोर होते हैं
    path.forEach((p, i) => { if (ok[i] && (!run.length || p[0] - run.at(-1)[0] < .16)) run.push(p); else { if (run.length) runs.push(run); run = ok[i] ? [p] : []; } }); if (run.length) runs.push(run);
    return runs.filter(r => r.at(-1)[0] - r[0][0] > .1).flatMap(r => r.map((p, i) => [p[0], median(r.slice(Math.max(0, i - 2), i + 3).map(x => x[1]))]));
  }
  function learn(line, raw, rate) {
    const n = 2048, frames = lift(raw).filter(([t]) => t >= line.at && t < line.end).map(([t, d]) => [t, candidates(d, rate, n)]);
    for (let s = slot(line.at); s < slot(line.end); s++) delete tune[s];
    const p = track(frames);
    p.forEach(([t, m], i) => { const next = p[i + 1], end = next && next[0] - t < .16 ? next[0] : t + STEP; for (let s = slot(t); s <= slot(end) && s < slot(line.end); s++) { const k = next && end > t ? Math.min(1, Math.max(0, (s * STEP - t) / (end - t))) : 0; tune[s] = +(m + (next && Math.abs(next[1] - m) < 3 ? (next[1] - m) * k : 0)).toFixed(2); } });
    line.known = known(line);
  }
  const at = t => tune[slot(t)] || 0;
  function known(l) { let n = 0, all = 0; for (let s = slot(l.at); s < slot(l.end); s++) { all++; if (tune[s]) n++; } return n * STEP >= .5 && n / all > .15; }
  const store = () => { try { localStorage.setItem(key, JSON.stringify(tune)); } catch { note('इस browser में जगह नहीं है, इसलिए गाने का ग्राफ़ अगली बार फिर बनाना होगा.'); } };

  /* ---- माइक ---- */
  async function mic(clean) {
    stopMic(); ctx = Training.kit.audio();
    if (!navigator.mediaDevices?.getUserMedia) throw Error('nomic');
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: clean, noiseSuppression: false, autoGainControl: false } });
    ana = ctx.createAnalyser(); ana.fftSize = 4096; ana.smoothingTimeConstant = 0; ana.minDecibels = -120; spec = new Float32Array(2048); buf = new Float32Array(2048);
    const src = ctx.createMediaStreamSource(stream); src.connect(ana); ui.voice = ctx.createAnalyser(); ui.voice.fftSize = 2048; src.connect(ui.voice); ui.dot.hidden = false;
  }
  function stopMic() { if (rec) { try { rec.stop(); } catch { } rec = null; } stream?.getTracks().forEach(t => t.stop()); stream = null; if (ui.dot) ui.dot.hidden = true; }
  const level = () => { ui.voice.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p += v * v; return Math.sqrt(p / buf.length); };
  let past = [];
  function hear() { const l = level(), f = pitch(buf, ctx.sampleRate), m = f ? midi(f) : 0; past.push(m); if (past.length > 3) past.shift(); const s = past.filter(Boolean); return [m && s.length > 1 ? median(s) : 0, l]; }

  /* ---- सिखाने वाला ---- */
  let spoke = 0;
  const say = (text, gap = 0) => { if (!talk || performance.now() - spoke < gap) return Promise.resolve(); spoke = performance.now(); return Promise.race([Promise.resolve(hook.speak?.(text)).catch(() => { }), wait(7000)]); };
  const tell = (big, small = '') => { ui.big.textContent = big; ui.small.textContent = small; }, note = t => { ui.note.textContent = t; };

  /* ---- ग्राफ़: मोटी पट्टी = गाना, पतली लाइन = आप ---- */
  function shade() { if (performance.now() - shadeAt < 1000 && shades.ink) return shades; shadeAt = performance.now(); for (const v of ['ink', 'soft', 'line', 'rani', 'tune']) { ui.probe.style.color = `var(--${v})`; shades[v] = getComputedStyle(ui.probe).color; } return shades; }
  function range() {
    const v = []; for (const l of chosen()) for (let s = slot(l.at); s < slot(l.end); s++) if (tune[s]) v.push(tune[s] + shift); if (v.length < 10) return view = { lo: 50 + shift, hi: 74 + shift };
    v.sort((a, b) => a - b); const lo = v[v.length * .02 | 0], hi = v[Math.min(v.length - 1, v.length * .98 | 0)], pad = Math.max(3, (14 - (hi - lo)) / 2); view = { lo: lo - pad, hi: hi + pad };
  }
  function draw() {
    const c = ui.graph; if (!c?.isConnected) return; const W = c.clientWidth, H = c.clientHeight, k = Math.min(devicePixelRatio || 1, 2); if (c.width !== Math.round(W * k)) { c.width = Math.round(W * k); c.height = Math.round(H * k); }
    if (!view) range(); const g = c.getContext('2d'), z = shade(), from = playhead - 2.2, span = Math.max(5, Math.min(9, W / 75)), X = t => (t - from) / span * W, Y = m => H - 14 - (m - view.lo) / (view.hi - view.lo) * (H - 28);
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = g.lineJoin = 'round';
    const thick = Math.max(9, Math.min(22, Y(0) - Y(1))); g.strokeStyle = z.tune; g.lineWidth = thick; g.beginPath(); let up = true, prev = 0;
    for (let s = slot(from) - 2; s <= slot(from + span) + 2; s++) { const m = tune[s]; if (!m) { up = true; continue; } if (up || Math.abs(m - prev) > 4) { g.moveTo(X(s * STEP), Y(m + shift)); g.lineTo(X(s * STEP) + .1, Y(m + shift)); } else g.lineTo(X(s * STEP), Y(m + shift)); prev = m; up = false; } g.stroke();
    g.strokeStyle = z.line; g.lineWidth = 2; g.beginPath(); g.moveTo(X(playhead), 0); g.lineTo(X(playhead), H); g.stroke();
    let a = null; g.lineWidth = 4;
    for (let i = Math.max(0, trail.length - 400); i < trail.length; i++) { const b = trail[i]; if (!b[1] || b[0] < from - .2) { a = null; continue; } if (a && b[0] - a[0] < .2 && b[0] >= a[0] && Math.abs(b[1] - a[1]) < 5) { g.strokeStyle = b[2] ? z.rani : z.soft; g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.stroke(); } a = b; }
    const e = trail.at(-1); if (e?.[1] && busy) { const y = Math.max(8, Math.min(H - 8, Y(e[1]))); g.fillStyle = e[2] ? z.rani : z.soft; g.beginPath(); g.arc(X(e[0]), y, 8, 0, 7); g.fill(); }
  }
  const chosen = () => pick < 0 ? lines : lines.filter(l => l.part === pick), lineAt = t => lines.findLast(l => l.at <= t + .15);
  function words(t) { const i = lines.findLastIndex(l => l.at <= t + .15), cur = i >= 0 && t < lines[i].end + .2 ? lines[i] : null; ui.now.textContent = cur ? cur.t : lines[i + 1] ? '…' : ''; ui.next.textContent = lines[i + 1]?.t || ''; return [cur, lines[i + 1]]; }

  /* ---- 1. गाना सुनो, ग्राफ़ बनाओ ---- */
  async function listen() {
    const me = begin('सुनना रोको'); shift = 0; trail = []; const set = chosen(); view = null; list([]);
    try { await mic(false); } catch (e) { return fail(e, me); } if (me !== job) return;
    tell('आप चुप रहो, मैं गाना सुन रहा हूँ', 'गाना speaker पर बजने दो, earphone मत लगाओ.'); note('');
    if (!await start(set[0].at - 1.2, me)) return; await wait(50);
    let i = 0, frames = [], levels = [], warned = false, last = -1, still = 0;
    while (i < set.length) {
      await wait(22); if (me !== job) return; const t = hook.song.now();
      if (Math.abs(t - last) < 1e-4) { if (++still > 400) { finish(); return tell('गाना रुक गया', 'फिर से "गाना सुनो" दबाओ.'); } continue; } still = 0; last = t; playhead = t;
      ana.getFloatFrequencyData(spec); levels.push(level()); const c = levels.at(-1) > .0015 ? candidates(spec, ctx.sampleRate) : [];
      while (set[i] && t >= set[i].end) { if (frames.length > 8) learn(set[i], frames, ctx.sampleRate); frames = frames.filter(f => f[0] > t - 1.2); i++; if (i % 4 === 0) store(); }
      if (levels.at(-1) > .0015) { frames.push([t - .05, spec.slice(0, Math.ceil(5200 / (ctx.sampleRate / 4096)))]); while (frames.length && frames[0][0] < (set[i] ? Math.min(set[i].at, t) : t) - 1.2) frames.shift(); }
      if (set[i] && t >= set[i].at && c.length) tune[slot(t - .05)] = c[0][0];
      if (levels.length === 200 && median(levels) < .003 && !warned) { warned = true; tell('गाने की आवाज़ माइक तक नहीं आ रही', 'earphone हटाओ और आवाज़ बढ़ाओ.'); }
      else if (!warned) ui.small.textContent = `लाइन ${Math.min(i + 1, set.length)} / ${set.length} सुन रहा हूँ. गाना speaker पर बजने दो.`;
      words(t); if (levels.length % 40 === 1) range(); draw();
    }
    store(); finish(); range(); playhead = set.find(l => l.known)?.at ?? set[0].at; draw(); const n = set.filter(l => l.known).length;
    if (!n) return tell('धुन समझ नहीं आई', 'शांत जगह में, speaker की आवाज़ बढ़ाकर फिर से सुनाओ.');
    tell('गाने का ग्राफ़ तैयार है', 'अब earphone लगाओ और "साथ गाओ" दबाओ.'); note(`${set.length} में से ${n} लाइनों की धुन पकड़ी गई. यह सुनकर लगाया अंदाज़ा है, कहीं-कहीं ग़लत हो सकता है.`); refresh(); say('ग्राफ़ तैयार है. अब ईयरफ़ोन लगाइए और साथ गाओ दबाइए');
  }

  /* ---- 2. सप्तक मिलाओ ---- */
  function firstNote(set) {
    for (const l of set) { if (!l.known) continue; let r = []; for (let s = slot(l.at); s < slot(l.end); s++) { const m = tune[s]; if (m && (!r.length || Math.abs(m - median(r)) < .8)) { r.push(m); if (r.length >= 6) return median(r); } else r = m ? [m] : []; } }
    return 0;
  }
  async function octave(set, me) {
    const m = firstNote(set); if (!m) return true; let held = 0, got = [], last = performance.now(), quiet = last, skip = false; ui.skip.hidden = false; ui.skip.onclick = () => { skip = true; };
    tell('पहले सुर मिलाओ', 'यह गाने का पहला सुर है, सुनो…'); await say('पहले सुर मिलाते हैं. यह सुर सुनिए, फिर आ गाइए'); if (me !== job) return false; Training.kit.tone(m, 1.4); await wait(1600); past = [];
    tell('अब "आ" गाओ', 'भारी आवाज़ में नीचे वाले सप्तक में भी गा सकते हो.');
    while (held < .8 && !skip) {
      await wait(25); if (me !== job) return false; const [p] = hear(), n = performance.now(), dt = Math.min(.1, (n - last) / 1000); last = n; if (!p) { if (n - quiet > 6000) { ui.small.textContent = 'फिर से सुनो…'; Training.kit.tone(m, 1.2); await wait(1400); quiet = last = performance.now(); past = []; ui.small.textContent = 'अब "आ" गाओ'; } continue; }
      quiet = n; const d = ((p - m) % 12 + 18) % 12 - 6; if (Math.abs(d) <= .5) { held += dt; got.push(p); ui.small.textContent = 'सही, रोके रखो'; } else { held = Math.max(0, held - dt); const up = d < 0; ui.small.textContent = (Math.abs(d) < 1.5 ? 'थोड़ा ' : '') + (up ? 'ऊपर जाओ ↑' : 'नीचे आओ ↓'); say(up ? 'थोड़ा ऊपर' : 'थोड़ा नीचे', 3500); }
      ui.meter.style.width = Math.min(100, held / .8 * 100) + '%';
    }
    ui.skip.hidden = true; ui.meter.style.width = 0; if (skip) { shift = null; return true; }
    shift = 12 * Math.round((median(got) - m) / 12); const o = shift / 12, where = !o ? 'गाने वाला ही सप्तक' : `गाने से ${Math.abs(o) === 1 ? 'एक' : 'दो'} सप्तक ${o < 0 ? 'नीचे' : 'ऊपर'}`;
    tell('सुर मिल गया', `आपका सप्तक: ${where}. ग्राफ़ इसी पर सेट है.`); await say('सुर मिल गया. अब गाना शुरू'); return me === job;
  }

  /* ---- असली स्कोर: गाने की हर voiced जगह पर आपका सुर कितना पास था ---- */
  function marks(l, k, sh) {
    const near = {}; for (const [t, p] of l.sung) if (p) near[slot(t - k)] = p; let n = 0, hit = 0, low = 0, high = 0, miss = 0;
    for (let s = slot(l.at); s < slot(l.end); s++) { const m = tune[s]; if (!m) continue; n++; const p = near[s] || near[s - 1] || near[s + 1]; if (!p) { miss++; continue; } const d = p - m - sh; if (Math.abs(d) <= .5) hit++; else { if (Math.abs(d) <= 1) hit += .5; d < 0 ? low++ : high++; } }
    return { n, hit, low, high, miss, pc: n ? Math.round(hit / n * 100) : null };
  }
  function calibrate(done) {                                 // आवाज़ और माइक की देरी हर phone में अलग होती है
    const set = done.filter(l => l.known); if (!set.length) return; if (shift === null) { const d = []; for (const l of set) for (const [t, p] of l.sung) { const m = at(t - lag); if (p && m) d.push(p - m); } if (d.length > 25) shift = 12 * Math.round(median(d) / 12); }
    let best = -1; for (let k = -.04; k <= .37; k += .04) { const h = set.reduce((a, l) => a + marks(l, k, shift || 0).hit, 0); if (h > best + 2) { best = h; lag = k; } }
  }
  const verdict = r => r.pc >= 85 ? 'बहुत बढ़िया' : r.miss > r.n * .5 ? 'आवाज़ खोलकर गाओ' : r.pc >= 65 ? 'अच्छा' : r.low > r.high * 1.5 ? 'सुर नीचे रहा, थोड़ा ऊपर गाओ' : r.high > r.low * 1.5 ? 'सुर ऊपर रहा, थोड़ा नीचे गाओ' : 'पट्टी को देखकर धीरे से मिलाओ';

  /* ---- 3. साथ गाओ, बिना रुके ---- */
  async function sing(first) {
    const base = chosen(), set = first ? base.slice(base.indexOf(first)) : base; if (!set.some(l => l.known)) return listen();
    const me = begin('रोको'); trail = []; results = []; list([]); note(''); lag = .12; for (const l of set) l.sung = [];
    try { await mic(true); } catch (e) { return fail(e, me); } if (me !== job) return; const room = []; for (let i = 0; i < 14; i++) { await wait(30); if (me !== job) return; room.push(level()); }
    if (!first || shift === null) { shift = 0; range(); playhead = set.find(l => l.known).at; draw(); if (!await octave(set, me)) return; } if (shift !== null) range(); if (me !== job) return;
    if (window.MediaRecorder) { const chunks = [], r = rec = new MediaRecorder(stream); r.ondataavailable = e => chunks.push(e.data); r.onstop = () => { if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(new Blob(chunks, { type: r.mimeType })); ui.replay.hidden = false; }; r.start(); }
    tell('तैयार…', 'पट्टी गाने की धुन है, आपकी लाइन उसी पर चलनी चाहिए.'); if (!await start(set[0].at - 3, me)) return;
    let i = 0, lead = [], leak = null, last = -1, still = 0, feel = 0, sh = shift || 0;
    while (i < set.length) {
      await wait(22); if (me !== job) return; const t = hook.song.now(); if (Math.abs(t - last) < 1e-4) { if (++still > 400) break; continue; } still = 0;
      if (t < last - 1) { while (i > 0 && set[i - 1].end > t) i--; for (const l of set.slice(i)) { l.sung = l.sung.filter(x => x[0] < t); results = results.filter(r => r.l !== l); } trail = trail.filter(x => x[0] < t); list(results); } last = t; playhead = t;
      const [p, v] = hear(); if (leak === null) { if (t < set[0].at - .3) lead.push(v); else { leak = lead.length > 20 && median(lead) > Math.max(.008, median(room) * 3); if (leak) note('माइक में गाने की आवाज़ भी आ रही है, इसलिए सही स्कोर नहीं दे सकता. Earphone लगाकर फिर से गाओ.'); } }
      const cur = set[i], m = at(t - lag) || at(t - lag - STEP) || at(t - lag + STEP), d = p && m ? p - m - sh : null, ok = d !== null && Math.abs(d) <= .5; trail.push([t - lag, p, ok]);
      if (t >= cur.at - .1) for (const l of [cur, set[i + 1]]) if (l && t >= l.at - .1 && t <= l.end + .4) l.sung.push([t, p]);
      if (d !== null) feel = feel * .85 + Math.max(-3, Math.min(3, d)) * .15; const [now, next] = words(t);
      if (now && !leak) { ui.big.textContent = !m || (!p && t - now.at < .6) ? 'गाओ' : !p ? 'आवाज़ नहीं आ रही' : Math.abs(feel) <= .6 ? 'सही सुर' : feel < 0 ? 'ऊपर ↑' : 'नीचे ↓'; } else if (now) ui.big.textContent = 'गाओ';
      else if (next && next.at - t > 3) { ui.big.textContent = 'म्यूज़िक'; ui.small.textContent = `${Math.ceil(next.at - t)} सेकंड बाद गाना है`; }
      if (t >= cur.end + .38) {
        i++; if (!leak) { calibrate(set.slice(0, i)); if (shift !== null && shift !== sh) { sh = shift; range(); } }
        if (cur.known && !leak && shift !== null) { const r = { l: cur, ...marks(cur, lag, sh) }; results.push(r); list(results); ui.small.textContent = `पिछली लाइन ${r.pc}%: ${verdict(r)}`; if ((set[i]?.at ?? 1e9) - t > 1.5) say(verdict(r), 5000); }
      }
      draw();
    }
    finish(); if (leak) { list([]); return tell('स्कोर नहीं दिया', 'Speaker का गाना माइक में आ रहा था. Earphone लगाकर गाओ.'); }
    calibrate(set); results = set.slice(0, i).filter(l => l.known).map(l => ({ l, ...marks(l, lag, shift || 0) })); list(results); const n = results.reduce((a, r) => a + r.n, 0); if (!n || results.every(r => r.miss === r.n)) return tell('आपकी आवाज़ नहीं आई', 'माइक के पास आकर फिर गाओ.');
    const all = results.reduce((a, r) => ({ n: a.n + r.n, hit: a.hit + r.hit, low: a.low + r.low, high: a.high + r.high, miss: a.miss + r.miss }), { n: 0, hit: 0, low: 0, high: 0, miss: 0 }); all.pc = Math.round(all.hit / all.n * 100);
    const weak = results.reduce((a, r) => r.pc < a.pc ? r : a); tell(`${all.pc}% सुर सही`, verdict(all) + (weak.pc < 80 ? '. सबसे कमज़ोर लाइन पर दबाओ, वहीं से गाना चलेगा.' : '.')); say(`${all.pc} प्रतिशत सुर सही रहा. ${verdict(all)}`);
  }
  function list(rs) { ui.list.replaceChildren(...rs.map(r => mk('button', { type: 'button', className: 'res', onclick: () => sing(r.l), ariaLabel: `${r.l.t}, ${r.pc} प्रतिशत, यहाँ से फिर गाओ` }, mk('b', { textContent: r.pc + '%' }), mk('span', { textContent: r.l.t }), mk('i', { className: r.pc >= 85 ? 'hi' : r.pc >= 65 ? 'mid' : 'lo', style: `width:${r.pc}%` })))); }

  /* ---- चालू और बंद ---- */
  function begin(label) { stopAll(); busy = true; ui.stop.hidden = false; ui.back5.hidden = label !== 'रोको'; ui.stop.textContent = label; ui.replay.hidden = true; ui.a.hidden = ui.b.hidden = true; ui.part.disabled = true; hook.hush?.(); hook.view?.(); return job; }
  function finish() { busy = false; hook.song.pause(); stopMic(); ui.stop.hidden = ui.back5.hidden = ui.skip.hidden = true; ui.meter.style.width = 0; ui.part.disabled = false; refresh(); }
  function stopAll() { job++; if (!ui.stop) return; finish(); ui.player?.pause(); }
  async function start(t, me) { const ok = await hook.song.start(Math.max(0, t), () => me === job); if (me !== job) return false; if (!ok) { finish(); tell('गाना शुरू नहीं हुआ', 'ऊपर वीडियो पर एक बार प्ले दबाओ, फिर यहाँ दोबारा दबाओ.'); } return ok; }
  function fail(e, me) { if (me !== job) return; finish(); tell('माइक नहीं चला', e?.name === 'NotFoundError' ? 'इस device में माइक नहीं मिला.' : 'Browser में इस पेज को माइक की इजाज़त दो और फिर कोशिश करो.'); }
  function refresh() { const has = chosen().some(l => l.known); ui.a.hidden = ui.b.hidden = busy; ui.b.hidden = busy || !has; ui.a.className = has ? '' : 'main go'; ui.a.textContent = has ? 'गाना फिर से सुनाओ' : 'गाना सुनाओ, ग्राफ़ बनेगा'; }
  function intro() { shift = 0; range(); const set = chosen(), has = set.some(l => l.known); playhead = (set.find(l => l.known) || set[0]).at; words(set[0].at); trail = []; results = []; list([]); note(''); draw(); tell(has ? 'ग्राफ़ तैयार है' : 'पहले गाने का ग्राफ़ बनाते हैं', has ? 'Earphone लगाओ और "साथ गाओ" दबाओ.' : 'गाना speaker पर एक बार बजेगा, मैं सुनकर उसकी धुन बनाऊँगा. यह हर गाने में एक ही बार करना है.'); refresh(); }

  function open(el, opt) {
    close(); root = el; hook = opt.hook; const sh = hook.song.shift(); key = 'riyaz.tune.' + hook.song.id(); try { tune = JSON.parse(localStorage.getItem(key)) || {}; } catch { tune = {}; }
    parts = opt.parts; pick = opt.pick ?? -1; lines = parts.flatMap((p, i) => p.lines.map(l => ({ t: l.t, at: l.at + sh, end: Math.min(l.end, l.at + 15) + sh, part: i, sung: [] }))); lines.forEach(l => l.known = known(l)); shift = 0;
    const btn = (t, f, c = '') => mk('button', { type: 'button', textContent: t, onclick: f, className: c });
    ui.now = mk('p', { className: 'words' }); ui.next = mk('p', { className: 'soft nextline' }); ui.graph = mk('canvas', { className: 'graph flow' }); ui.graph.setAttribute('role', 'img'); ui.graph.setAttribute('aria-label', 'मोटी पट्टी गाने की धुन है, पतली लाइन आपकी आवाज़'); ui.probe = mk('span'); ui.probe.style.position = 'absolute';
    ui.big = mk('div', { className: 'big' }); ui.big.setAttribute('role', 'status'); ui.small = mk('div', { className: 'hint' }); ui.note = mk('p', { className: 'soft' }); ui.dot = mk('span', { className: 'rec', textContent: 'माइक चालू है', hidden: true }); ui.meter = mk('i'); ui.list = mk('div', { className: 'results' });
    ui.a = btn('', listen); ui.b = btn('साथ गाओ', () => sing(), 'main go'); ui.stop = btn('रोको', () => { stopAll(); if (shift === null) shift = 0; tell('रुक गया', 'जब तैयार हो, फिर शुरू करो.'); draw(); }, 'main go'); ui.back5 = btn('↺ 5 सेकंड', () => hook.song.seek(hook.song.now() - 5)); ui.skip = btn('सुर मिलाना छोड़ो'); ui.player = new Audio(); ui.replay = btn('अपनी आवाज़ सुनो', () => { if (!ui.player.paused) return ui.player.pause(); ui.player.src = url; ui.player.play().catch(() => note('रिकॉर्डिंग नहीं चल पाई.')); }); ui.replay.hidden = true;
    const voice = btn('बोलकर सिखाओ', () => { talk = !talk; voice.setAttribute('aria-pressed', talk); if (!talk) hook.hush?.(); }); voice.setAttribute('aria-pressed', talk);
    ui.part = mk('select', { id: 'flowpart', ariaLabel: 'कौन सा हिस्सा गाना है', onchange: e => { pick = +e.target.value; intro(); } }, mk('option', { value: -1, textContent: 'पूरा गाना' }), ...parts.map((p, i) => mk('option', { value: i, textContent: p.name }))); ui.part.value = pick;
    root.replaceChildren(mk('div', { className: 'row' }, btn('वापस', () => { close(); opt.back(); }), ui.part, voice), ui.now, ui.next, ui.graph, ui.probe, mk('div', { className: 'key' }, mk('span', { className: 'k1', textContent: 'गाने की धुन' }), mk('span', { className: 'k2', textContent: 'आप, सही सुर' }), mk('span', { className: 'k3', textContent: 'आप, सुर हटा' })), ui.big, ui.small, mk('div', { className: 'meter thin' }, ui.meter), mk('div', { className: 'row' }, ui.b, ui.a, ui.stop, ui.back5, ui.skip, ui.replay, ui.dot), ui.note, ui.list,
      mk('p', { className: 'soft', textContent: 'स्कोर सिर्फ़ सुर और समय का है: गाने की धुन से आधे सुर के अंदर रहे तो सही. आवाज़ और गाना कहीं सेव या अपलोड नहीं होते.' })); ui.stop.hidden = ui.back5.hidden = ui.skip.hidden = true; intro();
  }
  function close() { stopAll(); hook?.hush?.(); if (url) { URL.revokeObjectURL(url); url = null; } root?.replaceChildren(); root = null; view = null; }
  addEventListener('resize', () => root && draw()); document.addEventListener('visibilitychange', () => { if (document.hidden && busy) { stopAll(); tell('रुक गया', 'जब तैयार हो, फिर शुरू करो.'); } });
  return { open, close, test: () => ({ tune, shift, lag, results, lines, busy }) };
})();
