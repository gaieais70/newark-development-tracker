import { combineLots, lotName, mergeRows } from './assembly.js';
import { el, money, number, sourceLink } from './dom.js';
import { rentBenchmark } from './rents.js';
import { describeZoning, ZONING_SOURCES } from './zoning.js';

const SOURCES = [['https://njogis-newjersey.opendata.arcgis.com/', 'NJOGIS parcels and MOD-IV'], ['https://dep.nj.gov/gis/', 'NJDEP map services']];

export function renderLiveLoading(document) {
  return el(document, 'section', null, { class: 'desk-section', 'data-desk-live': 'loading', 'aria-live': 'polite', 'aria-busy': 'true' }, [
    el(document, 'h3', 'Lot record and constraints'), el(document, 'p', 'Checking state and city map services.')]);
}

const adder = (rows) => (label, check, describe) => {
  if (!check) return;
  if (!check.ok) { rows.push([label, `Not checked: the service did not answer (${check.note}).`, 'unknown']); return; }
  const [message, level = 'clear', link = null] = [describe(check.value)].flat();
  rows.push([label, message, level, link]);
};
const assessmentRatio = (municipality) => municipality.tax.effective_per_100 / municipality.tax.general_per_100;

/** Rows of [label, text, level]; level colours only findings that need action. */
export const liveRows = (live, municipality) => [...recordRows(live, municipality), ...constraintRows(live)];

