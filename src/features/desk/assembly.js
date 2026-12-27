// Combines several tax lots into one development site: totals, and whether the lots actually join.

const FEET_PER_DEGREE = 364567; // latitude, and longitude before the cosine correction
const TOLERANCE_FEET = 3; // tax map edges drawn separately rarely match exactly
const SHARED_FEET = 10; // two lots that meet only at a corner do not make one building site

export const lotKey = (lot) => `${lot.block}|${lot.lot}`;
export const lotName = (lot) => `Block ${lot.block}, Lot ${lot.lot}`;

/** Exempt lots carry no tax bill, so a missing amount there is a real zero rather than a gap. */
const taxOf = (lot) => lot.lastTax ?? (lot.recordCount === 1 && /^15/.test(lot.propertyClass ?? '') ? 0 : null);

function segments(rings, origin) {
  const scale = Math.cos(origin[1] * Math.PI / 180);
  const project = ([lon, lat]) => [(lon - origin[0]) * FEET_PER_DEGREE * scale, (lat - origin[1]) * FEET_PER_DEGREE];
  return rings.flatMap((ring) => ring.slice(1).map((end, index) => [project(ring[index]), project(end)]));
}

function distance([x, y], [[ax, ay], [bx, by]]) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** Feet of the first outline that run along the second, within the drawing tolerance. */
export function sharedFeet(first, second) {
  const origin = first[0][0];
  const other = segments(second, origin);
  let shared = 0;
  for (const [a, b] of segments(first, origin)) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.ceil(length / 2);
    for (let step = 0; step < steps; step += 1) {
      const t = (step + 0.5) / steps;
      const point = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      if (other.some((segment) => distance(point, segment) <= TOLERANCE_FEET)) shared += length / steps;
    }
  }
  return shared;
}

/** Groups of lots that join along a boundary, or null when an outline is missing. */
export function joinedGroups(lots) {
  if (lots.some((lot) => !lot.rings?.length)) return null;
  const groups = [];
  for (const lot of lots) {
    const touching = groups.filter((group) => group.some((other) => sharedFeet(lot.rings, other.rings) >= SHARED_FEET));
    for (const group of touching) groups.splice(groups.indexOf(group), 1);
    groups.push([...touching.flat(), lot]);
  }
  return groups;
}

/** Totals are null when any lot lacks the figure, and `missing` names those lots, so a partial sum never looks complete. */
export function combineLots(lots) {
  const total = (read) => {
    const missing = lots.filter((lot) => read(lot) == null);
    return { value: missing.length ? null : lots.reduce((sum, lot) => sum + read(lot), 0), missing };
  };
  return { count: lots.length, area: total((lot) => lot.lotSqft), assessed: total((lot) => lot.assessed), tax: total(taxOf), groups: joinedGroups(lots) };
}

/** Merges rows of [label, text, level] from several lots. A finding that differs between lots names the lots it applies to. */
export function mergeRows(entries) {
  const order = ['clear', 'unknown', 'check', 'alert'];
  const labels = [...new Set(entries.flatMap(({ rows }) => rows.map(([label]) => label)))];
  return labels.map((label) => {
    const findings = new Map();
    for (const { name, rows } of entries) {
      const row = rows.find(([key]) => key === label);
      if (!row) continue;
      const finding = findings.get(row[1]) ?? { text: row[1], level: row[2], link: row[3] ?? null, names: [] };
      finding.names.push(name);
      findings.set(row[1], finding);
    }
    const list = [...findings.values()].sort((a, b) => order.indexOf(b.level) - order.indexOf(a.level));
    return { label, level: list[0].level, findings: list.map(({ text, link, names }) => ({ text, link, names: list.length > 1 ? names : null })) };
  });
}
