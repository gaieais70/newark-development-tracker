// Runs the overview page and opens the app over it. The page's links also work before this script arrives.
import './home.css';

const home = document.getElementById('home');
const root = document.getElementById('app');
const IDLE_MS = 1200;
let starting = null;

/** Loads and starts the app once. Its menu is on screen when this resolves; `app` resolves when its tools are ready. */
const start = () => {
  starting ??= import('../app/browser.js').catch((error) => { starting = null; throw error; });
  return starting;
};

const show = (name) => {
  home.hidden = name !== 'home';
  root.inert = name === 'home';
  document.title = 'North Jersey Housing Tracker';
};

async function openApp(params, { push = false } = {}) {
  if (push) history.pushState({}, '', params.has('address') ? '?section=sites' : `?${params}`);
  home.setAttribute('aria-busy', 'true');
  try {
    const { app } = await start();
    show('app');
    const section = params.get('section') ?? (params.has('policy') ? 'policy' : params.has('address') || params.has('site') ? 'sites' : 'map');
    root.querySelector(`button[data-section="${CSS.escape(section)}"]`)?.click();
    const ready = await app;
    if (home.hidden) await ready.open?.({ section, policy: params.get('policy'), address: params.get('address') });
  } catch {
    const note = home.querySelector('[data-home-error]') ?? home.querySelector('main').insertAdjacentElement('afterbegin', Object.assign(document.createElement('p'), { role: 'alert' }));
    note.dataset.homeError = '';
    note.textContent = 'This part of the site did not load. Check your connection and try again.';
  } finally { home.removeAttribute('aria-busy'); }
}

home.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const town = event.target.closest('[data-town]');
  const link = event.target.closest('a[href^="?"]');
  if (!town && !link) return;
  event.preventDefault();
  void openApp(new URLSearchParams(town ? { policy: town.dataset.town } : link.getAttribute('href')), { push: true });
});
home.addEventListener('submit', (event) => {
  event.preventDefault();
  void openApp(new URLSearchParams(new FormData(event.target)), { push: true });
});
home.addEventListener('pointerover', (event) => { if (event.target.closest('a, button')) void start().catch(() => {}); }, { passive: true });
root.addEventListener('click', (event) => {
  if (!event.target.closest('[data-home]')) return;
  history.pushState({}, '', location.pathname);
  show('home');
});
window.addEventListener('popstate', () => {
  if (location.search) void openApp(new URLSearchParams(location.search));
  else show('home');
});

const today = new Date().toLocaleDateString('en-CA');
for (const item of home.querySelectorAll('[data-date]')) if (item.dataset.date <= today) item.remove();

if (location.search) void openApp(new URLSearchParams(location.search));
else {
  root.inert = true;
  // Get the app ready behind the page, so the first click is quick. Skipped when the visitor asked to save data.
  const warm = () => setTimeout(() => { if (!navigator.connection?.saveData) void start().catch(() => {}); }, IDLE_MS);
  if (document.readyState === 'complete') warm(); else window.addEventListener('load', warm, { once: true });
}
