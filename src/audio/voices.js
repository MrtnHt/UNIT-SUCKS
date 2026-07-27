/**
 * UNIT — synthesized drum voices (Module 1, hardcore/tekno core).
 *
 * Context-agnostic factories. Each voice is a Tone-node-like wrapper that is
 * INTERCHANGEABLE with a Tone.Player in rack.js: it exposes `.outputNode` (the
 * real Tone node to connect into the FX chain) plus trigger/param methods.
 *
 * These let the studio make sound with NO sample assets — samples, when
 * present, override the matching voice (see rack.js `voiceFor`). Every voice
 * also honors a `voice` config block on its channel for live tweaking:
 *   state.channels.<id>.voice = { tune?, decay?, tone?, drive?, ... }
 *
 * GENRE NOTE — why these are built the way they are:
 * a hardcore kick is not a clean drum plus an optional effect, it IS a clipped
 * drum: the harmonics that make it read as gabber come from the waveshaper, so
 * the distortion lives inside the voice rather than in an FX slot a preset may
 * or may not fill. Likewise a 909 clap is three fast noise bursts plus a tail
 * (one burst reads as "tss"), and a 909 hat is a metallic oscillator bank, not
 * highpassed white noise ("shhh"). Those three details are most of the
 * difference between "drum machine" and "toy".
 *
 * Requires Tone.js >= 14.x
 */
import * as Tone from 'tone';

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/**
 * Saturation transfer curve for the kick waveshaper. tanh saturates smoothly
 * into hard clipping as drive rises, which generates the harmonic stack that
 * makes a kick read as hardcore, while aliasing far less than a bare clip.
 * Normalised so the curve always peaks at ±1 regardless of drive.
 */
function saturationCurve(drive, n = 2048) {
  const k = 1 + clamp01(drive) * 80;
  const norm = Math.tanh(k);
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

/**
 * Hardcore kick: pitch-swept body driven into a saturator, then highpassed to
 * clear the sub mud the clipping throws off. `drive` is a first-class voice
 * parameter — at drive 0 this is a clean 909-ish thump, at 1 it is Rotterdam.
 */
export function createKickVoice(cfg = {}) {
  // 0.30, not 1.0: the saturator plus the post-highpass' transient overshoot
  // measured a peak of 1.63 at default drive. Anything over full scale just
  // pins the master limiter and ducks every other voice.
  const out = new Tone.Gain(cfg.level ?? 0.3);
  // Post-clip highpass: saturation dumps energy below the fundamental, which
  // eats headroom and turns the low end to mush on phone speakers.
  const hp = new Tone.Filter({ type: 'highpass', frequency: 32, rolloff: -12 }).connect(out);
  let drive = cfg.drive ?? 0.72;
  const shaper = new Tone.WaveShaper(saturationCurve(drive)).connect(hp);
  const pre = new Tone.Gain(cfg.preGain ?? 2.2).connect(shaper);
  const synth = new Tone.MembraneSynth({
    pitchDecay: cfg.pitchDecay ?? 0.028,
    octaves: cfg.octaves ?? 3,
    oscillator: { type: 'sine' },
    envelope: { attack: 0.001, decay: cfg.decay ?? 0.5, sustain: 0, release: 0.03 },
  }).connect(pre);
  let tune = cfg.tune ?? 48; // Hz

  return {
    outputNode: out,
    start: (time) => synth.triggerAttackRelease(tune, '8n', time),
    stop: () => {},
    set: (key, v) => {
      if (key === 'decay') synth.envelope.decay = 0.08 + clamp01(v) * 0.7;
      if (key === 'pitch' || key === 'tune') tune = 30 + clamp01(v) * 60;
      if (key === 'drive') { drive = clamp01(v); shaper.curve = saturationCurve(drive); }
    },
    dispose: () => { synth.dispose(); pre.dispose(); shaper.dispose(); hp.dispose(); out.dispose(); },
  };
}

/**
 * 909-style clap: three fast noise bursts (~9ms apart) plus a longer decaying
 * tail, all through one band. The multi-burst attack is what the ear reads as
 * "hands"; a single burst is just a filtered tick.
 */
const CLAP_BURST_OFFSETS = [0, 0.009, 0.019];
const CLAP_TAIL_OFFSET = 0.026;

export function createClapVoice(cfg = {}) {
  // A clap is short and very peaky (crest ~25), so it measures quiet next to a
  // sustained kick and needs lifting. Kept at 1.9 rather than 2.5 for headroom:
  // the noise source is random, so measured peaks swing ~2x run to run and 2.5
  // touched full scale.
  const out = new Tone.Gain(cfg.level ?? 1.9);
  const band = new Tone.Filter({
    type: 'bandpass',
    frequency: cfg.tone != null ? 800 + clamp01(cfg.tone) * 2400 : 1400,
    Q: 1.6,
  }).connect(out);
  const burst = new Tone.NoiseSynth({
    volume: -4,
    noise: { type: 'white' },
    envelope: { attack: 0.0005, decay: cfg.burstDecay ?? 0.011, sustain: 0, release: 0.005 },
  }).connect(band);
  const tail = new Tone.NoiseSynth({
    volume: -8,
    noise: { type: 'white' },
    envelope: { attack: 0.0008, decay: cfg.decay ?? 0.2, sustain: 0, release: 0.03 },
  }).connect(band);

  return {
    outputNode: out,
    start: (time) => {
      for (const dt of CLAP_BURST_OFFSETS) burst.triggerAttackRelease('64n', time + dt);
      tail.triggerAttackRelease('16n', time + CLAP_TAIL_OFFSET);
    },
    stop: () => {},
    set: (key, v) => {
      if (key === 'decay') tail.envelope.decay = 0.05 + clamp01(v) * 0.4;
      if (key === 'tone') band.frequency.rampTo(800 + clamp01(v) * 2400, 0.02);
    },
    dispose: () => { burst.dispose(); tail.dispose(); band.dispose(); out.dispose(); },
  };
}

/**
 * 909-style hi-hat: closed + open metallic voices with a choke group. Built on
 * MetalSynth (an inharmonic square-oscillator bank) rather than white noise —
 * the inharmonic partials are the metal. Exposes `.trigger(time, open)` and
 * `.stop(time)` so it drops into rack's hat slot exactly like the sample pair.
 */
/** TR-808 hat/cymbal oscillator bank — the actual six square-wave frequencies. */
const HAT_PARTIALS = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];

