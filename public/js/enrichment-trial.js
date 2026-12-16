// Professional Enrichment → Trial editor. Shows how the fund could work with
// the app as the record. Sandbox: the Sheet, the All tab and My Enrichment
// never read from it. Server side: functions/api/enrichment/treasury/trial.js.

let state = null;
let year = null;
let openId = null;      // person being edited, 'new', or null for the list
let previewing = false; // showing openId's page as the pastor would see it
let settings = null;    // rules text and contact email, for the preview
let search = '';
let layout = localStorage.getItem('enrt-layout') === 'grid' ? 'grid' : 'list';
let sort = { key: 'name', dir: 1 };   // spreadsheet view
let body, h;            // h = helpers from enrichment.js { api, esc, money, errBox, fmtDate, pastorSections, ceuLabel, ceuClass }

export async function renderTrialEditor(el, helpers) {
  body = el;
  h = helpers;
  try {
    [state, settings] = await Promise.all([h.api('/treasury/trial'), h.api('/treasury/settings')]);
  } catch (err) {
    body.innerHTML = h.errBox(err.message);
    return;
  }
  if (!el.isConnected) return;   // switched tabs while loading
  year ??= Math.min(Math.max(new Date().getFullYear(), state.firstYear), state.lastYear);
  draw();
}

// Today when it falls in the chosen year, else that year's January 1.
function defaultDate() {
  const today = new Date().toLocaleDateString('en-CA');   // YYYY-MM-DD, local
  return today.startsWith(String(year)) ? today : `${year}-01-01`;
}

const dateLimits = () => `min="${state.firstYear}-01-01" max="${state.lastYear}-12-31"`;
const hasCeus = () => year >= state.ceuYear;   // 2026 just draws down the starting balance

const $ = id => document.getElementById(id);
const dollars = cents => (cents / 100).toFixed(2);
const years = () => Array.from({ length: state.lastYear - state.firstYear + 1 }, (_, i) => state.firstYear + i);

// Changes go out one at a time, in order, so an older answer can never
// overwrite a newer one. Resolves to whether anything actually changed
// (every real change is logged).
let queue = Promise.resolve();
function post(payload) {
  const run = queue.then(async () => {
    const lastLog = state.log[0]?.id;
    state = await h.api('/treasury/trial', { method: 'POST', body: payload });
    return !state.log.length || state.log[0].id !== lastLog;
  });
  queue = run.catch(() => {});
  return run;
}

// Sends one change, then redraws from the server's answer.
// `done` is the confirmation shown once the server has accepted it.
async function change(btn, payload, done, after) {
  const label = btn.textContent;
  btn.disabled = true;
  if (btn.classList.contains('support-btn')) btn.textContent = 'Saving…';
  $('enrt-error')?.remove();
  try {
    const changed = await post(payload);
    after?.();
    if (body.isConnected) draw();
    toast(changed ? done : 'No changes to save');
  } catch (err) {
    btn.disabled = false;
    btn.textContent = label;
    btn.closest('.support-section').insertAdjacentHTML('beforeend', `<div id="enrt-error">${h.errBox(err.message)}</div>`);
  }
}

