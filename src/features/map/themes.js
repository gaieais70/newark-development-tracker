// Map themes: each shows one subject at a time. `layers` are the app's own layers and `regional` are the desk's.

/** Below this zoom the map shows totals by area; from here on it shows single projects and permits. */
export const NEAR_ZOOM = 13;

export const MAP_THEMES = Object.freeze([
  { key: 'projects', label: 'Projects', hint: 'Homes in large projects, by town. Zoom in or select a town to see each project.', layers: ['projects', 'vacancies'], regional: ['areas', 'pipeline'] },
  { key: 'zones', label: 'Tax incentive zones', hint: 'Federal Opportunity Zones, and the Urban Enterprise Zone in Newark.', layers: ['oz', 'uez'], regional: ['areas', 'zones'] },
  { key: 'transit', label: 'Rail and ferry stations', hint: 'PATH, light rail, commuter rail, and ferry stops.', layers: [], regional: ['areas', 'stations'] },
  { key: 'permits', label: 'Building permits', hint: 'Newark permits since 2022, counted by quarter-mile block. Zoom in to see each permit.', layers: ['permits'], regional: ['areas'] },
  { key: 'census', label: 'Income and rent', hint: 'Census tracts in Essex County.', layers: ['census'], regional: ['areas'] },
]);

// Outlines, footprints, and imported vacant sites can be on under any theme.
const SUBJECT_LAYERS = ['projects', 'oz', 'uez', 'pilot', 'permits', 'census', 'housingSites'];

/** The theme whose subject layers are exactly the visible ones, or null for a custom mix. */
export function themeOf(visible) {
  return MAP_THEMES.find((theme) => SUBJECT_LAYERS.every((layer) => Boolean(visible[layer]) === theme.layers.includes(layer))) ?? null;
}

/** Turns on one theme's layers and turns off the other subjects. */
export function showTheme(store, key) {
  const theme = MAP_THEMES.find((item) => item.key === key);
  if (!theme) return;
  for (const layer of [...SUBJECT_LAYERS, 'vacancies']) {
    const visible = theme.layers.includes(layer);
    if (store.getState().visible[layer] !== visible) store.dispatch({ type: 'SET_LAYER', layer, visible });
  }
}
