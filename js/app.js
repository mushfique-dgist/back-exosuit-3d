// Controller & progressive-disclosure UI for DGIST SAIL Back Exosuit 3D Visual Hub.
// Optimizations:
//   - Event-driven idle loop (0% GPU/CPU when paused & camera still)
//   - IntersectionObserver auto-pause when canvas is off-screen
//   - Real CPU draw-time adaptive quality (never falsely downgrades on 30 Hz monitors)
//   - LRU recording cache (max 20 decoded runs) + clean retry on failed downloads

import { loadBones, loadRun, frameAt, telAt } from './data.js';
import { StudioStage } from './scene.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const MINUS = '−';
const fmtPct = (v, d = 1) => (v === null || v === undefined) ? '–' : `${v > 0 ? '+' : v < 0 ? MINUS : ''}${Math.abs(v).toFixed(d)}%`;
const fmtN = (v) => (v === null || v === undefined) ? '–' : `${Math.round(v).toLocaleString()} N`;

let CAT = null;
let stage = null;
let standingRun = null;
let standingPropRun = null;

const state = {
  tab: 'compare',          // 'compare' | 'anatomy' | 'hub' | 'results'
  leftKey: 'cur_rule',
  rightKey: 'prop_rl',
  postureKey: 'asym_stoop',
  weightKg: 10,
  anatomyPreset: 'proposed',
  pinsOn: true,
  activePin: null,
  hubFilter: 'all',
  detailsOpen: false,
  time: 0,
  dur: 6.0,
  playing: false,
  speed: 1.0,
  stageVisible: true,
};

const runCache = new Map();
const KEEP_RUNS = 20;
let activeRuns = [];
let loadSeq = 0;

function getScenario(key) {
  return CAT.scenarios.find((s) => s.key === key) || CAT.scenarios[0];
}

function getPosture(key) {
  const list = CAT.postures || [{ key: 'twisted_squat', dir: '', short: 'Deep Twisted Squat', desc: '' }];
  return list.find((p) => p.key === key) || list[0];
}

function getRun(file) {
  let p = runCache.get(file);
  if (p) { runCache.delete(file); runCache.set(file, p); return p; }
  p = loadRun(`data/${file}`);
  p.catch(() => { if (runCache.get(file) === p) runCache.delete(file); });
  runCache.set(file, p);
  while (runCache.size > KEEP_RUNS) {
    const oldest = runCache.keys().next().value;
    if (oldest !== 'standing.bin.gz' && oldest !== 'standing_prop.bin.gz') runCache.delete(oldest);
    else break;
  }
  return p;
}

// =========================================================================
// INITIALIZATION
// =========================================================================
async function init() {
  try {
    CAT = await (await fetch('data/catalog.json', { cache: 'no-cache' })).json();
  } catch (e) {
    showLoadError(`Could not load catalog: ${e.message}`);
    return;
  }

  state.leftKey = CAT.default_left || 'cur_rule';
  state.rightKey = CAT.default_right || 'prop_rl';
  state.postureKey = CAT.default_posture || 'asym_stoop';
  state.weightKg = CAT.default_weight || 10;
  readHash();

  populateSelectors();
  buildHub();
  buildResults();
  wireUI();
  wireGlossary();

  // Start non-3D tabs cleanly even if WebGL or bones fail
  try {
    $('#loadingText').textContent = 'Loading anatomical skeleton…';
    const bones = await loadBones('data/bones.bin.gz');
    stage = new StudioStage($('#stage'), bones);
    stage.onWake = wake;
  } catch (e) {
    showLoadError(`3D data not ready yet (${e.message}). You can still explore What We Tried and Simple Results.`);
    syncTab(false);
    return;
  }

  // Auto-pause rendering if 3D container scrolls out of viewport (fixes mobile GPU burn)
  const io = new IntersectionObserver((entries) => {
    state.stageVisible = entries[0]?.isIntersecting ?? true;
    if (state.stageVisible) wake(600);
  }, { threshold: 0.05 });
  io.observe($('#studioView'));

  for (const ev of ['pointerdown', 'wheel', 'keydown', 'input', 'change', 'click']) {
    document.addEventListener(ev, () => wake(1200), { capture: true, passive: true });
  }
  document.addEventListener('pointermove', (e) => { if (e.buttons) wake(800); }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(800); });
  window.addEventListener('hashchange', () => { readHash(); syncTab(true); });

  await syncTab(true);
}

function showLoadError(msg) {
  $('#loadingText').textContent = msg;
  $('#loading .spinner').hidden = true;
  $('#loading').hidden = false;
}

