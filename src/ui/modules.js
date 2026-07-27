/**
 * UNIT — rig module definitions.
 *
 * Each entry describes one machine in the rack: its identity (name plate,
 * accent) and its parameters. A param is normalised 0..1 in the UI and mapped
 * to real units inside `apply` — so knobs, presets and persistence all speak
 * one language and only this file knows about Hz and dB.
 *
 * Unit names are deliberately original rather than "909"/"808"/"303": those are
 * Roland model numbers, and this app is attached to a shop. The sound is the
 * homage; the badge does not need to be.
 */

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** Synth voices expose `.outputNode`; a sample-backed Tone.Player does not and
 *  has an incompatible `.set()`, so voice params are skipped when a sample
 *  overrides the voice. */
const setVoice = (track, key, v) => {
  if (track?.voice?.outputNode) track.voice.set?.(key, v);
};

const pedal = (track, id) => track?.pedals?.find((p) => p.id === id);

/** 0..1 -> 80Hz..18kHz, logarithmic (musical, not linear in Hz). */
const toCutoff = (v) => 80 * Math.pow(225, clamp01(v));
const fmtHz = (v) => {
  const hz = toCutoff(v);
  return hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : `${Math.round(hz)}`;
};
const fmtPct = (v) => `${Math.round(v * 100)}`;

/** Channel fader: 0..1 -> -36..+6 dB. Default 0.72 lands on the old -6 dB. */
const applyLevel = (v, track) => { if (track?.channel) track.channel.volume.value = -36 + clamp01(v) * 42; };

/** One DIST knob drives both drive and mix so it reads as a single control. */
const applyDist = (v, track) => {
  const p = pedal(track, 'distortion');
  if (!p) return;
  p.setDrive(clamp01(v));
  p.setMix(Math.min(1, clamp01(v) * 2.5));
};

const applyDelay = (v, track) => pedal(track, 'delay')?.setWet(clamp01(v));
const applyCutoff = (v, track) => pedal(track, 'filter')?.setFrequency(toCutoff(v));

const LEVEL = { key: 'level', label: 'LEVEL', def: 0.72, apply: applyLevel, format: fmtPct };
const DIST = { key: 'dist', label: 'DIST', def: 0, apply: applyDist, format: fmtPct };
const DELAY = { key: 'delay', label: 'DELAY', def: 0, apply: applyDelay, format: fmtPct };
const CUTOFF = { key: 'cutoff', label: 'CUTOFF', def: 1, apply: applyCutoff, format: fmtHz };

export const MODULES = [
  {
    id: 'kick',
    name: 'RTD-1',
    sub: 'KICK DRUM',
    accent: 'var(--cyan)',
    params: [
      { key: 'drive', label: 'DRIVE', def: 0.72, apply: (v, t) => setVoice(t, 'drive', v), format: fmtPct },
      { key: 'tune', label: 'TUNE', def: 0.3, apply: (v, t) => setVoice(t, 'pitch', v), format: fmtPct },
      { key: 'decay', label: 'DECAY', def: 0.6, apply: (v, t) => setVoice(t, 'decay', v), format: fmtPct },
      LEVEL, CUTOFF, DELAY,
    ],
  },
  {
    id: 'clap',
    name: 'SLAM-2',
    sub: 'HAND CLAP',
    accent: 'var(--magenta)',
    params: [
      { key: 'tone', label: 'TONE', def: 0.25, apply: (v, t) => setVoice(t, 'tone', v), format: fmtPct },
      { key: 'decay', label: 'DECAY', def: 0.38, apply: (v, t) => setVoice(t, 'decay', v), format: fmtPct },
      DIST, LEVEL, DELAY,
    ],
  },
  {
    id: 'hat',
    name: 'TIN-6',
    sub: 'HI-HAT',
    accent: 'var(--paper)',
    params: [
      { key: 'tone', label: 'TONE', def: 0.33, apply: (v, t) => setVoice(t, 'tone', v), format: fmtPct },
      { key: 'decay', label: 'DECAY', def: 0.1, apply: (v, t) => setVoice(t, 'decay', v), format: fmtPct },
      LEVEL, CUTOFF, DELAY,
    ],
  },
  {
    id: 'acid',
    name: 'SQUELCH-3',
    sub: 'BASSLINE',
    accent: 'var(--green)',
    params: [
      {
        key: 'cutoff', label: 'CUTOFF', def: 0.42, format: fmtPct,
        // The acid voice has its own dedicated ladder filter ahead of the
        // pedals (rack.acidFilter) — that, not the insert filter, is the 303
        // control everyone reaches for.
        apply: (v, t, rack) => rack?.acidFilter?.frequency.rampTo(80 * Math.pow(100, clamp01(v)), 0.03),
      },
      {
        key: 'res', label: 'RES', def: 0.4, format: fmtPct,
        apply: (v, t, rack) => rack?.acidFilter?.Q.rampTo(clamp01(v) * 20, 0.03),
      },
      DIST, LEVEL, DELAY,
    ],
  },
  {
    id: 'stab',
    name: 'HOOVER-90',
    sub: 'RAVE STAB',
    accent: 'var(--violet)',
    params: [
      { key: 'cutoff', label: 'CUTOFF', def: 0.35, apply: (v, t) => setVoice(t, 'cutoff', v), format: fmtPct },
      { key: 'res', label: 'RES', def: 0.25, apply: (v, t) => setVoice(t, 'res', v), format: fmtPct },
      { key: 'decay', label: 'DECAY', def: 0.35, apply: (v, t) => setVoice(t, 'decay', v), format: fmtPct },
      { key: 'width', label: 'WIDTH', def: 0.55, apply: (v, t) => setVoice(t, 'width', v), format: fmtPct },
      DIST, LEVEL, DELAY,
    ],
  },
  {
    id: 'break',
    name: 'CHOPSHOP',
    sub: 'BREAK SLICER',
    accent: 'var(--amber)',
    params: [
      { key: 'tune', label: 'TUNE', def: 0.35, apply: (v, t) => setVoice(t, 'tune', v), format: fmtPct },
      { key: 'decay', label: 'DECAY', def: 0.3, apply: (v, t) => setVoice(t, 'decay', v), format: fmtPct },
      DIST, LEVEL, DELAY,
    ],
  },
];

export const MODULE_BY_ID = Object.fromEntries(MODULES.map((m) => [m.id, m]));

/** Normalised param store lives on the channel so it survives a rack rebuild. */
export function paramsOf(state, id) {
  const ch = (state.channels ??= {});
  const c = (ch[id] ??= {});
  if (!c.params) {
    c.params = Object.fromEntries(MODULE_BY_ID[id].params.map((p) => [p.key, p.def]));
  }
  return c.params;
}

/**
 * Push every stored param into a freshly built rack. Must run after each
 * initLiveRack() — the graph is rebuilt from scratch on preset change, so
 * without this the knobs would silently stop matching what you hear.
 */
export function applyAllParams(rack, state) {
  if (!rack) return;
  for (const mod of MODULES) {
    const track = rack.tracks?.[mod.id];
    const store = paramsOf(state, mod.id);
    for (const p of mod.params) {
      const v = store[p.key] ?? p.def;
      try { p.apply(v, track, rack); } catch { /* a missing pedal must not break boot */ }
    }
  }
}
