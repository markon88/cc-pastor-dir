// Professional Enrichment — pieces shared by My Enrichment and the Treasury
// screens. The pastor's page is built here once, so Treasury's preview of it
// is always the real thing.

import { guideHtml } from './enrichment-guide.js';

export const $ = id => document.getElementById(id);

export function esc(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const money = cents => (cents === null || cents === undefined ? '—' : usd.format(cents / 100));
export const round = cents => (cents % 100 ? usd : whole).format(cents / 100);   // "$650", for prose
export const dollars = cents => (cents / 100).toFixed(2);

export function fmtDate(sqlTime) {
  if (!sqlTime) return 'never';
  return new Date(sqlTime.replace(' ', 'T') + 'Z').toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

export async function api(path, opts = {}) {
  const res = await fetch(`/api/enrichment${path}`, {
    cache: 'no-store',
    method: opts.method ?? 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const errBox = msg => `<div class="msg-error-box">${esc(msg)}</div>`;

let toastTimer = null;
export function toast(message, ms = 3000) {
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

export function confirmTap(btn, run) {
  btn.addEventListener('click', () => {
    if (btn.dataset.armed === '1') { run(); return; }
    btn.dataset.armed = '1';
    btn.textContent = 'Tap again to confirm';
  });
}

// Runs one save from a button: "Saving…", then the toast, or the error under
// the button's section. `run` returns the toast text.
export async function saving(btn, run) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Saving…';
  $('enrt-error')?.remove();
  try {
    toast(await run());
  } catch (err) {
    btn.closest('.support-section')?.insertAdjacentHTML('beforeend', `<div id="enrt-error">${errBox(err.message)}</div>`);
  }
  delete btn.dataset.armed;
  btn.disabled = false;
  btn.textContent = label;
}

// ── CEUs ─────────────────────────────────────────────────────────────────────
// A year's ceus is true, false, 'exempt' (office worker) or null (before 2027).
export const ceuPill = ceus => (ceus === null ? ''
  : ceus === 'exempt' ? '<span class="enr-pill">Office worker</span>'
    : `<span class="enr-pill ${ceus ? 'enr-pill-ok' : 'enr-pill-warn'}">${ceus ? 'CEUs ✓' : 'No CEUs yet'}</span>`);

export const yearPicker = (years, year) => `
  <label class="enrt-year">Year
    <select id="enrt-year" class="search-input">${years.map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>
  </label>`;

// ── Register ─────────────────────────────────────────────────────────────────
export const fromLabel = (meta, year) => (year > meta.firstYear ? `From ${year - 1}` : 'Starting balance');

// A year as a checkbook register: where it began, then each entry with the
// balance after it. CEUs carry no date, so the accrual sits at the top, which
// is also how the fund math treats it. Voided entries show but don't count.
// canVoid: Treasury's version, with Void buttons and voided entries.
export function registerHtml(p, year, meta, canVoid = false) {
  const y = p.years[year];
  let balance = y.carriedIn + y.lost;
  const bal = () => `<td class="enrt-num ${balance < 0 ? 'enrt-neg' : ''}">${money(balance)}</td>`;
  const line = (date, what, cents, cls = '') => {
    if (!cls) balance += cents;
    return `<tr class="${cls}"><td>${date}</td><td>${what}</td><td class="enrt-num">${money(cents)}</td>${cls ? '<td></td>' : bal()}</tr>`;
  };
  const day = d => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const spending = p.spending.filter(s => s.spent_on.startsWith(String(year)) && (canVoid || !s.voided_at));
  const note = s => (!canVoid ? '' : s.voided_at
    ? '<span class="enr-pill">Voided</span>'
    : `<button type="button" class="enrt-void-btn" data-void="${s.id}" aria-label="Void ${esc(s.note)}">Void</button>`);
  return `
    <table class="enrt-register">
      <thead><tr><th>Date</th><th>Description</th><th class="enrt-num">Amount</th><th class="enrt-num">Balance</th></tr></thead>
      <tbody>
        <tr class="enrt-reg-start"><td></td><td>${fromLabel(meta, year)}</td><td></td>${bal()}</tr>
        ${y.lost > 0 ? line('', `Over the ${money(y.cap)} carryover limit, lost`, -y.lost) : ''}
        ${y.added ? line('', y.ceus === 'exempt' ? `${year} accrual` : `${year} accrual (CEUs completed)`, y.added) : ''}
        ${spending.map(s => line(day(s.spent_on), `<span class="enrt-what">${esc(s.note)}</span> ${note(s)}`, -s.amount_cents, s.voided_at ? 'enrt-void' : '')).join('')}
      </tbody>
      <tfoot><tr><td colspan="3">${year === meta.thisYear ? 'Current balance' : `${year} balance`}</td>${bal()}</tr></tfoot>
    </table>
    ${spending.length ? '' : '<p class="support-section-desc">Nothing spent yet.</p>'}`;
}

// ── The pastor's page ────────────────────────────────────────────────────────
// Where requests are submitted. The app never takes submissions itself.
const LASERFICHE_URL = 'https://laserfiche.carolinasda.org/forms';

const CEU_TEXT = {
  true: ['enr-pill-ok', 'Completed'],
  false: ['enr-pill-warn', 'Not completed yet'],
  exempt: ['', 'Not required'],
};

export function pastorPage(people, year, meta, { rules, contactEmail, guideToAll }) {
  const card = p => {
    const y = p.years[year];
    const [cls, text] = CEU_TEXT[y.ceus] ?? [];
    return `
      <div class="support-section">
        ${people.length > 1 ? `<div class="support-section-title">${esc(p.name)}</div>` : ''}
        <div class="enr-balance-label">Balance · ${year}</div>
        <div class="enr-balance ${y.balance < 0 ? 'enrt-neg' : ''}">${money(y.balance)}</div>
        ${text ? `<div class="enr-facts"><div><span class="enr-fact-label">${year} CEUs</span> <span class="enr-pill ${cls}">${text}</span></div></div>` : ''}
        ${y.ceus === false ? `<p class="support-section-desc">${round(meta.fund[year].accrual)} is added once Treasury confirms your 2 CEUs for ${year}.</p>` : ''}
      </div>
      <div class="support-section">
        <div class="support-section-title">${year} activity</div>
        ${registerHtml(p, year, meta)}
      </div>`;
  };
  return `
    ${people.map(card).join('')}
    <p class="support-section-desc">Balances are kept by Treasury; this page only shows them.</p>
    ${contactEmail ? `<div class="detail-cta-row"><a class="support-btn" href="mailto:${esc(contactEmail)}?subject=${encodeURIComponent('Professional Enrichment question')}">Email Treasury with a question</a></div>` : ''}
    <div class="support-section">
      <div class="support-section-title">Submit a request</div>
      <p class="support-section-desc">Your CEU documentation and your spending requests go in through Laserfiche. Choose <strong>Start Process</strong>, then search for <strong>Professional Enrichment Funds Application</strong>.</p>
      <div class="detail-cta-row"><a class="support-btn" href="${LASERFICHE_URL}" target="_blank" rel="noopener">Open Laserfiche Forms</a></div>
    </div>
    ${guideToAll ? `<div class="support-section"><div class="support-section-title">How your balance is worked out</div>${guideHtml(meta, people[0].officeWorker)}</div>` : ''}
    <div class="support-section">
      <div class="support-section-title">Fund rules</div>
      <div class="enr-rules">${esc(rules)}</div>
    </div>`;
}
