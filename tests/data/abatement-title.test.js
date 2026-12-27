import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, isLongTermGrantTitle, parseAbatementTitle } from '../../scripts/lib/abatement-title.mjs';
import {
  assignProjectIds, centroid, csvCell, finalPassage, groupOrdinances, normalizeEntity, slugFromAddress,
} from '../../scripts/lib/abatement-records.mjs';

// Official Legistar titles (abridged where noted with …), used verbatim otherwise.
const HUDSON = 'AN ORDINANCE GRANTING A TWENTY-TWO (22) YEAR LONG TERM TAX ABATEMENT TO GOMES GENERATION URBAN RENEWAL, LLC, 34-40 HUDSON STREET, NEWARK, NEW JERSEY 07103 FOR A PROJECT, LOCATED IN THE CENTRAL WARD AT 34 HUDSON STREET, NEWARK, NEW JERSEY 07103 AND IDENTIFIED AS BLOCK 2850, LOT 36 ON THE TAX MAP OF THE CITY (THE “PROPERTY”), TO CONSTRUCT A NEW FIVE (5) STORY BUILDING WITH FIFTY-FIVE (55) RESIDENTIAL RENTAL UNITS CONSISTING OF FORTY-FOUR (44) MARKET RATE RESIDENTIAL RENTAL UNITS (THIRTY-SEVEN (37) ONE-BEDROOM UNITS, SIX (6) TWO-BEDROOM UNITS, AND ONE (1) THREE-BEDROOM UNIT), (THE “MARKET RATE UNITS”), ELEVEN (11) AFFORDABLE HOUSING RENTAL UNITS (CENTRAL WARD).\nDeferred 6PSF-e 102225';
const WASHINGTON = 'AN ORDINANCE GRANTING A THIRTY (30) YEAR TAX ABATEMENT TO 289-301 WASHINGTON STREET URBAN RENEWAL, LLC, 1950 RUTGERS UNIVERSITY BOULEVARD, #102, LAKEWOOD, NEW JERSEY 08701, FOR A PROJECT TO CONSTRUCT A RESIDENTIAL TOWER CONSISTING OF (238) MARKET RATE RESIDENTIAL RENTAL UNITS, (59) AFFORDABLE HOUSING RENTAL UNITS, OF WHICH (15) UNITS SHALL BE RESTRICTED TO TENANTS AT 40% OF AREA MEDIAN INCOME (“AMI”), LOCATED AT 289-293 WASHINGTON STREET, NEWARK, NEW JERSEY 07110 AND IDENTIFIED ON THE OFFICIAL TAX MAP OF THE CITY OF NEWARK, AS BLOCK 73, LOT 92.03 (CENTRAL WARD).';
const SUMMER = 'AN ORDINANCE GRANTING A TWENTY-FIVE (25) YEAR LONG TERM TAX ABATEMENT TO CONCEICAO HOMES URBAN RENEWAL LLC, 91 KOSSUTH STREET, NEWARK, NEW JERSEY 07105 FOR A PROJECT, LOCATED IN THE NORTH WARD AT 452-458 SUMMER AVENUE, NEWARK, NEW JERSEY 07104 AND IDENTIFIED AS BLOCK 625, LOT 17 (FORMERLY KNOWN AS LOTS 17 AND 24) ON THE TAX MAP OF THE CITY (THE “PROPERTY”), TO CONSTRUCT A NEW FIVE (5) STORY RESIDENTIAL BUILDING WITH SIXTY-FIVE (65) RESIDENTIAL UNITS';
const PARK_PLACE = 'AN ORDINANCE GRANTING A THIRTY-FIVE (35) YEAR TAX ABATEMENT PURSUANT TO THE NEW JERSEY HOUSING AND MORTGAGE FINANCE AGENCY LAW OF 1983, AS AMENDED AND SUPPLEMENTED, N.J.S.A. 55:14K-1 ET SEQ. TO 10 PARK PLACE NEWARK LLC, C/O BERGER ORGANIZATION, ROBERT TREAT CENTER, 50 PARK PLACE, NEWARK, NEW JERSEY 07102 FOR THE ADAPTIVE REUSE OF THE PROPERTY LOCATED AT 10 PARK PLACE INTO A TEN (10) STORY HIGH-RISE ELEVATOR BUILIGING WITH 196-UNIT FULLY AFFORDABLE RESIDENTIAL RENTAL PROJECT WITH UNITS CONSISTING OF FIFTY-FOUR (54) STUDIO UNITS';
const GEORGIA_KING = 'AN ORDINANCE GRANTING A THIRTY (30) YEAR TAX ABATEMENT TO GK PRESERVATION LLC, 1865 PALMER AVENUE, SUITE 203, LARCHMONT, NEW YORK 10538-1053, FOR A PROJECT TO SIGNIFICANTLY REHABILITATE A FOUR HUNDRED TWENTY-TWO (422) UNIT HOUSING COMPLEX, INCLUDING TWO 18-STORY HIGH RISE BUILDINGS AND 24 TWO AND THREE STORY TOWNHOUSE STYLE BUILDINGS GROUPED IN SIX CLUSTERS, LOCATED AT 200 AND 250 GEORGIA KING VILLAGE, 4-70 LITTLETON AVENUE, 352-374 WEST MARKET STREET AND 17-49 BERGEN STREET AND IDENTIFIED ON THE CITY’S TAX MAPS AS BLOCK 1808, LOT 1, BLOCK 1832, LOT 1, BLOCK 1833, LOTS 1, 60 AND 65 AND BLOCK 1834, LOT 55. (WEST WARD)';
const FIVE_YEAR = 'AN ORDINANCE GRANTING FIVE A (5) YEAR TAX ABATEMENT AND/OR EXEMPTION, FOR A PROJECT CONSISTING OF A TWO-FAMILY NEW CONSTRUCTION, ON REAL PROPERTY KNOWN AS 199 RIDGE STREET, MORE SPECIFICALLY IDENTIFIED ON THE OFFICIAL TAX MAP OF THE CITY OF NEWARK AS BLOCK 534, LOT 28 (NORTH WARD).';

