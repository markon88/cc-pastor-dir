// Professional Enrichment → Trial editor. Shows how the fund could work with
// the app as the record. Sandbox: the Sheet, the All tab and My Enrichment
// never read from it. Server side: functions/api/enrichment/treasury/trial.js.

let state = null;
let year = null;
let openId = null;      // person being edited, 'new', or null for the list
let search = '';
let body, h;            // h = helpers from enrichment.js { api, esc, money, errBox, fmtDate }

export async function renderTrialEditor(el, helpers) {
  body = el;
  h = helpers;
  try {
    state = await h.api('/treasury/trial');
  } catch (err) {
    body.innerHTML = h.errBox(err.message);
    return;
  }
  if (!el.isConnected) return;   // switched tabs while loading
  year ??= Math.min(Math.max(new Date().getFullYear(), state.firstYear), state.lastYear);
  draw();
}

const $ = id => document.getElementById(id);
const dollars = cents => (cents / 100).toFixed(2);
const years = () => Array.from({ length: state.lastYear - state.firstYear + 1 }, (_, i) => state.firstYear + i);

// Sends one change, then redraws from the server's answer.
// `done` is the confirmation shown once the server has accepted it.
async function change(btn, payload, done, after) {
  const label = btn.textContent;
  const lastLog = state.log[0]?.id;
  btn.disabled = true;
  if (btn.classList.contains('support-btn')) btn.textContent = 'Saving…';
  $('enrt-error')?.remove();
  try {
    state = await h.api('/treasury/trial', { method: 'POST', body: payload });
    after?.();
    if (body.isConnected) draw();
    // Every real change is logged, so the same latest entry means nothing changed.
    toast(state.log.length && state.log[0].id === lastLog ? 'No changes to save' : done);
  } catch (err) {
    btn.disabled = false;
    btn.textContent = label;
    btn.closest('.support-section').insertAdjacentHTML('beforeend', `<div id="enrt-error">${h.errBox(err.message)}</div>`);
  }
}

let toastTimer = null;
function toast(message) {
  let el = $('enrt-toast');
  if (!el) {
    document.body.insertAdjacentHTML('beforeend', '<div id="enrt-toast" class="enrt-toast" role="status"></div>');
    el = $('enrt-toast');
  }
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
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
  if (p) return drawPerson(banner, p);
  openId = null;
  if (!state.people.length) return drawStart(banner);
  drawPeople(banner);
}

