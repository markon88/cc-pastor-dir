// Professional Enrichment — Treasury's record: the People and CEUs screens.
// Server side: functions/api/enrichment/treasury/record.js.

import { $, api, esc, money, dollars, round, errBox, fmtDate, toast, confirmTap, ceuPill, yearPicker, fromLabel, registerHtml, pastorPage } from './enrichment-shared.js';

let state = null;
let year = null;
let openId = null;      // person being edited, 'new', or null for the list
let previewing = false; // showing openId's page as the pastor would see it
let settings = null;    // rules text, contact email and switches, for the preview
let search = '';
let needsEmail = false; // showing only the people without an email
let layout = localStorage.getItem('enrt-layout') === 'grid' ? 'grid' : 'list';
let sort = { key: 'name', dir: 1 };   // spreadsheet view
let body;
let isOwner = false;

async function load(el, role) {
  body = el;
  isOwner = role === 'owner';
  try {
    [state, settings] = await Promise.all([api('/treasury/record'), api('/treasury/settings')]);
  } catch (err) {
    body.innerHTML = errBox(err.message);
    return false;
  }
  return el.isConnected;   // false if they switched tabs while loading
}

export async function renderPeople(el, role) {
  if (!await load(el, role)) return;
  year ??= state.thisYear;
  draw();
}

const maxYear = () => state.thisYear + 1;   // latest year spending can go in

// Today when it falls in the chosen year, else a January 1.
function defaultDate() {
  const today = new Date().toLocaleDateString('en-CA');   // YYYY-MM-DD, local
  return today.startsWith(String(year)) ? today : `${Math.min(year, maxYear())}-01-01`;
}

const dateLimits = () => `min="${state.firstYear}-01-01" max="${maxYear()}-12-31"`;
const hasCeus = () => year >= state.ceuYear;   // 2026 just draws down the starting balance
const lastCeuYear = () => Math.max(state.thisYear, state.ceuYear);   // CEUs can't be marked ahead
const years = () => Array.from({ length: state.lastYear - state.firstYear + 1 }, (_, i) => state.firstYear + i);