export function createHatVoice(cfg = {}) {
  const closedDecay = cfg.closedDecay ?? 0.045;
  const openDecay = cfg.openDecay ?? 0.4;

  // Six partials summed then cut by a 10k band and a 7k highpass loses a lot of
  // level; measured 20x below the kick at unity, so make it up here.
  const out = new Tone.Gain(cfg.level ?? 4);
  // ONE hat circuit with ONE envelope, exactly as on the machine: retriggering
  // inherently cuts the previous tail, so a closed hat chokes an open one for
  // free and there is no release/attack scheduling race to get wrong.
  // (Tone.MetalSynth was tried first and ignores its envelope.decay option —
  // measured identical 28ms tails at decay 0.35 and 1.2.)
  const env = new Tone.AmplitudeEnvelope({
    attack: 0.001, attackCurve: 'linear',
    decay: closedDecay, decayCurve: 'exponential',
    sustain: 0, release: 0.012,
  }).connect(out);
  const hp = new Tone.Filter({
    type: 'highpass',
    frequency: cfg.tone != null ? 5000 + clamp01(cfg.tone) * 6000 : 7000,
    Q: 0.8,
  }).connect(env);
  const bp = new Tone.Filter({ type: 'bandpass', frequency: 10000, Q: 0.6 }).connect(hp);
  const mix = new Tone.Gain(1 / HAT_PARTIALS.length).connect(bp);
  const tune = cfg.tune ?? 1;
  const oscs = HAT_PARTIALS.map((f) =>
    new Tone.Oscillator({ frequency: f * tune, type: 'square' }).connect(mix).start());

  return {
    outputNode: out,
    trigger: (time, isOpen) => {
      // Envelope curves are computed at schedule time, so setting decay
      // immediately before the trigger applies to this hit.
      const d = isOpen ? openDecay : closedDecay;
      env.decay = d;
      env.triggerAttackRelease(d, time);
    },
    stop: (time) => env.triggerRelease(time),
    set: (key, v) => {
      if (key === 'decay') env.decay = 0.02 + clamp01(v) * 0.5;
      if (key === 'tone') hp.frequency.rampTo(5000 + clamp01(v) * 6000, 0.02);
    },
    dispose: () => {
      oscs.forEach((o) => o.dispose());
      mix.dispose(); bp.dispose(); hp.dispose(); env.dispose(); out.dispose();
    },
  };
}

/**
 * Hoover / mentasm stab — the rave signature. The original is an Alpha Juno
 * patch: a detuned saw stack with a pitch dive into the note, a resonant
 * lowpass sweep, and heavy chorus for width. Monophonic, because a hoover is
 * a riff rather than a chord, and because three fat-saw voices on a phone is
 * already plenty.
 *
 * Trigger surface matches the acid voice: `.triggerAttackRelease(note, dur, time)`.
 */
