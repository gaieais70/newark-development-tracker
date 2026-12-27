// Conservative reader of affordable-unit counts in Newark City Council tax abatement ordinance titles.
// A count is returned only when the title labels it: units called affordable / income restricted / low income,
// or units restricted to a stated share of area median income (AMI). Breakdowns ("OF WHICH (8) UNITS ... 40% AMI")
// are folded into the count they break down, so a tiered title is not double counted. Market-rate counts are read
// the same way, so a mixed-income title that never states a total can still give an affordable share.

import { cleanTitle } from './abatement-title.mjs';

// A bare number counts only outside labels such as "BUILDING 1 INCOME RESTRICTED UNITS".
const NUM = String.raw`(?:\((\d[\d,]*)\)|(?<![\d.,%$(-]|BUILDING |PHASE |TOWER )\b(\d{1,4})\b(?![\d%),.-]))`;
const TERM = String.raw`(?:AFFORDABLE|INCOME[ -]RESTRICTED|LOW(?:[ -]AND[ -](?:VERY[ -])?(?:LOW|MODERATE))?[ -]INCOME|MODERATE[ -]INCOME)`;
const MARKET = String.raw`MARKET[ -]RATE`;
const BEFORE = String.raw`(?:(?:NEW|SENIOR|NON-SENIOR|DEED[ -]RESTRICTED|ONE-BEDROOM|TWO-BEDROOM|THREE-BEDROOM|STUDIO|FAMILY)\s+){0,3}`;
const AFTER = String.raw`(?:\s+(?:HOUSING|RENTAL|RESIDENTIAL|DWELLING|AGE-RESTRICTED|FAMILY|SENIOR)){0,4}`;
const TIER_NOUN = String.raw`(?:(?:HOUSING|RESIDENTIAL|RENTAL|SENIOR|DWELLING|FAMILY|TRANSITIONAL)\s+){0,4}`;

const labelled = (term) => [
  new RegExp(String.raw`${NUM}\s+${BEFORE}${term},?${AFTER}\s+UNITS?\b`, 'g'),
  new RegExp(String.raw`${NUM}\s+(?:UNITS?\s+)?(?:SHALL BE|WILL BE|ARE)\s+${term}`, 'g'),
  new RegExp(String.raw`${NUM}\s+UNITS?\s+OF\s+${term}\s+HOUSING`, 'g'),
];
const AMI_TIER = new RegExp(String.raw`${NUM}\s+${TIER_NOUN}UNITS?\b[^,;()]{0,70}?\d+(?:\.\d+)?\s?%\s*(?:OF\s+)?(?:THE\s+)?(?:AREA\s+MEDIAN|AMI)`, 'g');
const AFFORDABLE_PATTERNS = [...labelled(TERM).map((regex) => [regex, 'labelled']), [AMI_TIER, 'ami-tier']];
const MARKET_PATTERNS = labelled(MARKET).map((regex) => [regex, 'labelled']);
const BREAKDOWN = /\b(?:OF WHICH|CONSISTING OF|COMPRISED OF|COMPRISING|WHICH INCLUDES?|INCLUDING|WHEREIN|SPECIFICALLY)\b/;
const MENTION = /AFFORDABLE|INCOME[ -]RESTRICTED|LOW[ -]INCOME|MODERATE[ -]INCOME|AREA MEDIAN INCOME|\bAMI\b/;

const normalize = (title) => cleanTitle(title).toUpperCase().replace(/[“”"]/g, '"');

function counts(text, patterns) {
  const found = [];
  for (const [pattern, method] of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = Number((match[1] ?? match[2]).replaceAll(',', ''));
      if (!Number.isSafeInteger(value) || value <= 0 || value >= 5000) continue;
      found.push({ value, start: match.index, end: match.index + match[0].length, phrase: match[0], method });
    }
  }
  // One count per position: a labelled phrase wins over an AMI-tier reading of the same words.
  found.sort((a, b) => a.start - b.start || (a.method === 'labelled' ? -1 : 1));
  return found.filter((item, index) => !found.slice(0, index).some((other) => item.start < other.end && other.start < item.end));
}

/** Top-level counts: later counts introduced by a breakdown phrase that fit inside an earlier one are its breakdown. */
function topLevel(text, items) {
  const parts = [];
  for (let index = 0; index < items.length;) {
    const top = items[index];
    let remaining = top.value;
    let next = index + 1;
    if (next < items.length && BREAKDOWN.test(text.slice(top.end, items[next].start))) {
      while (next < items.length && items[next].value <= remaining) remaining -= items[next++].value;
    }
    parts.push(top);
    index = next;
  }
  return parts;
}

const phrases = (parts) => parts.map((part) => part.phrase.replace(/\s+/g, ' ').trim()).join(' + ');
const total = (parts) => parts.reduce((sum, part) => sum + part.value, 0);

/**
 * Returns { status, units, basis, method, marketRateUnits, marketRateBasis } for one ordinance title.
 * status: 'stated' (an affordable count was read), 'mentioned' (affordability or AMI is named without a readable count), 'not-mentioned'.
 */
export function affordabilityFromTitle(title) {
  const text = normalize(title);
  const market = topLevel(text, counts(text, MARKET_PATTERNS));
  const marketFields = { marketRateUnits: market.length ? total(market) : null, marketRateBasis: phrases(market) };
  const parts = topLevel(text, counts(text, AFFORDABLE_PATTERNS));
  if (!parts.length) return { status: MENTION.test(text) ? 'mentioned' : 'not-mentioned', units: null, basis: '', method: '', ...marketFields };
  return {
    status: 'stated',
    units: total(parts),
    basis: phrases(parts),
    method: [...new Set(parts.map((part) => part.method))].join('+'),
    ...marketFields,
  };
}
