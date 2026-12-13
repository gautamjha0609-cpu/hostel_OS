'use strict';
/* Plans on screen: locked screens, the upgrade pop-up, the owner's Subscription page and the Super Admin's
 * "Plans & pricing". The rules are in js/plans-core.js; the server is api/_plans.js. */

/* ---------------------------------------------------------------- loading */
let plansAt = 0;
async function loadPlans(force) {
  if (!Store.me || (!force && Date.now() - plansAt < 10 * 60e3)) return;
  plansAt = Date.now();
  try {
    const r = await Backend.admin('plans_get', {});
    if (r && r.config) { const before = JSON.stringify(planCfg()); setPlanCfg(r.config); if (before !== JSON.stringify(planCfg()) && Store.ctx && !$('#modalRoot .modal')) { render(); } }
  } catch (e) { plansAt = 0; /* offline or not installed: the last copy (or the defaults) stays */ }
}

/* ---------------------------------------------------------------- pieces */
const featLabel = k => t((PLANS.FEATURES.find(f => f[0] === k) || [k, k])[1]);
const planName = k => planCfg().plans[k].name;
const priceText = (p, k) => (k === 'free' ? t('₹0 forever') : p.month ? `${inr(p.month)} / ${t('month')}` : p.year ? `${inr(p.year)} / ${t('year')}` : t('Price coming soon'));
// police verification is never advertised while it is switched off for the platform
const hidden = k => (k === 'emitra' && !planCfg().pvLive) || (k === 'laundry' && !LAUNDRY_LIVE);
/* One card per plan, and each card says only what it ADDS to the one before: nothing to hunt for, no crosses. */
const CARD_SAY = { reports: 'Basic reports', upi: 'UPI payments (one UPI ID)' };
const CARD_CORE = ['Dashboard', 'Rooms & beds', 'Residents', 'Rent & payments'];
const CARD_LINE = { free: 'Run your hostel day to day', silver: 'Manage your expenses and team', gold: 'Everything, set up for you' };
function planCards({ current, buy }) {
  const cfg = planCfg(), h = Store.hostel();
  return `<div class="pc-grid">${PLANS.KEYS.map((k, i) => {
    const p = cfg.plans[k], prev = i ? cfg.plans[PLANS.KEYS[i - 1]] : null, on = k === current;
    // "Everything in X, plus" is only said when it is true (the Super Admin can change what a plan holds)
    const builds = !!prev && prev.mods.every(m => p.mods.includes(m));
    const items = [...(builds ? [] : CARD_CORE), ...p.mods.filter(m => !hidden(m) && !(builds && prev.mods.includes(m))).map(m => CARD_SAY[m] || featLabel(m)), ...p.extras];
    const can_ = buy && h && PLANS.canBuy(h, k, today()), per = p.year ? t('per year') : p.month ? t('per month') : '';
    const price = k === 'free' ? '₹0' : p.year ? inr(p.year) : p.month ? inr(p.month) : '';
    return `<section class="pc pc-${k} ${on ? 'on' : ''}">
      <header><b>${esc(p.name)}</b>${on ? `<span class="pc-tag">${ico('check', 'xs')} ${esc(t('Your plan'))}</span>` : k === 'gold' ? `<span class="pc-tag">${ico('star', 'xs')} ${esc(t('Best value'))}</span>` : ''}</header>
      <p class="pc-line">${esc(t(CARD_LINE[k]))}</p>
      <div class="pc-price">${price ? `<b>${esc(price)}</b><span>${esc(k === 'free' ? t('forever') : per)}</span>` : `<span>${esc(t('Price coming soon'))}</span>`}</div>
      <p class="pc-sub">${k !== 'free' && p.year ? esc(t('About {a} a month', { a: inr(Math.round(p.year / 12)) })) : '&nbsp;'}</p>
      ${can_ ? `<button class="btn pc-buy" data-act="planbuy" data-plan="${k}">${esc(on ? t('Renew') : t('Get {p}', { p: p.name }))}</button>` : `<span class="pc-buy pc-none">${esc(on ? t('You are using this') : t('Included in your plan'))}</span>`}
      <p class="pc-head">${esc(builds ? t('Everything in {p}, plus', { p: prev.name }) : t('What you get'))}</p>
      <ul>${items.map(x => `<li><i>${ico('check', 'xs')}</i><span>${esc(t(x))}</span></li>`).join('')}</ul>
    </section>`;
  }).join('')}</div>`;
}
// Side by side, for who wants it: rows are sorted by the plan they start in, so the ticks form steps.
function planCompare({ current }) {
  const cfg = planCfg(), rows = PLANS.TABLE.flatMap(g => g[1]).filter(r => !r[1] || !hidden(r[1]));
  const from = r => { if (!r[1]) return 0; const i = PLANS.KEYS.findIndex(k => cfg.plans[k].mods.includes(r[1])); return i < 0 ? 9 : i; };
  const titles = [t('In every plan'), t('From {p}', { p: cfg.plans.silver.name }), t('Only in {p}', { p: cfg.plans.gold.name })];
  const cell = (k, [, key, note]) => {
    const on = !key || cfg.plans[k].mods.includes(key), say = on && note ? note(cfg.plans[k].mods) : '';
    return `<td class="${k === current ? 'on' : ''}">${say ? `<small>${esc(t(say))}</small>` : on ? `<i class="pc-yes pc-${k}">${ico('check', 'xs')}</i>` : '<span class="pc-dash">–</span>'}<span class="sr-only">${esc(t(on ? 'Included' : 'Not included'))}</span></td>`;
  };
  const body = titles.map((title, i) => {
    const list = rows.filter(r => from(r) === i);
    return list.length ? `<tr class="pc-grp"><th colspan="4">${esc(title)}</th></tr>${list.map(r => `<tr><th scope="row">${esc(t(r[0]))}</th>${PLANS.KEYS.map(k => cell(k, r)).join('')}</tr>`).join('')}` : '';
  }).join('');
  return `<details class="pc-more"><summary><span>${esc(t('Compare all features'))}</span>${ico('layers', 'sm')}</summary>
    <table class="pc-table"><thead><tr><th scope="col">${esc(t('Features'))}</th>${PLANS.KEYS.map(k => `<th class="${k === current ? 'on' : ''}">${esc(cfg.plans[k].name)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></details>`;
}

/* ---------------------------------------------------------------- locked screens */
// made-up figures: just enough to show what the screen does
const LOCKED_DEMO = {
  electricity: { btn: 'Add reading', stats: [['Units this month', '1,240'], ['Billed', '₹9,920'], ['Rooms read', '18']], rows: [['Room 101', '86 units', '₹688'], ['Room 102', '74 units', '₹592'], ['Room 201', '93 units', '₹744']] },
  expenses: { btn: 'Add expense', stats: [['This month', '₹48,300'], ['Unpaid', '₹6,200'], ['Entries', '27']], rows: [['Vegetables & milk', 'Cash', '₹2,450'], ['Water tanker', 'UPI', '₹900'], ['Plumber', 'Cash', '₹650']] },
  mess: { btn: 'Set menu', stats: [['Eating today', '42'], ['Tiffins', '6'], ['Skips', '4']], rows: [['Breakfast', 'Poha, tea', '38'], ['Lunch', 'Rajma, rice, roti', '31'], ['Dinner', 'Paneer, roti', '42']] },
  kitchen: { btn: 'Add purchase', stats: [['Stock value', '₹21,400'], ['Running low', '3'], ['Purchases', '12']], rows: [['Atta', '42 kg left', '₹1,680'], ['Rice', '25 kg left', '₹1,500'], ['Oil', '6 L left', '₹840']] },
  housekeeping: { btn: 'Create task', stats: [['Today', '14'], ['Done', '9'], ['Pending', '5']], rows: [['Room 101 cleaning', 'Sunita', 'Done'], ['Washroom, floor 2', 'Ramesh', 'Pending'], ['Corridor', 'Sunita', 'Done']] },
  laundry: { btn: 'Receive clothes', stats: [['In wash', '32'], ['Ready', '11'], ['This month', '₹4,150']], rows: [['Room 103', '8 clothes', '₹80'], ['Room 204', '5 clothes', '₹50'], ['Room 301', '11 clothes', '₹110']] },
  attendance: { btn: 'Mark attendance', stats: [['Present', '46'], ['On leave', '5'], ['Staff in', '7']], rows: [['Amit (cook)', '7:02 AM', 'In'], ['Ramesh (guard)', '8:00 AM', 'In'], ['Sunita', '9:15 AM', 'Late']] },
  gate: { btn: 'Add visitor', stats: [['Visitors today', '9'], ['Outside', '12'], ['Late entries', '2']], rows: [['Parent of Rahul', '11:20 AM', 'In'], ['Courier', '1:05 PM', 'Out'], ['Electrician', '3:40 PM', 'In']] },
  complaints: { btn: 'Add complaint', stats: [['Open', '4'], ['In progress', '2'], ['Closed', '31']], rows: [['Fan not working', 'Room 201', 'Open'], ['Tap leaking', 'Room 105', 'In progress'], ['WiFi slow', 'Floor 3', 'Closed']] },
  staff: { btn: 'Add staff', stats: [['Staff', '8'], ['Salary this month', '₹96,000'], ['Advance given', '₹7,500']], rows: [['Amit', 'Cook', '₹16,000'], ['Ramesh', 'Guard', '₹12,000'], ['Sunita', 'Housekeeping', '₹11,000']] },
  notices: { btn: 'Send notice', stats: [['Sent', '23'], ['This month', '4'], ['Read', '91%']], rows: [['Water supply off', 'All residents', 'Today'], ['Rent reminder', 'Pending only', '5 days ago'], ['Holi dinner', 'All residents', '2 weeks ago']] },
  reports: { btn: 'Download report', stats: [['Collected', '₹4,82,000'], ['Expenses', '₹1,96,000'], ['Profit', '₹2,86,000']], rows: [['Monthly report', 'Excel', 'Ready'], ['Full analysis', 'Excel', 'Ready'], ['Occupancy', '92%', 'Ready']] },
  landing: { btn: 'Edit page', stats: [['Visits', '640'], ['Inquiries', '23'], ['Joined', '7']], rows: [['Your hostel website', 'sarvlekh.in', 'Live'], ['Photos', '12', ''], ['Map and contact', '', '']] },
  analytics: { btn: 'Download analysis', stats: [['Avg monthly income', '₹4,60,000'], ['Avg monthly costs', '₹1,90,000'], ['Occupancy', '92%']], rows: [['Next month forecast', 'Income', '₹4,75,000'], ['Biggest cost', 'Vegetables & milk', '38%'], ['What if rent +5%', 'Profit', '+₹23,000']] },
  emitra: { btn: 'Send for verification', stats: [['Verified', '38'], ['With police', '4'], ['Pending', '2']], rows: [['Rahul Sharma', 'Submitted', ''], ['Priya Singh', 'Approved', ''], ['Arjun Gupta', 'Form pending', '']] },
};
// which plans above the current one hold this screen
const planFor = mod => PLANS.KEYS.find(k => planCfg().plans[k].mods.includes(mod)) || 'gold';
function lockedView(mod) {
  const d = LOCKED_DEMO[mod] || { btn: 'Add', stats: [], rows: [] }, need = planName(planFor(mod));
  return `<div class="pl-lockbar">${ico('lock')}<div><b>${esc(t('{m} is locked', { m: featLabel(mod) }))}</b><span>${esc(t('It comes with the {p} plan. What you see below is only an example.', { p: need }))}</span></div>
      <button class="btn primary sm" data-act="upgrade" data-mod="${mod}">${esc(t('Upgrade'))}</button></div>
    <div class="pl-demo" data-act="upgrade" data-mod="${mod}" role="button" tabindex="0" aria-label="${esc(t('Upgrade to use this'))}">
      <div class="pl-stats">${d.stats.map(([l, v]) => `<div class="card"><small>${esc(t(l))}</small><b>${esc(v)}</b></div>`).join('')}</div>
      <div class="group">${d.rows.map(([a, b, c]) => `<div class="li noic"><span class="body"><span class="t">${esc(t(a))}</span><span class="d">${esc(t(b))}</span></span><span class="end"><b>${esc(t(c))}</b></span></div>`).join('')}</div>
      <span class="btn primary pl-fake">${ico('lock', 'sm')}<span>${esc(t(d.btn))}</span></span>
    </div>`;
}
PAGES.landing = { title: 'Public page', mod: 'landing', when: () => false, render: () => '' };   // exists only as a locked screen
// a list row that opens the upgrade pop-up when the plan does not hold it
const planRow = (key, row) => li(inPlan(key) ? row : { ...row, icon: 'lock', ic: 'mute', act: 'upgrade', attrs: `data-mod="${key}"` });
A.upgradenote = () => toast(t('Adding old months (previous entry) comes with a higher plan.'), 'warn');
const canBuyHere = () => ['owner', 'manager'].includes(ctx().role);
A.upgrade = el => {
  const mod = el.dataset.mod, up = PLANS.KEYS.filter(k => planCfg().plans[k].mods.includes(mod));
  openModal({
    title: t('Upgrade your plan'), wide: true,
    body: `<p class="pl-say">${esc(t('{m} is not in your {p} plan. Move to {n} to use it.', { m: featLabel(mod), p: planName(myPlan()), n: up.map(planName).join(' / ') || planName('gold') }))}</p>
      ${up.map(k => `<div class="pl-mini"><b>${esc(planName(k))}</b><span>${esc(priceText(planCfg().plans[k], k))}</span><p>${esc(planCfg().plans[k].mods.filter(m => !hidden(m) && !planCfg().plans[myPlan()].mods.includes(m)).map(featLabel).join(' · '))}</p></div>`).join('')}
      ${canBuyHere() ? '' : `<p class="hint">${esc(t('Ask the hostel owner to upgrade.'))}</p>`}`,
    foot: `<button class="btn" data-act="close">${esc(t('Later'))}</button>${canBuyHere() ? `<button class="btn primary" data-act="seeplans">${esc(t('See plans'))}</button>` : ''}`,
  });
};
A.seeplans = () => { closeModal(); go('pricing'); };

/* ---------------------------------------------------------------- owner: Subscription */
const planSt = { for: '', data: null, busy: false, checked: '' };
async function planLoadOrders(force) {
  const h = ctx().hostelId;
  if (!h || !canBuyHere() && ctx().role !== 'super' || planSt.busy || (!force && planSt.for === h)) return;
  planSt.busy = true;
  try {
    // coming back from the payment page: ask about that order once
    const back = new URLSearchParams(location.search).get('order');
    if (back && planSt.checked !== back) {
      planSt.checked = back;
      try { const r = await Backend.admin('plan_check', { order_id: back }); if (r.status === 'paid') { toast(t('Payment received. Your plan is active.')); await Store.loadMeta(); } else toast(t('Payment not confirmed yet. It will show here once it is.'), 'warn'); }
      catch (e) { toast(e.message, 'bad'); }
      history.replaceState(null, '', '/pricing');
    }
    planSt.data = await Backend.admin('plan_orders', { hostel_id: h });
    // the Super Admin may have switched the plan since this login opened
    const row = Store.hostel(); if (row && planSt.data.plan !== undefined) { row.plan = planSt.data.plan; row.plan_until = planSt.data.plan_until; }
  } catch (e) { planSt.data = { orders: [], error: e.message }; }
  planSt.for = h; planSt.busy = false;
  if (ui.page === 'pricing') { render(); }
}
const ORDER_STATE = { created: ['Not paid', ''], pending: ['Being checked', 'warn'], paid: ['Paid', 'ok'], failed: ['Not accepted', 'bad'] };
PAGES.pricing = {
  title: 'Subscription', when: () => !!ctx().hostelId && isAdmin(),
  render() {
    planLoadOrders();
    const h = Store.hostel() || {}, now = myPlan(), orders = (planSt.for === ctx().hostelId && planSt.data && planSt.data.orders) || [];
    const till = h.plan_until && h.plan && h.plan !== 'free' ? (h.plan_until >= today() ? t('Valid till {d}', { d: fmtDate(h.plan_until) }) : t('Ended on {d}', { d: fmtDate(h.plan_until) })) : now === 'free' ? t('Free for ever') : t('No end date');
    const shown = orders.filter(o => o.status !== 'created');
    // the cards already mark the plan; the line under the title carries its end date
    return `${head('Subscription', `${t('You are on the {p} plan', { p: planName(now) })} · ${till}`)}
      ${planCards({ current: now, buy: canBuyHere() })}
      ${planCompare({ current: now })}
      <p class="hint" style="text-align:center">${esc(t('A new plan starts the day the payment is confirmed. Renewing adds days to your current end date.'))}</p>
      ${shown.length ? group('Your payments', shown.map(o => `<div class="li noic"><span class="body"><span class="t">${esc(planName(o.plan))} · ${esc(t(o.period === 'year' ? 'Year' : 'Month'))}</span><span class="d">${esc(fmtDate(String(o.created_at).slice(0, 10)))}${o.utr ? ' · UTR ' + esc(o.utr) : ''}${o.status === 'failed' && o.note ? ' · ' + esc(o.note) : ''}</span></span><span class="end"><b>${inr(o.amount)}</b> ${badge(ORDER_STATE[o.status][0], ORDER_STATE[o.status][1])}</span></div>`).join('')) : ''}`;
  },
};
A.planbuy = el => {
  const plan = el.dataset.plan, p = planCfg().plans[plan];
  const options = [...(p.month ? [{ v: 'month', l: `${t('1 month')} · ${inr(p.month)}` }] : []), ...(p.year ? [{ v: 'year', l: `${t('1 year')} · ${inr(p.year)}` }] : [])];
  if (!options.length) return toast(t('The price for this plan is not set yet. Please contact us.'), 'warn');
  formModal({
    title: t('Get {p}', { p: p.name }), submit: 'Continue to pay',
    fields: [{ name: 'period', label: 'For how long', type: 'select', options, value: options[0].v, required: true }],
    onSubmit: async v => {
      const r = await Backend.admin('plan_buy', { hostel_id: ctx().hostelId, plan, period: v.period });
      closeModal();
      if (r.upi) planUpiSheet(r.order, r.upi);
      else if (r.checkout_url && /^https:\/\//.test(r.checkout_url)) location.assign(r.checkout_url);
      else { toast(t('Payment received. Your plan is active.')); await Store.loadMeta(); planSt.for = ''; render(); }
      return false;
    },
  });
};
// Manual UPI: QR, then the UTR. The Super Admin checks it against the bank and switches the plan on.
async function planUpiSheet(order, upi) {
  if (typeof qrcode !== 'function') await loadScript('/vendor/qrcode.js');
  const link = `upi://pay?pa=${encodeURIComponent(upi.id)}&pn=${encodeURIComponent(upi.name)}&am=${order.amount}&cu=INR&tn=${encodeURIComponent('Plan ' + planName(order.plan))}`;
  const q = qrcode(0, 'M'); q.addData(link); q.make();
  formModal({
    title: t('Pay {a}', { a: inr(order.amount) }), submit: 'Send UTR',
    fields: [
      { type: 'html', html: `<div class="pl-pay"><div class="pl-qr">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div><b>${esc(upi.id)}</b><a class="btn" href="${esc(link)}">${esc(t('Open UPI app'))}</a><p class="hint">${esc(t('After paying, type the UTR number shown in your UPI app.'))}</p></div>` },
      { name: 'utr', label: 'UTR number', required: true, maxlength: 22, plain: true },
    ],
    onSubmit: async v => {
      await Backend.admin('plan_utr', { order_id: order.id, utr: v.utr });
      closeModal(); toast(t('UTR sent. Your plan starts once we confirm it.')); planSt.for = ''; render();
      return false;
    },
  });
}

/* ---------------------------------------------------------------- Super Admin: Plans & pricing */
const plAdm = { orders: null, busy: false };
async function plAdmLoad(force) {
  if (plAdm.busy || (!force && plAdm.orders)) return;
  plAdm.busy = true;
  try { await loadPlans(true); plAdm.orders = (await Backend.admin('plan_orders', {})).orders; }
  catch (e) { plAdm.orders = []; toast(e.message, 'bad'); }
  plAdm.busy = false;
  if (ui.page === 'admin-plans') render();
}
async function savePlans(change) {
  const next = JSON.parse(JSON.stringify(planCfg()));
  change(next);
  const r = await Backend.admin('plans_save', { config: next });
  setPlanCfg(r.config); toast('Saved'); render();
}
const paidHostelName = id => ((typeof adm !== 'undefined' && adm.data && adm.data.hostels) || Store.hostels || []).find(h => h.id === id)?.name || t('Hostel');
PAGES['admin-plans'] = {
  title: 'Plans & pricing', when: () => isSuper() && !ctx().hostelId,
  render() {
    plAdmLoad();
    const cfg = planCfg(), orders = plAdm.orders || [], waiting = orders.filter(o => o.status === 'pending'), paid = orders.filter(o => o.status === 'paid').slice(0, 10);
    const feats = PLANS.FEATURES.filter(([k]) => !hidden(k));
    const gate = { manual: t('Manual UPI (you approve the UTR)'), razorpay: 'Razorpay', cashfree: 'Cashfree' };
    return `${head('Plans & pricing', t('What each plan holds, its price and how owners pay'))}
      ${waiting.length ? group(t('UTR to check ({n})', { n: waiting.length }), waiting.map(o => `<div class="li noic"><span class="body"><span class="t">${esc(paidHostelName(o.hostel_id))}</span><span class="d">${esc(planName(o.plan))} · ${esc(t(o.period === 'year' ? 'Year' : 'Month'))} · UTR ${esc(o.utr)}</span></span><span class="end"><b>${inr(o.amount)}</b><button class="btn sm primary" data-act="pldecide" data-id="${esc(o.id)}" data-ok="1">${esc(t('Approve'))}</button><button class="btn sm bad" data-act="pldecide" data-id="${esc(o.id)}">${esc(t('Reject'))}</button></span></div>`).join('')) : ''}
      <div class="pl-grid">${PLANS.KEYS.map(k => { const p = cfg.plans[k]; return `<div class="pl-card pl-${k}">
        <div class="pl-h"><b>${esc(p.name)}</b><button class="btn sm" data-act="pledit" data-plan="${k}">${ico('edit', 'sm')}<span>${esc(t('Edit'))}</span></button></div>
        <div class="pl-price">${esc(priceText(p, k))}</div><div class="pl-sub">${p.year && p.month ? esc(t('or {a} for a year', { a: inr(p.year) })) : '&nbsp;'}</div>
        <div class="pl-tg">${feats.map(([m, l]) => `<label class="pl-row"><span>${esc(t(l))}</span><span class="sw"><input type="checkbox" data-plmod="${m}" data-plan="${k}" ${p.mods.includes(m) ? 'checked' : ''} aria-label="${esc(p.name + ' · ' + t(l))}"><span></span></span></label>`).join('')}</div>
        ${p.extras.length ? `<ul class="pl-ul">${p.extras.map(x => `<li>${ico('check', 'sm')}<span>${esc(t(x))}</span></li>`).join('')}</ul>` : ''}
      </div>`; }).join('')}</div>
      ${group('Payments for plans', li({ icon: 'rupee', ic: 'info', t: t('Payment gateway'), d: gate[cfg.provider] + (cfg.provider === 'manual' ? ` · ${cfg.upi.id || t('UPI ID not set')}` : ''), act: 'plgate' }))}
      ${group('Police verification', `<div class="li noic"><span class="body"><span class="t">${esc(t('Police verification for the whole platform'))}</span><span class="d">${esc(t('The fee and the checks run either way. An owner sees the police screens only where you switch them on under Modules.'))}</span></span><span class="end"><label class="sw"><input type="checkbox" data-plpv ${cfg.pvLive ? 'checked' : ''} aria-label="${esc(t('Police verification'))}"><span></span></label></span></div>`)}
      ${paid.length ? group('Recent plan payments', paid.map(o => `<div class="li noic"><span class="body"><span class="t">${esc(paidHostelName(o.hostel_id))}</span><span class="d">${esc(planName(o.plan))} · ${esc(o.provider)} · ${esc(fmtDate(String(o.paid_at || o.created_at).slice(0, 10)))}</span></span><span class="end"><b>${inr(o.amount)}</b></span></div>`).join('')) : ''}`;
  },
};
A.pledit = el => {
  const k = el.dataset.plan, p = planCfg().plans[k];
  formModal({
    title: t('Edit {p} plan', { p: p.name }),
    fields: [
      { name: 'name', label: 'Plan name', value: p.name, required: true, maxlength: 24, plain: true },
      { name: 'tag', label: 'Short line under the price', value: p.tag, maxlength: 24, plain: true },
      ...(k === 'free' ? [] : [{ name: 'month', label: 'Price for 1 month (₹)', type: 'number', min: 0, max: 1000000, value: p.month || '' }, { name: 'year', label: 'Price for 1 year (₹)', type: 'number', min: 0, max: 1000000, value: p.year || '' }]),
      { name: 'extras', label: 'More benefits to show (one on each line)', type: 'textarea', full: true, plain: true, value: p.extras.join('\n'), maxlength: 1200 },
    ],
    onSubmit: async v => { await savePlans(c => Object.assign(c.plans[k], { name: v.name, tag: v.tag, month: +v.month || 0, year: +v.year || 0, extras: String(v.extras || '').split('\n') })); closeModal(); return false; },
  });
};
A.plgate = () => {
  const c = planCfg();
  formModal({
    title: 'Payment gateway',
    fields: [
      { name: 'provider', label: 'How owners pay for a plan', type: 'select', value: c.provider, options: [{ v: 'manual', l: t('Manual UPI (you approve the UTR)') }, { v: 'razorpay', l: 'Razorpay' }, { v: 'cashfree', l: 'Cashfree' }] },
      { name: 'upi', label: 'Your UPI ID (manual UPI)', value: c.upi.id, maxlength: 80, plain: true, placeholder: 'name@bank' },
      { name: 'upiName', label: 'Name shown while paying', value: c.upi.name, maxlength: 60, plain: true },
    ],
    onSubmit: async v => {
      if (v.provider === 'manual' && v.upi && !/^[\w.\-]{2,}@[A-Za-z]{2,}$/.test(v.upi.trim())) return t('Enter a valid UPI ID, like name@bank');
      await savePlans(x => { x.provider = v.provider; x.upi = { id: String(v.upi || '').trim(), name: v.upiName }; }); closeModal(); return false;
    },
  });
};
A.pldecide = el => {
  const approve = !!el.dataset.ok, id = el.dataset.id;
  confirmBox(t(approve ? 'Is this money in your bank? The plan starts now.' : 'Reject this UTR?'), async () => {
    try { await Backend.admin('plan_decide', { order_id: id, approve }); toast(approve ? 'Plan activated' : 'Rejected'); adm.data = null; await plAdmLoad(true); }
    catch (e) { toast(e.message, 'bad'); }
  }, approve ? 'Approve' : 'Reject', approve ? 'primary' : 'bad');
};
// plan switches and the police switch
document.addEventListener('change', async e => {
  const d = e.target.dataset || {}, on = e.target.checked;
  try {
    if (d.plmod) await savePlans(c => {
      const m = c.plans[d.plan].mods, need = PLANS.NEEDS[d.plmod] || [];
      // the kitchen cannot work without the mess menu: they go together
      if (on) c.plans[d.plan].mods = [...new Set([...m, d.plmod, ...need])];
      else c.plans[d.plan].mods = m.filter(x => x !== d.plmod && !(PLANS.NEEDS[x] || []).includes(d.plmod));
    });
    else if ('plpv' in d) await savePlans(c => { c.pvLive = on; });
  } catch (err) { e.target.checked = !on; toast(err.message, 'bad'); }
});

/* ---------------------------------------------------------------- Super Admin: one hostel's plan */
function hostelPlanCard(h) {
  const now = PLANS.planOf(h, today());
  return group('Plan', li({ icon: 'star', ic: now === 'gold' ? 'ok' : 'info', t: planName(now), d: h.plan && h.plan !== 'free' && h.plan_until ? t('Valid till {d}', { d: fmtDate(h.plan_until) }) : h.plan === 'free' ? t('Free for ever') : t('No end date'), act: 'plassign', attrs: `data-h="${h.id}"` }));
}
const planOptions = () => PLANS.KEYS.map(k => ({ v: k, l: planName(k) }));
async function assignPlan(hostelId, plan, until) {
  const r = await Backend.admin('plan_assign', { hostel_id: hostelId, plan, until: until || '' });
  for (const list of [((typeof adm !== 'undefined' && adm.data) || {}).hostels, Store.hostels]) { const h = (list || []).find(x => x.id === hostelId); if (h) { h.plan = r.plan; h.plan_until = r.plan_until; } }
}
A.plassign = el => {
  const h = adm.data.hostels.find(x => x.id === el.dataset.h); if (!h) return;
  formModal({
    title: t('Plan of {h}', { h: h.name }),
    fields: [
      { name: 'plan', label: 'Plan', type: 'select', options: planOptions(), value: PLANS.planOf(h, today()) },
      { name: 'until', label: 'Valid till (empty = no end date)', type: 'date', value: h.plan_until || '' },
    ],
    onSubmit: async v => {
      if (v.plan !== 'free' && v.until && v.until < today()) return t('Choose today or a later date');
      await assignPlan(h.id, v.plan, v.until); closeModal(); toast('Saved'); render(); return false;
    },
  });
};

/* ---------------------------------------------------------------- demo mode (no server) */
function plansDemo(action, b, db, save, me) {
  const cfg = PLANS.config(db.plans), hostel = id => db.hostels.find(h => h.id === id);
  const needSuper = () => { if (!me.is_super) throw new AppError('Super admin only'); };
  db.subOrders = db.subOrders || [];
  const paid = o => { const h = hostel(o.hostel_id); o.status = 'paid'; o.paid_at = nowIso(); h.plan_until = PLANS.paidUntil(h, o.plan, o.period, today()); h.plan = o.plan; save(); return { status: 'paid' }; };
  if (action === 'plans_get') return { config: cfg };
  if (action === 'plans_save') { needSuper(); db.plans = PLANS.config(b.config); save(); return { config: db.plans }; }
  if (action === 'plan_assign') { needSuper(); const h = hostel(b.hostel_id); h.plan = b.plan; h.plan_until = b.plan === 'free' ? null : b.until || null; save(); return { plan: h.plan, plan_until: h.plan_until }; }
  if (action === 'plan_orders') { if (!b.hostel_id) { needSuper(); return { orders: db.subOrders.filter(o => ['pending', 'paid'].includes(o.status)) }; } const h = hostel(b.hostel_id); return { orders: db.subOrders.filter(o => o.hostel_id === h.id), plan: h.plan || null, plan_until: h.plan_until || null }; }
  if (action === 'plan_buy') {
    const amount = cfg.plans[b.plan][b.period];
    if (!(amount > 0)) throw new AppError('The price for this plan is not set yet. Please contact us.');
    if (cfg.provider === 'manual' && !cfg.upi.id) throw new AppError('Payments are not set up yet. Please contact us.');
    const o = { id: 'sub_demo' + Date.now().toString(36), hostel_id: b.hostel_id, plan: b.plan, period: b.period, amount, provider: cfg.provider, status: 'created', utr: '', created_at: nowIso() };
    db.subOrders.unshift(o); save();
    if (cfg.provider === 'manual') return { order: o, upi: cfg.upi };
    paid(o); return { order: o };   // the demo has no gateway: the payment is taken as done
  }
  const o = db.subOrders.find(x => x.id === b.order_id);
  if (!o) throw new AppError('Payment not found');
  if (action === 'plan_utr') {
    const utr = String(b.utr || '').replace(/\s/g, '').toUpperCase();
    if (!/^[A-Z0-9]{10,22}$/.test(utr)) throw new AppError('Enter the UTR shown in your UPI app');
    o.utr = utr; o.status = 'pending'; save(); return { status: 'pending' };
  }
  if (action === 'plan_check') return { status: o.status };
  if (action === 'plan_decide') { needSuper(); if (b.approve) return paid(o); o.status = 'failed'; o.note = 'UTR not found'; save(); return { status: 'failed' }; }
  throw new AppError('Unknown action');
}
