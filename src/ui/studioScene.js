/**
 * UNIT STUDIO — the rig.
 *
 * Layout: transport / scrollable rack of module faces / always-reachable
 * performance strip / record shelf. The old "room" of abstract boxes is gone:
 * a diorama you look at cannot be played, and five identical grey rectangles
 * made a clap indistinguishable from a hi-hat.
 */
import { preloadSamples, initLiveRack, unlockAudio, startAudio, stopAudio, setBpm } from '../audio/engine.js';
import { attachPreview } from '../audio/previewPlayer.js';
import { loadPreset, PRESETS, PRESET_IDS } from '../presets/stylePresets.js';
import { mountShelf } from './vinylShelf.js';
import { openShareSheet } from '../export/shareCard.js';
import { createKnob } from './knob.js';
import { MODULES, applyAllParams } from './modules.js';
import { mountRack, syncMuteLeds, toggleMute, pulseModules } from './rackView.js';

let initialState;
try {
  initialState = loadPreset('pilot-175');
} catch (err) {
  console.error('[studioScene] loadPreset failed:', err);
  initialState = { bpm: 175, channels: {} };
}

export const app = {
  state: initialState,
  rack: null,
  playing: false,
  styleIdx: 0,
};

/** 0..1 -> 80Hz..18kHz, matching the per-module cutoff mapping. */
const toCutoff = (v) => 80 * Math.pow(225, Math.min(1, Math.max(0, v)));

function applyMaster(app) {
  const v = app.state.master?.cutoff ?? 1;
  app.rack?.masterFilter?.frequency.rampTo(toCutoff(v), 0.03);
}

export async function boot(root) {
  console.log('[boot] starting');
  root.innerHTML = `
    <div class="app">
      <div class="transport fx-flicker">
        <button id="play" aria-label="play/stop">▶</button>
        <div class="bpm">
          <button id="bpm-dn" aria-label="bpm down">−</button>
          <output id="bpm">${app.state.bpm}</output>
          <button id="bpm-up" aria-label="bpm up">+</button>
        </div>
        <button id="style" aria-label="change style">${PRESETS[PRESET_IDS[app.styleIdx]].name}</button>
        <button id="dice" aria-label="randomize">DICE</button>
        <div class="vu" aria-hidden="true"><i id="vu-bar" style="width:0%"></i></div>
        <button id="share" class="share" aria-label="share">SHARE</button>
      </div>

      <div class="rack" id="rack"></div>

      <div class="perf" id="perf">
        <div class="perf-mutes">
          ${MODULES.map((m) => `
            <button class="perf-pad" data-mute="${m.id}" aria-label="mute ${m.sub}"
                    style="--accent:${m.accent}">${m.id.toUpperCase()}</button>`).join('')}
        </div>
        <div class="perf-macro" id="perf-macro"></div>
      </div>

      <div class="shelf-zone" id="shelf"></div>
    </div>
    <div class="scrim" id="scrim"><span class="label" style="font-size:inherit">POWER ON</span></div>
    <div class="fx-grain"></div><div class="fx-scan"></div>`;

  const $ = (s) => root.querySelector(s);

  // Read-only handle for debugging and automated checks. This app is played on
  // phones where DevTools is out of reach, and the boot failure that cost days
  // was invisible precisely because nothing could be inspected from outside.
  if (typeof window !== 'undefined') window.__UNIT__ = app;

  // --- power scrim: first gesture starts everything -------------------------
  let booted = false;
  const scrim = $('#scrim');
  if (!scrim) {
    console.error('[studioScene] scrim element not found');
    return;
  }
  const label = scrim.querySelector('.label');

  // Boot progress is written to the SCRIM, not just the console. This runs on
  // phones where DevTools is unreachable, so a stage that never advances has to
  // be readable on the screen itself — a silently dead panel is the one failure
  // mode that cannot be diagnosed remotely.
  const step = (text) => {
    console.log('[boot]', text);
    if (label) label.textContent = text;
  };

  scrim.addEventListener('pointerdown', async () => {
    if (booted) return;
    booted = true;
    // First statement, before any await: proves the tap landed even if every
    // stage after it hangs.
    step('STARTING…');
    try {
      // 1. Create AND resume the AudioContext inside this gesture. The context
      //    is constructed here (not at import) because a context born before
      //    user activation cannot be reliably resumed on Android Chrome.
      //    unlockAudio() is time-capped, so it can never hang the handler.
      const audioState = await unlockAudio();
      // 2. Samples are an optional override layer; missing files 404 fast and
      //    each decode is capped, so this cannot block boot either.
      step(`AUDIO ${String(audioState).toUpperCase()} — LOADING TAPE…`);
      await preloadSamples().catch((e) => { console.warn('[scene] samples:', e.message); });
      // 3. Build the graph (synthesizes any voice without a sample), THEN roll
      //    the transport — so the sequence exists before playback starts.
      step('BUILDING RACK…');
      app.rack = await initLiveRack(app.state);
      attachPreview(app.rack);
      applyAllParams(app.rack, app.state);
      applyMaster(app);
      await startAudio(app.state.bpm);
      app.playing = true;
      $('#play').textContent = '■';
      scrim.classList.add('off');
      syncMuteLeds(app);
    } catch (err) {
      // A silent freeze is the worst outcome — make failure visible & retryable.
      console.error('[scene] boot failed:', err);
      if (label) {
        label.textContent = `FOUT: ${err.message} — TIK OPNIEUW`;
        label.style.color = '#ff2bd6';
        label.style.fontSize = '12px';
      }
      booted = false;
    }
  });

  // --- transport -------------------------------------------------------------
  $('#play').addEventListener('click', () => {
    app.playing = !app.playing;
    if (app.playing) { startAudio(app.state.bpm); $('#play').textContent = '■'; }
    else { stopAudio(); $('#play').textContent = '▶'; }
  });

  const bpmStep = (d) => {
    app.state.bpm = Math.min(220, Math.max(120, app.state.bpm + d));
    $('#bpm').textContent = app.state.bpm;
    setBpm(app.state.bpm);
  };
  holdRepeat($('#bpm-up'), () => bpmStep(+1));
  holdRepeat($('#bpm-dn'), () => bpmStep(-1));

  $('#dice').addEventListener('click', () => { randomize(); $('#bpm').textContent = app.state.bpm; });
  $('#share').addEventListener('click', () => openShareSheet(app));
  $('#style').addEventListener('click', () => cycleStyle(root));

  // --- rack + performance strip ----------------------------------------------
  mountRack($('#rack'), app);

  app.state.master ??= { cutoff: 1 };
  const macro = createKnob({
    label: 'FILTER',
    value: app.state.master.cutoff,
    accent: 'var(--cyan)',
    size: 56,
    format: (v) => { const hz = toCutoff(v); return hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : `${Math.round(hz)}`; },
    onChange: (v) => { app.state.master.cutoff = v; applyMaster(app); },
  });
  $('#perf-macro').appendChild(macro.el);

  for (const pad of root.querySelectorAll('.perf-pad')) {
    pad.addEventListener('click', () => toggleMute(app, pad.dataset.mute));
  }
  syncMuteLeds(app);

  // --- live visuals ------------------------------------------------------------
  document.addEventListener('sequencer:step', (e) => {
    if (!app.rack) return;
    const db = app.rack.meter.getValue();
    const pct = Math.min(100, Math.max(0, ((db + 48) / 48) * 100));
    const bar = $('#vu-bar');
    if (bar) bar.style.width = `${pct}%`;
    pulseModules(app, e.detail?.step ?? 0);
  });

  mountShelf($('#shelf'), app);
}