// Changes go out one at a time, in order, so an older answer can never
// overwrite a newer one. Resolves to whether anything actually changed
// (every real change is logged).
let queue = Promise.resolve();
function post(payload) {
  const run = queue.then(async () => {
    const lastLog = state.log[0]?.id;
    state = await api('/treasury/record', { method: 'POST', body: payload });
    return state.log[0]?.id !== lastLog;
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
    btn.closest('.support-section').insertAdjacentHTML('beforeend', `<div id="enrt-error">${errBox(err.message)}</div>`);
  }
}

function draw() {
  if (openId === 'new') return drawNew();
  const p = openId && state.people.find(x => x.id === openId);
  if (p) return previewing ? drawPreview(p) : drawPerson(p);
  openId = null;
  previewing = false;
  if (!state.people.length) return drawStart();
  drawPeople();
}

const checkList = (names, what) => (names.length ? `<details class="enrt-check-list"><summary>${names.length} ${what}.</summary>${names.map(n => `<div class="item-sub">${esc(n)}</div>`).join('')}</details>` : '');

// Nobody in the record yet: upload the starting balances, check, load.
async function drawStart() {
  if (!isOwner) {
    body.innerHTML = '<p class="support-section-desc">Nobody is in the record yet. The Treasury owner can load the starting balances here.</p>';
    return;
  }
  let upload;
  try {
    ({ upload } = await api('/treasury/upload'));
  } catch (err) {
    body.innerHTML = errBox(err.message);
    return;
  }
  if (state.people.length) return;   // loaded while this was on its way
  body.innerHTML = `
    <div class="support-section">
      <div class="support-section-title">Load the starting balances</div>
      <p class="support-section-desc">This brings in everyone's name, email and ${state.firstYear} balance once. From then on, the app is the record.</p>
      ${upload ? `<p class="support-section-desc"><strong>Ready to load:</strong> ${upload.people} people, uploaded ${esc(fmtDate(upload.at))}: ${upload.pastors} pastors and ${upload.office} office workers.</p>
      ${checkList(upload.unmarked, 'not marked office or pastor. They load as pastors, so CEUs are required')}
      ${checkList(upload.noEmail, 'without an email. You can fill these in after loading')}
      ${checkList(upload.noBalance, `without a ${state.firstYear} balance. They start at $0`)}
      <div class="detail-cta-row"><button type="button" class="support-btn" id="enrt-load">Load these ${upload.people} people</button></div>` : ''}
    </div>
    <div class="support-section">
      <div class="support-section-title">${upload ? 'Use a newer file instead' : 'Upload a file'}</div>
      <p class="support-section-desc">A CSV with the columns <strong>NAME</strong> and <strong>${state.firstYear} BALANCE</strong>, <strong>EMAIL</strong>, and a column that says <strong>Office</strong> or <strong>Pastor</strong>. Where an email is blank, the name is matched to the pastor directory.</p>
      <input type="file" id="enrt-csv" accept=".csv,text/csv">
      <div class="detail-cta-row"><button type="button" class="support-btn ${upload ? 'support-btn-alt' : ''}" id="enrt-upload">Upload</button></div>
    </div>
    <div class="detail-cta-row"><button type="button" class="support-btn support-btn-alt" id="enrt-add">Add a person by hand</button></div>`;
  $('enrt-load')?.addEventListener('click', e => change(e.currentTarget, { action: 'load' }, 'Starting balances loaded'));
  $('enrt-add').addEventListener('click', () => { openId = 'new'; draw(); });
  $('enrt-upload').addEventListener('click', async e => {
    const btn = e.currentTarget;
    const file = $('enrt-csv').files[0];
    if (!file) return toast('Choose a .csv file first');
    if (/\.xlsx?$/i.test(file.name)) return toast('That is an Excel file. Save it as CSV first.', 5000);
    btn.disabled = true;
    if ($('enrt-load')) $('enrt-load').disabled = true;   // it would load the older file
    btn.textContent = 'Uploading…';
    try {
      const r = await api('/treasury/upload', { method: 'POST', body: { csv: await file.text() } });
      toast(`Uploaded ${r.rowCount} people`);
    } catch (err) {
      toast(`Upload failed: ${err.message}`, 7000);
    }
    if (btn.isConnected) drawStart();
  });
}

function wireYear() {
  $('enrt-year').addEventListener('change', e => { year = Number(e.target.value); draw(); });
}

// People ─────────────────────────────────────────────────────────────────────
function summaryHtml() {
  const cols = state.people.map(p => p.years[year]);
  const sum = k => cols.reduce((t, y) => t + y[k], 0);
  return `
    <table class="enr-table">
      <tr><th>Added in ${year}</th><th>Spent</th><th>Over limit, lost</th><th>Total balance</th></tr>
      <tr><td>${money(sum('added'))}</td><td>${money(sum('spent'))}</td><td>${money(sum('lost'))}</td><td><strong>${money(sum('balance'))}</strong></td></tr>
    </table>
    <p class="support-section-desc">${hasCeus() ? `${cols.filter(y => y.ceus === true).length} of ${cols.filter(y => y.ceus !== 'exempt').length} pastors have their ${year} CEUs. ` : `${year} starts from the balance Treasury already had, so only add spending that isn't in it yet. `}${cols.filter(y => y.balance < 0).length} have a balance below zero.${year > state.thisYear ? ` ${year} hasn't started, so these are estimates.` : ''}</p>`;
}

function drawPeople() {
  const missing = state.people.filter(p => !p.email).length;
  if (!missing) needsEmail = false;
  body.innerHTML = `
    ${yearPicker(years(), year)}
    <div class="support-section" id="enrt-summary">${summaryHtml()}</div>
    ${missing ? `<div class="enrt-banner"><strong>${missing} ${missing === 1 ? 'person has' : 'people have'} no email.</strong> They can't see their balance, and their rows in the backup are only a name.
      <button type="button" class="enrt-void-btn" id="enrt-missing">${needsEmail ? 'Back to everyone' : 'Fill them in'}</button></div>` : ''}
    ${needsEmail ? '' : `<div class="sort-toggle">
      ${[['list', 'List'], ['grid', 'Spreadsheet']].map(([k, label]) => `<button type="button" class="sort-btn ${layout === k ? 'active' : ''}" data-layout="${k}" aria-pressed="${layout === k}">${label}</button>`).join('')}
    </div>`}
    <input type="search" id="enrt-search" class="search-input" placeholder="Search by name or email" autocomplete="off" value="${esc(search)}">
    <div id="enrt-list"></div>
    <div class="detail-cta-row enrt-btns">
      <button type="button" class="support-btn" id="enrt-add">Add a person</button>
      <button type="button" class="support-btn support-btn-alt" id="enrt-export">Download ${year} as CSV</button>
    </div>
    <div class="support-section">
      <div class="support-section-title">Recent changes</div>
      <div id="enrt-recent">${historyHtml(state.log.slice(0, 15), true)}</div>
    </div>`;

  $('enrt-missing')?.addEventListener('click', () => { needsEmail = !needsEmail; search = ''; draw(); });
  wireYear();
  body.querySelectorAll('[data-layout]').forEach(b => b.addEventListener('click', () => {
    layout = b.dataset.layout;
    localStorage.setItem('enrt-layout', layout);
    draw();
  }));
  $('enrt-search').addEventListener('input', e => { search = e.target.value; drawList(); });
  $('enrt-add').addEventListener('click', () => { openId = 'new'; draw(); });
  $('enrt-export').addEventListener('click', exportCsv);
  drawList();
}

const matches = p => {
  const q = search.trim().toLowerCase();
  return p.name.toLowerCase().includes(q) || (p.email ?? '').includes(q);
};

// People without an email, each with a box to type it in.
function drawMissing() {
  $('enrt-list').innerHTML = state.people.filter(p => !p.email && matches(p)).map(p => `
    <form class="list-item enrt-mail" data-id="${p.id}" novalidate>
      <div class="item-name">${esc(p.name)}</div>
      <div class="enr-inline-form">
        <input type="email" class="search-input" aria-label="Email for ${esc(p.name)}" placeholder="email">
        <button type="submit" class="support-btn msg-row-btn">Save</button>
      </div>
      <div class="enr-inline-error" role="alert"></div>
    </form>`).join('') || '<p class="support-section-desc">No matches.</p>';
  $('enrt-list').querySelectorAll('.enrt-mail').forEach(f => f.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = f.querySelector('button');
    if (btn.disabled) return;
    btn.disabled = true;
    f.querySelector('.enr-inline-error').textContent = '';
    try {
      await post({ action: 'email', id: Number(f.dataset.id), email: f.querySelector('input').value });
      toast('Email saved');
      const left = state.people.filter(x => !x.email).length;
      body.querySelector('.enrt-banner strong').textContent = `${left} ${left === 1 ? 'person has' : 'people have'} no email.`;
      const next = f.nextElementSibling;
      f.remove();                      // the others may be half typed, so leave them be
      next?.querySelector('input')?.focus();
      if (!state.people.some(p => !p.email)) draw();
    } catch (err) {
      f.querySelector('.enr-inline-error').textContent = err.message;
      btn.disabled = false;
    }
  }));
}

