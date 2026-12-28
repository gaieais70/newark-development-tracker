import { el, miles, number, sourceLink, statusLabel } from './dom.js';
import { basisText } from './export.js';
import { REVIEW_LABELS, STATION_MODES } from './data.js';

export function factList(document, facts) {
  return el(document, 'ul', null, { class: 'desk-facts' }, facts.map((fact) => el(document, 'li', null, {}, [
    el(document, 'span', statusLabel(fact.topic), { class: 'desk-tag' }), el(document, 'span', fact.text),
    el(document, 'span', null, { class: 'desk-cite' }, [sourceLink(document, fact.source_url, basisText(fact))]),
  ])));
}

const section = (document, title, children) => el(document, 'section', null, { class: 'desk-section' }, [el(document, 'h3', title), ...children]);
const row = (document, label, value, key = null) => el(document, 'div', null, { 'data-desk-row': key }, [el(document, 'dt', label), el(document, 'dd', value)]);
const yesNo = (value, yes, no) => (value == null ? 'Not mapped here: confirm' : value ? yes : no);

export const newZoneText = (zone) => (zone ? `Yes, census tract ${zone.tract}` : 'No');

export function setAsideText(rule) {
  if (rule.status === 'verify') return 'Not confirmed';
  const tiers = rule.tiers ?? [{ min_units: rule.threshold_units, pct: rule.set_aside_pct }];
  const shares = tiers.length === 1 && tiers[0].min_units <= 1 ? `${tiers[0].pct}% of units` : tiers.map((tier) => `${tier.pct}% from ${tier.min_units} units`).join(', ');
  return `${shares}${rule.status === 'conditional' ? ', if triggered' : ''}${rule.in_lieu ? ', or payment in lieu' : ''}${rule.review === 'confirmed' ? '' : ` (${REVIEW_LABELS[rule.review].toLowerCase()})`}`;
}

export function renderScreen(document, result, regional) {
  const [lon, lat] = result.point;
  const at = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  if (!result.covered) return [el(document, 'h2', 'Outside the covered area'),
    el(document, 'p', `${at} is not inside Newark or a Hudson County municipality. Choose a point inside a dashed outline.`)];
  const { municipality: town, stations, pipeline, abatements } = result;
  const parts = [
    el(document, 'h2', `Site in ${town.name}`), el(document, 'p', at, { class: 'desk-muted' }),
    el(document, 'dl', null, { class: 'desk-kv' }, [
      row(document, 'Nearest station', `${stations[0].name} (${STATION_MODES[stations[0].mode]}), about ${stations[0].minutes} min walk`),
      row(document, 'Effective tax rate', `${number(town.tax.effective_per_100, 3)}% of market value (${town.tax.year})`),
      row(document, 'Affordable set-aside', setAsideText(town.inclusionary)),
      row(document, 'Opportunity Zone from 2027', newZoneText(result.newZone)),
      row(document, 'Opportunity Zone, 2018 list', yesNo(result.opportunityZone, result.newZone ? 'Yes, and designated again' : 'Yes, but property bought after 2026 generally does not qualify', 'No')),
      row(document, 'Urban Enterprise Zone', yesNo(result.uez, 'Yes', 'No'), 'uez'),
      row(document, 'Pipeline within 1 mile', `${number(pipeline.liveUnits)} units in ${pipeline.liveCount} tracked projects`),
    ]),
    el(document, 'div', null, { class: 'desk-actions' }, [
      el(document, 'button', 'Estimate a project here', { type: 'button', class: 'desk-primary', 'data-desk-action': 'model-site' }),
      el(document, 'button', 'Save site', { type: 'button', 'data-desk-action': 'save-site' }),
      el(document, 'button', 'Print report', { type: 'button', 'data-desk-action': 'print' }),
      el(document, 'button', 'Copy link', { type: 'button', 'data-desk-action': 'copy-link' }),
    ]),
    section(document, 'Who approves it', [el(document, 'p', town.approvals), el(document, 'p', null, {}, [sourceLink(document, town.zoning_code_url, 'Open the zoning code or plan')])]),
    section(document, `What governs ${town.name}`, [factList(document, [{ topic: 'set-aside', text: town.inclusionary.note, source_url: town.inclusionary.source_url ?? town.zoning_code_url, basis: town.inclusionary.basis ?? 'official', as_of: town.inclusionary.as_of, review: town.inclusionary.review }, ...town.facts])]),
    section(document, 'Transit', [el(document, 'ul', null, { class: 'desk-list' }, stations.map((station) => el(document, 'li', null, {}, [
      el(document, 'strong', station.name), el(document, 'span', `${STATION_MODES[station.mode]}, ${miles(station.meters)}, about ${station.minutes} min walk${station.weekday_trips ? `, ${number(station.weekday_trips)} weekday trains` : ''}`),
    ]))), el(document, 'p', `Walk times assume a 25% detour over the straight line. Train counts cover both directions on ${regional.serviceDate?.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')}; PATH and ferry frequency is not included.`, { class: 'desk-muted' })]),
    section(document, 'Tracked projects within 1 mile', [pipeline.all.length ? el(document, 'ul', null, { class: 'desk-list' }, pipeline.all.slice(0, 8).map((item) => el(document, 'li', null, {}, [
      el(document, 'button', item.name, { type: 'button', 'data-desk-record': item.id }),
      el(document, 'span', `${statusLabel(item.status)}, ${item.units == null ? 'units not stated' : `${number(item.units)} units`}, ${miles(item.meters)}`),
    ]))) : el(document, 'p', 'None in this list, which covers large projects only.')]),
  ];
  if (abatements) parts.push(section(document, 'Newark tax abatements within half a mile', [
    el(document, 'p', abatements.count ? `${abatements.count} projects since 2018${abatements.medianTerm ? `, median term ${number(abatements.medianTerm, abatements.medianTerm % 1 ? 1 : 0)} years` : ''}, ${number(abatements.units)} stated units. These are precedents for a PILOT request.` : 'None adopted since 2018.'),
    el(document, 'ul', null, { class: 'desk-list' }, abatements.closest.map((item) => el(document, 'li', null, {}, [
      el(document, 'button', item.projectName ?? item.name ?? item.projectId, { type: 'button', 'data-desk-record': `project:${item.projectId}` }),
      el(document, 'span', `${item.termYears ? `${item.termYears} years, ` : ''}${item.adopted ?? 'date unknown'}, ${miles(item.meters)}`)]))),
  ]));
  parts.push(
    section(document, 'Check next', [el(document, 'ol', null, { class: 'desk-checks' }, result.diligence.map((item) => el(document, 'li', null, {}, [el(document, 'strong', item.title), el(document, 'span', item.text)])))]),
    section(document, 'Statewide rules in play', [factList(document, regional.statewide)]),
    el(document, 'p', `Checked ${regional.checkedOn}. ${regional.method}`, { class: 'desk-muted' }),
  );
  return parts;
}