test('selection keeps new long term grants and drops five-year abatements and amendments', () => {
  assert.equal(isLongTermGrantTitle(HUDSON), true);
  assert.equal(isLongTermGrantTitle(PARK_PLACE), true);
  assert.equal(isLongTermGrantTitle(FIVE_YEAR), false);
  assert.equal(isLongTermGrantTitle('AN ORDINANCE AMENDING THE ORIGINAL TAX ABATEMENT GRANTED TO 50 MOUNT PROSPECT GARDENS URBAN RENEWAL, LLC'), false);
  assert.equal(cleanTitle(HUDSON).endsWith('(CENTRAL WARD).'), true);
});

test('a stated total followed by its breakdown is the unit count; separately listed categories are left blank', () => {
  const hudson = parseAbatementTitle(HUDSON);
  assert.deepEqual([hudson.termYears, hudson.entity, hudson.ward, hudson.address], [22, 'Gomes Generation Urban Renewal, LLC', 'Central', '34 Hudson Street']);
  assert.deepEqual([hudson.units, hudson.stories, hudson.projectType], [55, 5, 'housing']);
  assert.deepEqual(hudson.parcels, [{ block: '2850', lot: '36' }]);
  const washington = parseAbatementTitle(WASHINGTON);
  assert.equal(washington.units, null, '238 market-rate plus 59 affordable has no single stated total');
  assert.deepEqual(washington.parcels, [{ block: '73', lot: '92.03' }]);
  assert.equal(parseAbatementTitle(PARK_PLACE).units, 196);
});

test('former lots, multi-block lists, statute preambles and conflicting story counts parse conservatively', () => {
  const summer = parseAbatementTitle(SUMMER);
  assert.deepEqual(summer.parcels, [{ block: '625', lot: '17' }]);
  assert.deepEqual(summer.formerParcels, [{ block: '625', lot: '17' }, { block: '625', lot: '24' }]);
  assert.equal(summer.units, 65);
  assert.equal(parseAbatementTitle(PARK_PLACE).entity, '10 Park Place Newark LLC');
  const gk = parseAbatementTitle(GEORGIA_KING);
  assert.deepEqual(gk.parcels.map(({ block, lot }) => `${block}/${lot}`), ['1808/1', '1832/1', '1833/1', '1833/60', '1833/65', '1834/55']);
  assert.equal(gk.stories, null, '18-story towers and two- and three-story townhouses');
  assert.equal(gk.units, 422);
  assert.equal(gk.ward, 'West');
});