/** Next curated style: reload its pattern, rebuild the live rack, keep playing. */
async function cycleStyle(root) {
  app.styleIdx = (app.styleIdx + 1) % PRESET_IDS.length;
  app.state = loadPreset(PRESET_IDS[app.styleIdx]);
  app.state.master ??= { cutoff: 1 };
  root.querySelector('#style').textContent = PRESETS[PRESET_IDS[app.styleIdx]].name;
  root.querySelector('#bpm').textContent = app.state.bpm;
  if (app.rack) {
    app.rack = await initLiveRack(app.state); // disposes the old graph
    attachPreview(app.rack);
    applyAllParams(app.rack, app.state);
    applyMaster(app);
    setBpm(app.state.bpm);
  }
  // the new preset carries its own params, so rebuild the faces
  mountRack(root.querySelector('#rack'), app);
  syncMuteLeds(app);
}

/** Genre-safe randomize: kick stays 4-on-floor, density-bounded. */
function randomize() {
  const rnd = (density) => Array.from({ length: 16 }, () => (Math.random() < density ? 1 : 0));
  const ch = app.state.channels;
  ch.clap.steps = rnd(0.2);
  ch.hat.steps = rnd(0.45);
  if (ch.acid?.active) ch.acid.steps = rnd(0.3);
  if (ch.stab?.active) ch.stab.steps = rnd(0.15);
  if (ch.break?.active) {
    ch.break.slices = ch.break.slices.map((s, i) => (Math.random() < 0.3 ? Math.floor(Math.random() * 16) : i));
  }
}

/** Press-and-hold repeat (±1 per 100ms) per spec A.1. */
function holdRepeat(btn, fn) {
  let iv = null;
  btn.addEventListener('pointerdown', () => { fn(); iv = setInterval(fn, 100); });
  ['pointerup', 'pointerleave'].forEach((ev) => btn.addEventListener(ev, () => clearInterval(iv)));
}
