// Conservative parser for Newark City Council long term tax abatement ordinance titles.
// Every field is optional: a value is returned only when the title states it unambiguously.

const NUMBER_WORDS = {
  ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10,
  ELEVEN: 11, TWELVE: 12, THIRTEEN: 13, FOURTEEN: 14, FIFTEEN: 15, SIXTEEN: 16, SEVENTEEN: 17,
  EIGHTEEN: 18, NINETEEN: 19, TWENTY: 20, THIRTY: 30, FORTY: 40, FIFTY: 50,
};
const WARD_NAMES = 'NORTH|SOUTH|EAST|WEST|CENTRAL';
const LOT = String.raw`\d+(?:\.\d+)?`;
const LOT_LIST = String.raw`${LOT}(?:\s*(?:,\s*(?:AND\s+|&\s*)?|&|AND)\s*${LOT}(?![\d.]*\s*(?:SQUARE|ACRE|%)))*`;

const unique = (values) => [...new Set(values)];

/** Removes Legistar workflow annotations such as "Deferred 6PSF-e 102225" appended to a title. */
export function cleanTitle(title) {
  return String(title ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s+(?:DEFERRED|FAILED|TABLED|SUBSTITUTED?|WITHDRAWN|NO ACTION TAKEN)\s+(?:\d+PSF|\d+-[A-Z])\b.*$/i, '')
    .replace(/\s+PUBLIC HEARING WILL BE HELD\b.*$/i, '')
    .trim();
}

function termYears(text) {
  const match = text.match(/GRANTING (?:A |AN )?(?:[A-Z-]+\s+)*?\((\d{1,2})\)\s*-?\s*YEAR/);
  return match ? Number(match[1]) : null;
}

/** True for the title shape this pipeline handles: a new grant of a multi-year (not five-year) abatement. */
export function isLongTermGrantTitle(title) {
  const text = cleanTitle(title).toUpperCase();
  if (!/^(?:AN\s+)?ORDINANCE\s+GRANTING\b/.test(text) || !/TAX ABATEMENT/.test(text)) return false;
  const term = termYears(text);
  return term != null && term > 5;
}

export const toTitleCase = (value) => value.toLowerCase()
  .replace(/(^|[\s(/-])([a-z])/g, (_, lead, letter) => `${lead}${letter.toUpperCase()}`)
  .replace(/\b(Llc|Lp|Llp|Inc|Ii|Iii|Iv|Nj|Hmfa|Mlk)\b/g, (word) => word.toUpperCase())
  .replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (_, digits, suffix) => `${digits}${suffix.toLowerCase()}`)
  .replace(/\bMc([a-z])/g, (_, letter) => `Mc${letter.toUpperCase()}`)
  .replace(/\b(And|Of|The)\b/g, (word) => word.toLowerCase())
  .replace(/^./, (letter) => letter.toUpperCase());

function entityName(text) {
  const match = text.match(new RegExp(String.raw`TAX ABATEMENT(?:,? (?:UNDER|PURSUANT TO)\b(?:(?! TO ).)*)? TO (.+?)` +
    String.raw`(?:,\s*(?=C\/O\b|HAVING\b|P\.?\s?O\.?\s+BOX\b|ONE\s|OF\s|\d)|\s+C\/O\b|,?\s+FOR (?:A|THE) (?:PROJECT|ADAPTIVE)\b|,?\s+(?:LOCATED|WHOSE)\b)`));
  if (!match) return null;
  const name = match[1].trim().replace(/,$/, '');
  return name.length >= 3 && name.length <= 120 ? toTitleCase(name) : null;
}

function ward(text) {
  const found = unique([...text.matchAll(new RegExp(String.raw`\b(${WARD_NAMES})\s+WARD\b`, 'g'))].map((match) => match[1]));
  return found.length === 1 ? toTitleCase(found[0]) : null;
}

const MAX_ADDRESS = 220;

// An address capture may not run across another "LOCATED" or past "NEWARK".
const ADDRESS = String.raw`(\d(?:(?!LOCATED\b|NEWARK\b).){0,600}?)`;
const NOT_AN_ADDRESS = /URBAN RENEWAL|SUITE|C\/O|\b(?:INTO|WITH|CONSISTING|UNITS?|STORY|CONSTRUCT)\b/;

function projectAddress(text) {
  const patterns = [
    // "LOCATED AT", "LOCATED ON AT", "LOCATED IN THE SOUTH WARD AT", "LOCATED ON PROPERTY KNOWN AS", …
    String.raw`LOCATED\b[^0-9,]{0,48}?\b(?:AT|AS) ${ADDRESS},?\s+NEWARK\b`,
    String.raw`(?:COMMONLY|ALSO) KNOWN AS ${ADDRESS},?\s+NEWARK\b`,
    String.raw`REAL PROPERTY (?:KNOWN AS|LOCATED AT|AT) ${ADDRESS},?\s+NEWARK\b`,
    String.raw`PROJECT (?:LOCATED )?AT ${ADDRESS},?\s+NEWARK\b`,
    String.raw`LOCATED\b[^0-9,]{0,48}?\b(?:AT|AS) ${ADDRESS}\s+AND IDENTIFIED\b`,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(new RegExp(pattern, 'g'))) {
      const address = match[1]
        .replace(new RegExp(String.raw`\s+(?:AND\s+)?(?:IDENTIFIED|IN THE (?:${WARD_NAMES}) WARD)\b.*$`), '')
        .replace(/[,\s]+$/, '');
      if (NOT_AN_ADDRESS.test(address)) continue;
      // A long list of sites keeps its first address and says that more are named.
      return address.length > MAX_ADDRESS
        ? `${toTitleCase(address.split(',')[0].trim())} and other addresses named in the ordinance`
        : toTitleCase(address);
    }
  }
  return null;
}