let toastTimer = null;
function toast(message, ms = 3000) {
  let el = $('enrt-toast');
  if (!el) {
    document.body.insertAdjacentHTML('beforeend', '<div id="enrt-toast" class="enrt-toast" role="status"></div>');
    el = $('enrt-toast');
  }
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

function confirmTap(btn, run) {
  btn.addEventListener('click', () => {
    if (btn.dataset.armed === '1') { run(); return; }
    btn.dataset.armed = '1';
    btn.textContent = 'Tap again to confirm';
  });
}

function draw() {
  const banner = `
    <div class="enrt-banner"><strong>Trial only.</strong> Nothing here changes the Sheet, the All tab, or what pastors see. The fund rules are still waiting on Treasury's confirmation.</div>`;
  if (openId === 'new') return drawNew(banner);
  const p = openId && state.people.find(x => x.id === openId);
  if (p) return previewing ? drawPreview(p) : drawPerson(banner, p);
  openId = null;
  previewing = false;
  if (!state.people.length) return drawStart(banner);
  drawPeople(banner);
}

function drawStart(banner) {
  body.innerHTML = `${banner}
    <div class="support-section">
      <div class="support-section-title">What if the app were the record?</div>
      <p class="support-section-desc">Treasury would enter two things: whether the CEUs were completed, and money spent. The app would work out accruals, the cap and each year's carryover, and keep a history of who changed what.</p>
      <div class="detail-cta-row enrt-btns">
        <button type="button" class="support-btn" data-start="copy">Start with the current 2026 balances</button>
        <button type="button" class="support-btn support-btn-alt" data-start="sample">Start with made-up people</button>
      </div>
      <p class="support-section-desc">The first choice makes a separate trial copy of the real balances, visible only to Treasury. Choose made-up people for showing it to anyone else.</p>
    </div>`;
  body.querySelectorAll('[data-start]').forEach(b => b.addEventListener('click', () =>
    change(b, { action: 'start', from: b.dataset.start }, 'Trial started')));
}

const yearPicker = () => `
  <label class="enrt-year">Year
    <select id="enrt-year" class="search-input">${years().map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>
  </label>`;

function wireYear() {
  $('enrt-year').addEventListener('change', e => { year = Number(e.target.value); draw(); });
}

const fromLabel = () => (hasCeus() ? `From ${year - 1}` : 'Starting balance');

const ceuPill = done => (done === null ? '' : `<span class="enr-pill ${done ? 'enr-pill-ok' : 'enr-pill-warn'}">${done ? 'CEUs ✓' : 'No CEUs'}</span>`);

// People ─────────────────────────────────────────────────────────────────────
function summaryHtml() {
  const cols = state.people.map(p => p.years[year]);
  const sum = k => cols.reduce((t, y) => t + y[k], 0);
  return `
    <table class="enr-table">
      <tr><th>Added in ${year}</th><th>Spent</th><th>Over cap, lost</th><th>Total balance</th></tr>
      <tr><td>${h.money(sum('added'))}</td><td>${h.money(sum('spent'))}</td><td>${h.money(sum('lost'))}</td><td><strong>${h.money(sum('balance'))}</strong></td></tr>
    </table>
    <p class="support-section-desc">${hasCeus() ? `${cols.filter(y => y.ceus).length} of ${cols.length} people have their ${year} CEUs. ` : `${year} starts from the balance Treasury already has, so only add spending that isn't in it yet. `}${cols.filter(y => y.balance < 0).length} have a balance below zero.</p>`;
}

function drawPeople(banner) {
  const capYear = Math.max(year, state.ceuYear);
  const cap = state.people[0].years[capYear].cap;
  const r = state.rules;
  body.innerHTML = `${banner}
    ${yearPicker()}
    <div class="support-section" id="enrt-summary">${summaryHtml()}</div>
    <div class="sort-toggle">
      ${[['list', 'List'], ['grid', 'Spreadsheet']].map(([k, label]) => `<button type="button" class="sort-btn ${layout === k ? 'active' : ''}" data-layout="${k}" aria-pressed="${layout === k}">${label}</button>`).join('')}
    </div>
    <input type="search" id="enrt-search" class="search-input" placeholder="Search by name" autocomplete="off" value="${h.esc(search)}">
    <div id="enrt-list"></div>
    <div class="detail-cta-row enrt-btns">
      <button type="button" class="support-btn" id="enrt-add">Add a person</button>
      <button type="button" class="support-btn support-btn-alt" id="enrt-export">Download ${year} as CSV</button>
    </div>
    <div class="enrt-panels">
    <div class="support-section">
      <div class="support-section-title">Rules used in this trial</div>
      <p class="support-section-desc">Completing the year's ${state.ceusNeeded} CEUs adds the yearly benefit. The most that can carry into a year is the benefits of the ${r.capYears} years before it: ${h.money(cap)} for ${capYear}. Anything over that is lost. Change the numbers to see the effect on everyone.</p>
      <label class="support-section-desc" for="enrt-benefit">Yearly benefit from ${state.ceuYear} ($500 before that)</label>
      <input type="text" inputmode="decimal" id="enrt-benefit" class="search-input" value="${dollars(r.benefitCents)}">
      <label class="support-section-desc" for="enrt-capyears">Years that can accumulate</label>
      <input type="number" min="1" max="10" id="enrt-capyears" class="search-input" value="${r.capYears}">
      <div class="detail-cta-row"><button type="button" class="support-btn" id="enrt-rules">Recalculate</button></div>
    </div>
    <div class="support-section">
      <div class="support-section-title">Recent changes</div>
      <div id="enrt-recent">${historyHtml(state.log.slice(0, 15), true)}</div>
    </div>
    <div class="support-section">
      <div class="support-section-title">Start over</div>
      <p class="support-section-desc">Erases everything in this trial, for every Treasury user. The Sheet and the app's real copy stay as they are.</p>
      <div class="detail-cta-row"><button type="button" class="support-btn support-btn-alt" id="enrt-reset">Erase the trial</button></div>
    </div>
    </div>`;

  wireYear();
  body.querySelectorAll('[data-layout]').forEach(b => b.addEventListener('click', () => {
    layout = b.dataset.layout;
    localStorage.setItem('enrt-layout', layout);
    draw();
  }));
  $('enrt-search').addEventListener('input', e => { search = e.target.value; drawList(); });
  $('enrt-add').addEventListener('click', () => { openId = 'new'; draw(); });
  $('enrt-export').addEventListener('click', exportCsv);
  $('enrt-rules').addEventListener('click', e => change(e.currentTarget, {
    action: 'rules', benefit: $('enrt-benefit').value, capYears: Number($('enrt-capyears').value),
  }, 'Rules saved and balances recalculated'));
  confirmTap($('enrt-reset'), () => change($('enrt-reset'), { action: 'reset' }, 'Trial erased', () => { search = ''; }));
  drawList();
}

function drawList() {
  const q = search.trim().toLowerCase();
  const people = state.people.filter(p => p.name.toLowerCase().includes(q));
  if (layout === 'grid' && people.length) return drawGrid(people);
  $('enrt-list').innerHTML = people.map(p => {
    const y = p.years[year];
    return `
      <button type="button" class="list-item enrt-person" data-person="${p.id}">
        <span class="item-name">${h.esc(p.name)}</span>
        <span class="item-sub"><span class="${y.balance < 0 ? 'enrt-neg' : ''}">${h.money(y.balance)}</span> ${hasCeus() ? '· ' : ''}${ceuPill(y.ceus)}${y.lost > 0 ? ' <span class="enr-pill enr-pill-cap">Over cap</span>' : ''}</span>
      </button>`;
  }).join('') || '<p class="support-section-desc">No matches.</p>';
  wireOpen();
}

const wireOpen = () => $('enrt-list').querySelectorAll('[data-person]').forEach(b => b.addEventListener('click', () => {
  openId = Number(b.dataset.person);
  draw();
}));

// Spreadsheet ────────────────────────────────────────────────────────────────
// CEUs are ticked, spending is added from the Spent cell; the rest is worked out. Cells are updated in
// place after a save so typing is never interrupted.
const GRID = [
  { key: 'name', label: () => 'Name' },
  { key: 'from', label: () => fromLabel(), value: y => y.carriedIn + y.lost },
  { key: 'lost', label: () => 'Over cap', ceuYears: true, value: y => -y.lost || 0 },
  { key: 'ceus', label: () => 'CEUs', ceuYears: true },
  { key: 'added', label: () => 'Added', ceuYears: true, value: y => y.added },
  { key: 'spent', label: () => 'Spent' },
  { key: 'balance', label: () => 'Balance', value: y => y.balance },
];
const gridCols = () => GRID.filter(c => hasCeus() || !c.ceuYears);
const gridCol = key => GRID.find(c => c.key === key);

function drawGrid(people) {
  if (!gridCols().some(c => c.key === sort.key)) sort = { key: 'name', dir: 1 };
  const col = gridCol(sort.key);
  const rank = p => (col.value ? col.value(p.years[year]) : p.years[year][col.key]);
  const rows = [...people].sort((a, b) => sort.dir * (sort.key === 'name' ? a.name.localeCompare(b.name) : rank(a) - rank(b)));
  $('enrt-list').innerHTML = `
    <p class="support-section-desc">${hasCeus() ? 'Tick CEUs when both are completed; it saves right away. ' : ''}Tap a Spent amount to add spending. Tap a name for details and history.</p>
    <div class="enrt-grid-wrap">
      <table class="enrt-grid">
        <thead><tr>${gridCols().map(c => `<th aria-sort="${sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${c.key}">${c.label()}${sort.key === c.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}</tr></thead>
        <tbody>${rows.map(p => `
          <tr data-row="${p.id}">${gridCols().map(c => {
            if (c.key === 'name') return `<th scope="row"><button type="button" data-person="${p.id}">${h.esc(p.name)}</button></th>`;
            if (c.key === 'ceus') return `<td class="enrt-edit enrt-check"><label><input type="checkbox" data-cell="ceus" aria-label="${h.esc(p.name)}, ${year} CEUs completed"></label></td>`;
            if (c.key === 'spent') return `<td class="enrt-edit"><button type="button" data-cell="spent" title="Add spending"><span></span> +</button></td>`;
            return `<td data-calc="${c.key}"></td>`;
          }).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>`;
  refreshGrid();
  wireOpen();
  $('enrt-list').querySelectorAll('[data-sort]').forEach(b => b.addEventListener('click', () => {
    const key = b.dataset.sort;
    sort = { key, dir: sort.key === key ? -sort.dir : 1 };
    drawList();
  }));
  $('enrt-list').querySelectorAll('[data-cell="ceus"]').forEach(wireCeus);
  $('enrt-list').querySelectorAll('[data-cell="spent"]').forEach(wireSpent);
}

const cellPerson = el => state.people.find(p => p.id === Number(el.closest('tr').dataset.row));

function refreshGrid() {
  const grid = body.querySelector('.enrt-grid');
  if (!grid) return;
  const byId = new Map(state.people.map(p => [p.id, p]));
  grid.querySelectorAll('tbody tr').forEach(tr => {
    const y = byId.get(Number(tr.dataset.row))?.years[year];
    if (!y) return;
    tr.querySelectorAll('[data-calc]').forEach(td => {
      const v = gridCol(td.dataset.calc).value(y);
      td.textContent = h.money(v);
      td.classList.toggle('enrt-neg', v < 0);
    });
    const ceus = tr.querySelector('[data-cell="ceus"]');
    if (ceus && !ceus.dataset.pending) ceus.checked = y.ceus;
    tr.querySelector('[data-cell="spent"] span').textContent = h.money(y.spent);
  });
  $('enrt-summary').innerHTML = summaryHtml();
  $('enrt-recent').innerHTML = historyHtml(state.log.slice(0, 15), true);
}

// Enter and the arrow keys move up and down a column.
function moveFrom(cell, step) {
  const all = [...body.querySelectorAll(`[data-cell="${cell.dataset.cell}"]`)];
  const next = all[all.indexOf(cell) + step];
  if (next) next.focus(); else cell.blur();
}

function wireCeus(box) {
  box.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); moveFrom(box, e.shiftKey ? -1 : 1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveFrom(box, 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveFrom(box, -1); }
  });
  box.addEventListener('change', () => saveCeus(box));
}

async function saveCeus(box) {
  const p = cellPerson(box);
  if (!p) return;
  const token = String(Date.now() + Math.random());
  box.dataset.pending = token;
  let message, ms;
  try {
    message = await post({ action: 'ceus', id: p.id, year, done: box.checked }) ? `Saved ${p.name}` : 'No changes to save';
  } catch (err) {
    message = `${p.name} not saved: ${err.message}`;
    ms = 7000;
  }
  if (box.dataset.pending === token) delete box.dataset.pending;
  refreshGrid();
  toast(message, ms);
}

// Spent opens a line under the person asking for the same three things as
// their own page, so every expense says when and what for.
function wireSpent(btn) {
  btn.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveFrom(btn, 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveFrom(btn, -1); }
  });
  btn.addEventListener('click', () => {
    const row = btn.closest('tr');
    const wasOpen = row.nextElementSibling?.classList.contains('enrt-entry-row');
    body.querySelector('.enrt-entry-row')?.remove();
    if (wasOpen) return;
    const p = cellPerson(btn);
    row.insertAdjacentHTML('afterend', `
      <tr class="enrt-entry-row"><td colspan="${gridCols().length}"><form class="enrt-entry" novalidate>
        <label>Date<input type="date" name="date" class="search-input" ${dateLimits()} value="${defaultDate()}"></label>
        <label>Amount<input type="text" name="amount" inputmode="decimal" autocomplete="off" class="search-input" placeholder="0.00"></label>
        <label class="enrt-entry-note">What it was for<input type="text" name="note" maxlength="300" class="search-input"></label>
        <button type="submit" class="support-btn msg-row-btn">Add spending</button>
        <button type="button" class="support-btn support-btn-alt msg-row-btn" data-cancel>Cancel</button>
        <div class="enr-inline-error" role="alert"></div>
      </form></td></tr>`);
    const entry = row.nextElementSibling;
    const form = entry.querySelector('form');
    const field = name => form.querySelector(`[name="${name}"]`);
    const close = () => { entry.remove(); btn.focus(); };
    field('amount').focus();
    form.querySelector('[data-cancel]').addEventListener('click', close);
    form.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      const date = field('date').value;
      const error = form.querySelector('.enr-inline-error');
      error.textContent = '';
      submit.disabled = true;
      submit.textContent = 'Saving…';
      try {
        await post({ action: 'spend', id: p.id, date, amount: field('amount').value, note: field('note').value });
        if (entry.isConnected) close();
        refreshGrid();
        toast(`${date.slice(0, 4)} spending added for ${p.name}`);
      } catch (err) {
        error.textContent = err.message;
        submit.disabled = false;
        submit.textContent = 'Add spending';
      }
    });
  });
}

