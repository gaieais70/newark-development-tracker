import { el, miles, money, number } from './dom.js';
import { MIN_SALES, SALE_GROUPS, summarizeSales } from './sales.js';

const perFoot = (value) => `$${number(value)}`;
const rounded = (value) => Math.round(value / 10000) * 10000;
const LISTED = 8;

/** `answer` is null while loading, { ok: false, note } on failure, or { ok: true, value }. `siteSqft` is null when the site area is unknown. */
export function renderSales(document, answer, siteSqft) {
  const box = (state, children) => el(document, 'section', null, { class: 'desk-section', 'data-desk-sales': state }, [el(document, 'h3', 'Sales within half a mile'), ...children]);
  if (!answer) return box('loading', [el(document, 'p', 'Reading recorded sales.')]);
  if (!answer.ok) return box('failed', [el(document, 'p', `Not checked: the service did not answer (${answer.note}).`)]);
  const { sales, truncated, since } = answer.value;
  if (!sales.length) return box('ready', [el(document, 'p', `No usable development-type sales since ${since} in the assessor list.`)]);
  const newest = sales[0].date;
  const rank = Object.keys(SALE_GROUPS);
  const listed = [...sales].sort((a, b) => rank.indexOf(a.group) - rank.indexOf(b.group) || b.date.localeCompare(a.date)).slice(0, LISTED);
  return box('ready', [
    el(document, 'ul', null, { class: 'desk-lots' }, summarizeSales(sales).map((row) => el(document, 'li', null, { 'data-desk-sale-group': row.group }, [
      el(document, 'div', null, {}, [el(document, 'strong', SALE_GROUPS[row.group], { class: 'desk-block' }),
        el(document, 'span', row.median ? `Median ${perFoot(row.median)} per sq ft of land, middle half ${perFoot(row.low)} to ${perFoot(row.high)}, ${row.count} sales` : `${row.count} ${row.count === 1 ? 'sale' : 'sales'}: too few for a median`, { class: 'desk-block' }),
        row.median && siteSqft ? el(document, 'span', `This site at those prices: about ${money(rounded(row.low * siteSqft))} to ${money(rounded(row.high * siteSqft))}`, { class: 'desk-block desk-muted' }) : null]),
      row.median && siteSqft && row.group !== 'mixed' ? el(document, 'button', 'Use median', { type: 'button', 'data-desk-land-price': rounded(row.median * siteSqft), 'data-desk-land-basis': `${SALE_GROUPS[row.group].toLowerCase()}, ${row.count} sales`, 'aria-label': `Model with the ${SALE_GROUPS[row.group].toLowerCase()} median as the land price` }) : null]))),
    el(document, 'details', null, {}, [el(document, 'summary', `Show ${listed.length} of ${sales.length} sales, vacant land first`), el(document, 'ul', null, { class: 'desk-list' }, listed.map((sale) => el(document, 'li', null, {}, [
      el(document, 'strong', `${sale.address ?? 'No address'}${sale.lotCount > 1 ? ` and ${sale.lotCount - 1} more` : ''}`),
      el(document, 'span', `${sale.lotCount > 1 ? SALE_GROUPS[sale.group] : sale.classLabel}, ${sale.date}, ${money(sale.price)}, ${number(sale.sqft)} sq ft, ${perFoot(sale.perSqft)} per sq ft${sale.meters == null ? '' : `, ${miles(sale.meters)}`}`)])))]),
    el(document, 'p', `Deeds since ${since} of $50,000 or more; the newest here is ${newest}, so recent market moves are missing.${truncated ? ' The service cut the list short, so some sales are missing.' : ''} Prices include any building. Condominium units are left out. Sales are not screened for arm's-length terms, and a deed may cover lots outside the circle. Groups with fewer than ${MIN_SALES} sales get no median.`, { class: 'desk-muted' }),
  ]);
}
