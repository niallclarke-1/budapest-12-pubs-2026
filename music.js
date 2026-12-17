/*
 * Background music: "Jingle Bells" (James Lord Pierpont, 1857 — public domain),
 * synthesised live in the browser with the Web Audio API. No audio file, no copyright.
 */
(function () {
  const N = { G2: 98.0, C3: 130.81, D3: 146.83, A2: 110.0, G3: 196.0, G4: 392.0, A4: 440.0, B4: 493.88, C5: 523.25, D5: 587.33 };

  // [note, beats]
  const melody = [
    ["B4",1],["B4",1],["B4",2], ["B4",1],["B4",1],["B4",2],
    ["B4",1],["D5",1],["G4",1.5],["A4",0.5], ["B4",4],
    ["C5",1],["C5",1],["C5",1.5],["C5",0.5], ["C5",1],["B4",1],["B4",1],["B4",0.5],["B4",0.5],
    ["B4",1],["A4",1],["A4",1],["B4",1], ["A4",2],["D5",2],
    ["B4",1],["B4",1],["B4",2], ["B4",1],["B4",1],["B4",2],
    ["B4",1],["D5",1],["G4",1.5],["A4",0.5], ["B4",4],
    ["C5",1],["C5",1],["C5",1.5],["C5",0.5], ["C5",1],["B4",1],["B4",1],["B4",0.5],["B4",0.5],
    ["D5",1],["D5",1],["C5",1],["A4",1], ["G4",4],
  ];
  // one root note per bar (16 bars)
  const bass = ["G2","G2","G2","G2","C3","G2","A2","D3","G2","G2","G2","G2","C3","G2","D3","G2"];

  const BEAT = 0.3; // seconds
  const SONG_BEATS = 64;

  let ctx = null, master = null, timer = null, playing = false;

  function tone(freq, start, dur, type, vol) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(vol, start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur * 0.95);
    o.connect(g).connect(master);
    o.start(start);
    o.stop(start + dur);
  }

  // short filtered noise burst = sleigh bell shake
  let noiseBuf = null;
  function bell(start) {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = "highpass"; f.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.12, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
    s.connect(f).connect(g).connect(master);
    s.start(start);
    s.stop(start + 0.15);
  }

  function scheduleSong(t0) {
    let t = t0;
    for (const [n, b] of melody) {
      tone(N[n], t, b * BEAT, "square", 0.07);
      tone(N[n] * 2, t, b * BEAT * 0.6, "sine", 0.03); // sparkle
      t += b * BEAT;
    }
    bass.forEach((n, bar) => {
      const bt = t0 + bar * 4 * BEAT;
      tone(N[n], bt, 2 * BEAT, "triangle", 0.18);
      tone(N[n] * 1.5, bt + 2 * BEAT, 2 * BEAT, "triangle", 0.12);
    });
    for (let i = 0; i < SONG_BEATS; i++) bell(t0 + i * BEAT + BEAT / 2);
    return t0 + SONG_BEATS * BEAT;
  }

  function loop(nextStart) {
    const end = scheduleSong(nextStart);
    const wait = (end - ctx.currentTime - 0.5) * 1000;
    timer = setTimeout(() => loop(end), Math.max(wait, 0));
  }

  function start() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    ctx.resume();
    playing = true;
    loop(ctx.currentTime + 0.1);
  }

  function stop() {
    playing = false;
    clearTimeout(timer);
    if (master) {
      const m = master;
      m.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      setTimeout(() => m.disconnect(), 300);
      master = null;
    }
  }

  window.XmasMusic = {
    toggle() { playing ? stop() : start(); return playing; },
    get playing() { return playing; },
  };
})();
