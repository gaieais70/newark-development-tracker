// Map themes: each shows one subject at a time. `layers` are the app's own layers and `regional` are the desk's.

export const MAP_THEMES = Object.freeze([
  { key: 'projects', label: 'Projects', hint: 'Large developments and Newark tax abatements', layers: ['projects', 'vacancies'], regional: ['areas', 'pipeline'] },
  { key: 'zones', label: 'Incentive zones', hint: 'Opportunity Zones and Urban Enterprise Zone', layers: ['oz', 'uez'], regional: ['areas', 'zones'] },
  { key: 'transit', label: 'Transit', hint: 'Rail and ferry stations beside large projects', layers: [], regional: ['areas', 'stations', 'pipeline'] },
  { key: 'permits', label: 'Building permits', hint: 'Newark permits issued since 2022', layers: ['permits'], regional: ['areas'] },
  { key: 'census', label: 'Income and rent', hint: 'Essex County census tracts', layers: ['census'], regional: ['areas'] },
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