const historyHtml = (entries, withName) => entries.map(l => {
  const who = withName && l.person_id ? state.people.find(p => p.id === l.person_id)?.name : null;
  return `<div class="item-sub">${who ? `<strong>${h.esc(who)}:</strong> ` : ''}${h.esc(l.action)} · ${h.esc(l.by_email ?? '')} · ${h.esc(h.fmtDate(l.at))}</div>`;
}).join('') || '<p class="support-section-desc">No changes yet.</p>';

// One person ─────────────────────────────────────────────────────────────────
const personForm = p => `
  <label class="support-section-desc" for="enrt-name">Name</label>
  <input type="text" id="enrt-name" class="search-input" value="${h.esc(p?.name ?? '')}">
  <label class="support-section-desc" for="enrt-email">Sign-in email</label>
  <input type="email" id="enrt-email" class="search-input" value="${h.esc(p?.email ?? '')}">
  <label class="support-section-desc" for="enrt-opening">${state.firstYear} starting balance</label>
  <input type="text" inputmode="text" id="enrt-opening" class="search-input" value="${p ? dollars(p.openingCents) : '0.00'}">
  <div class="detail-cta-row"><button type="button" class="support-btn" id="enrt-save">${p ? 'Save details' : 'Add person'}</button></div>`;

const savePerson = (id, after) => $('enrt-save').addEventListener('click', e => change(e.currentTarget, {
  action: 'person', id, name: $('enrt-name').value, email: $('enrt-email').value, opening: $('enrt-opening').value,
}, id ? 'Details saved' : 'Person added', after));

