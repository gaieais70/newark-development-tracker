// Zoning at a point, for the three cities that publish a queryable district map. Elsewhere the panel links the code instead.

const NEWARK = 'https://services1.arcgis.com/WAUuvHqqP3le2PMh/arcgis/rest/services/';
const JERSEY_CITY = 'https://services2.arcgis.com/UXbywc7dSkfgdPp4/arcgis/rest/services/';
const HOBOKEN = 'https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/';
const layer = (base, name, index = 0) => `${base}${name}/FeatureServer/${index}/query`;

export const ZONING_SOURCES = Object.freeze({
  newark: ['https://newgin.maps.arcgis.com/apps/webappviewer/index.html?id=8364d36c5a204dfc8b60b4330af8b1df', 'Newark zoning map'],
  'jersey-city': ['https://experience.arcgis.com/experience/63717e4171904651a65fe9827fcb5571', 'Jersey City zoning map'],
  hoboken: ['https://www.arcgis.com/apps/webappviewer/index.html?id=3673c59835754c0b9bea72d9f0e4406d', 'Hoboken zoning map'],
});

const text = (value) => String(value ?? '').trim() || null;
/** Accepts a bare address or the anchor markup some layers store. Only https links are kept. */
export const cleanLink = (value) => {
  const raw = String(value ?? '');
  const found = (/href="([^"]+)"/.exec(raw)?.[1] ?? raw).trim();
  try { return new URL(found).protocol === 'https:' ? new URL(found).href : null; } catch { return null; }
};
const isoDate = (value) => (Number.isFinite(value) ? new Date(value).toISOString().slice(0, 10) : null);
const unique = (values) => [...new Set(values.filter(Boolean))];

/** `query(url, geometry, parameters)` returns features. Each reader returns null when no district is mapped at the point. */
export const ZONING_READERS = Object.freeze({
  async newark(query, point) {
    const [lot] = await query(layer(NEWARK, 'newark_parcels_2023'), point, { outFields: 'ZONING,ZON_DESC,ZONING_UPD,REDEV_2023,planlink' });
    const zone = text(lot?.attributes.ZONING);
    if (!zone) return null;
    const a = lot.attributes;
    const plan = zone.startsWith('RDV') ? text(a.REDEV_2023) ?? 'an unnamed' : null;
    const uses = plan || !/^[\w/-]+$/.test(zone) ? null : (await query(layer(NEWARK, 'Zoning_Permitted_Uses'), {},
      { where: `ZONE='${zone}' AND (USE_ LIKE '%Dwelling%' OR USE_ LIKE '%Town House%')`, outFields: 'USE_,ALLOWANCE' }))
      .map(({ attributes }) => `${text(attributes.USE_)}${attributes.ALLOWANCE === 'C' ? ' (conditional)' : ''}`);
    return { zone, name: text(a.ZON_DESC), plan, link: cleanLink(a.planlink), asOf: isoDate(a.ZONING_UPD), uses: uses && unique(uses) };
  },
  async 'jersey-city'(query, point) {
    const [districts, subdistricts, tracts] = await Promise.all([
      query(layer(JERSEY_CITY, 'Zoning_Districts'), point, { outFields: 'ZONE,REPLAN,NAME,ADPT_DATE,LINK' }),
      query(layer(JERSEY_CITY, 'Redevelopment_Districts'), point, { outFields: 'RDP_NAME,ZONES' }),
      query(layer(JERSEY_CITY, 'Inclusionary_Zoning', 3), point, { outFields: 'InclusionaryZoning' })]);
    const a = districts[0]?.attributes;
    if (!a) return null;
    const share = /\((\d+)%\)/.exec(tracts[0]?.attributes.InclusionaryZoning ?? '')?.[1];
    const plan = a.REPLAN === 'Yes' ? text(a.NAME) ?? text(a.ZONE) : null;
    return { zone: text(a.ZONE), name: text(a.NAME), plan, adopted: plan ? isoDate(a.ADPT_DATE) : null, link: cleanLink(a.LINK), njsea: /^N\.?J\.?S\.?E\.?A/.test(a.ZONE ?? ''),
      subdistricts: unique(subdistricts.map(({ attributes }) => text(attributes.ZONES))), setAside: share ? Number(share) : null };
  },
  async hoboken(query, point) {
    const [districts, plans] = await Promise.all([
      query(layer(HOBOKEN, '20200817_Hoboken_Zoning_Project', 6), point, { outFields: 'Zone_,CommZone,Hyperlink,Hyperlink2' }),
      query(layer(HOBOKEN, '20200824_Hoboken_Zoning_RehabRedev_Project', 10), point, { outFields: 'CommZone,Hyperlink,OverlaySup' })]);
    const a = districts[0]?.attributes;
    const replaces = plans.find(({ attributes }) => /Supersed/.test(attributes.OverlaySup ?? ''))?.attributes;
    if (!a && !plans.length) return null;
    const isPlan = Boolean(replaces) || a?.Zone_ === 'RPA';
    return { zone: text(a?.Zone_), name: null, plan: isPlan ? text(replaces?.CommZone) ?? text(a.CommZone)?.replace(/ - RPA$/, '') ?? 'an unnamed' : null,
      link: cleanLink(replaces?.Hyperlink) ?? cleanLink(a?.Hyperlink2) ?? cleanLink(a?.Hyperlink),
      overlays: unique(plans.filter(({ attributes }) => /Overlay/.test(attributes.OverlaySup ?? '')).map(({ attributes }) => text(attributes.CommZone))) };
  },
});

// Chapter 41:2 definitions, read from a search extract of the code.
const NEWARK_HEIGHTS = [['Low-Rise Multi', 'low-rise is up to 5 stories or 60 ft'], ['Mid-Rise Multi', 'mid-rise up to 8 stories or 96 ft'], ['High-Rise Multi', 'high-rise 9 stories or more']];

/** [text, level, link] for the zoning row. */
export function describeZoning(zone) {
  if (!zone) return ['No district is mapped at this point. Click inside the lot.', 'unknown'];
  const parts = [];
  if (zone.njsea) parts.push('Meadowlands District: NJSEA zoning applies, not the city code.');
  else if (zone.plan) parts.push(`${/^an unnamed/.test(zone.plan) ? 'A redevelopment plan' : /plan\b/i.test(zone.plan) ? zone.plan : `${zone.plan} redevelopment plan`}${zone.adopted ? `, first adopted ${zone.adopted}` : ''}. The plan replaces the base zoning.`);
  else parts.push(`District ${zone.zone}${zone.name ? `, ${zone.name}` : ''}.`);
  if (zone.subdistricts?.length) parts.push(`Plan district: ${zone.subdistricts.join('; ')}.`);
  if (zone.overlays?.length) parts.push(`Optional overlay plan: ${zone.overlays.join('; ')}.`);
  if (zone.uses) {
    const heights = NEWARK_HEIGHTS.filter(([name]) => zone.uses.some((use) => use.startsWith(name))).map(([, label]) => label);
    parts.push(zone.uses.length ? `Homes the city lists as permitted: ${zone.uses.join(', ').toLowerCase()}.${heights.length ? ` By the code's definitions, ${heights.join(', ')}.` : ''} The use list is from 2021, before the 2023 zoning rewrite, so confirm it.` : 'The city\'s 2021 use list shows no homes permitted here. Confirm against the 2023 zoning rewrite.');
  }
  if (zone.asOf) parts.push(`Zoning on file as of ${zone.asOf}.`);
  return [parts.join(' '), zone.plan || zone.njsea || zone.overlays?.length || zone.uses?.length === 0 ? 'check' : 'clear', zone.link];
}
