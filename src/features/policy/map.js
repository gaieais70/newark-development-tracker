// A small municipal map drawn as SVG, shaded by one policy measure.

import { money, number } from '../desk/dom.js';

const SHADES = ['#dbe8f4', '#adc9e3', '#78a6d0', '#3f7cb3', '#0f4c81'];
const NO_DATA = '#eef1f4';
const WIDTH = 420;
const SVG = 'http://www.w3.org/2000/svg';
const RENT_KEYS = { ordinance: ['Rent control', '#2f74b5'], mobile_homes: ['Mobile homes only', '#c47f0a'], none: ['None', '#e3e8ed'] };

export const MEASURES = Object.freeze({
  rent_control: { label: 'Rent control', category: true, value: (town) => town.rent_control.status, text: (town) => (town.cap.summary && town.cap.status === 'ordinance' ? `Rent control, ${town.cap.summary}` : RENT_KEYS[town.rent_control.status][0]) },
  permits: { label: 'Homes permitted per 1,000 residents, 2021 to 2025', value: (town) => town.permitRate, text: (town) => `${number(town.permitRate, 1)}${town.estimated ? ' (mostly estimated)' : ''}`, format: (value) => number(value, 1) },
  rent: { label: 'Median rent', value: (town) => town.acs.median_rent, text: (town) => rentText(town.acs.median_rent), format: money },
  burden: { label: 'Renters paying 30% or more of income', value: (town) => town.acs.burdened_share, text: (town) => (town.acs.burdened_share == null ? 'n/a' : `${number(town.acs.burdened_share)}%`), format: (value) => `${number(value)}%` },
  obligation: { label: 'New affordable homes owed by 2035', value: (town) => (town.obligation.urban_aid ? null : town.obligation.prospective_need), text: (town) => (town.obligation.urban_aid ? 'Exempt (urban aid)' : number(town.obligation.prospective_need)), format: number, missing: 'Exempt (urban aid)' },
});

/** The Census publishes medians above $3,500 as 3501. */
export const rentText = (value) => (value === 3501 ? 'over $3,500' : money(value));

/** Upper bounds of five groups with about the same number of towns in each. */
export function breaks(values) {
  const sorted = values.filter((value) => value != null).sort((a, b) => a - b);
  if (!sorted.length) return [];
  return [...new Set(SHADES.map((_, index) => sorted[Math.ceil(sorted.length * (index + 1) / SHADES.length) - 1]))];
}

function shape(features) {
  const points = features.flatMap(({ geometry }) => geometry.coordinates.flat(geometry.type === 'Polygon' ? 1 : 2));
  const [west, east] = [Math.min(...points.map(([x]) => x)), Math.max(...points.map(([x]) => x))];
  const [south, north] = [Math.min(...points.map(([, y]) => y)), Math.max(...points.map(([, y]) => y))];
  const squeeze = Math.cos((south + north) / 2 * Math.PI / 180);
  const scale = WIDTH / ((east - west) * squeeze);
  const ring = (coordinates) => `M${coordinates.map(([x, y]) => `${((x - west) * squeeze * scale).toFixed(1)} ${((north - y) * scale).toFixed(1)}`).join('L')}Z`;
  return { height: Math.ceil((north - south) * scale), path: ({ type, coordinates }) => (type === 'Polygon' ? [coordinates] : coordinates).flat().map(ring).join('') };
}

export function mountPolicyMap(document, { policy, el, onSelect }) {
  const towns = new Map(policy.towns.map((town) => [town.id, town]));
  const { height, path } = shape(policy.areas.features);
  const make = (tag, attributes) => { const node = document.createElementNS(SVG, tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node; };
  const svg = make('svg', { viewBox: `-2 -2 ${WIDTH + 4} ${height + 4}`, role: 'img', class: 'policy-map__svg' });
  const paths = new Map(policy.areas.features.map(({ properties, geometry }) => [properties.id, make('path', { d: path(geometry), 'data-policy-town': properties.id })]));
  svg.append(...paths.values());
  const legend = el(document, 'div', null, { class: 'policy-legend' });
  const readout = el(document, 'p', '', { class: 'policy-map__readout' });
  const node = el(document, 'figure', null, { class: 'policy-map' }, [svg, readout, legend]);
  let measure = MEASURES.rent_control;
  let selected = null;
  const read = (id) => { const town = towns.get(id); readout.textContent = town ? `${town.name}, ${town.county}: ${measure.text(town)}` : 'Point at a town for its figure. Click it for the full brief.'; };
  svg.addEventListener('mouseover', (event) => read(event.target.dataset?.policyTown ?? selected));
  svg.addEventListener('mouseleave', () => read(selected));
  svg.addEventListener('click', (event) => { if (event.target.dataset?.policyTown) onSelect(event.target.dataset.policyTown); });
  const key = (color, label) => { const swatch = el(document, 'span', null, { 'aria-hidden': 'true' }); swatch.style.backgroundColor = color; return el(document, 'span', null, {}, [swatch, label]); };
  return {
    node,
    draw({ measure: name, visible, town }) {
      measure = MEASURES[name];
      selected = town;
      const shown = new Set(visible.map((item) => item.id));
      const limits = measure.category ? [] : breaks(visible.map(measure.value));
      const shadeAt = (index) => SHADES[limits.length < 2 ? 2 : Math.round(index * (SHADES.length - 1) / (limits.length - 1))];
      const color = (item) => {
        const value = measure.value(item);
        if (measure.category) return RENT_KEYS[value][1];
        return value == null ? NO_DATA : shadeAt(limits.findIndex((limit) => value <= limit));
      };
      for (const [id, item] of paths) {
        item.setAttribute('fill', shown.has(id) ? color(towns.get(id)) : '#fff');
        item.setAttribute('data-shown', String(shown.has(id)));
        item.toggleAttribute('data-selected', id === town);
      }
      if (paths.has(town)) svg.append(paths.get(town)); // drawn last so its outline is not covered
      svg.setAttribute('aria-label', `Map of ${measure.label.toLowerCase()} by town. The table below has the same figures.`);
      const floor = Math.min(...visible.map(measure.value).filter((value) => value != null));
      legend.replaceChildren(...(measure.category ? Object.values(RENT_KEYS).map(([label, shade]) => key(shade, label))
        : [...limits.map((limit, index) => key(shadeAt(index), index ? `up to ${measure.format(limit)}` : `${measure.format(floor)} to ${measure.format(limit)}`)),
          ...(visible.some((item) => measure.value(item) == null) ? [key(NO_DATA, measure.missing ?? 'No data')] : [])]));
      read(town);
    },
  };
}