const backBtn = '<div><button type="button" class="support-btn support-btn-alt msg-row-btn" id="enrt-back">‹ Everyone</button></div>';
const wireBack = () => $('enrt-back').addEventListener('click', () => { openId = null; draw(); });

function drawNew(banner) {
  body.innerHTML = `${banner}${backBtn}
    <div class="support-section"><div class="support-section-title">Add a person</div>${personForm(null)}</div>`;
  wireBack();
  savePerson(null, () => { openId = null; });
}

// A year as a checkbook register: where it began, then each entry with the
// balance after it. CEUs carry no date, so the benefit sits at the top, which
// is also how the fund math treats it. Voided entries show but don't count.
// forPastor: no Void links, and voided entries left out.
function registerHtml(p, forPastor = false) {
  const y = p.years[year];
  let balance = y.carriedIn + y.lost;
  const bal = () => `<td class="enrt-num ${balance < 0 ? 'enrt-neg' : ''}">${h.money(balance)}</td>`;
  const line = (date, what, cents, cls = '') => {
    if (!cls) balance += cents;
    return `<tr class="${cls}"><td>${date}</td><td>${what}</td><td class="enrt-num">${h.money(cents)}</td>${cls ? '<td></td>' : bal()}</tr>`;
  };
  const day = d => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const spending = p.spending.filter(s => s.spent_on.startsWith(String(year)) && !(forPastor && s.voided_at));
  const isThisYear = year === new Date().getFullYear();
  return `
    <table class="enrt-register">
      <thead><tr><th>Date</th><th>Description</th><th class="enrt-num">Amount</th><th class="enrt-num">Balance</th></tr></thead>
      <tbody>
        <tr class="enrt-reg-start"><td></td><td>${fromLabel()}</td><td></td>${bal()}</tr>
        ${y.lost > 0 ? line('', `Over the ${h.money(y.cap)} carry-in cap, lost`, -y.lost) : ''}
        ${y.added ? line('', `Added for ${year} CEUs`, y.added) : ''}
        ${spending.map(s => line(day(s.spent_on), `<span class="enrt-what">${h.esc(s.note || 'No description')}</span> ${forPastor ? '' : s.voided_at
          ? '<span class="enr-pill">Voided</span>'
          : `<button type="button" class="enrt-void-btn" data-void="${s.id}" aria-label="Void ${h.esc(s.note || 'this entry')}">Void</button>`}`,
          -s.amount_cents, s.voided_at ? 'enrt-void' : '')).join('')}
      </tbody>
      <tfoot><tr><td colspan="3">${isThisYear ? 'Current balance' : `${year} balance`}</td>${bal()}</tr></tfoot>
    </table>
    ${spending.length ? '' : '<p class="support-section-desc">Nothing spent yet.</p>'}`;
}

