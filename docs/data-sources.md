# Data sources

Every bundled file is listed here with its origin and limits. Byte sizes and SHA-256 hashes are in `data/manifests/`, and `npm run validate:data` checks them.

## Personal data

These records come from public sources, and some of those sources name private people. The bundled copies leave that out:

- `permits.json`: no owner field is requested from the state, and only an allowed list of fields is kept.
- `city-housing-tracker-sites.geojson`: remarks naming a city employee were removed from project names.
- `legistar-matters.json`: only the matter ID, file number, and project wording are kept. Staff contact fields and applicant mailing addresses were removed.

The acquisition scripts apply the same rules, and `npm run validate:data` fails if an owner field, email address, or phone number appears in the data. Property addresses and the names of development companies remain, because they identify the projects.

Except for `permits.json`, the base files in `public/data/raw/` came without full source documentation. Where a publisher, date, or license is unknown, the table says so.

## Bundled official municipality outlines

`public/data/official/newark-harrison-cousub-2026.geojson` is a query result from the U.S. Census Bureau TIGERweb ACS2026 County Subdivisions layer 22, retrieved October 1, 2026. It contains Newark city (`3401351000`) and Harrison town (`3401730210`) at the January 1, 2026 vintage. The official query, expected GEOIDs, size, and SHA-256 are recorded in [`official-boundary-source.json`](../data/manifests/official-boundary-source.json). The app validates the two IDs and polygon geometry before display. These statistical county-subdivision boundaries are not surveys or legal land descriptions.

The separate supplied `boundary.json` remains available as a Newark fallback; its source URL, vintage, and method are absent. The Census outlines are on by default when the static snapshot loads, with that older fallback off by default. A validated local municipality import replaces the official pair for the current tab, shows each feature's date and source, and can be reversed with **Clear local municipality file**. Local geography and vintage are not inferred to match the 2026 county subdivisions, and no tract join is made.

## Newark and Harrison ACS municipal reference

`public/data/official/newark-harrison-acs5-2024.json` is a local two-row snapshot of the U.S. Census Bureau 2020-2024 ACS 5-year Detailed Table county-subdivision estimates for Newark city and Harrison town. The release date is January 29, 2026; the acquisition timestamp, snapshot byte count and SHA-256, five pinned source-file hashes, and selected source lines are recorded in [`municipal-acs-source.json`](../data/manifests/municipal-acs-source.json). Runtime loads only the checked-in local JSON file. The Sources and data status panel reports this optional source as loaded with two municipality rows or unavailable without a numeric count.

The table shows three direct line-1 estimates with separate published 90% margins of error: B01003 total population (universe: total population; people), B19013 median household income in the past 12 months (universe: households; annual 2024 inflation-adjusted USD), and B25064 median gross rent (universe: renter-occupied housing units paying cash rent; monthly USD including estimated utilities and fuels). Missing ACS jam values remain unavailable, never zero. These five-year period estimates are not 2024 point-in-time counts or current values. They are separate from the 211 supplied Essex County tract polygons/rows and from the TIGERweb county-subdivision outlines with January 1, 2026 geometry vintage. There is no join, aggregation, subtraction, trend, map transfer, or significance comparison between these sources; a side-by-side display does not establish that Newark and Harrison differ statistically.

## City-linked housing tracker site points

