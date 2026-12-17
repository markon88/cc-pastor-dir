// Professional Enrichment — the app is the record of each person's balance.
//
//   renderMyEnrichmentView  → profile menu "My Enrichment": your own record only
//   renderTreasuryView      → Treasury tab: People · CEUs · How it works · Settings

import { $, api, errBox, pastorPage, yearPicker, saving } from './enrichment-shared.js';
import { renderPeople, renderCeus } from './enrichment-record.js';
import { renderSettings } from './enrichment-settings.js';
import { guideHtml } from './enrichment-guide.js';

// ── My Enrichment ────────────────────────────────────────────────────────────
export async function renderMyEnrichmentView(el) {
  el.innerHTML = `
    <div class="list-header"><div class="view-title">My Enrichment</div></div>
    <div class="support-body" id="enr-body"><p class="support-section-desc">Loading…</p></div>
  `;
  const body = el.querySelector('#enr-body');
  let me;
  try {
    me = await api('/me');
  } catch (err) {
    body.innerHTML = err.message === 'Not found'
      ? '<p class="support-section-desc">No Professional Enrichment balance was found for your account.</p>'
      : errBox(err.message);
    return;
  }
  const years = Array.from({ length: me.lastYear - me.firstYear + 1 }, (_, i) => me.firstYear + i);
  const draw = year => {
    body.innerHTML = `${years.length > 1 ? yearPicker(years, year) : ''}${pastorPage(me.people, year, me, me)}`;
    $('enrt-year')?.addEventListener('change', e => draw(Number(e.target.value)));
  };
  draw(me.lastYear);
}

// ── Treasury ─────────────────────────────────────────────────────────────────
const VIEWS = [
  ['people', 'People', renderPeople],
  ['ceus', 'CEUs', renderCeus],
  ['guide', 'How it works', renderGuide],
  ['settings', 'Settings', renderSettings],
];
let view = 'people';

export function renderTreasuryView(container, role) {
  container.innerHTML = `
    <div class="list-header">
      <div class="view-title">Professional Enrichment</div>
      <div class="sort-toggle sort-toggle-3">
        ${VIEWS.map(([key, label]) => `<button type="button" class="sort-btn ${view === key ? 'active' : ''}" data-enr-view="${key}">${label}</button>`).join('')}
      </div>
    </div>
    <div class="support-body" id="enr-body"><p class="support-section-desc">Loading…</p></div>
  `;
  container.querySelectorAll('[data-enr-view]').forEach(b => b.addEventListener('click', () => {
    view = b.dataset.enrView;
    renderTreasuryView(container, role);
  }));
  VIEWS.find(([key]) => key === view)[2]($('enr-body'), role);
}

let guideOffice = false;

async function renderGuide(body, role) {
  let meta, settings;
  try {
    [meta, settings] = await Promise.all([api('/treasury/record'), api('/treasury/settings')]);
  } catch (err) {
    body.innerHTML = errBox(err.message);
    return;
  }
  if (!body.isConnected) return;
  const on = settings.guideToAll;
  body.innerHTML = `
    <div class="support-section">
      <div class="support-section-title">Show this page to everyone: ${on ? 'On' : 'Off'}</div>
      <p class="support-section-desc">${on ? 'Everyone who can see their balance sees' : 'When on, everyone who can see their balance sees'} this under it on My Enrichment, but only the version that applies to them: pastors get the pastor version and office workers get the office version.${settings.visibleToAll ? '' : ' Right now nobody outside Treasury can see their balance, so it shows to no one yet. That switch is on the Settings tab.'}</p>
      ${role === 'owner' ? `<div class="detail-cta-row"><button type="button" class="support-btn ${on ? 'support-btn-alt' : ''}" id="enr-guide-switch">${on ? 'Turn off' : 'Turn on for everyone'}</button></div>`
        : '<p class="support-section-desc">Only the Treasury owner can change this.</p>'}
    </div>
    <div class="sort-toggle">
      ${[[false, 'Pastor'], [true, 'Office']].map(([v, label]) => `<button type="button" class="sort-btn ${guideOffice === v ? 'active' : ''}" data-guide-office="${v}" aria-pressed="${guideOffice === v}">${label}</button>`).join('')}
    </div>
    ${guideHtml(meta, guideOffice)}`;
  body.querySelectorAll('[data-guide-office]').forEach(b => b.addEventListener('click', () => {
    guideOffice = b.dataset.guideOffice === 'true';
    renderGuide(body, role);
  }));
  const btn = $('enr-guide-switch');
  btn?.addEventListener('click', () => saving(btn, async () => {
    await api('/treasury/settings', { method: 'PUT', body: { guideToAll: !on } });
    renderGuide(body, role);
    return on ? 'Hidden from everyone outside Treasury' : 'Everyone who sees their balance now sees their version';
  }));
}