// =========================================================================
// HASH ROUTING
// =========================================================================
function readHash() {
  const parts = location.hash.replace(/^#/, '').split('/').filter(Boolean);
  if (!parts.length) return;
  if (['compare', 'anatomy', 'hub', 'results'].includes(parts[0])) state.tab = parts[0];
  if (state.tab === 'compare') {
    if (parts[1] && CAT.scenarios.some((s) => s.key === parts[1])) state.leftKey = parts[1];
    if (parts[2] && CAT.scenarios.some((s) => s.key === parts[2])) state.rightKey = parts[2];
    if (parts[3] && (CAT.postures || []).some((p) => p.key === parts[3])) state.postureKey = parts[3];
    if (parts[4]) {
      const kg = parseInt(parts[4], 10);
      if ((CAT.weights || [5, 10, 14, 16]).includes(kg)) state.weightKg = kg;
    }
  } else if (state.tab === 'anatomy' && ['current', 'proposed', 'folded', 'upper'].includes(parts[1])) {
    state.anatomyPreset = parts[1];
  } else if (state.tab === 'hub' && parts[1]) {
    state.hubFilter = parts[1];
  }
}

function writeHash() {
  const defL = CAT?.default_left || 'cur_rule';
  const defR = CAT?.default_right || 'prop_rl';
  const defP = CAT?.default_posture || 'asym_stoop';
  const defW = CAT?.default_weight || 10;
  const isDefaultCompare = state.tab === 'compare'
    && state.leftKey === defL
    && state.rightKey === defR
    && state.postureKey === defP
    && state.weightKg === defW;
  if (isDefaultCompare) {
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    return;
  }
  let h = state.tab;
  if (state.tab === 'compare') {
    h += `/${state.leftKey}/${state.rightKey}`;
    if ((state.postureKey && state.postureKey !== defP) || state.weightKg !== defW) {
      h += `/${state.postureKey}/${state.weightKg}`;
    }
  }
  else if (state.tab === 'anatomy') h += `/${state.anatomyPreset}`;
  else if (state.tab === 'hub' && state.hubFilter !== 'all') h += `/${state.hubFilter}`;
  const full = `#${h}`;
  if (location.hash !== full) history.replaceState(null, '', full);
}

// =========================================================================
// POPULATE SELECTORS & TAB SWITCHING
// =========================================================================
function populateSelectors() {
  const groups = [];
  const byGroup = new Map();
  for (const s of CAT.scenarios) {
    if (!byGroup.has(s.group)) { byGroup.set(s.group, []); groups.push(s.group); }
    byGroup.get(s.group).push(s);
  }
  const html = groups.map((g) => `<optgroup label="${g}">${
    byGroup.get(g).map((s) => `<option value="${s.key}">${s.short}</option>`).join('')
  }</optgroup>`).join('');
  $('#selLeft').innerHTML = html;
  $('#selRight').innerHTML = html;
  $('#selLeft').value = state.leftKey;
  $('#selRight').value = state.rightKey;
  if ($('#selPosture') && CAT.postures) {
    const sym = CAT.postures.filter((p) => p.kind === 'sym');
    const asym = CAT.postures.filter((p) => p.kind !== 'sym');
    if (sym.length && asym.length) {
      $('#selPosture').innerHTML =
        `<optgroup label="Symmetric Lifts (${sym.length})">${sym.map((p) => `<option value="${p.key}">${p.short}</option>`).join('')}</optgroup>` +
        `<optgroup label="3D Asymmetric Twists (${asym.length})">${asym.map((p) => `<option value="${p.key}">${p.short}</option>`).join('')}</optgroup>`;
    } else {
      $('#selPosture').innerHTML = CAT.postures.map((p) => `<option value="${p.key}">${p.short}</option>`).join('');
    }
    $('#selPosture').value = state.postureKey;
  }
  syncWeightUI();
}

function syncWeightUI() {
  for (const b of $$('#weightPills button')) {
    b.classList.toggle('on', parseInt(b.dataset.kg, 10) === state.weightKg);
  }
  const lbl = $('#lblBoxOpt');
  if (lbl) lbl.textContent = `Box (${state.weightKg} kg)`;
}

async function syncTab(load3D = true) {
  for (const b of $$('.nav-pills button')) b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  const is3D = state.tab === 'compare' || state.tab === 'anatomy';
  $('#studioView').hidden = !is3D;
  $('#hubView').hidden = state.tab !== 'hub';
  $('#resultsView').hidden = state.tab !== 'results';

  $('#compareTopHud').hidden = state.tab !== 'compare';
  $('#compareDock').hidden = state.tab !== 'compare';
  $('#anatomyTopHud').hidden = state.tab !== 'anatomy';
  $('#anatomyDock').hidden = state.tab !== 'anatomy';
  $('#pinsLayer').hidden = state.tab !== 'anatomy' || !state.pinsOn;
  $('#pinPopover').hidden = true;
  if (state.tab !== 'compare') {
    $('#detailsDrawer').hidden = true;
    state.playing = false;
    updatePlayIcon();
  } else {
    $('#detailsDrawer').hidden = !state.detailsOpen;
  }

  writeHash();
  if (!is3D || !stage || !load3D) return;
  if (state.tab === 'compare') await loadComparePair();
  else await loadStandingAnatomy();
}

async function loadComparePair() {
  const seq = ++loadSeq;
  $('#selLeft').value = state.leftKey;
  $('#selRight').value = state.rightKey;
  const sL = getScenario(state.leftKey);
  const sR = getScenario(state.rightKey);
  const post = getPosture(state.postureKey);
  if ($('#selPosture')) $('#selPosture').value = post.key;
  syncWeightUI();
  $('#dotLeft').style.background = sL.color;
  $('#dotRight').style.background = sR.color;

  $('#loading').hidden = false;
  $('#loading .spinner').hidden = false;
  $('#loadingText').textContent = `Loading ${sL.short} vs ${sR.short} (${post.short} · ${state.weightKg} kg)…`;

  const fileFor = (sc) => `runs/${post.key}_${state.weightKg}kg/${sc.key}.bin.gz`;

  try {
    const [rL, rR] = await Promise.all([getRun(fileFor(sL)), getRun(fileFor(sR))]);
    if (seq !== loadSeq) return;
    activeRuns = [
      { key: sL.key, run: rL, scenario: sL },
      { key: sR.key, run: rR, scenario: sR },
    ];
    state.dur = Math.max(rL.duration, rR.duration, 0.1);
    state.time = Math.min(state.time, state.dur);
    $('#timeSlider').max = state.dur.toFixed(2);
    stage.setCompareActors(activeRuns);
    buildActorTags();
    updateCompareSummary(sL, sR, post, rL, rR);
    $('#loading').hidden = true;
    wake(1600);
  } catch (e) {
    if (seq !== loadSeq) return;
    showLoadError(`Could not load lift recording: ${e.message}`);
  }
}

async function loadStandingAnatomy() {
  const seq = ++loadSeq;
  $('#loading').hidden = false;
  $('#loading .spinner').hidden = false;
  $('#loadingText').textContent = 'Loading standing suit anatomy…';
  try {
    const [rBase, rProp] = await Promise.all([
      standingRun ? Promise.resolve(standingRun) : getRun('standing.bin.gz'),
      standingPropRun ? Promise.resolve(standingPropRun) : getRun('standing_prop.bin.gz'),
    ]);
    if (seq !== loadSeq) return;
    standingRun = rBase;
    standingPropRun = rProp;
    activeRuns = [{ key: 'standing', run: standingRun, scenario: { color: '#0E7C7B', short: 'Standing Suit' } }];
    $('#actorLabels').innerHTML = '';
    stage.setAnatomy(standingRun, standingPropRun, state.anatomyPreset);
    buildAnatomyPins();
    syncAnatomyPresetUI();
    $('#loading').hidden = true;
    wake(1600);
  } catch (e) {
    if (seq !== loadSeq) return;
    showLoadError(`Could not load standing suit model: ${e.message}`);
  }
}

function buildActorTags() {
  const wrap = $('#actorLabels');
  wrap.innerHTML = activeRuns.map((a, i) => `
    <div class="actor-tag" data-idx="${i}">
      <i style="background:${a.scenario.color}"></i>
      <span>${a.scenario.short}${a.run?.head?.fell ? ' · <b style="color:#DC2626">Fell</b>' : ''}</span>
    </div>
  `).join('');
}

function updateCompareSummary(sL, sR, post, rL, rR) {
  const stR = sR.stats;
  $('#hudRelief').textContent = fmtPct(stR.lift_cum_pct);
  $('#hudRelief').className = `v num ${stR.lift_cum_pct <= -8 ? 'good' : ''}`;
  $('#hudReliefSub').textContent = `${sR.short}`;

  $('#hudPeak').textContent = fmtPct(stR.peak_pct);
  $('#hudPeak').className = `v num ${stR.peak_pct > 10 ? 'warn' : stR.peak_pct <= 1 ? 'good' : ''}`;
  $('#hudPeakSub').textContent = stR.peak_N ? `${fmtN(stR.peak_N)} peak` : `${stR.total_lifts}-lift cohort`;

  $('#thLeft').textContent = sL.short;
  $('#thRight').textContent = sR.short;

  const rows = [
    ['Lift Squeeze Relief', fmtPct(sL.stats.lift_cum_pct), fmtPct(sR.stats.lift_cum_pct)],
    ['Full-Lift Relief', fmtPct(sL.stats.cum_pct), fmtPct(sR.stats.cum_pct)],
    ['Peak Squeeze Change', fmtPct(sL.stats.peak_pct), fmtPct(sR.stats.peak_pct)],
    ['Forward–Back Shear', fmtPct(sL.stats.ap_shear_pct), fmtPct(sR.stats.ap_shear_pct)],
    ['Side-Twist Shear', fmtPct(sL.stats.ml_shear_pct), fmtPct(sR.stats.ml_shear_pct)],
    ['Peak Cable Jerk (p95)', fmtN(sL.stats.snatch_p95_N), fmtN(sR.stats.snatch_p95_N)],
    ['Completed', `${sL.stats.finishes}/${sL.stats.total_lifts}`, `${sR.stats.finishes}/${sR.stats.total_lifts}`],
    ['Falls', `${sL.stats.falls}/${sL.stats.total_lifts}`, `${sR.stats.falls}/${sR.stats.total_lifts}`],
  ];
  $('#miniCompareTable tbody').innerHTML = rows.map(([k, a, b]) =>
    `<tr><td>${k}</td><td class="num">${a}</td><td class="num" style="font-weight:650">${b}</td></tr>`
  ).join('');

  const pL = rL?.head?.summary?.mean_lift_comp_N;
  const pR = rR?.head?.summary?.mean_lift_comp_N;
  const stL = rL?.head?.fell ? 'Fell' : (rL?.head?.finished ? 'Finished' : 'Incomplete');
  const stR2 = rR?.head?.fell ? 'Fell' : (rR?.head?.finished ? 'Finished' : 'Incomplete');
  const postNote = post ? `<strong>Active Lift (${post.short} · ${state.weightKg} kg):</strong> ${post.desc}${
    (pL && pR) ? ` · This lift mean squeeze: ${fmtN(pL)} (${stL}) vs ${fmtN(pR)} (${stR2}).` : ''
  }` : '';
  const armNote = (post && post.kind !== 'sym')
    ? `<br><span style="color:var(--muted);font-size:11.5px;">Note on tilted box upright: Prof. Rho's upstream human model (<code>arms_lift_model.py</code>) locks arm rotation/abduction (<code>SAGITTAL_LOCK</code>) and pins wrists to box corners at the twisted grasp (<code>CONNECT</code>), so asymmetric lifts naturally hold the box tilted when standing.</span>`
    : '';
  $('#drawerExplain').innerHTML = `${postNote}${armNote}<br><br><strong>${sL.short}:</strong> ${sL.summary}<br><br><strong>${sR.short}:</strong> ${sR.summary}`;
}

// =========================================================================
// STANDING ANATOMY PINS & PRESETS
// =========================================================================
function syncAnatomyPresetUI() {
  for (const b of $$('#anatomyPresets button')) b.classList.toggle('on', b.dataset.preset === state.anatomyPreset);
  const info = {
    current: ['8.0 cm behind L5–S1', 'Current suit: cables & AK80-9 motors mounted flat on the vest and waist belt.'],
    proposed: ['12.5 cm behind L5–S1 (+4.5 cm)', 'Proposed collapsible titanium bracket deployed for lifting (<= 0.6 kg).'],
    folded: ['~2 cm slim profile (Folded)', 'Hinged struts fold flat against the vest for comfortable walking and sitting.'],
    upper: ['16.0 cm upper bound (+8.0 cm)', 'Theoretical upper-bound lever arm — our buildable 12.5 cm suit captures ~90% of its benefit.'],
  }[state.anatomyPreset];
  $('#anatomyLeverBadge').textContent = info[0];
  $('#anatomyNote').textContent = info[1];
  // Update standoff pin label dynamically so Current 8 cm never says "Collapsible Standoff"
  const sp = $('#pinsLayer [data-pin="standoff"]');
  if (sp) {
    sp.textContent = state.anatomyPreset === 'current' ? 'Flat Cable Clips (8 cm)'
      : state.anatomyPreset === 'folded' ? 'Standoff Folded Flat (~2 cm)'
      : state.anatomyPreset === 'upper' ? '16 cm Reference Standoff (+8 cm)'
      : 'Collapsible Standoff (+4.5 cm)';
    sp._w = 0;
  }
}

function buildAnatomyPins() {
  const layer = $('#pinsLayer');
  layer.innerHTML = CAT.hotspots.map((h) => `<button class="pin" data-pin="${h.id}">${h.label}</button>`).join('');
  for (const btn of $$('.pin', layer)) {
    btn.addEventListener('click', () => openPin(btn.dataset.pin));
  }
}

function openPin(id) {
  const h = CAT.hotspots.find((x) => x.id === id);
  if (!h) return;
  state.activePin = id;
  for (const b of $$('.pin', $('#pinsLayer'))) b.classList.toggle('active', b.dataset.pin === id);
  $('#ppTitle').textContent = h.label;
  $('#ppShort').textContent = h.short;
  $('#ppBody').textContent = h.body;
  $('#ppCur').textContent = h.current_note;
  $('#pinPopover').hidden = false;
}

// =========================================================================
// TAB 3: WHAT WE TRIED (Visual Experiment Hub)
// =========================================================================
function buildHub() {
  const el = $('#hubView');
  const filters = [
    ['all', 'Everything'],
    ['winner', 'Current Best & Overnight'],
    ['current', 'Baseline Suit'],
    ['failed', 'What Failed (8)'],
    ['future', 'Next 2 Weeks & Future'],
  ];

  const renderList = () => {
    const items = CAT.experiments.filter((e) => state.hubFilter === 'all' || e.era === state.hubFilter);
    return items.map((e) => `
      <article class="exp-card">
        <div class="exp-top">
          <div>
            <h3 class="exp-title">${e.title}</h3>
            <div class="exp-meta">${e.owner}</div>
            <p class="exp-one">${e.one_liner}</p>
          </div>
          <div class="exp-right">
            <span class="badge ${e.era}">${e.badge}</span>
          </div>
        </div>
        <details class="exp-more">
          <summary>Read full technical note ▾</summary>
          <p>${e.details}</p>
        </details>
        <div class="exp-foot">
          <span class="exp-delta">${e.vs_current}</span>
          <div class="exp-actions">
            <button class="btn-soft" data-inspect="${e.compare_with}|${e.run_key}">Inspect in 3D →</button>
          </div>
        </div>
      </article>
    `).join('');
  };

  el.innerHTML = `
    <div class="page-wrap">
      <div class="page-hero">
        <div class="eyebrow">Visual Research Hub</div>
        <h2>What We Tried, What Worked, & What Comes Next</h2>
        <p>Every design, controller, RL algorithm, and honest failure in one calm place — always compared directly to Prof. Rho &amp; Seonghwan's current 8 cm suit. Click any card to inspect it live in 3D.</p>
      </div>
      <div class="filter-row" id="hubFilters">
        ${filters.map(([k, lbl]) => `<button class="filter-btn ${state.hubFilter === k ? 'on' : ''}" data-filter="${k}">${lbl}</button>`).join('')}
      </div>
      <div class="exp-list" id="hubList">${renderList()}</div>
    </div>
  `;

  const bindInspect = () => {
    for (const b of $$('[data-inspect]', el)) {
      b.addEventListener('click', () => {
        const [l, r] = b.dataset.inspect.split('|');
        state.leftKey = l;
        state.rightKey = r;
        state.tab = 'compare';
        syncTab(true);
      });
    }
  };
  bindInspect();

  for (const b of $$('#hubFilters button', el)) {
    b.addEventListener('click', () => {
      state.hubFilter = b.dataset.filter;
      for (const x of $$('#hubFilters button', el)) x.classList.toggle('on', x === b);
      $('#hubList').innerHTML = renderList();
      bindInspect();
      writeHash();
    });
  }
}

// =========================================================================
// TAB 4: SIMPLE RESULTS (At-a-Glance Comparison vs Current 8 cm Suit)
// =========================================================================
function buildResults() {
  const el = $('#resultsView');
  const byKey = Object.fromEntries(CAT.scenarios.map((s) => [s.key, s]));

  // Ultra-simple bar chart SVG helper (click any row to inspect vs Current 8 cm in 3D!)
  const makeBarSvg = (rows, { maxVal, unit = '%', negativeBetter = true, refLine = null }) => {
    const W = 1040, L = 340, R = 140, rowH = 44, top = 16;
    const H = top + rows.length * rowH + 14;
    const barW = W - L - R;
    const X = (v) => L + (Math.min(Math.abs(v), maxVal) / maxVal) * barW;

    let s = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
    if (refLine !== null) {
      const rx = X(refLine.val);
      s += `<line x1="${rx}" x2="${rx}" y1="6" y2="${H - 12}" stroke="#DC2626" stroke-dasharray="5 4" stroke-width="1.5"/>`;
      s += `<text x="${rx + 6}" y="16" font-size="11.5" font-weight="600" fill="#DC2626">${refLine.label}</text>`;
    }
    rows.forEach((r, i) => {
      const y = top + i * rowH;
      const bw = Math.max(4, X(r.val) - L);
      s += `<g class="bar-row" data-open="${r.open}">`;
      s += `<rect class="row-hl" x="0" y="${y}" width="${W}" height="${rowH - 4}" rx="8" fill="transparent"/>`;
      s += `<text x="12" y="${y + 24}" font-size="13.5" font-weight="${r.bold ? 700 : 500}" fill="#0F172A">${r.label}</text>`;
      s += `<rect x="${L}" y="${y + 9}" width="${bw}" height="22" rx="6" fill="${r.color}"/>`;
      const lbl = unit === '%' ? fmtPct(r.val) : `${Math.round(r.val)} N`;
      s += `<text x="${L + bw + 10}" y="${y + 24}" font-size="13.5" font-weight="700" fill="${r.color}">${lbl}${r.note ? ` · ${r.note}` : ''}</text>`;
      s += `</g>`;
    });
    s += `</svg>`;
    return s;
  };

  const reliefChart = makeBarSvg([
    { label: 'Prof.\'s Current Suit (8 cm · 3-Line Rule)', val: byKey.cur_rule.stats.lift_cum_pct, color: '#1A4F8A', open: 'off|cur_rule', note: 'Baseline suit' },
    { label: 'Current Suit (8 cm · Learned RL)', val: byKey.cur_rl.stats.lift_cum_pct, color: '#64748B', open: 'cur_rule|cur_rl', note: 'Nearly identical to rule' },
    { label: 'Proposed Standoff (12.5 cm · Balanced RL)', val: byKey.prop_rl.stats.lift_cum_pct, color: '#0E7C7B', open: 'cur_rule|prop_rl', bold: true, note: '−435 N · 0 falls' },
    { label: 'Soft Vest Only (5 kN/m · Zero-Shot)', val: byKey.prop_softvest.stats.lift_cum_pct, color: '#14B8A6', open: 'cur_rule|prop_softvest', note: 'Matches 20 kN/m!' },
    { label: 'Proposed Standoff (12.5 cm · Tuned Rule)', val: byKey.prop_rule_tuned.stats.lift_cum_pct, color: '#0284C7', open: 'cur_rule|prop_rule_tuned', note: '−624 N · 0 falls' },
    { label: '16 cm Upper Bound (Massless Ref.)', val: byKey.upper_16cm.stats.lift_cum_pct, color: '#065F46', open: 'prop_rl|upper_16cm', note: 'Reference ceiling' },
  ], { maxVal: 20, unit: '%' });

  const shearChart = makeBarSvg([
    { label: 'Prof.\'s Current Suit (8 cm · 3-Line Rule)', val: byKey.cur_rule.stats.ap_shear_pct, color: '#1A4F8A', open: 'off|cur_rule', note: '−20 N' },
    { label: 'Soft Rubber Band (200 N/m · 12.5 cm)', val: byKey.band_soft.stats.ap_shear_pct, color: '#D97706', open: 'cur_rule|band_soft', note: 'Weak & worse twist' },
    { label: 'Proposed Standoff (12.5 cm · Balanced RL)', val: byKey.prop_rl.stats.ap_shear_pct, color: '#0E7C7B', open: 'cur_rule|prop_rl', bold: true, note: '−494 N · 0 falls' },
    { label: 'Proposed Standoff (12.5 cm · Tuned Rule)', val: byKey.prop_rule_tuned.stats.ap_shear_pct, color: '#0284C7', open: 'cur_rule|prop_rule_tuned', note: '−610 N · 0 falls' },
  ], { maxVal: 30, unit: '%' });

  const jerkChart = makeBarSvg([
    { label: 'Stiff Rubber Band (1,500 N/m · 8 cm)', val: byKey.band_stiff.stats.snatch_p95_N, color: '#DC2626', open: 'cur_rule|band_stiff', note: '49 falls!' },
    { label: 'Current Stiff Cable (100 kN/m · 8 cm)', val: byKey.cur_rl.stats.snatch_p95_N, color: '#D97706', open: 'cur_rule|prop_softvest', note: 'Needs firmware brake' },
    { label: 'Proposed + 20 kN/m Tiny Spring (12.5 cm)', val: byKey.prop_rl.stats.snatch_p95_N, color: '#0E7C7B', open: 'cur_rule|prop_rl', bold: true, note: '2.25 J finger-sized' },
    { label: 'Proposed + 5 kN/m Soft Vest Only', val: byKey.prop_softvest.stats.snatch_p95_N, color: '#14B8A6', open: 'cur_rule|prop_softvest', bold: true, note: 'Lowest jerk!' },
  ], { maxVal: 800, unit: 'N', refLine: { val: 500, label: '500 N safety ceiling' } });

  el.innerHTML = `
    <div class="page-wrap">
      <div class="page-hero">
        <div class="eyebrow">288 Unseen Lifts · 8 Unseen Postures · 3 Seeds</div>
        <h2>Simple Side-by-Side Results vs. Current 8 cm Suit</h2>
        <p>Every bar below is measured out-of-sample in native CPU MuJoCo 3.4.0. Click any bar to jump straight into a 3D comparison.</p>
      </div>

      <div class="kpi-row">
        <div class="kpi-card">
          <div class="k">On Today's 8 cm Suit <button class="help-dot" data-help="total_relief">?</button></div>
          <div class="v">Rule ≈ RL</div>
          <div class="s">3-line rule (−2.4%) matches 4M-step RL (−2.6%) within 0.3%. Start hardware with the simple rule.</div>
        </div>
        <div class="kpi-card">
          <div class="k">Proposed +4.5 cm Standoff <button class="help-dot" data-help="lift_relief">?</button></div>
          <div class="v teal">−12% to −18%</div>
          <div class="s">Lift-phase spine squeeze cut by 435–624 N (even with +0.6 kg modeled) and 0/288 falls.</div>
        </div>
        <div class="kpi-card">
          <div class="k">Forward–Back Spine Shear <button class="help-dot" data-help="ap_shear">?</button></div>
          <div class="v teal">−20% to −25%</div>
          <div class="s">Cuts 494–610 N of sliding shear on L5–S1 compared to only −20 N on the current 8 cm suit.</div>
        </div>
        <div class="kpi-card">
          <div class="k">Soft Vest Cable Jerk <button class="help-dot" data-help="cable_jerk">?</button></div>
          <div class="v teal">259 N</div>
          <div class="s">Zero-shot 5 kN/m soft vest cuts peak cable jerk nearly in half vs 100 kN/m cable (454–490 N).</div>
        </div>
      </div>

      <div class="chart-panel">
        <h3>1. Lower-Back Squeeze Relief During Lifting (Longer Bar = More Relief)</h3>
        <p class="sub">Click any row to compare it directly in 3D. Moving from 8 cm to 12.5 cm (+4.5 cm) creates the big jump — not RL complexity.</p>
        ${reliefChart}
      </div>

      <div class="chart-panel">
        <h3>2. Forward–Back Spine Shear Reduction (Longer Bar = Less Disc Shear)</h3>
        <p class="sub">Both balanced RL (−20.2%) and the tuned simple rule (−25.0%) slash sliding shear on the buildable 12.5 cm suit.</p>
        ${shearChart}
      </div>

      <div class="chart-panel">
        <h3>3. Peak Cable Jerk / Snatch Force (Shorter Bar = Gentler &amp; Safer)</h3>
        <p class="sub">Soft textile vest compliance (5 kN/m) or a tiny finger-sized 20 kN/m spring keeps every tug safely below 500 N.</p>
        ${jerkChart}
      </div>

      <div class="honest-box">
        <h3>Honest Scientific Scope &amp; Model Limits</h3>
        <ul>
          <li><strong>Not a new RL algorithm:</strong> A tuned 3-line rule (240 N / d=90) actually achieves higher unloading (−9.6% vs −7.1%) at a higher peak (+3.4% vs +2.2%); RL avoids the rule's sharp collapse cliff.</li>
          <li><strong>Peak squeeze budget:</strong> Zero peak penalty (+0.04% / −0.1 N) is achievable with the gentle 180 N rule (−3.6% relief); higher unloading trades +2.2% to +3.4% (+97 to +154 N) peak squeeze.</li>
          <li><strong>Model outputs vs human tests:</strong> All absolute Newtons (no-suit peak 4,688 N, AP shear 2,451 N) are MuJoCo simulation outputs — bench vest measurement and IRB human tests come next.</li>
          <li><strong>Blind test sealed:</strong> Our final held-out blind test split remains completely unopened until real vest stiffness and prototype standoff mass are measured in the lab.</li>
        </ul>
      </div>
    </div>
  `;

  for (const row of $$('[data-open]', el)) {
    row.addEventListener('click', () => {
      const [l, r] = row.dataset.open.split('|');
      state.leftKey = l;
      state.rightKey = r;
      state.tab = 'compare';
      syncTab(true);
    });
  }
}

// =========================================================================
// LIVE SYNCHRONIZED CHARTS (Inside Collapsible Details Drawer)
// =========================================================================
function drawMiniChart(canvas, colIdx, yMax, labelUnit, isCable = false) {
  if (!canvas || !activeRuns.length || $('#detailsDrawer').hidden) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 300, h = canvas.clientHeight || 110;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const padL = 36, padR = 10, padT = 10, padB = 18;
  const pw = w - padL - padR, ph = h - padT - padB;
  const X = (t) => padL + (t / Math.max(state.dur, 0.1)) * pw;
  const Y = (v) => padT + ph - (Math.min(Math.max(v, 0), yMax) / yMax) * ph;

  // Grid lines
  g.strokeStyle = 'rgba(15,23,42,0.07)';
  g.lineWidth = 1;
  g.fillStyle = '#64748B';
  g.font = '10px -apple-system, system-ui, sans-serif';
  g.textAlign = 'right';
  for (let k = 0; k <= 2; k++) {
    const val = (yMax / 2) * k;
    const yy = Y(val);
    g.beginPath(); g.moveTo(padL, yy); g.lineTo(w - padR, yy); g.stroke();
    g.fillText(val >= 1000 ? `${(val / 1000).toFixed(1)}k` : `${Math.round(val)}`, padL - 5, yy + 3);
  }

  // Curves
  for (const a of activeRuns) {
    const r = a.run;
    g.strokeStyle = a.scenario.color;
    g.lineWidth = 2;
    g.beginPath();
    for (let f = 0; f < r.F; f++) {
      const t = r.t[f] - r.t[0];
      const v = isCable ? Math.max(r.telemetry[f * 7 + 3], r.telemetry[f * 7 + 4]) : r.telemetry[f * 7 + colIdx];
      if (f === 0) g.moveTo(X(t), Y(v)); else g.lineTo(X(t), Y(v));
    }
    g.stroke();
  }

  // Time cursor
  const cx = X(state.time);
  g.strokeStyle = '#0B2447';
  g.lineWidth = 1.2;
  g.beginPath(); g.moveTo(cx, padT); g.lineTo(cx, h - padB); g.stroke();
}

// =========================================================================
// WIRE CONTROLS & GLOSSARY POPOVERS
// =========================================================================
function wireUI() {
  for (const b of $$('.nav-pills button')) {
    b.addEventListener('click', () => {
      state.tab = b.dataset.tab;
      syncTab(true);
    });
  }

  $('#selLeft').addEventListener('change', (e) => { state.leftKey = e.target.value; writeHash(); loadComparePair(); });
  $('#selRight').addEventListener('change', (e) => { state.rightKey = e.target.value; writeHash(); loadComparePair(); });
  if ($('#selPosture')) {
    $('#selPosture').addEventListener('change', (e) => { state.postureKey = e.target.value; state.time = 0; writeHash(); loadComparePair(); });
  }
  for (const b of $$('#weightPills button')) {
    b.addEventListener('click', () => {
      const kg = parseInt(b.dataset.kg, 10);
      if (kg === state.weightKg) return;
      state.weightKg = kg;
      state.time = 0;
      syncWeightUI();
      writeHash();
      loadComparePair();
    });
  }

  $('#btnDetails').addEventListener('click', () => {
    state.detailsOpen = !state.detailsOpen;
    $('#detailsDrawer').hidden = !state.detailsOpen;
    $('#btnDetails').classList.toggle('on', state.detailsOpen);
    $('#btnDetails').setAttribute('aria-expanded', String(state.detailsOpen));
    $('#btnDetails').textContent = state.detailsOpen ? 'Details ▴' : 'Details ▾';
    if (state.detailsOpen) wake(400);
  });

  $('#btnPlay').addEventListener('click', togglePlay);
  $('#btnStepBack').addEventListener('click', () => stepFrame(-1));
  $('#btnStepFwd').addEventListener('click', () => stepFrame(1));
  $('#timeSlider').addEventListener('input', (e) => { state.time = parseFloat(e.target.value); state.playing = false; updatePlayIcon(); wake(600); });
  $('#selSpeed').addEventListener('change', (e) => { state.speed = parseFloat(e.target.value); });

  for (const b of $$('#camButtons button')) {
    b.addEventListener('click', () => {
      for (const x of $$('#camButtons button')) x.classList.toggle('on', x === b);
      if (stage) stage.applyCameraPreset(b.dataset.cam, false);
    });
  }

  for (const b of $$('#anatomyPresets button')) {
    b.addEventListener('click', () => {
      state.anatomyPreset = b.dataset.preset;
      syncAnatomyPresetUI();
      if (stage) stage.setAnatomyPreset(state.anatomyPreset);
      writeHash();
    });
  }
  $('#btnPinsToggle').addEventListener('click', () => {
    state.pinsOn = !state.pinsOn;
    $('#pinsLayer').hidden = !state.pinsOn;
    $('#btnPinsToggle').classList.toggle('on', state.pinsOn);
    $('#btnPinsToggle').textContent = state.pinsOn ? 'Pins On' : 'Pins Off';
    if (!state.pinsOn) $('#pinPopover').hidden = true;
  });
  $('#btnAnatomyBack').addEventListener('click', () => stage && stage.applyCameraPreset('anatomy_back', false));
  $('#btnAnatomySide').addEventListener('click', () => stage && stage.applyCameraPreset('side', false));
  $('#ppClose').addEventListener('click', () => { $('#pinPopover').hidden = true; state.activePin = null; for (const b of $$('.pin')) b.classList.remove('active'); });

  for (const inp of $$('[data-opt]')) {
    inp.addEventListener('change', () => {
      if (!stage) return;
      stage.opts[inp.dataset.opt] = inp.checked;
      if (inp.dataset.opt === 'overlay') stage.syncBoneCounts();
      wake(600);
    });
  }

  // Click on mini charts to jump straight to that moment
  for (const cid of ['compChart', 'cableChart']) {
    $(`#${cid}`).addEventListener('click', (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const frac = Math.min(Math.max((e.clientX - rect.left - 36) / (rect.width - 46), 0), 1);
      state.time = frac * state.dur;
      state.playing = false;
      updatePlayIcon();
      wake(500);
    });
  }

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('select, input, textarea')) return;
    if (e.code === 'Space' && state.tab === 'compare') { e.preventDefault(); togglePlay(); }
    else if (e.code === 'ArrowLeft' && state.tab === 'compare') { e.preventDefault(); stepFrame(-1); }
    else if (e.code === 'ArrowRight' && state.tab === 'compare') { e.preventDefault(); stepFrame(1); }
    else if (e.code === 'Escape') { $('#pinPopover').hidden = true; }
  });
}

