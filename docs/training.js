'use strict';
/* रियाज़: सुर मिलाना और गाने की लाइन दोहराना. आवाज़ फ़ोन से बाहर नहीं जाती. */
const Training = (() => {
  const mk = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], SUR = ['सा', 'रे♭', 'रे', 'ग♭', 'ग', 'म', 'म♯', 'प', 'ध♭', 'ध', 'नि♭', 'नि'];
  const midi = f => 69 + 12 * Math.log2(f / 440), freq = m => 440 * 2 ** ((m - 69) / 12);
  const west = m => NOTE[(Math.round(m) % 12 + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);
  const sur = (m, sa) => { const d = Math.round(m) - sa, o = Math.floor(d / 12); return SUR[(d % 12 + 12) % 12] + (o > 0 ? '̇'.repeat(o) : o < 0 ? '̣'.repeat(-o) : ''); };
  const SETS = {
    up: ['सरगम ऊपर', [0, 2, 4, 5, 7, 9, 11, 12]], down: ['सरगम नीचे', [12, 11, 9, 7, 5, 4, 2, 0]],
    three: ['सा रे ग, रे ग म', [0, 2, 4, 2, 4, 5, 4, 5, 7, 5, 7, 9, 7, 9, 11, 9, 11, 12]], sa: ['सिर्फ़ सा, प, सां', [0, 7, 12, 7, 0]]
  };
  const EASE = { 60: 'आसान', 35: 'ठीक-ठाक', 20: 'पक्का' };
  const HOLD = 1;
  let root, hook = {}, ctx, stream, node, buf, rec, chunks, run = 0, take = null, playing = null, talk = true, drawing = 0;
  let sa = 49, set = 'up', ease = 60, list = [], pos = 0, trail = [], marks = [], view = { lo: 45, hi: 65, from: 0, to: 8 }, ref = null, best = {};
  const ui = {}, wait = ms => new Promise(r => setTimeout(r, ms)), now = () => ctx.currentTime;
  try { sa = +localStorage.getItem('riyaz.sa') || 49; } catch { }

  /* ---- आवाज़ निकालना ---- */
  function audio() { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== 'running') ctx.resume().catch(() => { }); }
  function tone(m, len, at = now(), loud = .22) {          // हारमोनियम जैसा सुर, यहीं बनता है
    const g = ctx.createGain(); g.connect(ctx.destination);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(loud, at + .05); g.gain.setValueAtTime(loud, at + len - .08); g.gain.linearRampToValueAtTime(0, at + len);
    [[1, .5], [2, .28], [3, .16], [4, .08]].forEach(([k, v]) => { const o = ctx.createOscillator(), a = ctx.createGain(); a.gain.value = v; o.frequency.value = freq(m) * k; o.connect(a).connect(g); o.start(at); o.stop(at + len + .02); });
  }
  const speak = t => talk && hook.speak ? Promise.race([Promise.resolve(hook.speak(t)).catch(() => { }), wait(6000)]) : Promise.resolve();

  /* ---- सुर पहचानना (YIN) ---- */
  function pitch(x, rate) {
    let p = 0; for (const v of x) p += v * v; if (Math.sqrt(p / x.length) < .008) return 0;
    const step = 2, n = x.length / step | 0, r = rate / step, lo = Math.floor(r / 1000), hi = Math.min(Math.ceil(r / 70), n >> 1), w = n - hi, d = new Float32Array(hi + 1), y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = (x[2 * i] + x[2 * i + 1]) / 2;
    let sum = 0, t = 0; d[0] = 1;
    for (let k = 1; k <= hi; k++) { let s = 0; for (let i = 0; i < w; i++) { const q = y[i] - y[i + k]; s += q * q; } sum += s; d[k] = sum ? s * k / sum : 1; }
    for (let k = Math.max(2, lo); k < hi; k++) if (d[k] < .15) { while (k + 1 < hi && d[k + 1] < d[k]) k++; t = k; break; }
    if (!t) return 0;
    const a = d[t - 1], b = d[t], c = d[t + 1], q = a + c - 2 * b; return r / (t + (q ? (a - c) / (2 * q) : 0));
  }
  async function mic() {
    if (stream?.active) return;
    if (!navigator.mediaDevices?.getUserMedia) throw Error('nomic');
    hook.before?.();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    node = ctx.createAnalyser(); node.fftSize = 2048; buf = new Float32Array(2048); ctx.createMediaStreamSource(stream).connect(node);
  }
  let past = [];
  function hear() {                                        // midi या 0; बीच वाला मान लो ताकि झटके न आएँ
    node.getFloatTimeDomainData(buf); const f = pitch(buf, ctx.sampleRate), m = f ? midi(f) : 0;
    past.push(m); if (past.length > 3) past.shift(); const s = past.filter(Boolean).sort((a, b) => a - b);
    return m && s.length > 1 ? s[s.length >> 1] : 0;
  }
  const frame = () => new Promise(r => setTimeout(r, 25));
  function startRec() { take = null; chunks = []; if (!window.MediaRecorder) return rec = null; rec = new MediaRecorder(stream); rec.ondataavailable = e => chunks.push(e.data); rec.start(); }
  function stopRec() {
    const r = rec; rec = null; if (!r || r.state === 'inactive') return Promise.resolve();
    return new Promise(done => { r.onstop = async () => { try { take = await ctx.decodeAudioData(await new Blob(chunks, { type: r.mimeType }).arrayBuffer()); } catch { take = null; } done(); }; r.stop(); });
  }
  function hush() { try { playing?.stop(); } catch { } playing = null; }
  function release() { run++; hush(); hook.song?.pause(); if (rec) { try { rec.stop(); } catch { } rec = null; } stream?.getTracks().forEach(t => t.stop()); stream = null; past = []; }

  /* ---- ग्राफ़ ---- */
  function draw() {
    const c = ui.graph; if (!c?.isConnected) return; const W = c.clientWidth, H = c.clientHeight, k = Math.min(devicePixelRatio || 1, 2);
    if (c.width !== W * k) { c.width = W * k; c.height = H * k; }
    const g = c.getContext('2d'), css = v => { ui.probe.style.color = `var(--${v})`; return getComputedStyle(ui.probe).color; }; const [ink, soft, line, rani, nowc] = ['ink', 'soft', 'line', 'rani', 'now'].map(css);
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H); const L = 64, X = t => L + (t - view.from) / (view.to - view.from) * (W - L - 6), Y = m => H - 12 - (m - view.lo) / (view.hi - view.lo) * (H - 24);
    g.font = '13px Mukta, "Noto Sans Devanagari", sans-serif'; g.textBaseline = 'middle';
    const sharp = view.hi - view.lo > 16;
    for (let m = Math.ceil(view.lo); m <= view.hi; m++) { const d = ((m - sa) % 12 + 12) % 12; if (sharp && ![0, 2, 4, 5, 7, 9, 11].includes(d)) continue; g.strokeStyle = line; g.lineWidth = d === 0 ? 2 : 1; g.beginPath(); g.moveTo(L, Y(m)); g.lineTo(W, Y(m)); g.stroke(); if (Y(m) > 6 && ((H - 24) / (view.hi - view.lo) > 13 || [0, 4, 7].includes(d))) { g.fillStyle = soft; g.fillText(sur(m, sa) + ' ' + west(m), 2, Y(m)); } }
    for (const b of marks) { const h = b.half ? Math.max(8, Y(b.m - b.half) - Y(b.m + b.half)) : H; g.fillStyle = b.done ? rani : nowc; g.globalAlpha = b.done ? .35 : 1; g.beginPath(); g.roundRect ? g.roundRect(X(b.t), b.half ? Y(b.m) - h / 2 : 0, X(b.t + b.len) - X(b.t) - 3, h, 5) : g.rect(X(b.t), b.half ? Y(b.m) - h / 2 : 0, X(b.t + b.len) - X(b.t) - 3, h); g.fill(); g.globalAlpha = 1; if (b.on) { g.strokeStyle = rani; g.lineWidth = 2; g.stroke(); } }
    const path = (pts, col, w) => { g.strokeStyle = col; g.lineWidth = w; g.lineJoin = 'round'; g.beginPath(); let up = true, lt = 0; for (const [t, m] of pts) { if (!m || t < view.from) { up = true; continue; } if (up || t - lt > .2) g.moveTo(X(t), Y(m)); else g.lineTo(X(t), Y(m)); up = false; lt = t; } g.stroke(); };
    if (ref) path(ref, soft, 7); path(trail, ink, 3);
    const e = trail.at(-1); if (e?.[1]) { g.fillStyle = rani; g.beginPath(); g.arc(X(e[0]), Y(e[1]), 6, 0, 7); g.fill(); }
  }
  const tell = (big, small = '') => { ui.big.textContent = big; ui.small.textContent = small; };
  const live = on => { ui.dot.hidden = !on; };
  function fail(e) {
    live(false); ui.go.textContent = ui.goText;
    tell('माइक नहीं चला', e?.name === 'NotFoundError' ? 'इस device में माइक नहीं मिला.' : hook.denied || 'Browser में इस पेज को माइक की इजाज़त दो और फिर कोशिश करो.');
  }

  /* ---- 1. सुर का रियाज़ ---- */
  function chips() { ui.chips.replaceChildren(...list.map((s, i) => mk('span', { className: 'sur' + (i < pos ? ' ok' : i === pos && run % 2 ? ' at' : ''), textContent: sur(sa + s, sa) }))); }
  function layout() { list = SETS[set][1]; pos = 0; trail = []; ref = null; view = { lo: sa + Math.min(...list) - 3, hi: sa + Math.max(...list) + 3, from: 0, to: list.length }; marks = list.map((s, i) => ({ t: i, len: 1, m: sa + s, half: ease / 100 })); ui.sa.textContent = `आपका सा: ${west(sa)}`; chips(); draw(); }
  async function scale() {
    audio(); const me = ++run; if (!(me % 2)) return scale();       // विषम = चल रहा है
    hush(); ui.after.hidden = true; try { await mic(); } catch (e) { run++; return fail(e); } if (me !== run) return;
    ui.go.textContent = 'रोको'; layout(); tell('पहले सुर सुनो, फिर वही गाओ'); await speak('पहले सुर सुनिए, फिर उसे दोहराइए'); if (me !== run) return;
    startRec(); let good = 0, all = 0;
    for (pos = 0; pos < list.length; pos++) {
      const m = sa + list[pos], name = sur(m, sa); marks.forEach((b, i) => b.on = i === pos); chips(); draw(); live(false);
      tell(name, 'सुनो…'); tone(m, .9); await wait(1100); if (me !== run) return;
      let held = 0, last = now(), quiet = now(); past = []; live(true); tell(name, 'अब आप गाओ');
      while (held < HOLD) {
        await frame(); if (me !== run) return; const t = now(), dt = Math.min(t - last, .1), p = hear(); last = t;
        if (p) {
          const d = p - m, oct = Math.round(d / 12), off = d * 100, ok = Math.abs(off) <= ease; quiet = t; all += dt; if (ok) { held += dt; good += dt; } else held = Math.max(0, held - dt * .5);
          ui.small.textContent = ok ? `सही, रोके रखो (${west(p)})` : oct && Math.abs(d - oct * 12) * 100 <= ease ? `सुर सही है, एक सप्तक ${oct > 0 ? 'नीचे' : 'ऊपर'} गाओ` : `आप ${sur(p, sa)} (${west(p)}) पर हो, ${off > 0 ? 'नीचे आओ' : 'ऊपर जाओ'}`;
        } else if (t - quiet > 6) { live(false); ui.small.textContent = 'फिर से सुनो…'; tone(m, .9); await wait(1100); if (me !== run) return; quiet = last = now(); live(true); ui.small.textContent = 'अब आप गाओ'; }
        ui.meter.style.width = Math.min(100, held / HOLD * 100) + '%'; trail.push([pos + Math.min(held / HOLD, .98), p && p > view.lo && p < view.hi ? p : 0]); draw();
      }
      marks[pos].done = true; marks[pos].on = false; ui.meter.style.width = 0; tone(m + 12, .15, now(), .1); await wait(200); if (me !== run) return;
    }
    live(false); await stopRec(); if (me !== run) return; run++; chips(); draw(); stream.getTracks().forEach(t => t.stop()); stream = null;
    const pc = Math.round(good / all * 100); ui.go.textContent = 'फिर से करो'; tell(pc >= 90 ? `परफेक्ट! ${pc}%` : `पूरा हुआ, ${pc}% सही`, 'इतनी देर आपकी आवाज़ सही सुर पर रही.'); ui.after.hidden = !take; speak(pc >= 90 ? 'परफेक्ट! बहुत बढ़िया' : 'पूरा हुआ, एक बार और कीजिए');
  }
  async function findSa() {
    audio(); if (run % 2) run++; const me = ++run; ui.after.hidden = true; try { await mic(); } catch (e) { run++; return fail(e); } if (me !== run) return;
    ui.go.textContent = 'रोको'; tell('आराम से "सा" गाओ', 'जो सुर सबसे आसान लगे, 2 सेकंड रोको'); live(true); past = []; let got = [], from = now();
    while (got.length < 60 && now() - from < 12) { await frame(); if (me !== run) return; const p = hear(); if (p) got.push(p); ui.meter.style.width = got.length / .6 + '%'; }
    run++; live(false); ui.meter.style.width = 0; ui.go.textContent = ui.goText;
    if (got.length < 60) return tell('आवाज़ ठीक से नहीं आई', 'माइक के पास आकर फिर कोशिश करो.');
    got.sort((a, b) => a - b); setSa(Math.round(got[30])); tone(sa, 1); tell(`आपका सा ${west(sa)} है`, 'अब शुरू करो');
  }
  function setSa(v) { sa = Math.max(38, Math.min(64, v)); try { localStorage.setItem('riyaz.sa', sa); } catch { } layout(); }

  /* ---- 2. गाने की लाइन ---- */
  let lines = [], at = 0, mode = 'first';
  const MODES = { first: 'पहले सुनो, फिर गाओ', with: 'गाने के साथ गाओ (earphone लगाओ)', solo: 'सिर्फ़ मैं गाऊँ' };
  const key = () => lines[at].t + lines[at].at, dur = () => Math.max(1.2, Math.min(15, lines[at].end - lines[at].at));
  function lineView() {
    const l = lines[at]; ui.words.textContent = l.t; ui.count.textContent = `लाइन ${at + 1} / ${lines.length}, करीब ${dur().toFixed(1)} सेकंड`; ui.prev.disabled = !at; ui.next.disabled = at === lines.length - 1;
    ref = best[key()] || null; trail = []; const b = ref?.map(x => x[1]).filter(Boolean) || [sa, sa + 12]; view = { lo: Math.min(...b) - 3, hi: Math.max(...b) + 3, from: -.3, to: dur() + 1 }; marks = [{ t: 0, len: dur(), m: 0 }];
    ui.after.hidden = true; ui.notes.textContent = ''; tell('लाइन दोहराओ', ref ? 'मोटी लाइन आपका नमूना है, उसी पर गाओ.' : 'रंगीन हिस्से के शुरू में गाना शुरू करो.'); draw();
  }
  function score(tr, len) {
    const v = tr.filter(x => x[1]); if (v.length < 8) return null;
    if (ref) {
      const rv = ref.filter(x => x[1]), med = a => a.map(x => x[1]).sort((p, q) => p - q)[a.length >> 1], sh = Math.round((med(v) - med(rv)) / 12) * 12;
      const hit = rv.filter(([t, m]) => v.some(([u, p]) => Math.abs(u - t) < .15 && Math.abs(p - sh - m) * 100 <= Math.max(ease, 50))).length / rv.length;
      const extra = v.filter(([u]) => !rv.some(([t]) => Math.abs(u - t) < .2)).length / v.length, pc = Math.round(100 * hit * (1 - extra));
      return { pc, why: pc >= 90 ? 'सुर और समय दोनों नमूने से मिले.' : extra > .15 ? 'समय अलग रहा: नमूने जितनी देर ही खींचो.' : 'जहाँ आपकी लाइन मोटी लाइन से हटी, वहाँ सुर सुधारो.' };
    }
    const a = v[0][0], z = v.at(-1)[0], late = Math.max(0, Math.abs(a) - .25), short = Math.max(0, .65 * len - (z - a)), long = Math.max(0, z - len - .3), pc = Math.round(100 * Math.max(0, 1 - (late + short + long) / (.6 * len)));
    return { pc, time: true, why: pc >= 90 ? 'समय सही रहा.' : late >= short && late >= long ? (a > 0 ? 'थोड़ा जल्दी शुरू करो.' : 'गिनती पूरी होने पर शुरू करो.') : short >= long ? 'लाइन को थोड़ा और खींचो.' : 'लाइन थोड़ी जल्दी ख़त्म करो.' };
  }
  function sung(tr) { const out = []; let c = null, n = 0; for (const [, m] of tr) { const r = m ? Math.round(m) : null; if (r === c) n++; else { c = r; n = 1; } if (c !== null && n === 5 && out.at(-1) !== c) out.push(c); } return out; }
  async function sing() {
    audio(); const me = ++run; if (!(me % 2)) return sing();
    hush(); ui.after.hidden = true; ui.notes.textContent = ''; try { await mic(); } catch (e) { run++; return fail(e); } if (me !== run) return;
    ui.go.textContent = 'रोको'; trail = []; draw(); const len = dur(), l = lines[at], how = hook.song ? mode : 'solo';
    if (how === 'first') {
      tell('सुनो', 'गाने की यह लाइन ध्यान से सुनो'); const ok = await hook.song.play(l.at, l.end, () => me === run); if (me !== run) return;
      if (!ok) { run++; ui.go.textContent = ui.goText; return tell('गाना शुरू नहीं हुआ', 'ऊपर वीडियो पर एक बार प्ले दबाओ, फिर "गाओ" दबाओ.'); }
    }
    if (how === 'with') {
      tell('तैयार…', 'लाइन आते ही गाओ'); const ok = await hook.song.cue(l.at, () => me === run); if (me !== run) return;
      if (!ok) { run++; ui.go.textContent = ui.goText; return tell('गाना शुरू नहीं हुआ', 'ऊपर वीडियो पर एक बार प्ले दबाओ, फिर "गाओ" दबाओ.'); }
    } else for (const n of ['3', '2', '1']) { tell(n, 'तैयार…'); tone(84, .08, now(), .12); await wait(650); if (me !== run) return; }
    startRec(); live(true); tell('गाओ', 'रिकॉर्ड हो रहा है'); past = []; const t0 = now() + .05;
    while (now() - t0 < len + .8) { await frame(); if (me !== run) return; const t = now() - t0, p = hear(); trail.push([t - .03, p]); if (p) { if (p > view.hi - 1) view.hi = p + 2; if (p < view.lo + 1) view.lo = p - 2; ui.small.textContent = `${sur(p, sa)}  ${west(p)}`; } draw(); }
    hook.song?.pause(); live(false); await stopRec(); if (me !== run) return; run++; const s = score(trail, len); ui.go.textContent = 'फिर से गाओ';
    if (!s) return tell('आवाज़ नहीं आई', 'थोड़ा ज़ोर से या माइक के पास गाओ.');
    tell(s.pc >= 90 ? `${s.time ? 'समय परफेक्ट' : 'परफेक्ट मैच'}! ${s.pc}%` : `${s.time ? 'समय ' : ''}${s.pc}% मिला`, s.why); const n = sung(trail); ui.notes.textContent = n.length ? 'आपने ये सुर लिए: ' + n.map(m => `${sur(m, sa)} (${west(m)})`).join('  ') : '';
    ui.after.hidden = !take; ui.keep.hidden = false; speak(s.pc >= 90 ? 'परफेक्ट! बहुत बढ़िया' : 'अच्छा था, एक बार और दोहराइए');
  }
  const step = d => { if (run % 2) run++; hook.song?.pause(); live(false); ui.go.textContent = ui.goText; at += d; lineView(); };

  /* ---- स्क्रीन ---- */
  function open(el, opt) {
    release(); if (run % 2) run++; root = el; hook = opt.hook || {}; const line = !!opt.lines; ui.goText = line ? 'गाओ' : 'शुरू करो';
    const btn = (t, f, c = '') => mk('button', { type: 'button', textContent: t, onclick: f, className: c });
    ui.graph = mk('canvas', { className: 'graph' }); ui.graph.setAttribute('role', 'img'); ui.graph.setAttribute('aria-label', 'आपकी आवाज़ का सुर और निशाना'); ui.probe = mk('span', { hidden: false }); ui.probe.style.position = 'absolute';
    ui.big = mk('div', { className: 'big' }); ui.big.setAttribute('role', 'status'); ui.small = mk('div', { className: 'hint' }); ui.dot = mk('span', { className: 'rec', textContent: 'माइक चालू है', hidden: true }); ui.meter = mk('i');
    ui.go = btn(ui.goText, () => { if (run % 2) { release(); if (run % 2) run++; live(false); ui.meter.style.width = 0; ui.go.textContent = ui.goText; tell('रुक गया', 'जब तैयार हो, फिर शुरू करो.'); } else (line ? sing : scale)(); }, 'main go');
    ui.keep = btn('इसे नमूना बनाओ', () => { best[key()] = trail.slice(); lineView(); tell('नमूना सेव हुआ', 'अब हर बार आपका गाना इसी से मिलाया जाएगा.'); }); ui.keep.hidden = !line;
    ui.after = mk('div', { className: 'row', hidden: true }, btn('अपनी रिकॉर्डिंग सुनो', () => { hush(); audio(); if (!take) return; playing = ctx.createBufferSource(); playing.buffer = take; playing.connect(ctx.destination); playing.start(); }), ui.keep);
    const voice = btn('बोलकर बताओ', () => { talk = !talk; voice.setAttribute('aria-pressed', talk); }); voice.setAttribute('aria-pressed', talk);
    const pick = (label, map, val, f) => { const s = mk('select', { ariaLabel: label, onchange: e => f(e.target.value) }, ...Object.entries(map).map(([v, t]) => mk('option', { value: v, textContent: Array.isArray(t) ? t[0] : t }))); s.value = val; return s; };
    const stop = () => { if (run % 2) { release(); if (run % 2) run++; live(false); ui.go.textContent = ui.goText; } };
    ui.sa = mk('b'); ui.chips = mk('div', { className: 'chips' }); ui.words = mk('p', { className: 'words' }); ui.count = mk('span', { className: 'soft' }); ui.notes = mk('p', { className: 'soft' });
    ui.prev = btn('पिछली लाइन', () => step(-1)); ui.next = btn('अगली लाइन', () => step(1));
    const top = line ? [ui.words, mk('div', { className: 'row' }, ui.prev, ui.next, ui.count)]
      : [mk('div', { className: 'row' }, ui.sa, btn('−', () => { stop(); setSa(sa - 1); tone2(); }), btn('+', () => { stop(); setSa(sa + 1); tone2(); }), btn('मेरी आवाज़ से सा ढूँढो', findSa)), mk('div', { className: 'row' }, pick('अभ्यास', SETS, set, v => { stop(); set = v; layout(); }), pick('कितना सही', EASE, ease, v => { stop(); ease = +v; layout(); }), voice), ui.chips];
    const tone2 = () => { audio(); tone(sa, .8); };
    root.replaceChildren(mk('div', { className: 'row' }, btn('वापस', () => { close(); opt.back(); }), mk('h2', { textContent: line ? `${opt.name} का रियाज़` : 'सुर का रियाज़' })), ...top, ui.graph, ui.probe, mk('div', { className: 'meter', hidden: line }, ui.meter), ui.big, ui.small, ui.dot, mk('div', { className: 'row' }, ui.go, ...(line && hook.song ? [pick('रियाज़ का तरीका', MODES, mode, v => { stop(); mode = v; })] : []), ...(line ? [voice] : [])), ui.after, ui.notes,
      mk('p', { className: 'soft', textContent: line ? 'पहली बार में सिर्फ़ समय जाँचा जाता है. सुर भी मिलाने हों तो सही गाई हुई रिकॉर्डिंग को नमूना बनाओ, आप या कोई सिखाने वाला. आवाज़ कहीं भेजी नहीं जाती.' : 'रिकॉर्डिंग अपने आप होती है और इसी पेज में रहती है, कहीं भेजी नहीं जाती.' }));
    if (line) { lines = opt.lines; at = opt.start || 0; lineView(); } else { layout(); tell('सा रे ग म से शुरू करो', 'पहले सुर बजेगा, फिर आप गाओगे.'); }
    if (!drawing) { drawing = 1; addEventListener('resize', draw); document.addEventListener('visibilitychange', () => { if (document.hidden && run % 2) ui.go.click(); }); }
  }
  function close() { release(); if (run % 2) run++; hook.hush?.(); root?.replaceChildren(); }
  return { open, close, pitch };
})();