const lotsIn = (list) => [...list.matchAll(new RegExp(LOT, 'g'))].map((match) => match[0]);

function parcels(text) {
  const former = [];
  const stripped = text.replace(/\((?:FORMERLY|F\/K\/A|PREVIOUSLY)(?: KNOWN AS)?\s+([^)]*)\)/g, (_, inner) => {
    former.push(inner);
    return ' ';
  });
  const pattern = new RegExp(String.raw`\bBLOCKS?\s+(${LOT})\s*[,.]?\s*(?:AND\s+)?LOTS?\s+(${LOT_LIST})`, 'g');
  const read = (source, inheritedBlock = null) => {
    const found = [];
    for (const match of source.matchAll(pattern)) for (const lot of lotsIn(match[2])) found.push({ block: match[1], lot });
    if (!found.length && inheritedBlock) {
      const lotsOnly = source.match(new RegExp(String.raw`\bLOTS?\s+(${LOT_LIST})`));
      if (lotsOnly) for (const lot of lotsIn(lotsOnly[1])) found.push({ block: inheritedBlock, lot });
    }
    return found;
  };
  const current = read(stripped);
  const lastBlock = current.at(-1)?.block ?? null;
  const previous = former.flatMap((inner) => read(inner, lastBlock));
  const key = ({ block, lot }) => `${block}/${lot}`;
  const dedupe = (list) => list.filter((item, index) => list.findIndex((other) => key(other) === key(item)) === index);
  return { parcels: dedupe(current), formerParcels: dedupe(previous) };
}

const UNIT_MENTION = /(?:\((\d[\d,]*)\)|(?<![\d.,%$(])\b(\d[\d,]*)\b(?![\d%)]))(?:-|\s+(?:[A-Z’'-]+\s+){0,8}?)UNITS?\b/g;
const DECOMPOSITION = /\b(?:INCLUSIVE OF|CONSISTING OF|COMPRISED OF|OF WHICH|WHEREIN|INCLUDING|WHICH INCLUDES?)\b/;

/** Total proposed units, only when the title states one total (a lone count, or a count that is then broken down). */
function units(text) {
  const mentions = [...text.matchAll(UNIT_MENTION)].map((match) => ({
    value: Number((match[1] ?? match[2]).replaceAll(',', '')), start: match.index, end: match.index + match[0].length,
  })).filter(({ value }) => Number.isSafeInteger(value) && value > 0 && value < 5000);
  if (!mentions.length) return null;
  const [first, ...rest] = mentions;
  if (rest.some(({ value }) => value > first.value)) return null;
  if (!rest.length) return first.value;
  // The first count is a total only if it, or a restatement of it, is followed by a breakdown before the next count.
  const brokenDown = mentions.some((mention, index) => mention.value === first.value &&
    DECOMPOSITION.test(text.slice(mention.end, Math.min(mention.end + 120, mentions[index + 1]?.start ?? text.length))));
  const before = text.slice(Math.max(0, first.start - 30), first.start);
  return brokenDown || /TOTAL OF\s*(?:[A-Z-]+\s*)?$/.test(before) ? first.value : null;
}

function stories(text) {
  const values = [];
  for (const match of text.matchAll(/\((\d{1,2})\)\s*-?\s*STOR(?:Y|IES)\b/g)) values.push(Number(match[1]));
  for (const match of text.matchAll(/\b(\d{1,2})\s*-\s*STOR(?:Y|IES)\b/g)) values.push(Number(match[1]));
  for (const match of text.matchAll(/\b([A-Z]+)(?:-|\s)STOR(?:Y|IES)\b/g)) if (NUMBER_WORDS[match[1]]) values.push(NUMBER_WORDS[match[1]]);
  const found = unique(values);
  return found.length === 1 ? found[0] : null;
}

function projectType(text, unitCount) {
  if (/MIXED[\s-]USE/.test(text)) return 'mixed use';
  if (unitCount || /RESIDENTIAL|HOUSING UNITS|APARTMENT/.test(text)) return 'housing';
  if (/WAREHOUSE|INDUSTRIAL|DISTRIBUTION|LOGISTICS|MANUFACTURING/.test(text)) return 'industrial';
  if (/HOTEL/.test(text)) return 'hotel';
  if (/OFFICE|RETAIL|COMMERCIAL/.test(text)) return 'commercial';
  return null;
}

/** Parses one ordinance title. Fields that cannot be read unambiguously are null. */
export function parseAbatementTitle(title) {
  const text = cleanTitle(title).toUpperCase();
  const unitCount = units(text);
  return {
    termYears: termYears(text),
    entity: entityName(text),
    ward: ward(text),
    address: projectAddress(text),
    ...parcels(text),
    units: unitCount,
    stories: stories(text),
    projectType: projectType(text, unitCount),
  };
}

/**
 * The only parts of a Legistar matter this project stores. The full record carries city staff contact details, and the
 * title opens with the applicant's mailing address, so only the wording from the project description onward is kept.
 */
export function slimMatter({ MatterId, MatterFile, MatterTitle }) {
  const title = String(MatterTitle ?? '');
  const project = title.search(/\bFOR\s+(?:(?:A|AN|THE|ITS)\s+)?(?:[A-Z-]+\s+)?PROJECT\b|\bFOR\s+THE\s+(?:REHABILITATION|ADAPTIVE)\b/i);
  const start = project >= 0 ? project : title.search(/\bTO\s+(?:CONSTRUCT|REHABILITATE|ACQUIRE|RENOVATE)\b|\bPROJECT\b/i);
  return { MatterId, MatterFile, MatterTitle: start < 0 ? '' : title.slice(start) };
}
