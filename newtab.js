// newtab.js — the new tab page's behaviour.
//
// Lives in its own file rather than inline so newtab.html can set
// `script-src 'self'` with no 'unsafe-inline'. That single change is what
// makes injected markup on this page unable to execute, and it costs nothing
// here because the script never needed to be inline in the first place.

// ---- search engine ----
// This page has no preload bridge, so renderer.js passes the chosen engine
// in the query string (`newtab.html?engine=…`). Engines disagree on the
// field name — Marginalia wants `query`, the others want `q` — so the form
// has to be rewritten, not just re-pointed.
// Keep this table in sync with SEARCH_ENGINES in renderer.js.
const params = new URLSearchParams(location.search);

// SearXNG has no fixed home — the instance is chosen in the toolbar and
// arrives here as a parameter. It is re-validated here rather than trusted:
// this page is a file:// document, so a crafted newtab URL would otherwise be
// able to point the search form at any host it liked.
function safeInstance(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

const instance = safeInstance(params.get('instance')) || 'https://searx.be';

const ENGINES = {
  searxng:    { name: 'SearXNG',    action: instance + '/search',                   param: 'q' },
  marginalia: { name: 'Marginalia', action: 'https://marginalia-search.com/search', param: 'query' },
  duckduckgo: { name: 'DuckDuckGo', action: 'https://duckduckgo.com/',              param: 'q' },
  google:     { name: 'Google',     action: 'https://www.google.com/search',         param: 'q' },
};

const engine = ENGINES[params.get('engine')] || ENGINES.searxng;
const form = document.querySelector('form');
const searchInput = form.querySelector('input');

form.action = engine.action;
searchInput.name = engine.param;
searchInput.placeholder = 'Search ' + engine.name;

// ---- clock + greeting ----
function tick() {
  const now = new Date();
  document.getElementById('clock').textContent =
    now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  document.getElementById('date').textContent =
    now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  const h = now.getHours();
  const part = h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
  document.getElementById('greeting').textContent = 'Good ' + part + ', Smruti';
}
tick();
setInterval(tick, 10000);

// ---- quick links ----
const LINKS_STORAGE_KEY = 'brisk:newtab-links';
const DEFAULT_LINKS = [
  { name: 'YouTube',   url: 'https://youtube.com' },
  { name: 'GitHub',    url: 'https://github.com' },
  { name: 'Gmail',     url: 'https://mail.google.com' },
  { name: 'Wikipedia', url: 'https://wikipedia.org' },
  { name: 'Reddit',    url: 'https://reddit.com' },
  { name: 'Maps',      url: 'https://maps.google.com' },
];

function loadLinks() {
  try {
    const raw = localStorage.getItem(LINKS_STORAGE_KEY);
    if (raw === null) return DEFAULT_LINKS.slice();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_LINKS.slice();
    return parsed.filter(
      (item) =>
        item &&
        typeof item.name === 'string' &&
        item.name.length > 0 &&
        typeof item.url === 'string' &&
        safeInstance(item.url) !== null
    );
  } catch {
    return DEFAULT_LINKS.slice();
  }
}

function saveLinks(links) {
  try {
    localStorage.setItem(LINKS_STORAGE_KEY, JSON.stringify(links));
  } catch {
    // Ignore storage errors (e.g. if storage is unavailable).
  }
}

let links = loadLinks();
const wrap = document.getElementById('links');

function createRemoveIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('aria-hidden', 'true');
  const p1 = document.createElementNS(ns, 'path');
  p1.setAttribute('d', 'M3 3l6 6M9 3l-6 6');
  svg.appendChild(p1);
  return svg;
}

function renderLinks() {
  wrap.replaceChildren();
  links.forEach((link, index) => {
    const item = document.createElement('div');
    item.className = 'link-item';

    const a = document.createElement('a');
    a.href = link.url;
    // Nothing here opens in a new context, but if a tile is ever changed to,
    // the opened page must not get a handle back to this one.
    a.rel = 'noopener noreferrer';

    const tile = document.createElement('span');
    tile.className = 'tile';
    tile.textContent = link.name[0].toUpperCase();

    const label = document.createElement('span');
    label.textContent = link.name;

    a.append(tile, label);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'link-remove';
    removeBtn.title = 'Remove ' + link.name;
    removeBtn.setAttribute('aria-label', 'Remove ' + link.name);
    removeBtn.appendChild(createRemoveIcon());
    removeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      links.splice(index, 1);
      saveLinks(links);
      renderLinks();
    });

    item.append(a, removeBtn);
    wrap.appendChild(item);
  });
}

renderLinks();