// My Enrichment as this person would see it if the trial were the record.
function drawPreview(p) {
  const y = p.years[year];
  body.innerHTML = `
    <div class="enrt-banner"><strong>Preview.</strong> What ${h.esc(p.name)} would see, using the trial's numbers. They see nothing from the trial now.</div>
    <div><button type="button" class="support-btn support-btn-alt msg-row-btn" id="enrt-back">‹ Back to the editor</button></div>
    ${yearPicker()}
    <div class="enrt-preview">
      <div class="view-title">My Enrichment</div>
      <div class="support-section">
        <div class="enr-balance-label">Balance · ${year}</div>
        <div class="enr-balance">${h.money(y.balance)}</div>
        ${hasCeus() ? `<div class="enr-facts"><div><span class="enr-fact-label">${year} CEUs</span> <span class="enr-pill ${h.ceuClass(y.ceus)}">${h.ceuLabel(y.ceus)}</span></div></div>` : ''}
      </div>
      <div class="support-section">
        <div class="support-section-title">${year} activity</div>
        ${registerHtml(p, true)}
      </div>
      <p class="support-section-desc">Balances are kept by Treasury; this page only shows them.</p>
      ${h.pastorSections(settings)}
    </div>`;
  $('enrt-back').addEventListener('click', () => { previewing = false; draw(); });
  wireYear();
  $('main-content')?.scrollTo?.(0, 0);
}

