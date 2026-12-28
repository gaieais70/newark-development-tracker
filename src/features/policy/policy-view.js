// The housing policy panel: a town map, table, and brief; laws and votes; and moves from New York.

import { el, money, number, percent, sourceLink } from '../desk/dom.js';
import { sortableTable } from '../desk/tables-view.js';
import { BASIS_LABELS } from '../desk/data.js';
import { LEVELS, STATUSES, TOPICS, countyMoves, currentStatus, daysUntil, filterTowns, mostlyEstimated, upcoming } from './data.js';
import { MEASURES, mountPolicyMap, rentText } from './map.js';
import { actionsCsv, movesCsv, townsCsv } from './export.js';

const VIEWS = [['towns', 'Towns'], ['laws', 'Laws and votes'], ['moves', 'Moves from New York']];
export const POLICY_KEY = 'policy';
/** A shared link opens one of the views, or one town's brief by its Census ID. */
export const parsePolicyParam = (value) => (/^34\d{8}$/.test(value ?? '') || VIEWS.some(([key]) => key === value) ? value : null);

const longDate = (value) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
const shareText = (value) => (value == null ? 'n/a' : `${number(value)}%`);
const capText = (town) => (town.cap.status === 'none' ? 'None' : town.cap.summary ?? (town.cap.status === 'mobile_homes' ? 'Mobile homes only' : 'See the rule'));

/**
 * Mounts the views in `container` and returns `open(target)` and `destroy()`. Nothing loads until the first `open`.
 * `load()` returns the validated files, `download(file)` saves an export, and `publish(view)` keeps the open view in the address.
 */
