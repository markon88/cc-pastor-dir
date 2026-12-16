// Professional Enrichment — the app is the record of each person's balance.
//
//   renderMyEnrichmentView  → profile menu "My Enrichment": your own record only
//   renderTreasuryView      → Treasury tab: People · CEUs · How it works · Settings

import { $, api, errBox, pastorPage, yearPicker } from './enrichment-shared.js';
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

async function renderGuide(body) {
  try {
    body.innerHTML = guideHtml(await api('/treasury/record'));
  } catch (err) {
    body.innerHTML = errBox(err.message);
  }
}
