'use strict';
/* The Setup guide's practice copy: the whole app, started a second time inside the little phone (sim.html).
 * It is the same code and the same screens, but cut off from everything real BEFORE any of it loads:
 *   - storage lives in memory only (this device's saved data and login cannot be read or written)
 *   - no database, no server calls, no service worker, no pop-up windows
 * So every button can really be pressed: rooms are really created, a resident really checks in, and all of
 * it is thrown away when the phone is closed. */
(function () {
  let world = null;
  try { world = window.parent !== window && window.parent.gdWorld ? JSON.parse(JSON.stringify(window.parent.gdWorld())) : null; } catch (e) { world = null; }
  if (!world) { location.replace('/'); return; }

  const memory = () => {
    const m = new Map();
    return {
      getItem: k => (m.has(String(k)) ? m.get(String(k)) : null), setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: k => { m.delete(String(k)); },
      clear: () => m.clear(), key: i => [...m.keys()][i] || null, get length() { return m.size; },
    };
  };
  const local = memory(), session = memory();
  const set = (obj, key, value) => Object.defineProperty(obj, key, { value, configurable: true, writable: true });
  set(window, 'localStorage', local); set(window, 'sessionStorage', session);
  set(window, 'indexedDB', undefined); set(window, 'caches', undefined); set(window, 'BroadcastChannel', undefined);
  try { delete Navigator.prototype.serviceWorker; } catch (e) { /* not there */ }
  // if any of that did not take, do not start at all
  if (window.localStorage !== local || window.sessionStorage !== session || window.indexedDB || 'serviceWorker' in navigator) return;

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, opt) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.origin);
    const get = !opt || !opt.method || opt.method === 'GET';
    if (get && url.origin === location.origin && !/\/api\//.test(url.pathname)) return realFetch(url.href);
    return Promise.reject(new TypeError('practice copy: no network'));
  };
  window.XMLHttpRequest = undefined; window.WebSocket = undefined; window.EventSource = undefined;
  set(navigator, 'sendBeacon', () => false); set(navigator, 'share', undefined);
  window.open = () => null; window.print = () => {};
  history.pushState = history.replaceState.bind(history);   // the phone must not add to the Back button

  // the owner's own panel: their hostel name, plan, modules, settings, language and colours; an empty register
  const me = { id: 'gd-me', username: 'gd.practice', full_name: world.user.full_name, phone: world.user.phone, password: 'practice-only', is_super: false, lang: world.lang, active: true };
  const org = { ...world.org, id: 'gd-org', status: 'active' }, hostel = { ...world.hostel, id: 'gd-hostel', org_id: 'gd-org' };
  local.setItem('hostelos.demo.v2', JSON.stringify({
    v: 2, orgs: [org], hostels: [hostel, ...(world.others || []).map((name, i) => ({ ...hostel, id: 'gd-other' + i, name, settings: {} }))], profiles: [me], docs: { 'gd-hostel': {} },
    members: [{ id: 'gd-member', user_id: 'gd-me', org_id: 'gd-org', hostel_id: null, role: 'owner', perms: [], deny: [], ref_id: null, active: true }],
  }));
  local.setItem('hostelos.demo.session', JSON.stringify({ uid: 'gd-me' }));
  local.setItem('hostelos.lang', world.lang); local.setItem('hostelos.lang.local', JSON.stringify(1));
  local.setItem('hostelos.theme', JSON.stringify(world.theme));
  local.setItem('hostelos.plans', JSON.stringify(world.plans));
  local.setItem('hostelos.guide.gd-hostel.seen', '1');   // an empty hostel is normally sent to the guide: not inside the guide
  window.HOSTELOS_CONFIG = { APP_NAME: world.appName, PUBLIC_SITE_BASE: world.base };   // no database address at all

  // things a new hostel would get from elsewhere (staff, a filled form, a complaint)
  window.gdSeed = name => {
    const d = today(), room = allRooms()[0], res = allResidents()[0];
    const add = (kind, doc) => { if (!Store.all(kind).length) Store.put(kind, doc); };
    if (name === 'signup') add('signup', { status: 'pending', name: 'Amit Verma', phone: '9812345601', guardian: 'Ramesh Verma', guardianPhone: '9812345602', self: true, date: d, ts: nowIso(), docs: [] });
    if (name === 'cmp' && room) add('cmp', { roomId: room.id, resId: res ? res.id : '', cat: 'Electricity', text: 'Fan is not working', status: 'open', date: d, ts: nowIso(), by: res ? res.name : '' });
  };

  const load = src => new Promise((done, fail) => { const s = document.createElement('script'); s.src = src; s.onload = done; s.onerror = fail; document.body.appendChild(s); });
  realFetch('/index.html').then(r => r.text()).then(async html => {
    const page = new DOMParser().parseFromString(html, 'text/html');
    for (const node of page.querySelectorAll('link[rel="stylesheet"], meta[name="theme-color"]')) document.head.appendChild(document.importNode(node));
    const scripts = [...page.querySelectorAll('script[src]')].map(s => s.getAttribute('src')).filter(s => !/\/(config|pwa|start)\.js/.test(s));
    for (const src of scripts) await load(src);
    if (CLOUD) return;                                        // must be the memory-only backend
    window.loadPlans = async () => {};
    A.logout = A.impstop = A.reload = () => toast('This is a practice copy');
    window.sendBrandedEmail = async () => ({ reason: 'demo' });   // nothing is sent from practice, and nothing shows as failed
    await load('/js/start.js');
    const up = setInterval(() => {
      if (!Store.ctx || !document.querySelector('#page') || !document.querySelector('#page').children.length) return;
      clearInterval(up); window.gdReady = true;
    }, 50);
  }).catch(e => { window.gdFailed = String((e && e.message) || e); });
})();