export function mountPolicy(container, { load, download, publish = null }) {
  const document = container.ownerDocument;
  const node = el(document, 'div', null, { class: 'policy' }, [el(document, 'p', 'Loading policy records.', { role: 'status' })]);
  container.append(node);
  let policy = null;
  let loading = null;
  let view = 'towns';
  let selected = null;
  let draw = () => {};
  // The viewer's own calendar day, so a law changes to "In force" on its date.
  const today = () => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-'); };

  const statusText = (action) => {
    const status = currentStatus(action, today());
    return status === 'enacted' ? `Takes effect ${longDate(action.effective)}` : STATUSES[status];
  };
  const actionItem = (action) => {
    const names = action.towns.map((id) => policy.towns.find((town) => town.id === id));
    return el(document, 'li', null, { class: 'policy-action', 'data-policy-action': action.id }, [
      el(document, 'strong', action.title), el(document, 'span', statusText(action), { class: 'policy-status', 'data-status': currentStatus(action, today()) }),
      el(document, 'p', action.effect), action.caution ? el(document, 'p', action.caution, { class: 'policy-caution' }) : null,
      el(document, 'p', null, { class: 'desk-cite' }, [`${action.date ? `Last action ${longDate(action.date)}. ` : ''}${action.effective_basis ? `Date basis: ${action.effective_basis}. ` : ''}`,
        ...action.sources.flatMap((source, index) => [index ? '; ' : '', sourceLink(document, source.url, `${source.name} (${BASIS_LABELS[source.basis].toLowerCase()})`)]).filter(Boolean)]),
      ...(names.length && view === 'laws' ? names.map((town) => el(document, 'button', `Open the ${town.name} brief`, { type: 'button', class: 'desk-link', 'data-policy-town': town.id })) : []),
    ]);
  };
  const actionList = (items) => el(document, 'ul', null, { class: 'desk-facts' }, items.map(actionItem));

  const permitChart = (town) => {
    const columns = [...policy.permitYears.map((year) => [String(year), town.permits[year]]), [`2026 to ${longDate(`${policy.permitsThrough}-01`).slice(0, 3)}`, town.permits.ytd]];
    const most = Math.max(1, ...columns.map(([, year]) => year.units));
    return el(document, 'table', null, { class: 'policy-bars' }, [el(document, 'caption', 'New homes permitted'), el(document, 'tbody', null, {}, columns.map(([label, year]) => {
      const bar = el(document, 'span', null, { class: 'policy-bar', 'data-estimated': mostlyEstimated(year), 'aria-hidden': 'true' });
      bar.style.width = `${year.units / most * 100}%`;
      return el(document, 'tr', null, {}, [el(document, 'th', label, { scope: 'row' }), el(document, 'td', null, {}, [bar]), el(document, 'td', `${number(year.units)}${mostlyEstimated(year) ? ' est.' : ''}`)]);
    }))]);
  };
  const row = (label, value, note = null) => el(document, 'div', null, {}, [el(document, 'dt', label), el(document, 'dd', null, {}, [value, note && el(document, 'span', note, { class: 'desk-muted desk-block' })])]);

  const brief = (town) => {
    const { rent_control: rule, obligation, acs, cap } = town;
    const moves = countyMoves(policy).find((item) => item.county === town.county);
    const applies = /^\d+\+$/.test(rule.applies_to ?? '') ? (rule.applies_to === '1+' ? 'Rentals of any size' : `Buildings with ${rule.applies_to.slice(0, -1)} or more homes`) : rule.applies_to;
    const estimatedYears = [...policy.permitYears, 'ytd'].filter((year) => mostlyEstimated(town.permits[year]));
    return [el(document, 'h3', `${town.name}, ${town.county} County`),
      el(document, 'dl', null, { class: 'desk-kv policy-kv' }, [
        row('Rent increase limit', rule.status === 'none' ? 'No rent control ordinance' : capText(town), cap.newer ? 'Set by a newer local vote than the state survey. See below.' : rule.status === 'none' ? null : 'State survey, 2026. Hardship and improvement increases can go higher.'),
        ...(rule.status === 'none' ? [] : [row('Applies to', applies ?? 'Not stated', 'State law exempts newer buildings for up to 30 years.')]),
        row('New affordable homes owed by 2035', obligation.urban_aid ? 'None: qualified urban aid town' : number(obligation.prospective_need), obligation.urban_aid ? null : 'State calculation. A court settlement can set a different number.'),
        row('Substandard homes to repair', number(obligation.present_need)),
        row('Median rent', rentText(acs.median_rent), acs.median_rent_moe ? `Plus or minus ${money(acs.median_rent_moe)}, 2020 to 2024` : '2020 to 2024'),
        row('Renters paying 30% or more of income', shareText(acs.burdened_share)),
        row('Homes that are rented', shareText(acs.renter_share)),
        row('Median household income', money(acs.median_income)),
        ...(moves ? [row(`From New York to ${town.county} County`, `${number(moves.arrivals)} people`, `${policy.latestMove} tax filings. ${number(moves.departures)} moved the other way.`)] : [])]),
      permitChart(town),
      estimatedYears.length ? el(document, 'p', '"est." and hatched bars: the town reported less than half of these permits, so the Census Bureau estimated the rest. Do not use them alone to judge a slowdown.', { class: 'desk-muted' }) : null,
      ...(rule.limit && rule.status !== 'none' ? [el(document, 'details', null, { class: 'policy-rule' }, [el(document, 'summary', 'Full rent rule from the state survey'), el(document, 'p', rule.limit), rule.exceptions && el(document, 'p', `Exceptions: ${rule.exceptions}`),
        el(document, 'p', null, { class: 'desk-cite' }, [rule.ordinance_url && sourceLink(document, rule.ordinance_url, 'Ordinance'), rule.ordinance_url ? '; ' : '', sourceLink(document, 'https://www.nj.gov/dca/home/misc/Rent_Control_Survey.xlsx', 'State survey')].filter(Boolean))])] : []),
      ...(town.actions.length ? [el(document, 'h3', 'Recent local votes', { class: 'desk-subhead' }), actionList(town.actions)] : []),
      el(document, 'div', null, { class: 'desk-actions' }, [el(document, 'button', 'Print brief', { type: 'button', 'data-policy-print': '' }), el(document, 'button', 'Copy link', { type: 'button', 'data-policy-copy': '' }), el(document, 'button', 'Close brief', { type: 'button', 'data-policy-clear': '' })])].filter(Boolean);
  };

  const select = (label, name, options) => {
    const control = el(document, 'select', null, { 'data-policy-filter': name }, options.map(([value, text]) => el(document, 'option', text, { value })));
    return { control, node: el(document, 'label', null, { class: 'desk-field' }, [el(document, 'span', label), control]) };
  };

  const build = () => {
    const tabs = VIEWS.map(([key, label]) => el(document, 'button', label, { type: 'button', 'data-policy-view': key }));
    const status = el(document, 'p', '', { role: 'status', 'aria-live': 'polite', class: 'desk-muted' });
    const save = (file) => { try { download(file); status.textContent = `Downloaded ${file.filename}.`; } catch (error) { status.textContent = `Download failed: ${error?.message ?? 'unknown error'}.`; } };

    // Towns
    const county = select('County', 'county', [['', 'All seven'], ...[...new Set(policy.towns.map((town) => town.county))].sort().map((name) => [name, name])]);
    const size = select('Town size', 'size', [['populous', '40,000 people or more'], ['', 'All towns']]);
    const rent = select('Rent control', 'rent', [['', 'Any'], ['ordinance', 'Has rent control'], ['none', 'No general rent control']]);
    const measure = select('Shade the map by', 'measure', Object.entries(MEASURES).map(([key, item]) => [key, item.label]));
    const map = mountPolicyMap(document, { policy, el, onSelect: (id) => choose(id) });
    const side = el(document, 'section', null, { class: 'policy-brief', 'aria-live': 'polite', tabindex: '-1' });
    const table = sortableTable(document, { caption: 'Housing policy by town', initial: 'population', direction: 'desc', columns: [
      { key: 'name', label: 'Town', value: (town) => town.name, cell: (town) => el(document, 'span', null, {}, [el(document, 'button', town.name, { type: 'button', class: 'desk-link', 'data-policy-town': town.id }), el(document, 'span', `${town.county} County`, { class: 'desk-muted desk-block' })]) },
      { key: 'population', label: 'People, 2020', numeric: true, value: (town) => town.population_2020, cell: (town) => number(town.population_2020) },
      { key: 'cap', label: 'Rent increase limit', value: (town) => (town.cap.status === 'ordinance' ? town.cap.maxPct ?? 99 : null), cell: capText },
      { key: 'rent', label: 'Median rent', numeric: true, value: (town) => town.acs.median_rent, cell: (town) => rentText(town.acs.median_rent) },
      { key: 'burden', label: 'Renters paying 30%+', numeric: true, value: (town) => town.acs.burdened_share, cell: (town) => shareText(town.acs.burdened_share) },
      { key: 'units', label: 'Homes permitted, 2021 to 2025', numeric: true, value: (town) => town.recent.units, cell: (town) => `${number(town.recent.units)}${town.estimated ? ' est.' : ''}` },
      { key: 'rate', label: 'Per 1,000 residents', numeric: true, value: (town) => town.permitRate, cell: (town) => number(town.permitRate, 1) },
      { key: 'obligation', label: 'New affordable homes owed', numeric: true, value: (town) => (town.obligation.urban_aid ? null : town.obligation.prospective_need), cell: (town) => (town.obligation.urban_aid ? 'Exempt' : number(town.obligation.prospective_need)) },
    ] });
    const dates = el(document, 'section', null, { class: 'policy-dates' });
    const drawDates = () => {
      const items = upcoming(policy, today()).slice(0, 5);
      dates.hidden = !items.length;
      dates.replaceChildren(el(document, 'h3', 'Dates ahead'), el(document, 'ol', null, {}, items.map((item) => {
        const days = daysUntil(item.date, today());
        return el(document, 'li', null, {}, [el(document, 'strong', longDate(item.date)), el(document, 'span', days < 60 ? `in ${days} day${days === 1 ? '' : 's'}` : `in ${Math.round(days / 30.4)} months`, { class: 'desk-muted' }),
          el(document, 'button', item.title, { type: 'button', class: 'desk-link', 'data-policy-law': item.action })]);
      })));
    };
    const overview = (visible) => {
      const capped = visible.filter((town) => town.rent_control.status === 'ordinance').length;
      const exempt = visible.filter((town) => town.obligation.urban_aid).length;
      const owed = visible.reduce((sum, town) => sum + (town.obligation.urban_aid ? 0 : town.obligation.prospective_need), 0);
      const units = visible.reduce((sum, town) => sum + town.recent.units, 0);
      const reported = visible.reduce((sum, town) => sum + town.recent.reported, 0);
      return [el(document, 'h3', `${visible.length} town${visible.length === 1 ? '' : 's'} shown`), ...(visible.length ? [el(document, 'ul', null, { class: 'desk-facts' }, [
        `${capped} limit rent increases on ordinary apartments.`, `${visible.length - exempt} must plan for ${number(owed)} new affordable homes by 2035. ${exempt} are exempt as urban aid towns.`,
        `${number(units)} homes were permitted from 2021 to 2025. Towns reported ${percent(units ? reported / units : 0, 0)} of them; the Census Bureau estimated the rest.`].map((text) => el(document, 'li', text))),
        el(document, 'p', 'Choose a town on the map or in the table for its brief.')] : [el(document, 'p', 'No town matches these filters.')])];
    };
    let visible = [];
    const drawTowns = () => {
      visible = filterTowns(policy.towns, { county: county.control.value, size: size.control.value, rent: rent.control.value });
      const town = policy.towns.find((item) => item.id === selected);
      map.draw({ measure: measure.control.value, visible, town: selected });
      table.render(visible);
      side.replaceChildren(...(town ? brief(town) : overview(visible)));
    };
    for (const { control } of [county, size, rent, measure]) control.addEventListener('change', drawTowns);
    const townsView = el(document, 'div', null, { 'data-policy-section': 'towns' }, [
      el(document, 'div', null, { class: 'desk-filters' }, [county.node, size.node, rent.node, measure.node]), el(document, 'div', null, { class: 'policy-top' }, [map.node, side]),
      el(document, 'div', null, { class: 'desk-scroll policy-table', tabindex: '0', role: 'region', 'aria-label': 'Town policy table' }, [table.node]),
      el(document, 'div', null, { class: 'desk-actions' }, [el(document, 'button', 'Download these towns (CSV)', { type: 'button', 'data-policy-csv': 'towns' })]),
      el(document, 'p', '"CPI" means the limit follows inflation. Limits are for a tenant who stays; many towns let rent reset between tenants. "est." means the town reported less than half of its permits and the Census Bureau estimated the rest. Rents and incomes are averages over 2020 to 2024, not current asking rents.', { class: 'desk-muted' })]);

    // Laws and votes
    const level = select('Level', 'level', [['', 'All'], ...Object.entries(LEVELS)]);
    const topic = select('Topic', 'topic', [['', 'All'], ...Object.entries(TOPICS)]);
    const laws = el(document, 'div');
    let listed = [];
    const drawLaws = () => {
      listed = policy.actions.filter((action) => (!level.control.value || action.level === level.control.value) && (!topic.control.value || action.topics.includes(topic.control.value)));
      const at = (action) => currentStatus(action, today());
      const groups = [['Passed, not yet in force', (item) => at(item) === 'enacted', (a, b) => a.effective.localeCompare(b.effective)], ['State and federal rules in force', (item) => item.level !== 'local' && at(item) === 'in_force'],
        ['Pending in Trenton', (item) => item.level === 'state' && at(item) === 'pending'], ['Local votes', (item) => item.level === 'local']];
      const newest = (a, b) => (b.date ?? '').localeCompare(a.date ?? '');
      laws.replaceChildren(...groups.flatMap(([title, test, order]) => { const items = listed.filter(test).sort(order ?? newest); return items.length ? [el(document, 'section', null, { class: 'desk-section' }, [el(document, 'h3', title), actionList(items)])] : []; }));
      if (!listed.length) laws.replaceChildren(el(document, 'p', 'Nothing matches these filters.'));
    };
    for (const { control } of [level, topic]) control.addEventListener('change', drawLaws);
    const lawsView = el(document, 'div', null, { 'data-policy-section': 'laws', class: 'policy-laws' }, [dates, el(document, 'div', null, { class: 'desk-filters' }, [level.node, topic.node]), laws,
      el(document, 'div', null, { class: 'desk-actions' }, [el(document, 'button', 'Download this list (CSV)', { type: 'button', 'data-policy-csv': 'laws' })]),
      el(document, 'p', `Reviewed ${longDate(policy.reviewedOn)}. ${policy.actionsNote} This is not legal advice.`, { class: 'desk-muted' })]);

    // Moves from New York
    const counties = countyMoves(policy).slice(0, 12);
    const largest = Math.max(...counties.map((item) => item.arrivals));
    const first = policy.migration.years[0];
    const movesTable = sortableTable(document, { caption: `People moving between New York State and New Jersey counties, ${policy.latestMove} tax filings`, initial: 'arrivals', direction: 'desc', columns: [
      { key: 'county', label: 'County', value: (item) => item.county, cell: (item) => `${item.county}${item.covered ? '' : ' (no town data here)'}` },
      { key: 'arrivals', label: 'From New York', numeric: true, value: (item) => item.arrivals, cell: (item) => { const bar = el(document, 'span', null, { class: 'policy-bar', 'aria-hidden': 'true' }); bar.style.width = `${item.arrivals / largest * 100}%`; return el(document, 'span', null, { class: 'policy-bar-cell' }, [el(document, 'span', null, { class: 'policy-bar-track' }, [bar]), el(document, 'span', number(item.arrivals))]); } },
      { key: 'departures', label: 'To New York', numeric: true, value: (item) => item.departures, cell: (item) => number(item.departures) },
      { key: 'net', label: 'Net gain', numeric: true, value: (item) => item.net, cell: (item) => number(item.net) },
      { key: 'change', label: `Arrivals since ${first}`, numeric: true, value: (item) => item.change, cell: (item) => `${item.change > 0 ? '+' : ''}${percent(item.change, 0)}` },
      { key: 'income', label: 'Income per arriving tax return', numeric: true, value: (item) => item.income, cell: (item) => money(item.income) },
    ] });
    movesTable.render(counties);
    const total = (year, key) => policy.migration.counties.reduce((sum, item) => sum + (item.years[year]?.[key] ?? 0), 0);
    const movesView = el(document, 'div', null, { 'data-policy-section': 'moves' }, [
      el(document, 'p', `At least ${number(total(policy.latestMove, 'in'))} people moved from New York State to New Jersey between their ${policy.latestMove.replace('-', ' and ')} tax filings, down from ${number(total(first, 'in'))} in ${first}. The seven counties that received the most are the ones covered in Towns.`),
      el(document, 'div', null, { class: 'desk-scroll', tabindex: '0', role: 'region', 'aria-label': 'Moves by county' }, [movesTable.node]), el(document, 'div', null, { class: 'desk-actions' }, [el(document, 'button', 'Download all years (CSV)', { type: 'button', 'data-policy-csv': 'moves' })]),
      el(document, 'p', null, { class: 'desk-muted' }, ['The IRS counts people on tax returns whose address changed. It withholds small county pairs, so totals are minimums, and people who do not file are missing. The figures stop at the county, so they do not show which town people chose. ', sourceLink(document, 'https://www.irs.gov/statistics/soi-tax-stats-migration-data', 'IRS migration data')])]);

    const sections = { towns: townsView, laws: lawsView, moves: movesView };
    node.replaceChildren(el(document, 'nav', null, { class: 'policy-tabs', 'aria-label': 'Policy views' }, tabs), ...Object.values(sections), status);
    draw = () => {
      for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.policyView === view));
      for (const [key, section] of Object.entries(sections)) section.hidden = key !== view;
      node.toggleAttribute('data-brief', view === 'towns' && Boolean(selected));
      if (view === 'towns') drawTowns();
      if (view === 'laws') { drawDates(); drawLaws(); }
      publish?.(view === 'towns' && selected ? selected : view);
    };
    const choose = (id) => {
      selected = id;
      view = 'towns';
      draw();
      side.focus({ preventScroll: true });
      side.scrollIntoView?.({ block: 'nearest' });
    };
    const showLaw = (id) => {
      level.control.value = topic.control.value = '';
      view = 'laws';
      draw();
      laws.querySelector(`[data-policy-action="${id}"]`)?.scrollIntoView?.({ block: 'center' });
    };
    const copyLink = async (button) => {
      const { navigator, location } = document.defaultView;
      try { await navigator.clipboard.writeText(location.href); button.textContent = 'Link copied'; } catch { button.textContent = 'Copy it from the address bar'; }
    };
    const exports = { towns: () => townsCsv(table.visibleRows(), policy, new Date().toISOString()), laws: () => actionsCsv(listed, policy, new Date().toISOString()), moves: () => movesCsv(policy, new Date().toISOString()) };
    node.addEventListener('click', (event) => {
      const target = event.target.closest('[data-policy-view], button[data-policy-town], [data-policy-law], [data-policy-clear], [data-policy-csv], [data-policy-print], [data-policy-copy]');
      if (!target) return;
      const { policyView, policyTown, policyLaw, policyCsv } = target.dataset;
      if (policyView) { view = policyView; draw(); }
      else if (policyTown) choose(policyTown);
      else if (policyLaw) showLaw(policyLaw);
      else if (policyCsv) save(exports[policyCsv]());
      else if (target.hasAttribute('data-policy-print')) document.defaultView.print();
      else if (target.hasAttribute('data-policy-copy')) void copyLink(target);
      else { selected = null; draw(); }
    });
  };

  return {
    destroy() { node.remove(); },
    /** Loads the files on first use, then shows a view or a town's brief. A failed load is tried again on the next open. */
    async open(target = null) {
      const wanted = parsePolicyParam(target);
      if (wanted) { view = /^\d/.test(wanted) ? 'towns' : wanted; if (/^\d/.test(wanted)) selected = wanted; }
      if (!policy) {
        try { loading ??= load(); policy = await loading; } catch (error) {
          loading = null;
          node.replaceChildren(el(document, 'p', `The policy records could not be loaded (${error?.message ?? 'no answer'}). Close this panel and open it again to retry.`, { role: 'alert' }));
          return;
        }
        if (!policy.towns.some((town) => town.id === selected)) selected = null;
        if (!node.querySelector('.policy-tabs')) build();
      }
      draw();
    },
  };
}
