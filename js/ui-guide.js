'use strict';
/* Setup guide: the owner / manager is walked through the panel one step at a time, in the order a hostel is set up.
 * Only the steps their plan (and the platform switches) give them are counted, so an upgrade simply adds steps.
 * Progress is kept with the hostel (same on every device) and also on this device, in case there is no network.
 * A step can be skipped; there is deliberately no "skip all". */

// id, title, one line of why, three taps of how, screen to open, what to point at there
const GUIDE_STEPS = [
  { id: 'rooms', icon: 'bed', title: 'Rooms & beds', line: 'Everything else hangs on rooms, so start here.', how: ['Bulk setup', 'Floors and beds', 'Save'], to: 'rooms', spot: '[data-act="bulkrooms"],[data-act="addroom"]', auto: () => allRooms().length > 0 },
  { id: 'upi', icon: 'wallet', f: 'upi', title: 'UPI ID for money', line: 'Residents pay straight into this UPI ID.', how: ['Open UPI IDs', 'Type your ID', 'Save'], to: 'settings/property', spot: '#upiIds', auto: () => !!(S().pay || {}).upiId },
  { id: 'rent', icon: 'cal', title: 'Rent & billing', line: 'When rent is billed and when it is due.', how: ['Choose the cycle', 'Set the due day', 'Save'], to: 'settings/rent', spot: '[data-act="savesettings"]' },
  { id: 'deposit', icon: 'layers', title: 'Deposit & late fee', line: 'Decide it once; check-in fills it by itself.', how: ['Deposit rule', 'Late fee on or off', 'Save'], to: 'settings/deposits_late', spot: '[data-act="savesettings"]' },
  { id: 'elec', icon: 'bolt', mod: 'electricity', title: 'Electricity rate', line: 'Bills are worked out from the meter reading.', how: ['Rate per unit', 'Who shares it', 'Save'], to: 'settings/elec_utils', spot: '[data-act="savesettings"]' },
  { id: 'resident', icon: 'userplus', title: 'First resident', line: 'Check-in makes the bill and their login.', how: ['Check-in', 'Room and bed', 'Save'], to: 'residents', spot: '[data-act="checkin"]', auto: () => allResidents().length > 0 },
  { id: 'qr', icon: 'qr', title: 'Self-registration QR', line: 'New residents fill their own form.', how: ['Show the QR', 'They scan and fill', 'You approve'], to: 'settings/qr', spot: '.settings-pg .li' },
  { id: 'payment', icon: 'rupee', title: 'First payment', line: 'Record money and share the receipt.', how: ['Record payment', 'Pick the resident', 'Receipt is ready'], to: 'payments', spot: '[data-act="pay"]', auto: () => Store.all('pay').length > 0 },
  { id: 'mess', icon: 'utensils', mod: 'mess', title: 'Menu plan', line: 'Residents see the food and can skip a meal.', how: ['Open the week', 'Add dishes', 'Save'], to: 'mess-menu' },
  { id: 'hk', icon: 'broom', mod: 'housekeeping', title: 'Housekeeping', line: 'Which room is cleaned, and by whom.', how: ['Set the rules', 'Tasks appear daily', 'Staff tick them'], to: 'housekeeping' },
  { id: 'laundry', icon: 'shirt', mod: 'laundry', title: 'Laundry', line: 'Track clothes received and given back.', how: ['Receive clothes', 'Mark ready', 'Deliver'], to: 'laundry' },
  { id: 'expense', icon: 'tag', mod: 'expenses', title: 'Expenses', line: 'See what you really earn each month.', how: ['Add expense', 'Pick a category', 'Save'], to: 'expenses', spot: '[data-act="addexp"]', auto: () => Store.all('exp').length > 0 },
  { id: 'staff', icon: 'badge', mod: 'staff', title: 'Staff & logins', line: 'Each helper gets their own login and salary.', how: ['Add staff', 'Choose the role', 'Share the login'], to: 'staff', spot: '[data-act="addstaff"]', auto: () => Store.all('staff').length > 0 },
  { id: 'attend', icon: 'check', mod: 'attendance', title: 'Attendance', line: 'Daily roll call in a few taps.', how: ['Open today', 'Mark present', 'Done'], to: 'attendance' },
  { id: 'gate', icon: 'door', mod: 'gate', title: 'Gate & visitors', line: 'Who came in, who went out.', how: ['Set gate rules', 'Guard scans the QR', 'You see the log'], to: 'settings/gate', spot: '[data-act="gateqr"]' },
  { id: 'complaints', icon: 'chat', mod: 'complaints', title: 'Complaints box', line: 'Residents report, you close it.', how: ['Complaint arrives', 'Give it to staff', 'Mark solved'], to: 'complaints' },
  { id: 'notices', icon: 'megaphone', mod: 'notices', title: 'Notice board', line: 'One notice reaches every resident.', how: ['New notice', 'Write it', 'Publish'], to: 'notices', spot: '[data-act="addnotice"]', auto: () => Store.all('notice').length > 0 },
  { id: 'site', icon: 'globe', mod: 'landing', title: 'Public website', line: 'Your own page where people can enquire.', how: ['Add photos', 'Write details', 'Share the link'], to: 'settings/site' },
  { id: 'multiupi', icon: 'wallet', f: 'multiupi', title: 'Different UPI IDs', line: 'Rent and electricity into different accounts.', how: ['Different UPI IDs', 'Add the IDs', 'Set up rooms'], to: 'settings/property', spot: '#upiIds', auto: () => !!(S().pay || {}).multi },
  { id: 'backdate', icon: 'clock', f: 'backdate', title: 'Old records', line: 'Bring in the months before RahoMate.', how: ['Open a resident', 'Previous entry', 'Add the months'], to: 'residents' },
  { id: 'stock', icon: 'box', mod: 'kitchen', title: 'Stock & purchase', line: 'Know what is running low in the kitchen.', how: ['Add stock items', 'Record purchase', 'Low stock alert'], to: 'kitchen' },
  { id: 'insights', icon: 'chart', mod: 'reports', f: 'analytics', title: 'Reports & insights', line: 'Income, dues and a forecast on one screen.', how: ['Open Reports', 'Insights tab', 'Download Excel'], to: 'reports', tab: ['rep', 'insights'] },
];

