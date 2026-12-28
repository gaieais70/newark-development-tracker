import { MENU } from './menu.js';

// The overview page. The build writes it into index.html, so it can be read before any script or map loads.

const escape = (value) => String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
const number = (value) => value.toLocaleString('en-US');
const longDate = (value) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
const STATUS = { proposed: 'Proposed', approved: 'Approved', under_construction: 'Under construction', completed: 'Completed' };

/** Homes permitted in the last five full years: upper bounds and colors, light to dark. */
export const PERMIT_STEPS = Object.freeze([[100, '#eef2f9', 'Under 100'], [500, '#c3d2ea', '100 to 499'], [2000, '#88a6d3', '500 to 1,999'], [5000, '#4a71b3', '2,000 to 4,999'], [Infinity, '#1f3a6e', '5,000 or more']]);
const RATE_YEARS = 5;
const WIDTH = 560;

function withRecentPermits({ municipalities, permit_years: years }) {
  const recent = years.slice(-RATE_YEARS);
  return { from: recent[0], to: recent.at(-1), towns: municipalities.map((town) => ({ ...town, homes: recent.reduce((sum, year) => sum + town.permits[year].units, 0) })) };
}

/** Town outlines as SVG paths on whole pixels, which keeps the page small. */
export function townPaths(areas) {
  const rings = (geometry) => (geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat());
  const points = areas.features.flatMap((feature) => rings(feature.geometry).flat());
  const west = Math.min(...points.map(([lon]) => lon));
  const north = Math.max(...points.map(([, lat]) => lat));
  const south = Math.min(...points.map(([, lat]) => lat));
  const squash = Math.cos((north + south) / 2 * Math.PI / 180);
  const scale = WIDTH / ((Math.max(...points.map(([lon]) => lon)) - west) * squash);
  const path = (ring) => {
    let [x, y] = [0, 0];
    let text = '';
    for (const [lon, lat] of ring) {
      const [nextX, nextY] = [Math.round((lon - west) * squash * scale), Math.round((north - lat) * scale)];
      if (!text) text = `M${nextX} ${nextY}l`;
      else if (nextX !== x || nextY !== y) text += `${nextX - x} ${nextY - y} `;
      [x, y] = [nextX, nextY];
    }
    return `${text.trim()}z`;
  };
  return { width: WIDTH, height: Math.ceil((north - south) * scale), paths: new Map(areas.features.map((feature) => [feature.properties.id, rings(feature.geometry).map(path).join('')])) };
}

const townType = (town) => `${town.name} ${town.type.toLowerCase()}`;

