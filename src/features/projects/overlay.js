import { hasCentralMapSelection } from '../../shared/map-selection.js';
import { NEAR_ZOOM } from '../map/themes.js';
import { mergeCatalog } from '../../shared/catalog-merge.js';

const collection = (records) => ({
  type: 'FeatureCollection',
  features: records.filter((record) => record.geometry).map((record) => ({
    type: 'Feature', id: record.id, geometry: record.geometry,
    properties: {
      appId: record.id, kind: record.kind, title: record.title, status: record.status,
      asOf: record.asOf, sourceUrl: record.sourceUrl, permitType: null, permitDate: null,
      height: null, hasHeight: false,
    },
  })),
});

const hasPolygons = (records) => records.some((record) => ['Polygon', 'MultiPolygon'].includes(record.geometry?.type));
const POINT_LAYER_PRECEDENCE = ['housing-sites-points', 'permit-circles', 'project-circles', 'vacancy-circles'];

export function mountCatalogOverlays(map, imports, store, makeViewModel, bundled = {}) {
  let currentImports = imports ?? { projects: [], vacancies: [] };
  let viewModel = makeViewModel(currentImports);
  const layerIds = ['project-circles', 'vacancy-circles', 'vacancy-fill', 'vacancy-line'];
  const sourceIds = ['project-points', 'vacancy-sites'];
  const onSelect = (event) => {
    if (hasCentralMapSelection(map)) return;
    const id = event.features?.[0]?.properties?.appId;
    if (id) store.dispatch({ type: 'SELECT', id });
  };
  let fillClickAttached = false;

  if (!map.getSource('project-points')) map.addSource('project-points', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getLayer('project-circles')) map.addLayer({
    id: 'project-circles', type: 'circle', source: 'project-points', minzoom: NEAR_ZOOM,
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 13, 7], 'circle-color': '#8064ad', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1 },
  });
  if (!map.getSource('vacancy-sites')) map.addSource('vacancy-sites', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

  const addVacancyLayers = (records) => {
    const polygons = hasPolygons(records);
    const beforeId = POINT_LAYER_PRECEDENCE.find((id) => map.getLayer(id));
    if (polygons && !map.getLayer('vacancy-fill')) map.addLayer({
      id: 'vacancy-fill', type: 'fill', source: 'vacancy-sites', filter: ['==', '$type', 'Polygon'],
      paint: { 'fill-color': '#eab308', 'fill-opacity': 0.25 },
    }, beforeId);
    if (polygons && !map.getLayer('vacancy-line')) map.addLayer({
      id: 'vacancy-line', type: 'line', source: 'vacancy-sites', filter: ['==', '$type', 'Polygon'],
      paint: { 'line-color': '#a16207', 'line-width': 1.5 },
    }, beforeId);
    if (!map.getLayer('vacancy-circles')) map.addLayer({
      id: 'vacancy-circles', type: 'circle', source: 'vacancy-sites', filter: ['==', '$type', 'Point'],
      paint: { 'circle-radius': 6, 'circle-color': '#eab308', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1 },
    });
  };
  addVacancyLayers(currentImports.vacancies ?? []);
  map.on('click', 'project-circles', onSelect);
  map.on('click', 'vacancy-circles', onSelect);
  if (map.getLayer('vacancy-fill')) {
    map.on('click', 'vacancy-fill', onSelect);
    fillClickAttached = true;
  }

  function setState(state = store.getState()) {
    currentImports = state.imports ?? currentImports;
    const sourceProjects = mergeCatalog(bundled.projects, currentImports.projects);
    const projects = state.projectStatus === 'all' || !state.projectStatus
      ? sourceProjects
      : sourceProjects.filter((record) => record.status === state.projectStatus);
    const vacancies = currentImports.vacancies ?? [];
    viewModel = makeViewModel({ ...currentImports, projects });
    if (sourceProjects.length && projects.length === 0) viewModel.projectEmptyMessage = 'No projects match this status.';
    map.getSource('project-points').setData(collection(projects));
    map.getSource('vacancy-sites').setData(collection(vacancies));
    addVacancyLayers(vacancies);
    for (const id of layerIds) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', state.visible?.[id.startsWith('project-') ? 'projects' : 'vacancies'] === false ? 'none' : 'visible');
    }
    if (map.getLayer('vacancy-fill') && !fillClickAttached) {
      map.on('click', 'vacancy-fill', onSelect);
      fillClickAttached = true;
    }
    return viewModel;
  }
  setState({ ...store.getState(), imports: currentImports });
  const unsubscribe = store.subscribe?.(() => setState());

  return {
    setState,
    getViewModel: () => viewModel,
    destroy() {
      unsubscribe?.();
      map.off('click', 'project-circles', onSelect);
      map.off('click', 'vacancy-circles', onSelect);
      map.off('click', 'vacancy-fill', onSelect);
      for (const id of layerIds) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of sourceIds) if (map.getSource(id)) map.removeSource(id);
    },
  };
}