export function createStabVoice(cfg = {}) {
  const out = new Tone.Gain(cfg.level ?? 0.85);
  const chorus = new Tone.Chorus({
    frequency: 0.6, delayTime: 3.5, depth: 0.85, wet: cfg.width ?? 0.55,
  }).connect(out).start();
  const synth = new Tone.MonoSynth({
    volume: -8,
    oscillator: { type: 'fatsawtooth', count: 3, spread: cfg.spread ?? 45 },
    envelope: { attack: 0.004, decay: 0.3, sustain: 0.25, release: 0.22 },
    filter: { type: 'lowpass', rolloff: -24, Q: cfg.res ?? 4 },
    filterEnvelope: {
      attack: 0.004, decay: 0.26, sustain: 0.22, release: 0.2,
      baseFrequency: cfg.cutoff ?? 300, octaves: 3.4,
    },
    // the short glide is what gives the hoover its dive into pitch
    portamento: cfg.glide ?? 0.02,
  }).connect(chorus);

  return {
    outputNode: out,
    triggerAttackRelease: (note, dur, time) => synth.triggerAttackRelease(note, dur, time),
    start: (time) => synth.triggerAttackRelease('C3', '8n', time),
    stop: (time) => synth.triggerRelease(time),
    set: (key, v) => {
      if (key === 'cutoff') synth.filterEnvelope.baseFrequency = 80 * Math.pow(60, clamp01(v));
      if (key === 'res') synth.filter.Q.value = clamp01(v) * 18;
      if (key === 'decay') { synth.envelope.decay = 0.05 + clamp01(v) * 0.7; synth.filterEnvelope.decay = 0.05 + clamp01(v) * 0.6; }
      if (key === 'width') chorus.wet.rampTo(clamp01(v), 0.05);
      if (key === 'glide') synth.portamento = clamp01(v) * 0.25;
    },
    dispose: () => { synth.dispose(); chorus.dispose(); out.dispose(); },
  };
}

/**
 * Synthesized breakbeat: no sample to slice, so each of the 16 slice indices
 * maps to a small kick/snare/hat combo — a classic amen-style hit layout.
 * `triggerSlice(time, idx)` mirrors the sample-Player's slice interface (see
 * rack.js), so re-chopping (`ch.break.slices`) glitches the pattern the same
 * way in both modes.
 *
 * This is a stand-in, not a substitute: a real amen is a performance, and no
 * hit map reproduces it. `samples/amen-replay-165.wav` overrides this whenever
 * a licensed re-played break is present.
 */
const AMEN_SLICE_PATTERN = [
  ['kick', 'hat'], ['hat'],          ['snare'],        ['hat'],
  ['kick'],        ['hat'],          ['snare', 'hat'], ['hat'],
  ['kick', 'snare'], ['hat'],        ['snare'],        ['kick', 'hat'],
  ['kick'],        ['hat'],          ['snare'],        ['hat'],
];

export function createBreakVoice(cfg = {}) {
  const out = new Tone.Gain(1);
  // Break kick is drier and less driven than the lead kick — it sits under the
  // snare rather than fronting the track.
  const kick = createKickVoice({ decay: cfg.kickDecay ?? 0.16, tune: cfg.tune ?? 52, drive: cfg.kickDrive ?? 0.35 });
  kick.outputNode.connect(out);

  // Snare = noise band + a short tuned body. Noise alone reads as a hiss; the
  // two detuned tones are what give it pitch and snap.
  const snareBand = new Tone.Filter({ type: 'bandpass', frequency: 1900, Q: 0.9 }).connect(out);
  const snareNoise = new Tone.NoiseSynth({
    volume: -6,
    noise: { type: 'white' },
    envelope: { attack: 0.001, decay: cfg.snareDecay ?? 0.11, sustain: 0, release: 0.02 },
  }).connect(snareBand);
  const snareBody = new Tone.PolySynth(Tone.Synth, {
    volume: -14,
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.001, decay: 0.075, sustain: 0, release: 0.02 },
  }).connect(out);

  const hatHp = new Tone.Filter({ type: 'highpass', frequency: 8000 }).connect(out);
  const hat = new Tone.MetalSynth({
    volume: -20,
    frequency: 250, harmonicity: 5.1, modulationIndex: 32, resonance: 4000, octaves: 1.5,
    envelope: { attack: 0.001, decay: 0.022, release: 0.01 },
  }).connect(hatHp);

  return {
    outputNode: out,
    triggerSlice(time, idx) {
      const hits = AMEN_SLICE_PATTERN[((idx % 16) + 16) % 16];
      if (hits.includes('kick')) kick.start(time);
      if (hits.includes('snare')) {
        snareNoise.triggerAttackRelease('16n', time);
        snareBody.triggerAttackRelease(['D3', 'G3'], '32n', time);
      }
      if (hits.includes('hat')) hat.triggerAttackRelease('32n', time);
    },
    set: (key, v) => { if (key === 'tune' || key === 'decay') kick.set(key === 'tune' ? 'pitch' : 'decay', v); },
    dispose: () => {
      kick.dispose(); snareNoise.dispose(); snareBody.dispose(); snareBand.dispose();
      hat.dispose(); hatHp.dispose(); out.dispose();
    },
  };
}
