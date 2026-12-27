const sentence = (key) => {
  const words = key.replaceAll('_', ' ');
  return /^[a-z]/.test(words) ? words[0].toUpperCase() + words.slice(1) : words;
};
const labelFor = (key) => ({
  title: 'Name', status: 'Status', asOf: 'Status checked', sourceUrl: 'Source', permitNo: 'Permit number',
  type: 'Permit type', date: 'Permit date', address: 'Address', constructionCost: 'Construction cost',
  fee: 'Fee', sqft: 'Area', ward: 'Ward', municipality: 'Municipality', agreement_id: 'Agreement', catalogNote: 'Data note',
  certificateDate: 'Certificate date', certtype: 'Certificate type', units_sale: 'Homes for sale, as reported', units_rent: 'Homes for rent, as reported',
  location: 'Map point', usegroup: 'Building use',
}[key] ?? sentence(key));

function appendHousingSiteDetails(container, record) {
  const document = container.ownerDocument;
  const sourceObjectId = record.sourceObjectId == null || String(record.sourceObjectId).trim() === '' ? null : String(record.sourceObjectId);
  const sourceName = typeof record.raw?.PZProjName === 'string' && record.raw.PZProjName.trim() !== '' ? record.raw.PZProjName : null;
  const heading = document.createElement('h2');
  heading.textContent = sourceObjectId ? `Site #${sourceObjectId}` : (record.title || 'Housing site');
  const type = document.createElement('p');
  type.textContent = 'City-linked housing tracker site';
  const children = [heading, type];
  const appendField = (labelText, value) => {
    const row = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = `${labelText}: `;
    const text = document.createElement('span');
    text.textContent = value == null || value === '' ? 'unknown' : String(value);
    row.append(label, text);
    children.push(row);
  };

  appendField('Source point ID', sourceObjectId);
  appendField('Project reference', record.projectId);
  appendField('Name', sourceName);
  appendField('Address', record.address);
  appendField('Ward', record.ward);
  appendField('Parcel reference', record.parcelId);

  const sourceRow = document.createElement('p');
  const sourceLabel = document.createElement('strong');
  sourceLabel.textContent = 'Source link: ';
  let sourceUrl = null;
  try {
    const parsed = new URL(record.sourceUrl);
    if (['http:', 'https:'].includes(parsed.protocol)) sourceUrl = parsed.href;
  } catch {}
  if (sourceUrl) {
    const link = document.createElement('a');
    link.href = sourceUrl;
    link.rel = 'noopener noreferrer';
    link.target = '_blank';
    link.textContent = 'Open source';
    sourceRow.append(sourceLabel, link);
  } else {
    const unknown = document.createElement('span');
    unknown.textContent = 'unknown';
    sourceRow.append(sourceLabel, unknown);
  }
  children.push(sourceRow);

  const caveat = document.createElement('p');
  caveat.textContent = 'point record; project status and source record date unverified.';
  children.push(caveat);
  container.replaceChildren(...children);
}

// The facts a reader checks first; the rest of the record stays one click away.
const MAIN_FIELDS = ['status', 'asOf', 'permitNo', 'type', 'date', 'address', 'constructionCost', 'units', 'affordable_units', 'proposed_units', 'stories', 'ward', 'municipality', 'developer', 'certificateDate', 'catalogNote'];

export function showDetails(container, item) {
  const document = container.ownerDocument;
  const record = item ?? {};
  if (record.kind === 'housing_site') {
    appendHousingSiteDetails(container, record);
    return;
  }
  const heading = document.createElement('h2');
  heading.textContent = record.title ?? 'Nothing selected';
  const children = [heading];
  if (!item) {
    const hint = document.createElement('p');
    hint.className = 'details-empty';
    hint.textContent = 'Click a project, parcel, permit, or census tract on the map to see its record, source, and surroundings.';
    children.push(hint);
  }
  const fields = record.raw && typeof record.raw === 'object' ? record.raw : {};
  const detail = { ...fields, ...record };
  const skip = new Set(['id', 'raw', 'geometry', 'coordinates', 'sourceUrl', 'source_url', 'owner', 'OWNER', 'kind', 'title', 'name', 'longitude', 'latitude', 'project_id', 'record_id']);
  // These source fields repeat the normalized ones.
  if (record.kind === 'permit') for (const key of ['permitno', 'permittype', 'permitdate', 'certdate', 'constcost', 'permitfee']) skip.add(key);
  const shown = new Set();
  const more = [];
  const entries = Object.entries(detail);
  const rank = ([key]) => (MAIN_FIELDS.includes(key) ? MAIN_FIELDS.indexOf(key) : MAIN_FIELDS.length);
  for (const [key, value] of entries.sort((a, b) => rank(a) - rank(b))) {
    if (skip.has(key) || value == null || value === '' || typeof value === 'object' || shown.has(key)) continue;
    shown.add(key);
    const row = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = `${labelFor(key)}: `;
    const text = document.createElement('span');
    text.textContent = String(value);
    row.append(label, text);
    (MAIN_FIELDS.includes(key) ? children : more).push(row);
  }
  if (record.sourceUrl) {
    const row = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = 'Source: ';
    const link = document.createElement('a');
    try {
      const url = new URL(record.sourceUrl);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        link.href = url.href;
        link.rel = 'noopener noreferrer';
        link.target = '_blank';
        link.textContent = 'Open source';
        row.append(label, link);
      } else row.textContent = `Source: ${record.sourceUrl}`;
    } catch {
      row.textContent = `Source: ${record.sourceUrl}`;
    }
    children.push(row);
  }
  // A record with only a few other fields shows them all; a disclosure would hide more than it saves.
  if (more.length > 3) {
    const rest = document.createElement('details');
    rest.className = 'details-more';
    const summary = document.createElement('summary');
    summary.textContent = `Full record (${more.length} more fields)`;
    rest.append(summary, ...more);
    children.push(rest);
  } else children.push(...more);
  container.replaceChildren(...children);
}
