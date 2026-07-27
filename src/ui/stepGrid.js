/**
 * UNIT STUDIO — fullscreen pattern editor.
 *
 * Scope is deliberately PATTERN ONLY: which steps fire, and for pitched
 * machines which note each step plays. Sound shaping (drive, cutoff, decay,
 * level, fx) belongs to the module panel. They used to overlap — both wrote
 * `channel.params` with different keys and different Hz mappings for the same
 * knob — which meant the grid and the panel could disagree about the patch.
 *
 * Tabs are derived from MODULES so adding a machine to the rig cannot leave a
 * track unreachable here (that is exactly how the stab shipped without a tab).
 */
import { MODULES } from './modules.js';

/** Machines that play notes rather than one fixed sound. */
const PITCHED = { acid: { lo: 1, hi: 3 }, stab: { lo: 2, hi: 4 } };

/** Minor pentatonic: any step you drag to lands in key. */
const SCALE = ['C', 'D#', 'F', 'G', 'A#'];

const PX_PER_SEMITONE = 16;

function noteLadder(lo, hi) {
  const out = [];
  for (let oct = lo; oct <= hi; oct++) for (const n of SCALE) out.push(`${n}${oct}`);
  return out;
}

let undoSnapshot = null;

export function openGrid(app, focusTrack = 'kick') {
  document.querySelector('.overlay')?.remove();
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `
    <header>
      <span class="stamp fx-fringe" id="g-name"></span>
      <button class="close" aria-label="close">X</button>
    </header>
    <nav id="g-tabs">
      ${MODULES.map((m) => `<button data-tab="${m.id}">${m.id.toUpperCase()}</button>`).join('')}
    </nav>
    <p class="label" id="g-hint"></p>
    <div id="g-cells"></div>
    <footer>
      <button id="g-clear">CLEAR</button>
      <button id="g-fill" style="border-color:var(--cyan);color:var(--cyan)">FILL 4s</button>
      <button id="g-undo" hidden style="border-color:var(--green);color:var(--green)">UNDO</button>
    </footer>`;
  document.body.appendChild(ov);

  let track = focusTrack;
  const $ = (s) => ov.querySelector(s);

  const chan = () => {
    const ch = (app.state.channels[track] ??= {});
    ch.steps ??= Array(16).fill(0);
    if (PITCHED[track]) ch.pattern ??= Array(16).fill(null);
    return ch;
  };

  function ladder() {
    const r = PITCHED[track];
    return r ? noteLadder(r.lo, r.hi) : null;
  }

  function render() {
    const mod = MODULES.find((m) => m.id === track);
    $('#g-name').textContent = mod ? mod.name : track.toUpperCase();
    $('#g-name').style.color = mod?.accent ?? 'var(--paper)';
    ov.querySelectorAll('[data-tab]').forEach((b) => {
      b.style.borderColor = b.dataset.tab === track ? 'var(--cyan)' : '';
      b.style.color = b.dataset.tab === track ? 'var(--cyan)' : '';
    });

    const ch = chan();
    const notes = ladder();
    $('#g-hint').textContent = notes
      ? 'TAP = HIT · DRAG UP/DOWN ON A HIT = PITCH'
      : 'TAP = HIT';

    $('#g-cells').innerHTML = ch.steps.map((on, i) => {
      const note = notes ? (ch.pattern?.[i]?.note ?? notes[0]) : null;
      return `<button class="g-cell${on ? ' on' : ''}" data-step="${i}" aria-label="step ${i + 1}"
        style="${on ? `background:${mod?.accent ?? 'var(--cyan)'};color:var(--ink)` : ''}"
        >${on ? (note ?? '') : ''}</button>`;
    }).join('');
  }
  render();

  // --- edit: tap toggles, vertical drag on a live cell sets pitch ------------
  let drag = null;

  $('#g-cells').addEventListener('pointerdown', (e) => {
    const cell = e.target.closest('[data-step]');
    if (!cell) return;
    const notes = ladder();
    const ch = chan();
    const i = +cell.dataset.step;
    if (!notes || !ch.steps[i]) return; // pitch drag only on an existing hit
    const cur = ch.pattern?.[i]?.note ?? notes[0];
    drag = { i, y: e.clientY, base: Math.max(0, notes.indexOf(cur)), moved: false };
    cell.setPointerCapture(e.pointerId);
  });

  $('#g-cells').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const notes = ladder();
    const dy = drag.y - e.clientY;
    if (Math.abs(dy) < PX_PER_SEMITONE) return;
    drag.moved = true;
    const idx = Math.min(notes.length - 1, Math.max(0, drag.base + Math.round(dy / PX_PER_SEMITONE)));
    const ch = chan();
    (ch.pattern ??= Array(16).fill(null))[drag.i] = { note: notes[idx] };
    render();
  });

  ['pointerup', 'pointercancel'].forEach((ev) =>
    $('#g-cells').addEventListener(ev, () => { drag = null; }));

  ov.addEventListener('click', (e) => {
    const t = e.target;
    if (t.classList.contains('close')) return close(ov);
    if (t.dataset.tab) { track = t.dataset.tab; render(); return; }

    if (t.dataset.step != null) {
      if (drag?.moved) return; // a pitch drag must not also toggle the step
      const ch = chan();
      const i = +t.dataset.step;
      ch.steps[i] = ch.steps[i] ? 0 : 1;
      // a newly lit pitched step needs a note to play
      if (ch.steps[i] && PITCHED[track] && !ch.pattern?.[i]) {
        (ch.pattern ??= Array(16).fill(null))[i] = { note: ladder()[0] };
      }
      render();
      return;
    }

    if (t.id === 'g-clear' || t.id === 'g-fill') {
      const ch = chan();
      undoSnapshot = { track, steps: [...ch.steps] };
      ch.steps = t.id === 'g-clear'
        ? Array(16).fill(0)
        : ch.steps.map((v, i) => (i % 4 === 0 ? 1 : v));
      $('#g-undo').hidden = false;
      setTimeout(() => { $('#g-undo').hidden = true; undoSnapshot = null; }, 4000);
      render();
      return;
    }

    if (t.id === 'g-undo' && undoSnapshot) {
      app.state.channels[undoSnapshot.track].steps = undoSnapshot.steps;
      undoSnapshot = null; t.hidden = true; render();
    }
  });

  // current-step sweep
  const sweep = (e) => {
    const cells = ov.querySelectorAll('[data-step]');
    cells.forEach((c) => { c.style.outline = ''; });
    const cell = cells[e.detail.step];
    if (cell) cell.style.outline = '2px solid var(--paper)';
  };
  document.addEventListener('sequencer:step', sweep);

  ov.querySelector('.close').addEventListener('click', () => {
    document.removeEventListener('sequencer:step', sweep);
  });
}

function close(ov) {
  ov.style.animation = 'snap-in 120ms steps(2) reverse';
  setTimeout(() => ov.remove(), 120);
}
