import { NEARBY_PERMIT_METERS, NEARBY_PROJECT_METERS } from './context.js';

function el(document, tag, text = null, attributes = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

const money = (value) => (Number.isFinite(value)
  ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value) : 'not available');
const number = (value) => (Number.isFinite(value) ? new Intl.NumberFormat('en-US').format(value) : 'not available');
const percent = (value, signed = false) => (Number.isFinite(value)
  ? `${signed && value > 0 ? '+' : ''}${(value * 100).toFixed(0)}%` : 'not available');
const miles = (meters) => `${(meters / 1609.344).toFixed(2)} mi`;

function row(document, label, value) {
  const item = el(document, 'p');
  item.append(el(document, 'strong', `${label}: `), el(document, 'span', value));
  return item;
}

/** Appends a "Site context" section to the details panel. Does nothing when there is no context. */
export function appendSiteContext(container, context) {
  if (!context) return;
  const document = container.ownerDocument;
  const section = el(document, 'section', null, { class: 'site-context', 'data-site-context': '', 'aria-labelledby': 'site-context-title' });
  section.append(el(document, 'h3', 'Site context', { id: 'site-context-title' }));

  const zones = el(document, 'ul', null, { class: 'site-context__badges', 'aria-label': 'Incentive zones at this location' });
  const badge = (text, active) => zones.append(el(document, 'li', text, { class: `site-context__badge${active ? ' site-context__badge--active' : ''}` }));
  if (!context.zonesAvailable.oz) badge('Opportunity Zone tracts not loaded', false);
  else badge(context.opportunityZone ? `Opportunity Zone tract ${context.opportunityZone.geoid ?? ''}`.trim() : 'Not in an Opportunity Zone tract',
    Boolean(context.opportunityZone));
  if (!context.zonesAvailable.uez) badge('Urban Enterprise Zone not loaded', false);
  else badge(context.inUez ? 'Urban Enterprise Zone' : 'Not in the Urban Enterprise Zone', context.inUez);
  section.append(zones);
  if (context.zonesAvailable.oz) section.append(el(document, 'p', 'Opportunity Zone status uses the 2018 tract list. A new list takes effect January 1, 2027: use Screen a site to check it.', { class: 'site-context__note' }));

  if (context.tract) {
    const { tract } = context;
    section.append(el(document, 'h4', `Census tract ${tract.tract}${tract.year ? ` · ACS ${tract.year}` : ''}`));
    section.append(row(document, 'Median household income', money(tract.medianIncome)));
    section.append(row(document, 'Median gross rent', `${money(tract.medianRent)}${tract.rentChange
      ? ` (${percent(tract.rentChange.change, true)} since ${tract.rentChange.from})` : ''}`));
    section.append(row(document, 'Renter-occupied share', percent(tract.renterShare)));
    section.append(row(document, 'Population', number(tract.population)));
  } else {
    section.append(el(document, 'p', 'No census tract contains this location.', { class: 'site-context__note' }));
  }

  const nearby = context.nearbyProjects;
  section.append(el(document, 'h4', `Abatement projects within ${miles(NEARBY_PROJECT_METERS)}`));
  section.append(el(document, 'p', nearby.count
    ? `${number(nearby.count)} other ${nearby.count === 1 ? 'project' : 'projects'}; ${number(nearby.units)} proposed units stated for ${nearby.withUnits} of them.`
    : 'No other tax abatement projects nearby.'));
  if (nearby.closest.length) {
    const list = el(document, 'ul', null, { class: 'site-context__nearby', 'aria-label': 'Closest tax abatement projects' });
    for (const project of nearby.closest) {
      const item = el(document, 'li');
      const button = el(document, 'button', project.projectName ?? project.projectId, { type: 'button', 'data-select-record': `project:${project.projectId}` });
      const facts = [miles(project.distance), project.adopted ? `adopted ${project.adopted}` : null,
        project.termYears ? `${project.termYears}-yr term` : null, project.units ? `${number(project.units)} units` : null].filter(Boolean).join(' · ');
      item.append(button, el(document, 'span', facts, { class: 'site-context__facts' }));
      list.append(item);
    }
    section.append(list);
  }

  if (context.permits) {
    const types = Object.entries(context.permits.byType).sort((a, b) => b[1] - a[1]).map(([type, count]) => `${type} ${number(count)}`).join(', ');
    section.append(el(document, 'h4', `Permits within ${miles(NEARBY_PERMIT_METERS)}`));
    section.append(el(document, 'p', `${number(context.permits.count)} permit records from ${context.permits.from} to ${context.permits.to}${types ? ` (${types})` : ''}.`));
  }
  section.append(el(document, 'p', 'Straight-line distances from the record point (parcel outlines use their vertex mean). Tract values are ACS estimates for the containing Essex County tract, not site values. Zone polygons are supplied snapshots whose publisher and vintage are not documented; confirm eligibility with the issuing agency.', {
    class: 'site-context__note',
  }));
  container.append(section);
}