function recordRows(live, municipality) {
  const rows = [];
  const add = adder(rows);
  add('Lot', live.parcel, (lot) => (lot ? `Block ${lot.block}, Lot ${lot.lot}${lot.address ? `, ${lot.address}` : ''}` : ['No lot at this point. Click inside a lot, not on a street.', 'unknown']));
  const lot = live.parcel.ok ? live.parcel.value : null;
  if (lot) {
    if (lot.recordCount > 1) rows.push(['Tax records', `${number(lot.recordCount)} records share this lot, usually condominium units, so values are not shown.`, 'check']);
    if (lot.lotSqft) {
      const differs = lot.assessorSqft && Math.abs(lot.assessorSqft / lot.lotSqft - 1) > 0.1;
      rows.push(['Lot area', `${number(lot.lotSqft)} sq ft, measured from the tax map outline${lot.dimensions ? `; assessor lists ${lot.dimensions}` : ''}${differs ? `. The assessor's acreage field says ${number(lot.assessorSqft)} sq ft, so confirm with a survey` : ''}`, differs ? 'check' : 'clear']);
    }
    const use = [lot.classLabel ? `${lot.classLabel} (class ${lot.propertyClass})` : lot.propertyClass, lot.building, lot.yearBuilt && `built ${lot.yearBuilt}`].filter(Boolean).join(', ');
    if (use) rows.push(['Use', use, 'clear']);
    if (lot.assessed) {
      rows.push(['Assessment', `${money(lot.assessed)} (land ${money(lot.land ?? 0)}, building ${money(lot.improvements ?? 0)})`, 'clear']);
      const ratio = assessmentRatio(municipality);
      rows.push(['Implied value', `About ${money(lot.assessed / ratio)}, at the town's average ratio of ${number(ratio * 100)}%. Not an appraisal.`, 'clear']);
    }
    if (lot.lastTax) rows.push(['Last year tax', money(lot.lastTax), 'clear']);
    const rent = rentBenchmark(municipality.county, live.zip?.ok ? live.zip.value : null);
    if (rent) rows.push(['HUD fair market rent', `${rent.area}: ${money(rent.one)} one bedroom, ${money(rent.two)} two bedroom, fiscal year 2027, utilities included.${rent.exact ? '' : ' An area-wide figure; ZIP codes vary widely.'} It tracks the 40th percentile of recent rents, so new buildings usually ask more. From a third-party copy of HUD's table.`, 'clear', rent.source]);
    if (lot.salePrice) rows.push(['Last sale', `${money(lot.salePrice)}${lot.saleDate ? ` on ${lot.saleDate}` : ''}`, 'clear']);
  }
  return rows;
}

export function constraintRows(live) {
  const rows = [];
  const add = adder(rows);
  add('Zoning', live.zoning, describeZoning);
  if (live.zoning?.value?.setAside) add('Affordable housing zone', live.zoning, ({ setAside }) => [`${setAside}% on site in this census tract, when the project needs a variance or plan amendment for more units.`, 'check']);
  add('Redevelopment area', live.redevelopment, (areas) => (areas.length ? [`Inside: ${areas.join('; ')}`, 'check'] : ['None in the state layer, which stops in 2017. Ask the municipality.', 'unknown']));
  add('FEMA flood zone', live.flood, (flood) => (flood ? [flood.label, flood.level === 'low' ? 'clear' : flood.level === 'high' ? 'alert' : 'check'] : ['Not mapped here.', 'unknown']));
  add('State flood area', live.stateFlood, (hit) => (hit ? ['Touches the NJDEP tidal climate adjusted flood area. Expect a higher design elevation.', 'alert'] : 'Outside the tidal climate adjusted flood area'));
  add('Tidelands claim', live.tidelands, (hit) => (hit ? ['The state claims tidelands on part of this lot. Get a title and tidelands search.', 'alert'] : 'No claim mapped'));
  add('Contaminated sites', live.contaminated, (sites) => (sites.length
    ? [`${sites.length} known within 500 ft: ${sites.slice(0, 4).map((site) => `${site.name}${site.address ? ` (${site.address})` : ''}`).join('; ')}${sites.length > 4 ? '; and more' : ''}`, 'check'] : 'None known within 500 ft'));
  add('Deed notice', live.deedNotice, (names) => (names.length ? [`Touches a mapped deed notice: ${[...new Set(names)].join('; ')}`, 'alert'] : 'None mapped'));
  add('Historic status', live.historic, (items) => (items.length ? [items.map((item) => `${item.name} (${item.status})`).join('; '), 'check'] : 'None listed, eligible, or locally designated in the state layer'));
  return rows;
}

const linked = (document, link) => (link ? [document.createTextNode(' '), sourceLink(document, link, 'Open source')] : []);
const rowList = (document, rows) => el(document, 'dl', null, { class: 'desk-kv' }, rows.map(([label, message, level, link]) => el(document, 'div', null, { 'data-level': level }, [el(document, 'dt', label), el(document, 'dd', null, {}, [document.createTextNode(message), ...linked(document, link)])])));

const sourceNote = (document, message, townId) => el(document, 'p', `${message} Screening only: an empty result is not a clearance. The location is sent to these services: `, { class: 'desk-muted' },
  [...SOURCES, ...(ZONING_SOURCES[townId] ? [ZONING_SOURCES[townId]] : [])].flatMap(([url, label], index) => [index ? document.createTextNode(', ') : null, sourceLink(document, url, label)]));

/** Several lots treated as one site: totals, whether they join, constraints by lot, and each tax record. */
export function renderAssembly(document, lots, municipality) {
  const total = combineLots(lots.map(({ lot }) => lot));
  const missing = ({ missing: gaps }) => `Not totaled: no figure for ${gaps.map(lotName).join('; ')}`;
  const sum = (label, part, format) => [label, part.value == null ? missing(part) : format(part.value), part.value == null ? 'unknown' : 'clear'];
  const joined = total.groups == null ? ['Lots join', 'Not checked: a lot outline is missing.', 'unknown']
    : total.groups.length === 1 ? ['Lots join', 'Yes, every lot shares a boundary with another on the tax map', 'clear']
      : ['Lots join', `No, they form ${total.groups.length} separate pieces: ${total.groups.map((group) => group.map(lotName).join(' + ')).join(' | ')}. The totals treat them as one site.`, 'alert'];
  const constraints = mergeRows(lots.map(({ lot, live, extra = [] }) => ({ name: lotName(lot), rows: [...extra, ...constraintRows(live)] })));
  return el(document, 'section', null, { class: 'desk-section', 'data-desk-live': 'ready', 'data-desk-assembly': '' }, [
    el(document, 'h3', `Combined site: ${total.count} lots`),
    rowList(document, [sum('Total lot area', total.area, (value) => `${number(value)} sq ft (${number(value / 43560, 2)} acres)`), joined,
      sum('Total assessment', total.assessed, money),
      ...(total.assessed.value ? [['Implied value', `About ${money(total.assessed.value / assessmentRatio(municipality))}, at the town's average ratio of ${number(assessmentRatio(municipality) * 100)}%. Not an appraisal, and it leaves out any premium for buying every lot.`, 'clear']] : []),
      sum('Total last year tax', total.tax, money)]),
    el(document, 'h3', 'Constraints across the lots', { class: 'desk-subhead' }),
    el(document, 'dl', null, { class: 'desk-kv' }, constraints.map(({ label, level, findings }) => el(document, 'div', null, { 'data-level': level }, [el(document, 'dt', label),
      el(document, 'dd', null, {}, findings.map(({ text, names, link }) => el(document, 'span', null, { class: 'desk-block' }, [document.createTextNode(`${names ? `${names.join('; ')}: ` : ''}${text}`), ...linked(document, link)])))]))),
    el(document, 'h3', 'Lots', { class: 'desk-subhead' }),
    el(document, 'ul', null, { class: 'desk-lots' }, lots.map(({ lot, live }, index) => el(document, 'li', null, { 'data-desk-lot': lotName(lot) }, [
      el(document, 'details', null, {}, [el(document, 'summary', `${lotName(lot)}${lot.address ? `, ${lot.address}` : ''}${lot.lotSqft ? `: ${number(lot.lotSqft)} sq ft` : ''}`), rowList(document, recordRows(live, municipality).slice(1))]),
      index ? el(document, 'button', 'Remove', { type: 'button', 'data-desk-remove-lot': index, 'aria-label': `Remove ${lotName(lot)}` }) : null]))),
    sourceNote(document, 'Each lot was checked on its own. The sections below describe the first lot. Separate owners, easements, and lot consolidation approval are not checked.', municipality.id),
  ]);
}

export function renderLive(document, live, municipality) {
  const rows = liveRows(live, municipality);
  const published = live.parcel.ok ? live.parcel.value?.published : null;
  return el(document, 'section', null, { class: 'desk-section', 'data-desk-live': 'ready', 'aria-live': 'polite' }, [
    el(document, 'h3', 'Lot record and constraints'),
    rowList(document, rows),
    sourceNote(document, `${live.lotTested ? 'Flood, tidelands, and contamination were tested against the whole lot; the rest at the point.' : 'Tested at the point only, because no lot outline was found.'}${published ? ` Tax records published ${published}.` : ''}`, municipality.id),
  ]);
}
