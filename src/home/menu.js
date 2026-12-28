/** The menu on the overview page and in the app. On the overview each entry is also a plain link. */
export const MENU = Object.freeze([['home', 'Overview'], ['map', 'Map'], ['policy', 'Towns and laws'], ['projects', 'Projects'], ['sites', 'Check a site'], ['newark', 'Data']]);
export const SECTION_KEY = 'section';
/** The section named in a link, or null. */
export const parseSection = (value) => (MENU.some(([key]) => key === value && key !== 'home') ? value : null);