test('final passage ignores first-reading adoptions and failed votes', () => {
  const history = [
    { MatterHistoryId: 1, MatterHistoryActionDate: '2025-10-01T00:00:00', MatterHistoryActionName: 'Advance and Adopt on First Reading as 6F-', MatterHistoryPassedFlag: 1 },
    { MatterHistoryId: 2, MatterHistoryActionDate: '2025-10-22T18:30:00', MatterHistoryActionName: 'Close on Public Hearing and Adopt', MatterHistoryPassedFlag: 0 },
    { MatterHistoryId: 3, MatterHistoryActionDate: '2025-11-06T12:30:00', MatterHistoryActionName: 'Close on Public Hearing and Adopt', MatterHistoryPassedFlag: 1, MatterHistoryPassedFlagName: 'Pass' },
  ];
  assert.deepEqual(finalPassage(history), { historyId: 3, date: '2025-11-06', action: 'Close on Public Hearing and Adopt', body: null, result: 'Pass' });
  assert.equal(finalPassage(history.slice(0, 2)), null);
});

test('grouping and IDs reuse existing catalog projects and never collide', () => {
  const ordinance = (file, date, entity, lots, address) => ({ file, matterId: Number(file.replace('-', '')), passage: { date },
    parsed: { entity, address, parcels: lots.map((lot) => ({ block: '145', lot })), formerParcels: [] } });
  const groups = groupOrdinances([
    ordinance('21-0477', '2021-06-02', '40 Clinton Urban Renewal, LLC', ['62'], '36-40 Clinton Street'),
    ordinance('19-1176', '2019-11-06', '40 Clinton Urban Renewal LLC', ['62'], '36-40 Clinton Street'),
    ordinance('20-1469', '2020-12-16', '50 Mount Prospect Gardens Urban Renewal LLC', ['26'], null),
    ordinance('22-0001', '2022-01-01', 'Another Urban Renewal, LLC', ['99'], '34 Hudson Street'),
  ]);
  assert.deepEqual(groups.map((group) => group.ordinances.map(({ file }) => file)), [['19-1176', '21-0477'], ['20-1469'], ['22-0001']]);
  assignProjectIds(groups, { projectIds: new Set(['nwk-34-hudson-st', 'nwk-905-913-mt-prospect-ave']), projectByOrdinance: new Map(),
    projectByDeveloper: new Map([[normalizeEntity('50 Mount Prospect Gardens Urban Renewal, LLC'), 'nwk-905-913-mt-prospect-ave']]) });
  assert.deepEqual(groups.map(({ projectId, baseProject }) => [projectId, baseProject]),
    [['nwk-36-40-clinton-st', false], ['nwk-905-913-mt-prospect-ave', true], ['nwk-34-hudson-st-22-0001', false]]);
});

test('helpers produce stable slugs, quoted CSV cells and parcel centroids', () => {
  assert.equal(slugFromAddress('763 and 765-767 South Orange Avenue'), 'nwk-763-767-s-orange-ave');
  assert.equal(slugFromAddress('369-379 18th Avenue'), 'nwk-369-379-18th-ave');
  assert.equal(slugFromAddress('76-80 Court Street and 40-44 W. Kinney Street'), 'nwk-76-80-court-st');
  assert.equal(slugFromAddress('1037-1047 and 1057-1059 Bergen Street'), 'nwk-1037-1059-bergen-st');
  assert.equal(slugFromAddress('59-97 Chapel Street (Informally, 35 Riverview Court)'), 'nwk-59-97-chapel-st');
  assert.equal(slugFromAddress('448-452 South Orange Avenue'), 'nwk-448-452-s-orange-ave');
  assert.equal(slugFromAddress('Robert Treat Center'), null);
  assert.equal(csvCell('Gomes Generation Urban Renewal, LLC'), '"Gomes Generation Urban Renewal, LLC"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  const square = { geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] } };
  assert.deepEqual(centroid([square]), [-74.15, 40.75]);
});