const guideOn = () => !!ctx().hostelId && ['owner', 'manager'].includes(ctx().role) && !!Store.hostel();
const guideKey = () => `hostelos.guide.${ctx().hostelId}`;
const gd = { view: '', on: '', scrolled: '' };   // step last looked at, step being coached on another screen

function guideSaved() {
  const a = ((Store.hostel() || {}).settings || {}).guide || {}, b = LS.get(guideKey()) || {};
  return { done: { ...(b.done || {}), ...(a.done || {}) }, skip: { ...(b.skip || {}), ...(a.skip || {}) } };
}
function guideSet(id, kind) {   // kind: 'done' | 'skip'
  const patch = { done: { [id]: kind === 'done' ? 1 : 0 }, skip: { [id]: kind === 'skip' ? 1 : 0 } };
  const s = guideSaved(); Object.assign(s.done, patch.done); Object.assign(s.skip, patch.skip); LS.set(guideKey(), s);
  const h = Store.hostel(); if (h) { h.settings = h.settings || {}; h.settings.guide = s; }
  Store.saveSettings({ guide: patch }).catch(e => console.warn('[guide]', e && e.message));   // kept on this device either way
}

const guideHas = s => (s.mod ? can(s.mod) : true) && (s.f ? inPlan(s.f) : true);
// a step this hostel would get on a bigger plan
const guideLocked = s => !guideHas(s) && ((s.mod && planShows(s.mod)) || (!!s.f && !inPlan(s.f) && (!s.mod || can(s.mod))));
// every step is listed on every plan, so the whole app can be seen; `own` marks what this plan can really do
function guideList() {
  const saved = guideSaved();
  return GUIDE_STEPS.filter(s => s.id !== 'laundry' || LAUNDRY_LIVE).map(s => ({ ...s, own: !!guideHas(s), state: saved.done[s.id] || (guideHas(s) && s.auto && s.auto()) ? 'done' : saved.skip[s.id] ? 'skip' : 'todo' }));
}
// the first plan that holds a step, for the small "Silver" / "Gold" tag
function guidePlanOf(s) {
  const f = s.f || s.mod; if (!f || !hasPlans() || !PLANS.FEATURES.some(x => x[0] === f)) return '';
  const k = PLANS.KEYS.find(p => planCfg().plans[p].mods.includes(f));
  return k && k !== 'free' ? planCfg().plans[k].name : '';
}
// the next step to show: the first one waiting after `after`, else the first one waiting at all
function guideNext(list, after) {
  const i = list.findIndex(s => s.id === after), waiting = s => s.own !== false && s.state === 'todo';
  return list.slice(i + 1).find(waiting) || list.find(waiting) || null;
}
function guideProgress(all) {
  const list = all.filter(s => s.own !== false);
  const done = list.filter(s => s.state === 'done').length;
  return { done, total: list.length, todo: list.filter(s => s.state === 'todo').length };
}
const guideBar = (list, now) => `<div class="gd-bar" aria-hidden="true">${list.map(s => `<i class="${s.state}${s.id === now ? ' now' : ''}"></i>`).join('')}</div>`;
// the guide screen groups the steps the way a hostel is set up
const GUIDE_STAGES = [['Set up your hostel', ['rooms', 'upi', 'rent', 'deposit', 'elec']], ['Bring residents in', ['resident', 'qr', 'payment']],
  ['Daily work', ['mess', 'hk', 'laundry', 'expense', 'staff', 'attend', 'gate', 'complaints', 'notices']], ['Grow', ['site', 'multiupi', 'backdate', 'stock', 'insights']]];