function drawList() {
  if (needsEmail) return drawMissing();
  const people = state.people.filter(matches);
  if (layout === 'grid' && people.length) return drawGrid(people);
  $('enrt-list').innerHTML = people.map(p => {
    const y = p.years[year];
    return `
      <button type="button" class="list-item enrt-person" data-person="${p.id}">
        <span class="item-name">${esc(p.name)}</span>
        <span class="item-sub"><span class="${y.balance < 0 ? 'enrt-neg' : ''}">${money(y.balance)}</span> ${hasCeus() ? '· ' : ''}${ceuPill(y.ceus)}${y.lost > 0 ? ' <span class="enr-pill enr-pill-cap">Over limit</span>' : ''}${p.email ? '' : ' <span class="enr-pill enr-pill-warn">No email</span>'}</span>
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
  { key: 'from', label: () => fromLabel(state, year), value: y => y.carriedIn + y.lost },
  { key: 'lost', label: () => 'Over limit', ceuYears: true, value: y => -y.lost || 0 },
  { key: 'ceus', label: () => 'CEUs', ceuYears: true },
  { key: 'added', label: () => 'Added', ceuYears: true, value: y => y.added },
  { key: 'spent', label: () => 'Spent', value: y => y.spent },
  { key: 'balance', label: () => 'Balance', value: y => y.balance },
];
const gridCols = () => GRID.filter(c => hasCeus() || !c.ceuYears);
const gridCol = key => GRID.find(c => c.key === key);

function drawGrid(people) {
  if (!gridCols().some(c => c.key === sort.key)) sort = { key: 'name', dir: 1 };
  const col = gridCol(sort.key);
  const rank = p => (col.value ? col.value(p.years[year]) : { true: 2, exempt: 1, false: 0 }[p.years[year].ceus]);
  const rows = [...people].sort((a, b) => sort.dir * (sort.key === 'name' ? a.name.localeCompare(b.name) : rank(a) - rank(b)));
  $('enrt-list').innerHTML = `
    <p class="support-section-desc">${hasCeus() ? 'Tick CEUs when both are completed; it saves right away. ' : ''}Tap a Spent amount to add spending. Tap a name for details and history.</p>
    <div class="enrt-grid-wrap">
      <table class="enrt-grid">
        <thead><tr>${gridCols().map(c => `<th aria-sort="${sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${c.key}">${c.label()}${sort.key === c.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}</tr></thead>
        <tbody>${rows.map(p => `
          <tr data-row="${p.id}">${gridCols().map(c => {
            if (c.key === 'name') return `<th scope="row"><button type="button" data-person="${p.id}">${esc(p.name)}</button></th>`;
            if (c.key === 'ceus') return p.years[year].ceus === 'exempt' || year > lastCeuYear() ? `<td class="enrt-na">${p.years[year].ceus === 'exempt' ? 'Not required' : '—'}</td>` : `<td class="enrt-edit enrt-check"><label><input type="checkbox" data-cell="ceus" aria-label="${esc(p.name)}, ${year} CEUs completed"></label></td>`;
            if (c.key === 'spent') return year > maxYear() ? '<td class="enrt-na">—</td>' : `<td class="enrt-edit"><button type="button" data-cell="spent" title="Add spending"><span></span> +</button></td>`;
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
  grid.querySelectorAll('tbody tr[data-row]').forEach(tr => {
    const y = byId.get(Number(tr.dataset.row))?.years[year];
    if (!y) return;
    tr.querySelectorAll('[data-calc]').forEach(td => {
      const v = gridCol(td.dataset.calc).value(y);
      td.textContent = money(v);
      td.classList.toggle('enrt-neg', v < 0);
    });
    const ceus = tr.querySelector('[data-cell="ceus"]');
    if (ceus && !ceus.dataset.pending) ceus.checked = y.ceus === true;
    const spent = tr.querySelector('[data-cell="spent"] span');
    if (spent) spent.textContent = money(y.spent);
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
  if (p && await markCeus(box, p, year)) refreshGrid();
}

// Saves one tick. Quick repeat taps each go out in order; only the last one's
// answer updates the box. Puts the box back if it couldn't be saved.
async function markCeus(box, p, forYear) {
  const token = String(Date.now() + Math.random());
  const done = box.checked;
  box.dataset.pending = token;
  let message, ms;
  try {
    message = await post({ action: 'ceus', id: p.id, year: forYear, done }) ? `${p.name}: ${forYear} CEUs ${done ? 'completed' : 'not completed'}` : 'No changes to save';
  } catch (err) {
    message = `${p.name} not saved: ${err.message}`;
    ms = 7000;
  }
  if (box.dataset.pending === token) delete box.dataset.pending;
  toast(message, ms);
  return box.isConnected;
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
  return `<div class="item-sub">${who ? `<strong>${esc(who)}:</strong> ` : ''}${esc(l.action)} · ${esc(l.by_email ?? '')} · ${esc(fmtDate(l.at))}</div>`;
}).join('') || '<p class="support-section-desc">No changes yet.</p>';

// CEUs ───────────────────────────────────────────────────────────────────────
// One job: Laserfiche emails Treasury, Treasury finds the name and ticks it.
let ceuYear = null;
let ceuSearch = '';
let ceuShow = 'waiting';   // 'waiting' | 'done'

export async function renderCeus(el, role) {
  if (!await load(el, role)) return;
  ceuYear ??= lastCeuYear();
  drawCeus();
}

function drawCeus() {
  if (!state.people.length) {
    body.innerHTML = '<p class="support-section-desc">Nobody is in the record yet. Start on the People tab.</p>';
    return;
  }
  const choices = Array.from({ length: lastCeuYear() - state.ceuYear + 1 }, (_, i) => state.ceuYear + i).reverse();
  body.innerHTML = `
    <div class="support-section">
      <div class="support-section-title">${ceuYear} CEUs</div>
      <p class="support-section-desc">When Laserfiche emails you that someone's 2 CEUs are in, find their name and check the box. Their ${round(state.fund[ceuYear].accrual)} is added right away. Uncheck it to undo.</p>
      ${choices.length > 1 ? yearPicker(choices, ceuYear) : ''}
    </div>
    <input type="search" id="enrt-ceu-search" class="search-input" placeholder="Search by name or email" autocomplete="off" value="${esc(ceuSearch)}">
    <div class="sort-toggle">
      <button type="button" class="sort-btn" data-ceu-show="waiting"></button>
      <button type="button" class="sort-btn" data-ceu-show="done"></button>
    </div>
    <div id="enrt-ceu-list"></div>
    <p class="support-section-desc" id="enrt-ceu-foot"></p>`;
  $('enrt-year')?.addEventListener('change', e => { ceuYear = Number(e.target.value); drawCeus(); });
  $('enrt-ceu-search').addEventListener('input', e => { ceuSearch = e.target.value; drawCeuList(); });
  body.querySelectorAll('[data-ceu-show]').forEach(b => b.addEventListener('click', () => { ceuShow = b.dataset.ceuShow; drawCeuList(); }));
  drawCeuList();
}

const ceusOf = p => p.years[ceuYear].ceus;

function drawCeuCounts() {
  const n = { waiting: state.people.filter(p => ceusOf(p) === false).length, done: state.people.filter(p => ceusOf(p) === true).length };
  body.querySelectorAll('[data-ceu-show]').forEach(b => {
    const k = b.dataset.ceuShow;
    b.textContent = `${k === 'done' ? 'Completed' : 'Waiting'} (${n[k]})`;
    b.classList.toggle('active', ceuShow === k);
    b.setAttribute('aria-pressed', ceuShow === k);
  });
  const office = state.people.filter(p => ceusOf(p) === 'exempt').length;
  $('enrt-ceu-foot').textContent = office ? `${office} office worker${office === 1 ? ' isn\'t' : 's aren\'t'} listed, because CEUs aren't required for them.` : '';
}

// A search looks at everyone, so a name is found whichever list it's in. A
// ticked name stays put until the list is redrawn, so a slip is easy to undo.
function drawCeuList() {
  const q = ceuSearch.trim().toLowerCase();
  const people = state.people.filter(p => ceusOf(p) !== 'exempt'
    && (q ? p.name.toLowerCase().includes(q) || (p.email ?? '').includes(q) : ceusOf(p) === (ceuShow === 'done')));
  const sub = p => `${esc(p.email ?? 'No email')} · ${money(p.years[ceuYear].balance)}`;
  $('enrt-ceu-list').innerHTML = people.map(p => `
    <label class="list-item enrt-ceu-row">
      <input type="checkbox" data-ceu-person="${p.id}" ${ceusOf(p) ? 'checked' : ''}>
      <span><span class="item-name">${esc(p.name)}</span><span class="item-sub">${sub(p)}</span></span>
    </label>`).join('') || `<p class="support-section-desc">${q ? 'No matches. Office workers aren\'t listed here.' : ceuShow === 'done' ? 'Nobody yet.' : 'Everyone is done.'}</p>`;
  $('enrt-ceu-list').querySelectorAll('[data-ceu-person]').forEach(box => box.addEventListener('change', async () => {
    const find = () => state.people.find(p => p.id === Number(box.dataset.ceuPerson));
    const forYear = ceuYear;
    if (!await markCeus(box, find(), forYear) || box.dataset.pending) return;
    const p = find();
    box.checked = p.years[forYear].ceus === true;
    box.closest('label').querySelector('.item-sub').innerHTML = sub(p);
    drawCeuCounts();
  }));
  drawCeuCounts();
}

// One person ─────────────────────────────────────────────────────────────────
const personForm = p => `
  <label class="support-section-desc" for="enrt-name">Name</label>
  <input type="text" id="enrt-name" class="search-input" value="${esc(p?.name ?? '')}">
  <label class="support-section-desc" for="enrt-email">Sign-in email</label>
  <input type="email" id="enrt-email" class="search-input" value="${esc(p?.email ?? '')}">
  <label class="support-section-desc" for="enrt-opening">${state.firstYear} starting balance</label>
  <input type="text" inputmode="text" id="enrt-opening" class="search-input" value="${p ? dollars(p.openingCents) : '0.00'}">
  ${p ? '' : '<label class="enrt-tick"><input type="checkbox" id="enrt-office"> Office worker (CEUs not required)</label>'}
  <div class="detail-cta-row"><button type="button" class="support-btn" id="enrt-save">${p ? 'Save details' : 'Add person'}</button></div>`;

const savePerson = (id, after) => $('enrt-save').addEventListener('click', e => change(e.currentTarget, {
  action: 'person', id, name: $('enrt-name').value, email: $('enrt-email').value, opening: $('enrt-opening').value, officeWorker: $('enrt-office')?.checked,
}, id ? 'Details saved' : 'Person added', after));

const backBtn = '<div><button type="button" class="support-btn support-btn-alt msg-row-btn" id="enrt-back">‹ Everyone</button></div>';
const wireBack = () => $('enrt-back').addEventListener('click', () => { openId = null; draw(); });

function drawNew() {
  body.innerHTML = `${backBtn}
    <div class="support-section"><div class="support-section-title">Add a person</div>${personForm(null)}</div>`;
  wireBack();
  savePerson(null, () => { openId = null; });
}

// My Enrichment exactly as this person gets it. They only get years that have
// started; Treasury can look ahead here.
function drawPreview(p) {
  body.innerHTML = `
    <div class="enrt-banner"><strong>Preview.</strong> ${settings.visibleToAll && p.email ? `What ${esc(p.name)} sees.` : `What ${esc(p.name)} would see. ${p.email ? 'Pastors can\'t see their balances yet; that switch is on the Settings tab.' : 'They need an email first.'}`}</div>
    <div><button type="button" class="support-btn support-btn-alt msg-row-btn" id="enrt-back">‹ Back to ${esc(p.name)}</button></div>
    ${yearPicker(years(), year)}
    <div class="enrt-preview">
      <div class="view-title">My Enrichment</div>
      ${pastorPage([p], year, state, settings)}
    </div>`;
  $('enrt-back').addEventListener('click', () => { previewing = false; draw(); });
  wireYear();
  $('main-content')?.scrollTo?.(0, 0);
}

const choice = (attr, options, current) => `
  <div class="sort-toggle">
    ${options.map(([v, label]) => `<button type="button" class="sort-btn ${current === v ? 'active' : ''}" data-${attr}="${v}" aria-pressed="${current === v}">${label}</button>`).join('')}
  </div>`;

function drawPerson(p) {
  const y = p.years[year];
  const ruleYear = Math.max(year, state.ceuYear);
  const office = p.years[ruleYear].ceus === 'exempt';

  body.innerHTML = `${backBtn}
    <div class="enrt-name">${esc(p.name)}</div>
    <div class="item-sub">${p.email ? esc(p.email) : '<span class="enr-pill enr-pill-warn">No email</span>'}</div>
    <div><button type="button" class="support-btn msg-row-btn" id="enrt-preview">See what they would see</button></div>
    ${yearPicker(years(), year)}
    <div class="support-section">
      <div class="support-section-title">${year} register</div>
      ${registerHtml(p, year, state, true)}
      ${y.balance < 0 ? '<p class="support-section-desc">Below zero. The shortfall carries into the next year.</p>' : ''}
    </div>
    ${hasCeus() && !office ? `<div class="support-section">
      <div class="support-section-title">${year} CEUs completed?</div>
      ${year > lastCeuYear() ? '<p class="support-section-desc">CEUs can\'t be marked before the year starts.</p>' : choice('ceus', [[true, 'Yes'], [false, 'No']], y.ceus)}
    </div>` : ''}
    ${year > maxYear() ? '' : `<div class="support-section">
      <div class="support-section-title">Add spending</div>
      ${hasCeus() ? '' : '<p class="support-section-desc">Only add spending that isn\'t already in the starting balance.</p>'}
      <label class="support-section-desc" for="enrt-date">Date (the year decides which year it counts in)</label>
      <input type="date" id="enrt-date" class="search-input" ${dateLimits()} value="${defaultDate()}">
      <label class="support-section-desc" for="enrt-amount">Amount</label>
      <input type="text" inputmode="decimal" id="enrt-amount" class="search-input" placeholder="0.00">
      <label class="support-section-desc" for="enrt-note">What it was for</label>
      <input type="text" id="enrt-note" class="search-input" maxlength="300">
      <div class="detail-cta-row"><button type="button" class="support-btn" id="enrt-spend">Add spending</button></div>
    </div>`}
    <div class="support-section">
      <div class="support-section-title">Are CEUs required?</div>
      ${choice('required', [[true, 'Yes, pastor'], [false, 'No, office worker']], !office)}
      <p class="support-section-desc">A change applies from ${ruleYear} on. Earlier years stay as they were; pick another year above to start it then. Office workers get each year's accrual on January 1.</p>
    </div>
    <div class="support-section"><div class="support-section-title">Details</div>${personForm(p)}</div>
    <div class="support-section"><div class="support-section-title">History</div>${historyHtml(state.log.filter(l => l.person_id === p.id))}</div>`;

  wireBack();
  wireYear();
  $('enrt-preview').addEventListener('click', () => { previewing = true; draw(); });
  savePerson(p.id);
  body.querySelectorAll('[data-ceus]').forEach(b => b.addEventListener('click', () =>
    change(b, { action: 'ceus', id: p.id, year, done: b.dataset.ceus === 'true' }, `${year} CEUs saved`)));
  body.querySelectorAll('[data-required]').forEach(b => b.addEventListener('click', () =>
    change(b, { action: 'ceuRule', id: p.id, year: ruleYear, required: b.dataset.required === 'true' }, `Saved from ${ruleYear} on`)));
  body.querySelectorAll('[data-void]').forEach(b => confirmTap(b, () =>
    change(b, { action: 'void', spendingId: Number(b.dataset.void) }, 'Spending voided')));
  $('enrt-spend')?.addEventListener('click', e => {
    const date = $('enrt-date').value;
    change(e.currentTarget, { action: 'spend', id: p.id, date, amount: $('enrt-amount').value, note: $('enrt-note').value }, 'Spending added',
      () => { year = Number(date.slice(0, 4)); });
  });
}

// Balances by year. The backup on the Settings tab has every transaction.
function exportCsv() {
  const cols = years().filter(y => y >= state.ceuYear && y <= year);
  const first = state.firstYear;
  const cell = v => `"${String(v).replace(/"/g, '""')}"`;
  // Keeps Excel and Sheets from running a typed-in name as a formula.
  const text = v => cell(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const lines = [
    ['NAME', 'EMAIL', `${first} BALANCE`, ...cols.flatMap(y => [`${y} BALANCE`, `${y} CEU COMPLETED`]), 'CARRYOVER LIMIT'].map(cell),
    ...state.people.map(p => [
      text(p.name), text(p.email ?? ''), cell(dollars(p.years[first].balance)),
      ...cols.flatMap(y => [cell(dollars(p.years[y].balance)), cell(p.years[y].ceus === 'exempt' ? 'NOT REQUIRED' : p.years[y].ceus ? 'TRUE' : 'FALSE')]),
      cell(dollars(p.years[Math.max(year, state.ceuYear)].cap)),
    ]),
  ];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + lines.map(l => l.join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = `enrichment-${year}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