/** `policy` holds the raw policy files and `pipeline` the regional project list. */
export function renderHome({ municipalities, migration, actions, areas, pipeline }) {
  const { from, to, towns } = withRecentPermits(municipalities);
  const map = townPaths(areas);
  const color = (homes) => PERMIT_STEPS.find(([limit]) => homes < limit)[1];
  const busiest = [...towns].sort((a, b) => b.homes - a.homes).slice(0, 8);
  const year = migration.years.at(-1);
  const arrivals = migration.counties.filter((county) => county.covered && county.years[year]).sort((a, b) => b.years[year].in - a.years[year].in);
  const most = arrivals[0].years[year].in;
  const dates = [...actions.actions.filter((action) => action.effective && action.status !== 'pending').map(({ effective, title }) => ({ date: effective, title })), ...actions.deadlines]
    .filter(({ date }) => date > actions.reviewed_on).sort((a, b) => a.date.localeCompare(b.date));
  const projects = pipeline.projects.filter((project) => STATUS[project.status] && project.status !== 'completed').sort((a, b) => b.units - a.units).slice(0, 6);
  const townNames = new Map(pipeline.towns);

  const shapes = towns.map((town) => `<path data-town="${town.id}" fill="${color(town.homes)}" d="${map.paths.get(town.id)}"><title>${escape(townType(town))}: ${number(town.homes)}</title></path>`).join('');
  const menu = MENU.map(([key, label]) => (key === 'home' ? `<a href="./" aria-current="page">${label}</a>` : `<a href="?section=${key}">${label}</a>`)).join('');

  return `<header class="app-header"><div class="brand-block"><h1>North Jersey Housing Tracker</h1></div><nav class="section-nav" aria-label="Sections">${menu}</nav></header>
<main class="home">
<section class="home-lead">
<div>
<h2>What North Jersey is building, and the rules that shape it</h2>
<p>Rent limits, affordable housing obligations, permits, and new laws for ${towns.length} towns in the seven counties that receive the most people from New York.</p>
<form class="home-address" action="./" method="get"><label for="home-address">Check a property in Newark or Hudson County</label><div><input id="home-address" name="address" type="text" required autocomplete="off" placeholder="280 Grove Street, Jersey City"><button type="submit">Check address</button></div><p>Shows zoning, flood risk, taxes, and local rules. The State of New Jersey's address service finds the location.</p></form>
<p class="home-actions"><a href="?policy=towns">Compare towns</a><a href="?section=map">Open the map</a></p>
</div>
<figure class="home-map"><figcaption><strong>Homes permitted by town, ${from} to ${to}</strong> <span>Select a town for its rules.</span></figcaption>
<svg viewBox="-1 -1 ${map.width + 2} ${map.height + 2}" role="img" aria-label="Map of homes permitted in ${towns.length} towns. The table of towns below lists the largest totals.">${shapes}</svg>
<ul class="home-key">${PERMIT_STEPS.map(([, fill, label]) => `<li><span style="background:${fill}"></span>${label}</li>`).join('')}</ul></figure>
</section>
<div class="home-columns">
<section><h3>What changes next</h3><ol class="home-dates">${dates.map(({ date, title }) => `<li data-date="${date}"><time datetime="${date}">${longDate(date)}</time> <span>${escape(title)}</span></li>`).join('')}</ol><p><a href="?policy=laws">All laws and votes</a></p></section>
<section><h3>Most homes permitted</h3><table><thead><tr><th scope="col">Town</th><th scope="col">Homes, ${from} to ${to}</th></tr></thead><tbody>${busiest.map((town) => `<tr><th scope="row"><a href="?policy=${town.id}">${escape(town.type === 'Township' ? townType(town) : town.name)}</a></th><td>${number(town.homes)}</td></tr>`).join('')}</tbody></table><p><a href="?policy=towns">All ${towns.length} towns</a></p></section>
<section><h3>Arrivals from New York</h3><table class="home-bars"><thead><tr><th scope="col">County</th><th scope="col">People, ${escape(year)} tax filings</th></tr></thead><tbody>${arrivals.map((county) => `<tr><th scope="row">${escape(county.county)}</th><td><span style="width:${Math.round(county.years[year].in / most * 100)}%"></span><b>${number(county.years[year].in)}</b></td></tr>`).join('')}</tbody></table><p><a href="?policy=moves">Arrivals and departures by year</a></p></section>
</div>
<section class="home-projects"><h3>Largest projects under way</h3><table><thead><tr><th scope="col">Project</th><th scope="col">Town</th><th scope="col">Status</th><th scope="col">Homes</th></tr></thead><tbody>${projects.map((project) => `<tr><th scope="row">${escape(project.name)}</th><td>${escape(townNames.get(project.municipality) ?? '')}</td><td>${STATUS[project.status]}</td><td>${number(project.units)}</td></tr>`).join('')}</tbody></table><p><a href="?section=projects">All tracked projects</a></p></section>
<footer><p>Permits come from the Census Bureau, which estimates figures for towns that did not report. Arrivals come from IRS tax returns. Projects come from press and municipal documents, checked ${longDate(pipeline.checked_on)}, and are not a complete list.</p><p>An independent research tool, not affiliated with any government. Not legal, tax, or investment advice. <a href="?section=newark">Sources and downloads</a></p></footer>
</main>`;
}