function guideHomeCard() {
  if (!guideOn()) return '';
  const list = guideList(), p = guideProgress(list);
  // a brand new hostel is taken to the guide once
  if (!allRooms().length && !p.done && !list.some(s => s.state === 'skip') && !LS.get(guideKey() + '.seen')) { LS.set(guideKey() + '.seen', 1); setTimeout(() => go('guide'), 0); }
  if (!p.todo) return '';
  const next = guideNext(list, '');
  return `<button type="button" class="card gd-home" data-act="gdopen">
    <span class="gd-home-ic">${ico(next.icon)}</span>
    <span class="gd-home-tx"><b>${esc(t('Setup guide'))}</b><small>${esc(t('{d} of {n} done', { d: p.done, n: p.total }))} · ${esc(t('Next: {s}', { s: t(next.title) }))}</small>${guideBar(list, next.id)}</span>
    <span class="btn primary sm">${esc(t(p.done ? 'Continue' : 'Start'))}</span></button>`;
}

PAGES.guide = {
  title: 'Setup guide', when: guideOn,
  render() {
    const list = guideList(), p = guideProgress(list), next = guideNext(list, '');
    const locked = list.filter(s => !s.own), done = p.total ? Math.round(p.done / p.total * 100) : 0;
    const node = s => {
      const i = list.indexOf(s), tag = guidePlanOf(s);
      return `<button type="button" class="gd-node ${s.state}${next && next.id === s.id ? ' now' : ''}" data-act="gdplay" data-id="${s.id}">
        <i>${ico(s.state === 'done' ? 'check' : s.icon, 'sm')}</i>
        <span><b>${esc(t(s.title))}${tag ? ` <em class="gd-tag">${esc(tag)}</em>` : ''}</b><small>${s.state === 'skip' ? `${esc(t('Skipped'))} · ` : ''}${esc(t(s.line))}</small></span>
        <u aria-hidden="true">${s.state === 'done' ? i + 1 : '▶'}</u></button>`;
    };
    return `<div class="gd-page">
      <div class="gd-hero">
        <div class="gd-ring" style="--p:${done}"><b>${p.done}<small>/${p.total}</small></b></div>
        <div class="gd-hero-tx"><h2>${esc(t(next ? 'Set up your hostel' : 'All set'))}</h2><p>${esc(next ? t('Next: {s}', { s: t(next.title) }) : t('Your hostel is ready. Tap any step to see it again.'))}</p></div>
        <div class="gd-hero-acts">
          ${next ? `<button type="button" class="gd-cta" data-act="gdplay" data-id="${next.id}">${esc(t(p.done ? 'Continue' : 'Start'))}</button>` : ''}
          <button type="button" class="gd-cta alt" data-act="gdtour">▶ ${esc(t('Watch the full demo'))}</button>
        </div>
      </div>
      ${GUIDE_STAGES.map(([name, ids]) => { const rows = list.filter(s => ids.includes(s.id)); return rows.length ? `<div class="gd-stage-t"><span>${esc(t(name))}</span><small>${rows.filter(s => s.state === 'done').length}/${rows.filter(s => s.own).length}</small></div><div class="gd-path">${rows.map(node).join('')}</div>` : ''; }).join('')}
      ${locked.length ? `<button type="button" class="note gd-more" data-act="go" data-to="pricing">${ico('lock', 'sm')} ${esc(t('{n} of these steps need a bigger plan. Watch them here, then see the plans', { n: locked.length }))}</button>` : ''}
    </div>`;
  },
};