function drawStart(banner) {
  body.innerHTML = `${banner}
    <div class="support-section">
      <div class="support-section-title">What if the app were the record?</div>
      <p class="support-section-desc">Treasury would enter two things: CEUs completed and money spent. The app would work out accruals, the cap and each year's carryover, and keep a history of who changed what.</p>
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

const ceuPill = n => `<span class="enr-pill ${n >= state.ceusNeeded ? 'enr-pill-ok' : 'enr-pill-warn'}">${n} of ${state.ceusNeeded} CEUs</span>`;

// People ─────────────────────────────────────────────────────────────────────
function drawPeople(banner) {
  const cols = state.people.map(p => p.years[year]);
  const sum = k => cols.reduce((t, y) => t + y[k], 0);
  const cap = cols[0].cap;
  const r = state.rules;
  body.innerHTML = `${banner}
    ${yearPicker()}
    <div class="support-section">
      <table class="enr-table">
        <tr><th>Added in ${year}</th><th>Spent</th><th>Over cap, lost</th><th>Total balance</th></tr>
        <tr><td>${h.money(sum('added'))}</td><td>${h.money(sum('spent'))}</td><td>${h.money(sum('lost'))}</td><td><strong>${h.money(sum('balance'))}</strong></td></tr>
      </table>
      <p class="support-section-desc">${cols.filter(y => y.ceus >= state.ceusNeeded).length} of ${cols.length} people have their ${year} CEUs. ${cols.filter(y => y.balance < 0).length} have a balance below zero.</p>
    </div>
    <input type="search" id="enrt-search" class="search-input" placeholder="Search by name" autocomplete="off" value="${h.esc(search)}">
    <div id="enrt-list"></div>
    <div class="detail-cta-row enrt-btns">
      <button type="button" class="support-btn" id="enrt-add">Add a person</button>
      <button type="button" class="support-btn support-btn-alt" id="enrt-export">Download ${year} as CSV</button>
    </div>
    <div class="support-section">
      <div class="support-section-title">Rules used in this trial</div>
      <p class="support-section-desc">${state.ceusNeeded} CEUs add the yearly benefit. The most that can carry into a year is the benefits of the ${r.capYears} years before it: ${h.money(cap)} for ${year}. Anything over that is lost. Change the numbers to see the effect on everyone.</p>
      <label class="support-section-desc" for="enrt-benefit">Yearly benefit from ${state.firstYear} ($500 before that)</label>
      <input type="text" inputmode="decimal" id="enrt-benefit" class="search-input" value="${dollars(r.benefitCents)}">
      <label class="support-section-desc" for="enrt-capyears">Years that can accumulate</label>
      <input type="number" min="1" max="10" id="enrt-capyears" class="search-input" value="${r.capYears}">
      <div class="detail-cta-row"><button type="button" class="support-btn" id="enrt-rules">Recalculate</button></div>
    </div>
    <div class="support-section">
      <div class="support-section-title">Recent changes</div>
      ${historyHtml(state.log.slice(0, 15), true)}
    </div>
    <div class="support-section">
      <div class="support-section-title">Start over</div>
      <p class="support-section-desc">Erases everything in this trial, for every Treasury user. The Sheet and the app's real copy stay as they are.</p>
      <div class="detail-cta-row"><button type="button" class="support-btn support-btn-alt" id="enrt-reset">Erase the trial</button></div>
    </div>`;

  wireYear();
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
  $('enrt-list').innerHTML = people.map(p => {
    const y = p.years[year];
    return `
      <button type="button" class="list-item enrt-person" data-person="${p.id}">
        <span class="item-name">${h.esc(p.name)}</span>
        <span class="item-sub"><span class="${y.balance < 0 ? 'enrt-neg' : ''}">${h.money(y.balance)}</span> · ${ceuPill(y.ceus)}${y.lost > 0 ? ' <span class="enr-pill enr-pill-cap">Over cap</span>' : ''}</span>
      </button>`;
  }).join('') || '<p class="support-section-desc">No matches.</p>';
  $('enrt-list').querySelectorAll('[data-person]').forEach(b => b.addEventListener('click', () => {
    openId = Number(b.dataset.person);
    draw();
  }));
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
  <label class="support-section-desc" for="enrt-opening">Balance at the end of ${state.firstYear - 1}</label>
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

function drawPerson(banner, p) {
  const y = p.years[year];
  const today = new Date().toLocaleDateString('en-CA');   // YYYY-MM-DD, local
  const defaultDate = today.startsWith(String(year)) ? today : `${year}-01-01`;
  const spending = p.spending.filter(s => s.spent_on.startsWith(String(year)));
  const row = (label, cents, strong) => `<tr><td>${label}</td><td class="enrt-num ${cents < 0 && strong ? 'enrt-neg' : ''}">${strong ? `<strong>${h.money(cents)}</strong>` : h.money(cents)}</td></tr>`;

  body.innerHTML = `${banner}${backBtn}
    <div class="enrt-name">${h.esc(p.name)}</div>
    ${yearPicker()}
    <div class="support-section">
      <div class="support-section-title">${year} balance</div>
      <table class="enr-table">
        ${row(`From ${year - 1}`, y.carriedIn + y.lost)}
        ${y.lost > 0 ? row(`Over the ${h.money(y.cap)} carry-in cap, lost`, -y.lost) : ''}
        ${row(`Added for ${year} CEUs`, y.added)}
        ${row('Spent', -y.spent || 0)}
        ${row('Balance', y.balance, true)}
      </table>
      ${y.balance < 0 ? '<p class="support-section-desc">Below zero. The shortfall carries into the next year.</p>' : ''}
    </div>
    <div class="support-section">
      <div class="support-section-title">${year} CEUs completed</div>
      <div class="sort-toggle">
        ${Array.from({ length: state.ceusNeeded + 1 }, (_, n) => `<button type="button" class="sort-btn ${y.ceus === n ? 'active' : ''}" data-ceus="${n}" aria-pressed="${y.ceus === n}">${n}</button>`).join('')}
      </div>
    </div>
    <div class="support-section">
      <div class="support-section-title">${year} spending</div>
      ${spending.map(s => `
        <div class="enrt-spend ${s.voided_at ? 'enrt-void' : ''}">
          <span>${h.esc(s.spent_on)} · ${h.money(s.amount_cents)}${s.note ? ` · ${h.esc(s.note)}` : ''}</span>
          ${s.voided_at ? '<span class="enr-pill">Voided</span>' : `<button type="button" class="support-btn support-btn-alt msg-row-btn" data-void="${s.id}">Void</button>`}
        </div>`).join('') || '<p class="support-section-desc">Nothing spent yet.</p>'}
      <label class="support-section-desc" for="enrt-date">Date (the year decides which year it counts in)</label>
      <input type="date" id="enrt-date" class="search-input" min="${state.firstYear}-01-01" max="${state.lastYear}-12-31" value="${defaultDate}">
      <label class="support-section-desc" for="enrt-amount">Amount</label>
      <input type="text" inputmode="decimal" id="enrt-amount" class="search-input" placeholder="0.00">
      <label class="support-section-desc" for="enrt-note">What it was for</label>
      <input type="text" id="enrt-note" class="search-input" maxlength="300">
      <div class="detail-cta-row"><button type="button" class="support-btn" id="enrt-spend">Add spending</button></div>
    </div>
    <div class="support-section">
      <div class="support-section-title">What ${h.esc(p.name)} would see</div>
      <div class="enr-balance-label">Balance · ${year}</div>
      <div class="enr-balance">${h.money(y.balance)}</div>
      <div>${ceuPill(y.ceus)}</div>
      <p class="support-section-desc">If the app were the record, this would update the moment Treasury saves.</p>
    </div>
    <div class="support-section"><div class="support-section-title">Details</div>${personForm(p)}</div>
    <div class="support-section"><div class="support-section-title">History</div>${historyHtml(state.log.filter(l => l.person_id === p.id))}</div>`;

  wireBack();
  wireYear();
  savePerson(p.id);
  body.querySelectorAll('[data-ceus]').forEach(b => b.addEventListener('click', () =>
    change(b, { action: 'ceus', id: p.id, year, ceus: Number(b.dataset.ceus) }, `${year} CEUs saved`)));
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
  const cols = years().filter(y => y <= year);
  const cell = v => `"${String(v).replace(/"/g, '""')}"`;
  // Keeps Excel and Sheets from running a typed-in name as a formula.
  const text = v => cell(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const lines = [
    ['NAME', 'EMAIL', `${state.firstYear - 1} BALANCE`, ...cols.flatMap(y => [`${y} BALANCE`, `${y} CEU COMPLETED`]), 'MAX BALANCE'].map(cell),
    ...state.people.map(p => [
      text(p.name), text(p.email ?? ''), cell(dollars(p.openingCents)),
      ...cols.flatMap(y => [cell(dollars(p.years[y].balance)), cell(p.years[y].ceus >= state.ceusNeeded ? 'TRUE' : 'FALSE')]),
      cell(dollars(p.years[year].cap)),
    ]),
  ];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + lines.map(l => l.join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = `enrichment-TRIAL-${year}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
