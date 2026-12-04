// WebAudio-synthesised engine + effects (spec §9.7). Needs a user gesture to start.
export function createAudio() {
  let ctx = null;
  let engine = null;
  let muted = false;

  function ensure() {
    if (ctx) return ctx.state === 'suspended' ? ctx.resume() : null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'square';
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    osc1.start();
    osc2.start();
    engine = { osc1, osc2, filter, gain, master };
  }

  function noise(duration, freq, vol) {
    if (!ctx || muted) return;
    const len = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(f);
    f.connect(g);
    g.connect(engine.master);
    src.start();
  }

  function beep(freq, duration = 0.15, vol = 0.3, type = 'sine') {
    if (!ctx || muted) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    o.connect(g);
    g.connect(engine.master);
    o.start();
    o.stop(ctx.currentTime + duration);
  }

  return {
    ensure,
    toggle() {
      muted = !muted;
      if (engine) engine.master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
    get muted() {
      return muted;
    },
    engine(rpm, throttle, running) {
      if (!engine) return;
      const f = 28 + (rpm / 7000) * 150;
      const t = ctx.currentTime;
      engine.osc1.frequency.setTargetAtTime(f, t, 0.03);
      engine.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
      engine.filter.frequency.setTargetAtTime(500 + throttle * 1400 + rpm / 6, t, 0.05);
      engine.gain.gain.setTargetAtTime(running && !muted ? 0.09 + throttle * 0.08 : 0, t, 0.08);
    },
    grind: () => noise(0.35, 2400, 1.2),
    thud: () => noise(0.25, 200, 1.5),
    reset: () => {
      beep(660, 0.12);
      setTimeout(() => beep(440, 0.2), 120);
    },
    checkpoint: () => {
      beep(880, 0.12);
      setTimeout(() => beep(1320, 0.25), 110);
    },
    count: (final) => beep(final ? 1046 : 523, final ? 0.4 : 0.18, 0.35, 'square'),
    card: () => beep(784, 0.09, 0.22, 'triangle'), // a role card slides in (spec §27)
    finish: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.3, 0.3, 'square'), i * 140)),
  };
}
