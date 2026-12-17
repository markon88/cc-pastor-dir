// Professional Enrichment — the flow chart of how a year's balance is worked
// out, in a pastor version and an office worker version. Amounts come from the
// record, so it follows any change Treasury makes.
// Keep it in step with computeYears() in functions/_lib/enrichment-record.js.

const fmt = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

const box = (text, cls = '') => `<div class="enrf-box ${cls}">${text}</div>`;
const down = '<div class="enrf-arrow" aria-hidden="true">↓</div>';
const split = (...sides) => `<div class="enrf-split">${sides.map(([answer, ...steps]) => `
  <div class="enrf-side"><div class="enrf-answer">${answer}</div>${down}${steps.join(down)}</div>`).join('')}</div>`;

// meta: { thisYear, ceuYear, capYears, fund: { 2027: { accrual, cap } } }
// office: true → the office worker version, false → the pastor version
export function guideHtml(meta, office) {
  const year = Math.max(meta.thisYear, meta.ceuYear);
  const { accrual, cap } = meta.fund[year];
  const years = Object.keys(meta.fund).map(Number).filter(y => y >= meta.ceuYear);

  const added = office
    ? box(`<strong>${fmt(accrual)}</strong> is added on January 1.`, 'enrf-good')
    : `${box(`2 CEUs completed in ${year} and sent in through Laserfiche?`, 'enrf-ask')}
      ${split(
    ['Yes', box(`Treasury checks them off and <strong>${fmt(accrual)}</strong> is added.`, 'enrf-good')],
    ['Not yet', box(`Nothing is added. If they aren't done for ${year}, that ${fmt(accrual)} is not earned.`, 'enrf-bad')],
  )}`;

  // [end of last year, CEUs done] → carries in, accrual, balance
  const examples = [[-50000, true], [35000, false], [cap + 15000, true]];
  const row = ([start, done]) => {
    const carried = Math.min(start, cap);
    const earned = office || done ? accrual : 0;
    return `<tr><td>${fmt(start)}</td><td>${fmt(carried)}</td>${office ? '' : `<td class="enrf-ceu">${done ? '<span aria-label="Completed">✓</span>' : '<span class="sr-only">Not completed</span>'}</td>`}<td>${earned ? `+${fmt(earned)}` : '$0'}</td><td><strong>${fmt(carried + earned)}</strong></td></tr>`;
  };

  return `
    <div class="enrf" role="group" aria-label="Flow chart for ${office ? 'office workers' : 'pastors'}, ${year}">
      ${box(`<strong>January 1, ${year}</strong><br>Start with the balance left at the end of ${year - 1}`, 'enrf-start')}
      ${down}
      ${box(`Is it more than <strong>${fmt(cap)}</strong>?<br><small>The carryover limit: the ${meta.capYears} previous years' accruals added up</small>`, 'enrf-ask')}
      ${split(
    ['Yes', box(`Only ${fmt(cap)} carries in. The rest is lost.`, 'enrf-bad')],
    ['No', box('All of it carries in. A negative balance carries in too.')],
  )}
      ${down}
      ${added}
      ${down}
      ${box('Subtract what is spent during the year')}
      ${down}
      ${box(`<strong>The ${year} balance</strong><br>On December 31 it goes back to the top for ${year + 1}`, 'enrf-start')}
    </div>
    ${office ? '<p class="support-section-desc">Office workers don\'t need CEUs.</p>'
      : '<p class="support-section-desc">It\'s both CEUs or nothing: one CEU doesn\'t earn half. Extra CEUs can\'t be saved for another year.</p>'}

    <div class="enrf-tables">
      <div>
        <div class="enr-balance-label">Examples for ${year}</div>
        <table class="enr-table">
          <tr><th>End of ${year - 1}</th><th>Carries in</th>${office ? '' : '<th>CEUs completed</th>'}<th>Accrual</th><th>${year} balance</th></tr>
          ${examples.map(row).join('')}
        </table>
        <p class="support-section-desc">Before any spending. The last one was ${fmt(15000)} over the limit.</p>
      </div>
      ${years.length > 1 ? `<div>
        <div class="enr-balance-label">By year</div>
        <table class="enr-table">
          <tr><th>Year</th><th>Accrual</th><th>Most that can carry in</th></tr>
          ${years.map(y => `<tr><td>${y}</td><td>${fmt(meta.fund[y].accrual)}</td><td>${fmt(meta.fund[y].cap)}</td></tr>`).join('')}
        </table>
      </div>` : ''}
    </div>`;
}
