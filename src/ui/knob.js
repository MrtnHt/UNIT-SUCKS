/**
 * UNIT — hardware knob component.
 *
 * Extracted from the DIST pedal (vertical drag, pointer capture, clamped 0..1)
 * so every module panel shares one control instead of re-implementing it. All
 * values are normalised 0..1; mapping to real units (Hz, dB, seconds) is the
 * caller's job via the module param `apply`.
 */

const SWEEP_START = -135;
const SWEEP_END = 135;
const PX_PER_UNIT = 0.008; // ~125px of travel for the full range

const clamp01 = (v) => Math.min(1, Math.max(0, v));

function polar(cx, cy, r, deg) {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arcPath(cx, cy, r, from, to) {
  const [x0, y0] = polar(cx, cy, r, from);
  const [x1, y1] = polar(cx, cy, r, to);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${Math.abs(to - from) > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/**
 * @param {object}   o
 * @param {string}   o.label     printed under the knob
 * @param {number}   o.value     initial 0..1
 * @param {string}   o.accent    CSS colour for the value arc + indicator
 * @param {number}   o.size      px
 * @param {Function} o.format    (v) => string, for the readout
 * @param {Function} o.onChange  (v) => void, fired on every move
 * @returns {{el: HTMLElement, set: Function, get: Function}}
 */
export function createKnob({ label, value = 0.5, accent = 'var(--cyan)', size = 56, format, onChange }) {
  let cur = clamp01(value);

  const el = document.createElement('div');
  el.className = 'knob-unit';
  el.style.setProperty('--knob-accent', accent);
  el.innerHTML = `
    <svg class="knob" viewBox="0 0 64 64" width="${size}" height="${size}"
         role="slider" tabindex="0" aria-label="${label}"
         aria-valuemin="0" aria-valuemax="1" aria-valuenow="${cur.toFixed(2)}">
      <circle class="knob-track" cx="32" cy="32" r="26"/>
      <path class="knob-arc" d=""/>
      <circle class="knob-body" cx="32" cy="32" r="19"/>
      <line class="knob-ind" x1="32" y1="32" x2="32" y2="15"/>
    </svg>
    <span class="knob-label label">${label}</span>
    <span class="knob-val">0.00</span>`;

  const svg = el.querySelector('.knob');
  const arc = el.querySelector('.knob-arc');
  const ind = el.querySelector('.knob-ind');
  const out = el.querySelector('.knob-val');

  function render() {
    const deg = SWEEP_START + cur * (SWEEP_END - SWEEP_START);
    ind.setAttribute('transform', `rotate(${deg.toFixed(1)} 32 32)`);
    arc.setAttribute('d', cur <= 0.005 ? '' : arcPath(32, 32, 26, SWEEP_START, deg));
    out.textContent = format ? format(cur) : cur.toFixed(2);
    svg.setAttribute('aria-valuenow', cur.toFixed(2));
  }

  function set(v, notify = true) {
    const next = clamp01(v);
    if (next === cur) return;
    cur = next;
    render();
    if (notify) onChange?.(cur);
  }

  let anchorY = null;
  let anchorV = 0;
  svg.addEventListener('pointerdown', (e) => {
    anchorY = e.clientY;
    anchorV = cur;
    svg.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation(); // never let a knob drag open the module behind it
  });
  svg.addEventListener('pointermove', (e) => {
    if (anchorY == null) return;
    set(anchorV + (anchorY - e.clientY) * PX_PER_UNIT);
  });
  ['pointerup', 'pointercancel'].forEach((ev) =>
    svg.addEventListener(ev, () => { anchorY = null; }));
  svg.addEventListener('click', (e) => e.stopPropagation());

  svg.addEventListener('keydown', (e) => {
    const stepSize = e.shiftKey ? 0.01 : 0.05;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { set(cur + stepSize); e.preventDefault(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { set(cur - stepSize); e.preventDefault(); }
  });

  render();
  return { el, set, get: () => cur };
}
