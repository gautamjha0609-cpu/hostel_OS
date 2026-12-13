'use strict';
/* Free / Silver / Gold - the rules, one place for the app, demo mode and the Worker (api/_plans.js).
 * A hostel with no plan written on it (every hostel that existed before plans) has everything, with no end date. */
(function (root) {
  const KEYS = ['free', 'silver', 'gold'];
  const RANK = { free: 0, silver: 1, gold: 2 };
  // what a plan can hold or not. Rooms, residents, payments, approvals and the dashboard are in every plan.
  const FEATURES = [
    ['emitra', 'Police verification'], ['upi', 'UPI integration'], ['multiupi', 'Multiple UPI IDs'], ['backdate', 'Past records & backdated entry'],
    ['electricity', 'Electricity billing'], ['multihostel', 'Multi-hostel management'], ['expenses', 'Expense tracker'], ['mess', 'Menu plan, skips & tiffin'],
    ['kitchen', 'Inventory, stock & purchase'], ['housekeeping', 'Housekeeping'], ['laundry', 'Laundry management'], ['attendance', 'Attendance'],
    ['gate', 'Gate & visitor pass'], ['customqr', 'Custom QR & setup'], ['complaints', 'Complaints box'],
    ['staff', 'Staff & salary'], ['notices', 'Digital notice board'], ['reports', 'Reports'], ['excel', 'Monthly Excel report'],
    ['analytics', 'Advanced analytics & insights'], ['landing', 'Public website'], ['leads', 'Leads (CRM)'], ['video', 'Video edit & shoot'],
    ['gmb', 'Google My Business review'], ['residentApp', 'Resident app'],
  ];
  const NEEDS = { kitchen: ['mess'], multiupi: ['upi'] };
  // the comparison the owner reads: [group, [[label, feature (none = in every plan), note(mods) under the tick]]]
  const has = (mods, k) => mods.includes(k);
  const TABLE = [
    ['Core operations', [['Dashboard'], ['Police verification', 'emitra'], ['Room & bed allocation'], ['Resident management'], ['Payment & rent'],
      ['UPI integration', 'upi', m => (has(m, 'multiupi') ? 'Multiple UPI' : 'Single UPI')], ['Past records & backdated entry', 'backdate'],
      ['Electricity billing', 'electricity'], ['Multi-hostel management', 'multihostel'], ['Resident app', 'residentApp']]],
    ['Facility & mess', [['Expense tracker', 'expenses'], ['Menu plan', 'mess'], ['Inventory, stock & purchase', 'kitchen'], ['Skips & tiffin', 'mess'],
      ['Housekeeping', 'housekeeping'], ['Laundry management', 'laundry']]],
    ['Security & team', [['Attendance', 'attendance'], ['Gate & visitor pass', 'gate', m => (has(m, 'customqr') ? 'Custom QR & setup' : 'QR pass only')],
      ['Complaints box', 'complaints'], ['Staff & salary', 'staff'], ['Digital notice board', 'notices']]],
    ['Reports & marketing', [['Reports', 'reports', m => (has(m, 'analytics') ? 'Advance' : has(m, 'excel') ? 'Moderate' : 'Basic')],
      ['Advanced analytics & insights', 'analytics'], ['Public website', 'landing', m => (has(m, 'video') ? 'With video' : '')], ['Leads (CRM)', 'leads'],
      ['Video edit & shoot', 'video'], ['Google My Business review', 'gmb']]],
  ];
  const FREE = ['emitra', 'upi', 'electricity', 'mess', 'housekeeping', 'laundry', 'reports', 'residentApp'];
  const SILVER = [...FREE, 'multihostel', 'expenses', 'attendance', 'gate', 'complaints', 'staff', 'notices', 'excel', 'landing', 'leads'];
  const DEFAULTS = {
    pvLive: true,                  // police verification in the Super Admin's panel; owners see its screens only if switched on per hostel
    provider: 'manual',            // how plans are paid: manual (UPI + UTR) | razorpay | cashfree
    upi: { id: '', name: 'RahoMate' },
    plans: {
      free: { name: 'Free', tag: 'Starter', month: 0, year: 0, mods: FREE, extras: [] },
      silver: { name: 'Silver', tag: 'Moderate', month: 0, year: 3000, mods: SILVER, extras: [] },
      gold: { name: 'Gold', tag: 'Advance', month: 0, year: 7000, mods: FEATURES.map(f => f[0]), extras: [] },
    },
  };
  const money = v => { const n = Math.round(Number(v) * 100) / 100; return n > 0 && n <= 1000000 ? n : 0; };
  const line = (v, max) => String(v == null ? '' : v).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  const known = new Set(FEATURES.map(f => f[0]));

  // Whatever is stored (or sent by a form) becomes a complete, safe config.
  function config(data) {
    const d = data || {}, out = { pvLive: d.pvLive !== false, provider: ['manual', 'razorpay', 'cashfree'].includes(d.provider) ? d.provider : 'manual',
      upi: { id: line((d.upi || {}).id, 80), name: line((d.upi || {}).name, 60) || 'RahoMate' }, plans: {} };
    for (const k of KEYS) {
      const def = DEFAULTS.plans[k], p = (d.plans || {})[k] || {};
      let mods = (Array.isArray(p.mods) ? p.mods : def.mods).filter(m => known.has(m));
      mods = mods.filter(m => (NEEDS[m] || []).every(n => mods.includes(n)));
      const price = per => (k === 'free' ? 0 : money(p[per] === undefined ? def[per] : p[per]));
      out.plans[k] = { name: line(p.name, 24) || def.name, tag: line(p.tag === undefined ? def.tag : p.tag, 24), month: price('month'), year: price('year'), mods,
        extras: (Array.isArray(p.extras) ? p.extras : def.extras).map(x => line(x, 120)).filter(Boolean).slice(0, 20) };
    }
    return out;
  }
  // the plan a hostel is really on today: an ended paid plan falls back to Free
  function planOf(hostel, today) {
    const k = hostel && hostel.plan;
    if (!KEYS.includes(k)) return 'gold';
    if (k !== 'free' && hostel.plan_until && String(hostel.plan_until) < today) return 'free';
    return k;
  }
  const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  // Paying for the plan already running adds to its end date; anything else starts today.
  function paidUntil(hostel, plan, period, today) {
    const running = hostel && hostel.plan === plan && hostel.plan_until && String(hostel.plan_until) >= today;
    return addDays(running ? String(hostel.plan_until) : today, period === 'year' ? 365 : 30);
  }
  // may this hostel buy this plan now? Never a lower one while a higher paid one is still running.
  function canBuy(hostel, plan, today) {
    const now = planOf(hostel, today);
    return plan !== 'free' && KEYS.includes(plan) && (RANK[plan] >= RANK[now] || !(hostel && hostel.plan_until));
  }

  const API = { KEYS, RANK, FEATURES, NEEDS, TABLE, DEFAULTS, config, planOf, paidUntil, canBuy, addDays };
  root.PLANS = API;
  if (typeof module === 'object' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
