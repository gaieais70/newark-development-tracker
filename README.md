# North Jersey Housing Tracker

Housing policy for the 219 municipalities in the seven New Jersey counties that receive the most movers from New York, with development site tools for Newark and the 12 municipalities of Hudson County. It runs entirely in the browser, with no account, API key, or server.

## What it does

- **Follow housing policy.** Compare rent limits, affordable housing obligations, permits, rents, and incomes by town. Read each town's brief, the federal and state laws and local votes that affect housing, their effective dates, and yearly moves from New York by county.
- **Check a site.** Type an address or pick a point to see its lot record, zoning, flood exposure, contamination, historic status, incentive zones, nearby sales, and local approval rules, each with its source.
- **Find sites.** Search the state parcel layer for vacant, underbuilt, or publicly owned lots by town, size, walk to rail, and floodplain.
- **Test feasibility.** Turn a lot and a building envelope into units, cost, yield, and land value, with conventional taxes and with a PILOT.
- **Compare towns.** See tax rates, affordable set-asides, stations, and projects for all 13 municipalities.
- **Follow projects.** Browse 25 large regional projects and 138 Newark projects drawn from adopted tax abatement ordinances.
- **Explore permits and census data.** Filter 16,784 Newark building permits, issued since 2022, and shade tracts by income, rent, or population.

Tables and filtered records download as CSV. Permits also download as GeoJSON.

## Run it

You need Node 22.12 or newer.

```bash
npm ci
npm start
```

| Command | Purpose |
| --- | --- |
| `npm test` | Run the test suite |
| `npm run validate:data` | Check data hashes, cross-references, and the absence of personal data |
| `npm run build` | Build the static site into `dist/` |
| `npm run fetch:permits` | Refresh the Newark permits from the state's data |
| `npm run fetch:policy` | Rebuild the housing policy files from state and federal data |
| `npm run check:sources` | Check that the live public services still answer and that reviewed data is not out of date |

## Data and privacy

The bundled data comes from public records, including the City of Newark, the State of New Jersey, the US Census Bureau, the Internal Revenue Service, the US Treasury, NJ TRANSIT, and OpenStreetMap. Property owner names, staff contact details, and applicant mailing addresses have been removed or were never collected. Permit locations and addresses come from the NJOGIS parcel layer. [Data sources](docs/data-sources.md) lists each file, its limits, and what was removed.

When you check a site, the browser sends the address you typed to New Jersey's public address service, and sends the location to public map services run by the state and some cities. Saved sites stay in your browser, and imported files stay in the open tab.

## Limits

- Some sources state no publisher, date, or reuse license. Check the source before you rely on or republish a record.
- "Approved" on a Newark ordinance project means that the council adopted a tax abatement. It does not mean that the project has land-use approval or is being built.
- Rents, costs, and cap rates in the feasibility model are placeholders to replace with your own.
- The list of laws and votes is compiled by hand and is not complete. Rent limits come from a yearly state survey, which can be behind a town's newest ordinance.
- Not every local rule is confirmed. Each one shows whether it is confirmed, partly confirmed, or unverified, and [the verification report](docs/rules-verification.md) lists the results by town.
- Zoning is shown for Newark, Jersey City, and Hoboken only. A redevelopment plan can override it.
- Lot areas are measured from tax map outlines, not a survey.

This is an independent project, not affiliated with any government. It is not legal, tax, or investment advice.

## Project layout

| Path | Contents |
| --- | --- |
| `src/app/` | Startup and shared state |
| `src/core/data/` | Data loading and validation |
| `src/features/` | Map, housing policy, site tools, permits, projects, analytics, and isometric view |
| `src/styles/` | Layout and theme |
| `public/data/` | Data served with the site |
| `data/` | Source manifests, inputs for the ordinance catalog, and hand-read rent limits |
| `scripts/` | Data acquisition and checks |

## Deployment

`.github/workflows/pages.yml` tests, builds, and publishes the site to GitHub Pages on each push to `main`. In the repository settings, under **Pages**, set the source to **GitHub Actions** once.