function drawPerson(banner, p) {
  const y = p.years[year];

  body.innerHTML = `${banner}${backBtn}
    <div class="enrt-name">${h.esc(p.name)}</div>
    <div><button type="button" class="support-btn msg-row-btn" id="enrt-preview">See what they would see</button></div>
    ${yearPicker()}
    <div class="support-section">
      <div class="support-section-title">${year} register</div>
      ${registerHtml(p)}
      ${y.balance < 0 ? '<p class="support-section-desc">Below zero. The shortfall carries into the next year.</p>' : ''}
    </div>
    <div class="support-section">
      <div class="support-section-title">Add spending</div>
      ${hasCeus() ? '' : '<p class="support-section-desc">Only add spending that isn\'t already in the starting balance.</p>'}
      <label class="support-section-desc" for="enrt-date">Date (the year decides which year it counts in)</label>
      <input type="date" id="enrt-date" class="search-input" ${dateLimits()} value="${defaultDate()}">
      <label class="support-section-desc" for="enrt-amount">Amount</label>
      <input type="text" inputmode="decimal" id="enrt-amount" class="search-input" placeholder="0.00">
      <label class="support-section-desc" for="enrt-note">What it was for</label>
      <input type="text" id="enrt-note" class="search-input" maxlength="300">
      <div class="detail-cta-row"><button type="button" class="support-btn" id="enrt-spend">Add spending</button></div>
    </div>
    ${hasCeus() ? `<div class="support-section">
      <div class="support-section-title">${year} CEUs completed?</div>
      <div class="sort-toggle">
        ${[[true, 'Yes'], [false, 'No']].map(([v, label]) => `<button type="button" class="sort-btn ${y.ceus === v ? 'active' : ''}" data-ceus="${v}" aria-pressed="${y.ceus === v}">${label}</button>`).join('')}
      </div>
    </div>` : ''}
    <div class="support-section"><div class="support-section-title">Details</div>${personForm(p)}</div>
    <div class="support-section"><div class="support-section-title">History</div>${historyHtml(state.log.filter(l => l.person_id === p.id))}</div>`;

  wireBack();
  wireYear();
  $('enrt-preview').addEventListener('click', () => { previewing = true; draw(); });
  savePerson(p.id);
  body.querySelectorAll('[data-ceus]').forEach(b => b.addEventListener('click', () =>
    change(b, { action: 'ceus', id: p.id, year, done: b.dataset.ceus === 'true' }, `${year} CEUs saved`)));
  body.querySelectorAll('[data-void]').forEach(b => confirmTap(b, () =>
    change(b, { action: 'void', spendingId: Number(b.dataset.void) }, 'Spending voided')));
  $('enrt-spend').addEventListener('click', e => {
    const date = $('enrt-date').value;
    change(e.currentTarget, { action: 'spend', id: p.id, date, amount: $('enrt-amount').value, note: $('enrt-note').value }, 'Spending added',
      () => { year = Number(date.slice(0, 4)); });
  });
}

// Same column names as the For App tab, plus EMAIL.
function exportCsv() {
  const cols = years().filter(y => y >= state.ceuYear && y <= year);
  const first = state.firstYear;
  const cell = v => `"${String(v).replace(/"/g, '""')}"`;
  // Keeps Excel and Sheets from running a typed-in name as a formula.
  const text = v => cell(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const lines = [
    ['NAME', 'EMAIL', `${first} BALANCE`, ...cols.flatMap(y => [`${y} BALANCE`, `${y} CEU COMPLETED`]), 'MAX BALANCE'].map(cell),
    ...state.people.map(p => [
      text(p.name), text(p.email ?? ''), cell(dollars(p.years[first].balance)),
      ...cols.flatMap(y => [cell(dollars(p.years[y].balance)), cell(p.years[y].ceus ? 'TRUE' : 'FALSE')]),
      cell(dollars(p.years[Math.max(year, state.ceuYear)].cap)),
    ]),
  ];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + lines.map(l => l.join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = `enrichment-TRIAL-${year}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
