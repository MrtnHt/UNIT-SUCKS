/**
 * UNIT — the rack: a scrollable column of hardware module faces, each opening
 * a full-screen panel.
 *
 * Why not one big panel with everything on it: a real unit carries 20-40
 * controls, and at 360px that is ~12px knobs against the 44px minimum this
 * codebase honours. So the rack row shows a machine's three most-used controls
 * at thumb size, and the close-up shows the rest.
 */
import { createKnob } from './knob.js';
import { MODULES, MODULE_BY_ID, paramsOf } from './modules.js';
import { openGrid } from './stepGrid.js';

const ROW_KNOBS = 3; // how many params fit on a rack face

/** Live knob registry per module, so the close-up and the rack row stay in sync. */
const liveKnobs = new Map(); // `${moduleId}:${paramKey}` -> Set<knob>

function registerKnob(modId, key, knob) {
  const k = `${modId}:${key}`;
  if (!liveKnobs.has(k)) liveKnobs.set(k, new Set());
  liveKnobs.get(k).add(knob);
  return () => liveKnobs.get(k)?.delete(knob);
}

function syncKnobs(modId, key, value, source) {
  for (const kn of liveKnobs.get(`${modId}:${key}`) ?? []) {
    if (kn !== source) kn.set(value, false);
  }
}

/** Build a knob bound to a module param: writes the store, the rack and peers. */
function boundKnob(app, mod, param, size) {
  const store = paramsOf(app.state, mod.id);
  const knob = createKnob({
    label: param.label,
    value: store[param.key] ?? param.def,
    accent: mod.accent,
    size,
    format: param.format,
    onChange: (v) => {
      store[param.key] = v;
      try { param.apply(v, app.rack?.tracks?.[mod.id], app.rack); } catch { /* pedal may be absent */ }
      syncKnobs(mod.id, param.key, v, knob);
    },
  });
  registerKnob(mod.id, param.key, knob);
  return knob;
}

// ---------------------------------------------------------------------------
// Rack overview
// ---------------------------------------------------------------------------

export function mountRack(host, app) {
  host.innerHTML = '';
  liveKnobs.clear();

  for (const mod of MODULES) {
    const row = document.createElement('div');
    row.className = 'module';
    row.style.setProperty('--accent', mod.accent);
    row.dataset.module = mod.id;

    row.innerHTML = `
      <div class="module-plate">
        <span class="module-name">${mod.name}</span>
        <span class="module-sub label">${mod.sub}</span>
      </div>
      <div class="module-knobs"></div>
      <div class="module-side">
        <button class="module-led" data-mute="${mod.id}" aria-label="mute ${mod.sub}"></button>
        <button class="module-steps" data-steps="${mod.id}" aria-label="edit ${mod.sub} steps">STEP</button>
      </div>`;

    const knobHost = row.querySelector('.module-knobs');
    for (const p of mod.params.slice(0, ROW_KNOBS)) {
      knobHost.appendChild(boundKnob(app, mod, p, 52).el);
    }

    row.querySelector('.module-plate').addEventListener('click', () => openModule(app, mod.id));
    row.querySelector('[data-steps]').addEventListener('click', (e) => {
      e.stopPropagation();
      openGrid(app, mod.id);
    });
    row.querySelector('[data-mute]').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMute(app, mod.id);
    });

    host.appendChild(row);
  }
  syncMuteLeds(app);
}

export function toggleMute(app, id) {
  const ch = (app.state.channels[id] ??= {});
  ch.active = ch.active === false;
  app.rack?.tracks?.[id]?.channel.set({ mute: !ch.active });
  syncMuteLeds(app);
}

export function syncMuteLeds(app) {
  for (const el of document.querySelectorAll('[data-mute]')) {
    const on = app.state.channels[el.dataset.mute]?.active !== false;
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(!on));
  }
}

/** Flash the accent of any module that fired on this step. */
export function pulseModules(app, step) {
  for (const mod of MODULES) {
    const ch = app.state.channels[mod.id];
    if (!ch || ch.active === false || !ch.steps?.[step]) continue;
    const row = document.querySelector(`.module[data-module="${mod.id}"]`);
    if (!row) continue;
    row.classList.add('hit');
    setTimeout(() => row.classList.remove('hit'), 70);
  }
}

// ---------------------------------------------------------------------------
// Module close-up
// ---------------------------------------------------------------------------

export function openModule(app, id) {
  const mod = MODULE_BY_ID[id];
  if (!mod) return;
  document.querySelector('.overlay')?.remove();

  const ov = document.createElement('div');
  ov.className = 'overlay module-panel';
  ov.style.setProperty('--accent', mod.accent);
  ov.innerHTML = `
    <header>
      <span class="stamp" style="color:var(--accent)">${mod.name}</span>
      <span class="label" style="color:var(--paper-2)">${mod.sub}</span>
      <button class="close" aria-label="close">X</button>
    </header>
    <div class="panel-body">
      <div class="panel-knobs"></div>
      <div class="panel-actions">
        <button class="panel-steps">EDIT STEPS</button>
        <button class="panel-mute" aria-label="mute">MUTE</button>
      </div>
    </div>`;

  const knobHost = ov.querySelector('.panel-knobs');
  const unbinds = [];
  for (const p of mod.params) {
    const knob = boundKnob(app, mod, p, 72);
    knobHost.appendChild(knob.el);
    unbinds.push(() => liveKnobs.get(`${mod.id}:${p.key}`)?.delete(knob));
  }

  ov.querySelector('.panel-steps').addEventListener('click', () => openGrid(app, mod.id));
  ov.querySelector('.panel-mute').addEventListener('click', () => toggleMute(app, mod.id));

  const close = () => {
    unbinds.forEach((f) => f());
    ov.style.animation = 'snap-in 120ms steps(2) reverse';
    setTimeout(() => ov.remove(), 120);
  };
  ov.querySelector('.close').addEventListener('click', close);

  document.body.appendChild(ov);
}