The app includes a separate opt-in layer labeled **City-linked housing tracker sites**. Its provenance chain is the [City of Newark Housing Tracker](https://www.newarknj.gov/185/Newark-Housing-Tracker) → [ArcGIS Experience](https://experience.arcgis.com/experience/f258e847c165441bb7d15f4866c13f46/page/OVERVIEW/) → item d1438b68d63f43528f4fb35f2e20c533 → layer ProjectPts_20240419 in the GOAL_2_POINTS feature service. The app uses the [original feature layer](https://services1.arcgis.com/WAUuvHqqP3le2PMh/arcgis/rest/services/GOAL_2_POINTS/FeatureServer/0) only as provenance; runtime reads the checked-in local snapshot and makes no ArcGIS request.

The snapshot contains 1,216 unique OBJECTID source points and was retrieved at 2026-10-05T01:37:33.494Z. Its 318,738 bytes and SHA-256 d862cefe3e283e7c1e3926f0928caddb80cf323315f1e90e8d7a116395625e7e are recorded in the [source manifest](../data/manifests/city-housing-sites-source.json). The byte asset is public/data/official/city-housing-tracker-sites.geojson; each normalized key is housing-site:<OBJECTID>. Only OBJECTID, MUN, ADDRESS, WARD, PROJ_ID, PZProjName, and PAMS_PIN are retained. These are source point records, not verified projects, current construction statuses, vacant sites, parcels, unit totals, or project-status catalog rows. The tracker establishes City linkage, but underlying agency attribution, record vintage, and reuse license are not supplied; the layer name's embedded date is not taken as record vintage.

The monthly permit activity panel counts retained permit records under the same inclusive type/date filter as the map and exports. It preserves the two distinct supplied records whose permit number is NJ-25-111; the chart is not a count of distinct projects, housing starts, or all city permitting.

## Building permits

The permits come from the New Jersey Department of Community Affairs, [NJ Construction Permit Data](https://data.nj.gov/d/w9se-dmra) (public domain, updated monthly). The file holds Newark permits issued since 2022, open and completed, as received by the state through 2026-12-09. The [source record](../data/manifests/permits-source.json) gives the counts, hash, query, and limits.

- **Refresh:** run `npm run fetch:permits`, then `npm run validate:data` and `npm test`. The state deletes records 60 months after it receives them, so the script stops if a refresh would hold fewer permits than the file does now.
- **Location and address:** neither is in the permit data. Both come from the NJOGIS parcel layer by block and lot. When a lot was divided and the parcel layer lacks the new lot, the original lot is used and marked `parent lot`. Permits with no match are left out and counted.
- **Ward:** carried over from the earlier file by lot or block. Its original source is not recorded.
- **Personal data:** the script never requests an owner field, and `validate:data` rejects any field outside the allowed list.
- **Housing units:** as reported. Permit updates can repeat them, and some permits list the same units as both sale and rental, so do not add them up.
- **Status:** `Permit issued` has no certificate yet. `Certificate issued` has one, and its type is kept.

## Supplied files

| File | Observed contents | Coverage and limits |
| --- | --- | --- |
| `boundary.json` | One polygon with `MUN: Newark City` and `source: osm-nominatim` | A supplied Newark boundary snapshot. Source URL, vintage, and boundary method are absent; do not present it as authoritative without verification. |
| `buildings.json` | 61,611 polygon features; all carry `has_height`, with 60,068 set to `true` and 1,543 set to `false` | Footprint source, height units, height derivation, and vintage are absent, so this flag does not establish verified physical building heights. Normalization only exposes a display height when the supplied `height` is a positive finite number; all other display heights remain null. |
| `census_data.json` | 841 tract/year rows across 212 six-digit tract keys | Essex County supplied tract data, not Newark totals. Survey, variable definitions, estimate vintage, and inflation basis are not included here. Suppression sentinels and missing values remain null. |
| `oz-fallback.json` | 13 polygon features with tract and demographic properties | A local Opportunity Zone fallback snapshot. Publisher, source URL, and vintage are absent from the application package. |
| `permits.json` | 16,784 point features; dates range from 2022-01-03 to 2026-11-24 | See Building permits above. Records that share a permit number are kept distinct. |
| `tracts.geojson` | 211 polygon features with six-digit `TRACT` and 11-digit `GEOID` | Supplied Essex County tracts. They do not describe Newark as a single geography; no tract-vintage crosswalk is included. |
| `uez.json` | One polygon with Newark UEZ properties | Source URL, authoritative publisher, and geography vintage are absent from this package. |
| `zillow_rent.json` | 134 monthly rows with `date` and `rent_index`, from 2015-01 through 2026-02 | Zillow product/series, region ID, geography, units, source URL, and observation methodology are unverified. Do not label it a Newark rent level until those details are established. |

## Newark tax abatement ordinance catalog

Three files in `public/data/verified/` hold 138 projects, 142 agreements, and 297 parcel outlines, each citing a City of Newark [Legistar matter](https://webapi.legistar.com/v1/newark/matters) whose final passage is confirmed by a passing adoption action in its Legistar history. They are composed from dated candidate directories listed under `composition` in the [manifest](../data/manifests/verified-catalogs-source.json):

- `data/verified-candidates/2026-11-09/` (rule `legistar-subset`): 12 projects, 13 agreements, and 14 parcels, checked by hand. The project file keeps only the Legistar-sourced lines.
- `data/verified-candidates/2026-11-19/` (rule `append-new-ids`): written by `scripts/fetch-abatement-ordinances.mjs` (`npm run fetch:abatements`). It queries Legistar for every ordinance since 2018-01-01 that grants a multi-year (not five-year) tax abatement and keeps the 140 whose history shows final passage. Each title is parsed conservatively (`scripts/lib/abatement-title.mjs`): units, stories, ward, and project type stay blank unless the title states them unambiguously. Lots are matched to NJGIN parcels by block and lot, falling back to a U.S. Census Geocoder address point when the lot is not in the 2015 layer. `report.json` records every parse, location method, and matched action. Only rows whose IDs are new are appended. An ordinance already in an earlier step keeps its hand-checked row. A later ordinance by the same developer for overlapping lots joins the existing project.

`scripts/build-verified-catalogs.mjs` (`npm run build:catalogs`) composes the steps, checks that every agreement and parcel refers to a known project, and validates each file with the import rules. It then writes the bundled files and the manifest's bytes, hashes, counts, date ranges, and per-step `derived_from` pins. `npm run validate:data` recomposes the catalog and fails if the bundled bytes differ.

Ordinance 21-1901 (930 McCarter Highway) has an agreement row but no project row: its lot is not in the 2015 parcel layer and its address did not geocode. "Approved" means only that the abatement ordinance passed; execution of the financial agreements was not shown, so every agreement is `unknown`; parcel polygons are NJGIN MOD-IV shapes last updated in 2015 and are not legal boundaries; no reuse license is stated. Ordinance 26-0549 has an agreement and parcel but no project row. The catalog is not a complete list of Newark abatements.

No vacant-site catalog is bundled, and no municipality boundaries beyond Newark and Harrison are bundled. Local imports are session-only and do not change these source snapshots.

## Regional files

Five files in `public/data/regional/`, captured December 24, 2026; the rules in `municipalities.json` were rechecked December 27, 2026. Byte sizes and SHA-256 hashes are in `regional-source.json`.

| File | Contents | Source and limits |
| --- | --- | --- |
| `municipal-areas.geojson` | 13 municipal areas | Overture Maps `division_area`, release 2026-12-16.0, from OpenStreetMap. Open Database License 1.0, attribution required. Simplified to 0.00008 degrees. For screening, not a survey. |
| `stations.geojson` | 62 rail, light rail, PATH, and ferry stations | NJ TRANSIT rail GTFS through the Mobility Database mirror, service date May 20, 2026. PATH and ferry points are from OpenStreetMap through Overture and have no trip counts. |
| `municipalities.json` | Tax rates, set-asides, approvals, local rules, statewide rules | Each fact has `source_url`, `basis`, and, where known, `as_of`. Every rule has a `review` of `confirmed`, `partial`, or `unverified`; a confirmed fact must have an official source. `tiers` holds a set-aside that rises with project size, and `in_lieu` marks one that can be paid instead of built. See `docs/rules-verification.md`. A set-aside with status `verify` was not confirmed and is never used as a model input. |
| `pipeline.json` | 25 projects | Each has a source, date where confirmed, and `location_basis`. Coordinates come from National Address Database points or stated intersections. `related_ordinance_projects` names records that are also in the Newark ordinance catalog. |
| `opportunity-zones.geojson` | 30 tracts designated from January 1, 2027 | CDFI Fund list of final designations, published November 5, 2026. All 39 Essex and Hudson GEOIDs were matched to 2020 Census tracts from NJOGIS; 9 Essex tracts outside Newark were left out. |

To update a file, change it, then update its `bytes` and `sha256` in `regional-source.json` and `checked_on` in the file. `validateRegional` in `src/features/desk/data.js` rejects facts without a source, repeated ids, and projects outside the region.

## Housing policy files

Four files in `public/data/policy/`, captured December 27, 2026, cover all 219 municipalities in Hudson, Bergen, Essex, Middlesex, Union, Monmouth, and Passaic counties. Those seven receive the most people from New York State in the IRS 2023-2024 data. `npm run fetch:policy` rebuilds the first three; [`policy-source.json`](../data/manifests/policy-source.json) records every input URL with its size and SHA-256.

| File | Contents | Source and limits |
| --- | --- | --- |
| `municipalities.json` | Rent limits | NJ Department of Community Affairs 2026 rent control survey. The survey text is quoted. Short limits for 36 towns were read by hand and are in `data/policy/reviewed-caps.json`; the script prints `REVIEW` when the survey text behind one changes. Board contacts are left out. The survey can be behind a newer ordinance. |
| `municipalities.json` | Affordable housing obligations, 2025 to 2035 | NJ Department of Community Affairs Fourth Round calculation, October 2024. A court settlement or town resolution can set a different number. |
| `municipalities.json` | Permitted homes, 2019 to November 2026 | US Census Bureau Building Permits Survey. The Census Bureau estimates towns that do not report. The app marks those years "est." and does not treat them as town counts. |
| `municipalities.json` | Rent, income, tenure, and rent burden | US Census Bureau ACS 2020-2024 five-year estimates. Only median rent carries its 90% margin of error. |
| `migration.json` | Moves between New York State and New Jersey counties | IRS Statistics of Income, 2019-2020 to 2023-2024. Counts people on tax returns. Small county pairs are withheld, so totals are minimums. No town detail exists. |
| `areas.geojson` | Municipal outlines | NJ Office of GIS, simplified to about 130 m for a small map. |
| `actions.json` | Laws, bills, and local votes | Compiled by hand from the sources on each entry, which are marked as official, law firm, press, or third party. Not a complete list. Dates calculated from a law's text say so. |

After editing `actions.json`, run `npm run fetch:policy` to update its hash. If your network needs a proxy, set `NODE_USE_ENV_PROXY=1`.

## Live lot lookup

`src/features/desk/live.js` queries these services from the browser when a site is screened. Nothing is stored. Checked December 24, 2026.

| Check | Service | Tested against | Limit |
| --- | --- | --- | --- |
| Typed address | NJ geocoder `Tasks/NJ_Geocode` | Address text | Sent only when someone submits an address (`address.js`). Matches scoring below 85 of 100 are rejected. |
| Lot, assessment, taxes, sale | NJOGIS `Parcels_Composite_NJ_WM` | Point | Tax list data; `DEED_DATE` is YYMMDD. Values are hidden when several records share a lot. Area is computed from `Shape__Area`: `CALC_ACRE` was off by more than 25% on 4% to 25% of the development-type lots sampled in eight towns. |
| Neighbouring lot outlines | NJOGIS `Parcels_Composite_NJ_WM` | Within 150 m of the last lot | Drawn while adding lots; no records are read. |
| Nearby sales | NJOGIS `Parcels_Composite_NJ_WM` | Within half a mile | Five years, $50,000 or more, no condominium or parking units. One row per deed, because a multi-lot deed repeats its full price on each lot. Not screened for arm's-length terms; newest deeds are about January 2025. |
| Site search | NJOGIS `Parcels_Composite_NJ_WM`; NJDEP `Hydrography/43` | Lot center | Class 1, 15C, and 4A or 4B with `IMPRVT_VAL` below `LAND_VAL`. Up to 12,000 records a search. Flood outlines are simplified to about 3 m. |
| FEMA flood zone | NJDEP `Hydrography/43` | Lot | The most severe zone touching the lot is shown. |
| Climate adjusted flood area | NJDEP `Hydrography/48` | Lot | Approximate, tidal areas only. |
| Tidelands claims | NJDEP `Hydrography/30` | Lot | Only `CLAIMED` polygons count. |
| Contaminated sites | NJDEP `Environmental_NJEMS/0` | Lot plus 500 ft | Site points, not contamination extents. |
| Deed notices | NJDEP `Environmental/40` | Lot | Mapped notices only. |
| Urban Enterprise Zone | NJDEP `Government/24` | Point | Active zones. |
| Redevelopment areas | NJDEP `Government/31` | Point | Newest record is from 2017, so a miss is reported as unknown. |
| Historic status | NJDEP `Land/55` and `Land/57` | Point | Listed, eligible, landmark, or locally designated. |
| Newark zoning | Newark GIS `newark_parcels_2023`, `Zoning_Permitted_Uses` | Point | Zoning updated November 17, 2023; use list from 2021. Low-, mid-, and high-rise definitions come from a search extract of Chapter 41:2. |
| Jersey City zoning | Jersey City GIS `Zoning_Districts`, `Redevelopment_Districts`, `Inclusionary_Zoning/3` | Point | Districts edited November 2025, plan districts September 2026, affordable housing tracts May 2024. |
| Hoboken zoning | Hoboken GIS `20200817_Hoboken_Zoning_Project/6`, `20200824_Hoboken_Zoning_RehabRedev_Project/10` | Point | Edited December and November 2026. Superseding plans replace the district; overlay plans are optional. |
| ZIP code | NJOGIS `AddressPoints` | Nearest address within 100 m | Used only to choose the HUD rent. |
| HUD fair market rent | Copied into `src/features/desk/rents.js` | ZIP, else metro area | Fiscal year 2027, from [FedRateCalc](https://fedratecalc.com/fair-market-rent/new-jersey/) and [VoucherMatch](https://vouchermatch.com/blog/section-8-rent-limits-new-jersey-2026-by-county) through search extracts. Not checked against HUD's file. |
| Exit cap rate | Default in `src/features/desk/feasibility.js` | None | About 6%, from a search extract of [Matthews](https://www.matthews.com/insights?search=Northern+New+Jersey), first quarter 2026. |
