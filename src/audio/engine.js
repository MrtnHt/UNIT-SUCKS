/**
 * UNIT SEQUENCER — audio engine core (Module 1)
 *
 * Owns the Tone.js context, sample preloading, and the LIVE rack instance.
 * The audio graph itself lives in rack.js (context-agnostic) so live playback
 * and offline export share one builder. Nothing outside the engine/rack pair
 * connects to Tone.getDestination().
 *
 * Requires Tone.js >= 14.x
 */
import * as Tone from 'tone';
import { buildRack } from './rack.js';

// ---------------------------------------------------------------------------
// 1. Context — created once, before any node, tuned for feel over safety.
// ---------------------------------------------------------------------------

// CREATED LAZILY, INSIDE THE FIRST USER GESTURE — never at module import.
// Android Chrome puts a context constructed before user activation into a
// suspended state that resume() cannot reliably bring back; the promise then
// never settles and the boot handler hangs forever with no error. Every entry
// point that needs audio goes through ensureContext() so the context is born
// inside the tap that unlocks it.
let context = null;

function ensureContext() {
  if (context) return context;
  context = new Tone.Context({
    latencyHint: 'interactive',
    lookAhead: 0.05,
    updateInterval: 0.02,
  });
  Tone.setContext(context);
  return context;
}

export function getContextState() {
  return context ? context.rawContext.state : 'uncreated';
}

export function getLatencyReport() {
  if (!context) return { state: 'uncreated' };
  const raw = context.rawContext;
  return {
    baseLatency: raw.baseLatency ?? null,
    outputLatency: raw.outputLatency ?? null,
    lookAhead: context.lookAhead,
    sampleRate: raw.sampleRate,
  };
}

// ---------------------------------------------------------------------------
// 2. Sample preloading — decode once, share buffers, never fetch mid-pattern.
// ---------------------------------------------------------------------------

// Samples are an OPTIONAL enhancement layer. Every track — including BREAK —
// is synthesized by rack.js (voices.js) when its sample is absent, so the
// studio always makes sound with zero assets. Drop a matching WAV into
// samples/ to override a synth voice with the real thing.
//   For BREAK, samples/amen-replay-165.wav must be a royalty-free RE-PLAYED
//   amen-style break, 1 bar @ 165 BPM — NEVER the Winstons original
//   (commercial tool — licensing). Provenance documented in README.
const SAMPLE_MANIFEST = {
  kick: 'samples/909-kick.wav',
  clap: 'samples/909-clap.wav',
  hatClosed: 'samples/909-hat-closed.wav',
  hatOpen: 'samples/909-hat-open.wav',
  break: 'samples/amen-replay-165.wav',
};

// Lazy for the same reason as the context: constructing a ToneAudioBuffers
// binds it to a context, which would create one at import time and reintroduce
// the pre-gesture context this module exists to avoid.
let buffers = null;

export function getBuffers() {
  if (!buffers) {
    ensureContext();
    buffers = new Tone.ToneAudioBuffers();
  }
  return buffers;
}

/**
 * Attempts to decode every sample; NEVER rejects. A missing/failed file is
 * logged and skipped — rack.js synthesizes that voice instead. Resolves with
 * the buffers once all attempts settle.
 *
 * MUST be called after unlockAudio() — it touches the audio context.
 */
const SAMPLE_LOAD_TIMEOUT_MS = 2500;

export function preloadSamples(manifest = SAMPLE_MANIFEST) {
  const buffers = getBuffers();
  const entries = Object.entries(manifest);
  if (entries.length === 0) return Promise.resolve(buffers);
  return Promise.all(entries.map(([name, url]) => new Promise((res) => {
    // A stalled fetch (e.g. a rewrite serving HTML that decodeAudioData never
    // settles on) must never block boot — cap the wait per file. The timer is
    // cleared once the buffer settles, so a file that 404s fast does not also
    // log a bogus timeout 2.5s later.
    const timer = setTimeout(() => {
      console.warn(`[engine] sample "${name}" timed out — synthesizing`);
      res(false);
    }, SAMPLE_LOAD_TIMEOUT_MS);
    const settle = (ok, msg) => {
      clearTimeout(timer);
      if (msg) console.warn(msg);
      res(ok);
    };
    buffers.add(
      name, url,
      () => settle(true),
      () => settle(false, `[engine] no sample for "${name}" — synthesizing`),
    );
  }))).then(() => buffers);
}

// ---------------------------------------------------------------------------
// 3. Live rack — one instance, built against the live context.
// ---------------------------------------------------------------------------

let liveRack = null;

/** Build (or rebuild) the live audio graph from a state snapshot. */
export async function initLiveRack(state) {
  ensureContext();
  if (liveRack) liveRack.dispose();
  liveRack = await buildRack(state, { buffers: getBuffers(), withPreview: true });
  return liveRack;
}

export function getLiveRack() { return liveRack; }

/** Master output meter for the VU strip (liveRack.meter.getValue()). */
export function getMasterMeter() { return liveRack?.meter ?? null; }

// ---------------------------------------------------------------------------
// 4. Transport
// ---------------------------------------------------------------------------

/**
 * Create AND resume the AudioContext, inside the user's first gesture, before
 * any other awaited work. Two hard rules learned from a mobile boot hang:
 *
 *   1. The context is CONSTRUCTED here, not at import — see ensureContext().
 *   2. This can never wait forever. On some Android builds resume() returns a
 *      promise that never settles; without a cap the boot handler hangs with
 *      no error and the UI looks simply dead. On timeout we throw with the
 *      context state attached so the failure is visible on screen.
 */
const UNLOCK_TIMEOUT_MS = 4000;

export async function unlockAudio() {
  const ctx = ensureContext();
  let timer;
  try {
    await Promise.race([
      Tone.start(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`audio unlock timed out (state: ${ctx.rawContext.state})`)),
          UNLOCK_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  return ctx.rawContext.state;
}

export async function startAudio(bpm = 175) {
  ensureContext();
  await Tone.start(); // no-op once already running
  Tone.getTransport().bpm.value = bpm;
  Tone.getTransport().start('+0.05');
  console.info('[engine] latency report:', getLatencyReport());
}

export function stopAudio() { Tone.getTransport().stop(); }
export function setBpm(bpm) { Tone.getTransport().bpm.rampTo(bpm, 0.05); }