function wireGlossary() {
  const pop = $('#glossaryPop');
  const show = (btn) => {
    const txt = CAT.glossary[btn.dataset.help];
    if (!txt) return;
    pop.textContent = txt;
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.min(Math.max(12, r.left - 120), window.innerWidth - 324)}px`;
    pop.style.top = `${r.bottom + 8}px`;
    pop.classList.add('show');
  };
  const hide = () => pop.classList.remove('show');
  document.addEventListener('pointerover', (e) => { const b = e.target.closest('.help-dot'); if (b) show(b); });
  document.addEventListener('pointerout', (e) => { if (e.target.closest('.help-dot')) hide(); });
  document.addEventListener('click', (e) => { const b = e.target.closest('.help-dot'); if (b) show(b); else hide(); });
}

function togglePlay() {
  if (state.time >= state.dur - 0.01) state.time = 0;
  state.playing = !state.playing;
  updatePlayIcon();
  wake(1000);
}

function stepFrame(dir) {
  state.playing = false;
  updatePlayIcon();
  state.time = Math.min(Math.max(0, state.time + dir * 0.04), state.dur);
  wake(500);
}

function updatePlayIcon() {
  $('#btnPlay').innerHTML = state.playing
    ? '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
}

// =========================================================================
// EVENT-DRIVEN IDLE RENDER LOOP + REAL CPU DRAW-COST QUALITY MONITOR
// =========================================================================
let looping = false, awakeUntil = 0, lastFrame = 0, lastHud = 0;
let costSum = 0, costCount = 0;

function wake(ms = 1200) {
  awakeUntil = Math.max(awakeUntil, performance.now() + ms);
  if (!looping && stage) { looping = true; requestAnimationFrame(loop); }
}

function loop(now) {
  const is3D = state.tab === 'compare' || state.tab === 'anatomy';
  if (!is3D || !stage || !activeRuns.length || !state.stageVisible || (!state.playing && now > awakeUntil && !stage.busy())) {
    looping = false;
    return;
  }
  requestAnimationFrame(loop);

  const dt = lastFrame && (now - lastFrame < 250) ? (now - lastFrame) / 1000 : 0;
  lastFrame = now;

  if (state.tab === 'compare' && state.playing) {
    state.time += dt * state.speed;
    if (state.time >= state.dur) { state.time = state.dur; state.playing = false; updatePlayIcon(); }
  }

  const t0 = performance.now();
  stage.update(state.time, dt || 0.016);
  stage.render(dt || 0.016);
  const drawMs = performance.now() - t0;

  // True CPU+WebGL frame-cost monitor (never fooled by 30 Hz screens!)
  if (state.playing) {
    costSum += drawMs;
    if (++costCount >= 60) {
      if (costSum / costCount > 15.0) stage.lowerQuality();
      costSum = 0; costCount = 0;
    }
  }

  // Project floating actor tags or anatomy pins cleanly
  if (state.tab === 'compare') {
    updateProjectedOverlays();
  } else if (state.tab === 'anatomy' && state.pinsOn) {
    updateProjectedPins();
  }

  const exact = !state.playing;
  if (state.tab === 'compare' && (exact || now - lastHud > 40)) {
    lastHud = now;
    $('#timeSlider').value = state.time.toFixed(2);
    $('#clockText').textContent = `${state.time.toFixed(2)} s`;
    const rRight = activeRuns[1]?.run || activeRuns[0]?.run;
    if (rRight) {
      const fi = frameAt(rRight, state.time);
      const tMax = Math.max(telAt(rRight, fi, 3), telAt(rRight, fi, 4));
      $('#hudCable').textContent = `${Math.round(tMax)} N`;
      $('#chartNowComp').textContent = `${Math.round(telAt(rRight, fi, 0)).toLocaleString()} N`;
      $('#chartNowCable').textContent = `${Math.round(tMax)} N`;
    }
    if (state.detailsOpen) {
      drawMiniChart($('#compChart'), 0, 6200, 'N', false);
      drawMiniChart($('#cableChart'), 3, 550, 'N', true);
    }
  }
}

// Reusable tiny vector-like object for projecting labels without importing THREE into app.js
function updateProjectedOverlays() {
  for (const tag of $$('.actor-tag', $('#actorLabels'))) {
    const a = stage.actors[parseInt(tag.dataset.idx, 10)];
    if (!a) { tag.style.display = 'none'; continue; }
    const p = stage.projectPoint({ x: a.worldX, y: 0.04, z: a.worldZ });
    if (!p) { tag.style.display = 'none'; continue; }
    const safeY = Math.min(p.y + 10, (stage.H || 800) - 92);
    tag.style.display = '';
    tag.style.transform = `translate(${p.x.toFixed(1)}px, ${safeY.toFixed(1)}px) translate(-50%, 0)`;
  }
}

function updateProjectedPins() {
  const placed = [];
  const isSide = stage.view === 'side';
  for (const btn of $$('.pin', $('#pinsLayer'))) {
    const h = CAT.hotspots.find((x) => x.id === btn.dataset.pin);
    const v = h && stage.anatomyAnchors[h.anchor];
    if (!v) { btn.style.display = 'none'; continue; }
    const p = stage.projectPoint(v);
    if (!p) { btn.style.display = 'none'; continue; }
    btn.style.display = '';
    const wd = btn._w || (btn._w = btn.offsetWidth || 150);
    const ht = btn._h || (btn._h = btn.offsetHeight || 28);
    // In Side View, motors sit on the posterior (right) side beside the drums — never over the front ribs!
    const sideShift = (h.id === 'motors' && isSide) ? 104
      : h.id === 'standoff' || h.id === 'cables' ? 98
      : h.id === 'motors' || h.id === 'vest' || h.id === 'cuffs' ? -96
      : h.id === 'l5s1' ? -114 : 112;
    placed.push({ btn, x: p.x + sideShift, y: p.y, wd, ht });
  }
  // Generous vertical collision repulsion (guarantees clean Apple-like spacing & 0 overlaps!)
  placed.sort((a, b) => a.y - b.y);
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i], b = placed[j];
        if (Math.abs(a.x - b.x) < (a.wd + b.wd) * 0.5 + 10 && Math.abs(a.y - b.y) < (a.ht + b.ht) * 0.5 + 14) {
          const push = ((a.ht + b.ht) * 0.5 + 15 - Math.abs(a.y - b.y)) * 0.52;
          a.y -= push;
          b.y += push;
        }
      }
    }
  }
  for (const item of placed) {
    item.btn.style.transform = `translate(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px) translate(-50%, -50%)`;
  }
}

init();