// the strip at the bottom of the screen being worked on, and the glow on the button to press
function guideAfterRender() {
  let bar = document.getElementById('gdBar');
  if (ui.page !== 'guide' && typeof simClose === 'function') simClose();
  document.querySelectorAll('.gd-spot').forEach(x => x.classList.remove('gd-spot'));
  const list = gd.on && guideOn() && ui.page !== 'guide' ? guideList() : [];
  const s = list.find(x => x.id === gd.on);
  if (!s) { if (bar) bar.remove(); document.body.classList.remove('gd-on'); if (ui.page === 'guide') gd.on = ''; return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'gdBar'; bar.setAttribute('role', 'status'); document.body.appendChild(bar); }
  document.body.classList.add('gd-on');
  const i = list.findIndex(x => x.id === s.id), done = s.state === 'done';
  bar.className = 'gd-coach' + (done ? ' ok' : '');
  bar.innerHTML = `<span class="gd-coach-tx"><small>${esc(t('Step {i} of {n}', { i: i + 1, n: list.length }))}</small><b>${esc(t(done ? 'Done!' : s.title))}</b></span>
    ${done ? btn('Next step', 'gddone', `data-id="${s.id}"`, 'primary sm') : `${btn('Skip', 'gdskip', `data-id="${s.id}"`, 'ghost sm')}${btn('Done', 'gddone', `data-id="${s.id}"`, 'primary sm', 'check')}`}
    <button type="button" class="ibtn" data-act="gdclose" aria-label="${esc(t('Close'))}">${ico('x', 'sm')}</button>`;
  const spot = !done && s.spot && [...document.querySelectorAll(s.spot)].find(x => x.offsetParent !== null);
  if (!spot) return;
  spot.classList.add('gd-spot');
  // a Save button sits under the boxes to be filled: glow it, but leave the screen at the top
  if (gd.scrolled !== s.id && spot.dataset.act !== 'savesettings') { gd.scrolled = s.id; setTimeout(() => spot.scrollIntoView({ block: 'center', behavior: 'smooth' }), 260); }
}

A.gdopen = () => { gd.view = ''; go('guide'); };
A.gdgo = el => {
  const s = GUIDE_STEPS.find(x => x.id === el.dataset.id); if (!s) return;
  if (typeof simClose === 'function') simClose();
  gd.on = s.id; gd.view = s.id; gd.scrolled = '';
  if (s.tab) ui.tab[s.tab[0]] = s.tab[1];
  go(s.to);
};
const guideMove = (id, kind) => {
  guideSet(id, kind); gd.on = '';
  const next = guideNext(guideList(), id); gd.view = next ? next.id : '';
  const playing = typeof sim !== 'undefined' && !!sim.id;
  if (ui.page === 'guide') render(); else go('guide');
  // on to the next one, playing straight away; after the last one the guide screen itself shows
  if (typeof simOpen === 'function') { if (next) simOpen(next.id); else if (playing) simClose(); }
};
A.gdskip = el => guideMove(el.dataset.id, 'skip');
A.gddone = el => guideMove(el.dataset.id, 'done');
A.gdclose = () => { gd.on = ''; guideAfterRender(); };

// saving the settings screen a step points at finishes that step by itself
if (A.savesettings) {
  const saveScreen = A.savesettings;
  A.savesettings = async el => {
    const s = GUIDE_STEPS.find(x => x.id === gd.on);
    await saveScreen(el);
    const err = document.getElementById('sfe_' + el.dataset.form);
    if (s && s.to === 'settings/' + el.dataset.form && !(err && err.textContent)) { guideSet(s.id, 'done'); guideAfterRender(); }
  };
}
