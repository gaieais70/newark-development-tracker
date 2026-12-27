import { mountCatalogOverlays } from './overlay.js';

export function catalogViewModel(imports = {}) {
  const projects = Array.isArray(imports.projects) ? imports.projects : [];
  const vacancies = Array.isArray(imports.vacancies) ? imports.vacancies : [];
  return {
    projects,
    vacancies,
    projectEmptyMessage: projects.length ? '' : 'No verified project catalog loaded. Import projects.csv.',
    vacancyEmptyMessage: vacancies.length ? '' : 'No verified vacant-site file loaded. Import CSV or GeoJSON.',
  };
}

export function mountCatalog(map, imports, store, bundled = {}) {
  return mountCatalogOverlays(map, imports, store, catalogViewModel, bundled);
}
