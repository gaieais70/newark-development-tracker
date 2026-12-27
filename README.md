# Newark Development Tracker

An interactive map for screening development sites and following real estate projects in Newark, New Jersey, and the 12 municipalities of Hudson County. It runs entirely in the browser, with no account, API key, or server.

## What it does

- **Screen a site.** Click any point to see its lot record, zoning, flood exposure, contamination, historic status, incentive zones, nearby sales, and local approval rules, each with its source.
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
| `npm run check:sources` | Check that the live public services still answer |

## Data and privacy

The bundled data comes from public records, including the City of Newark, the State of New Jersey, the US Census Bureau, the US Treasury, NJ TRANSIT, and OpenStreetMap. Property owner names, staff contact details, and applicant mailing addresses have been removed or were never collected. Permit locations and addresses come from the NJOGIS parcel layer. [Data sources](docs/data-sources.md) lists each file, its limits, and what was removed.

When you screen a site, the browser sends that location to public map services run by the state and some cities. Shortlists stay in your browser, and imported files stay in the open tab.

## Limits

- Some sources state no publisher, date, or reuse license. Check the source before you rely on or republish a record.
- "Approved" on a Newark ordinance project means that the council adopted a tax abatement. It does not mean that the project has land-use approval or is being built.
- Rents, costs, and cap rates in the feasibility model are placeholders to replace with your own.
- Not every local rule is confirmed. Each one shows whether it is confirmed, partly confirmed, or unverified, and [the verification report](docs/rules-verification.md) lists the results by town.
- Zoning is shown for Newark, Jersey City, and Hoboken only. A redevelopment plan can override it.
- Lot areas are measured from tax map outlines, not a survey.

This is an independent project, not affiliated with any government. It is not legal, tax, or investment advice.

## Project layout

| Path | Contents |
| --- | --- |
| `src/app/` | Startup and shared state |
| `src/core/data/` | Data loading and validation |
| `src/features/` | Map, site tools, permits, projects, analytics, and isometric view |
| `src/styles/` | Layout and theme |
| `public/data/` | Data served with the site |
| `data/` | Source manifests and inputs for the ordinance catalog |
| `scripts/` | Data acquisition and checks |

## Deployment

`.github/workflows/pages.yml` tests, builds, and publishes the site to GitHub Pages on each push to `main`. In the repository settings, under **Pages**, set the source to **GitHub Actions** once.
