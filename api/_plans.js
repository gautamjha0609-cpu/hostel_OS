'use strict';
/* Subscription plans (server). The plan of a hostel is written only here (service key): a browser can read it,
 * never change it. A price always comes from the Super Admin's settings, never from the request, and a plan is
 * switched on only after the gateway itself (or the Super Admin, for manual UPI) confirms the money. */
const crypto = require('crypto');
const { HttpError, rest, uuid, hostelAccess, limit } = require('./_lib.js');
const P = require('../js/plans-core.js');
const Onb = require('./_onboarding.js');

const ORDER = /^sub_[0-9a-z]{8,40}$/;
const isSubOrder = id => ORDER.test(String(id || ''));
const today = () => new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);   // India
const quiet = e => { if (e && (e.status === 400 || e.status === 404)) return []; throw e; };   // the table is not installed yet

async function config() {
  const [row] = await rest('platform_billing', '?id=eq.1&select=data').catch(quiet);
  return P.config(row && row.data);
}
const hostelRow = async id => (await rest('hostels', `?id=eq.${id}&select=id,org_id,name,phone,plan,plan_until`))[0];
const orderRow = async id => (await rest('subscription_orders', `?id=eq.${encodeURIComponent(id)}&select=*`))[0];
const clean = o => o && { id: o.id, hostel_id: o.hostel_id, plan: o.plan, period: o.period, amount: Number(o.amount), provider: o.provider, status: o.status, utr: o.utr || '', created_at: o.created_at, paid_at: o.paid_at, note: o.note || '' };

// Money confirmed: the order is claimed first (only one caller can), then the hostel gets its days.
async function activate(order, extra = {}) {
  const [mine] = await rest('subscription_orders', `?id=eq.${encodeURIComponent(order.id)}&status=in.(created,pending)`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { status: 'paid', paid_at: new Date().toISOString(), ...extra },
  }) || [];
  if (!mine) return { status: 'paid', already: true };
  const h = await hostelRow(order.hostel_id);
  await rest('hostels', `?id=eq.${order.hostel_id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
    body: { plan: order.plan, plan_until: P.paidUntil(h, order.plan, order.period, today()) } });
  return { status: 'paid' };
}
// Ask the gateway what happened to an online order.
async function settle(order) {
  if (order.status === 'paid') return { status: 'paid' };
  if (order.provider === 'manual') return { status: order.status };
  const st = await Onb.gateway(order.provider).fetchStatus(order.id, order);
  if (st.state !== 'paid') return { status: st.state };
  if (Math.abs(Number(st.amount) - Number(order.amount)) > 0.001) {
    console.error('[plans] paid amount differs', order.id);
    throw new HttpError(409, 'The amount paid does not match the plan. Please contact us.');
  }
  return activate(order, { utr: String(st.bankRef || st.paymentId || '').slice(0, 60) || null });
}
// Gateway webhook for a "sub_" order (signature already checked): the webhook is only a nudge, the gateway is asked again.
async function onWebhook(orderId) {
  const order = await orderRow(orderId);
  if (!order) return { ok: false, message: 'Unknown plan order' };
  const r = await settle(order);
  return { ok: true, status: r.status };
}

function planActions() {
  // only the owner or manager of that hostel (or the platform admin) deals with its subscription
  async function owned(me, id) {
    const hostelId = uuid(id, 'hostel');
    if (!me.isSuper) {
      await hostelAccess(me, hostelId);
      const h = await hostelRow(hostelId);
      if (!h || !me.members.some(m => m.org_id === h.org_id && ['owner', 'manager'].includes(m.role) && (!m.hostel_id || m.hostel_id === hostelId))) throw new HttpError(403, 'Only the owner can manage the plan');
      return h;
    }
    const h = await hostelRow(hostelId);
    if (!h) throw new HttpError(404, 'Hostel not found');
    return h;
  }
  const needSuper = me => { if (!me.isSuper) throw new HttpError(403, 'Super admin only'); };
  const myOrder = async (me, id) => {
    if (!isSubOrder(id)) throw new HttpError(400, 'Invalid order');
    const o = await orderRow(id);
    if (!o) throw new HttpError(404, 'Payment not found');
    await owned(me, o.hostel_id);
    return o;
  };

  return {
    // prices, what each plan holds and the police switch: every login needs it to draw its menu
    async plans_get() { return { config: await config() }; },

    async plans_save(b, me) {
      needSuper(me);
      const data = P.config(b.config);
      await rest('platform_billing?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: [{ id: 1, data, updated_at: new Date().toISOString() }] });
      return { config: data };
    },
    async plan_assign(b, me) {
      needSuper(me);
      const hostelId = uuid(b.hostel_id, 'hostel');
      if (!P.KEYS.includes(b.plan)) throw new HttpError(400, 'Choose a plan');
      const until = b.until ? String(b.until) : null;
      if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new HttpError(400, 'Check the date');
      await rest('hostels', `?id=eq.${hostelId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { plan: b.plan, plan_until: b.plan === 'free' ? null : until } });
      return { plan: b.plan, plan_until: b.plan === 'free' ? null : until };
    },
    async plan_orders(b, me) {
      if (b.hostel_id) {
        const h = await owned(me, b.hostel_id);
        const read = () => rest('subscription_orders', `?hostel_id=eq.${h.id}&order=created_at.desc&limit=10&select=*`);
        let rows = await read();
        // paid online but the webhook never came and the page was closed: ask the gateway about today's open orders
        const open = (rows || []).filter(o => o.status === 'created' && o.provider !== 'manual' && Date.parse(o.created_at) > Date.now() - 864e5).slice(0, 2);
        let changed = false;
        for (const o of open) { try { changed = (await settle(o)).status === 'paid' || changed; } catch (e) { console.error('[plans] check failed', o.id); } }
        if (changed) { rows = await read(); Object.assign(h, await hostelRow(h.id)); }
        return { orders: (rows || []).map(clean), plan: h.plan || null, plan_until: h.plan_until || null };
      }
      needSuper(me);
      const rows = await rest('subscription_orders', '?status=in.(pending,paid)&order=created_at.desc&limit=100&select=*');
      return { orders: (rows || []).map(clean) };
    },
    async plan_buy(b, me) {
      limit('plan_buy:' + me.id, 10, 60e3);
      const h = await owned(me, b.hostel_id), cfg = await config();
      const plan = String(b.plan || ''), period = b.period === 'year' ? 'year' : 'month';
      if (!P.canBuy(h, plan, today())) throw new HttpError(400, 'This plan cannot be bought while a higher plan is running');
      const amount = cfg.plans[plan][period];
      if (!(amount > 0)) throw new HttpError(400, 'The price for this plan is not set yet. Please contact us.');
      if (cfg.provider === 'manual' && !cfg.upi.id) throw new HttpError(400, 'Payments are not set up yet. Please contact us.');
      const id = `sub_${Date.now().toString(36)}${crypto.randomBytes(6).toString('hex')}`;
      const row = { id, hostel_id: h.id, plan, period, amount, provider: cfg.provider, status: 'created', created_by: me.id };
      await rest('subscription_orders', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: [row] });
      if (cfg.provider === 'manual') return { order: clean(row), upi: cfg.upi };

      // the gateway sends them back to our own site only
      const base = String(process.env.APP_BASE_URL || process.env.SITE_ORIGIN || 'https://rahomate.sarvlekh.in').replace(/\/$/, '');
      const phone = String(h.phone || '').replace(/\D/g, '').slice(-10);
      let made;
      try {
        made = await Onb.gateway(cfg.provider).createOrder({
          orderId: id, amount,
          customer: { customer_id: `own_${String(me.id).replace(/-/g, '').slice(0, 20)}`, customer_name: me.name || h.name || 'Owner', customer_phone: phone.length === 10 ? phone : '9999999999', customer_email: 'billing@sarvlekh.in' },
          returnUrl: `${base}/pricing?order=${id}`, notifyUrl: `${base}/api/public?sub=webhook&provider=${cfg.provider}`,
          note: `${cfg.plans[plan].name} plan (${period}) - ${h.name || 'Hostel'}`.slice(0, 200), tags: { kind: 'subscription', hostel_id: h.id },
        });
      } catch (e) {
        console.error('[plans] gateway refused', id, String(e && e.message).slice(0, 200));
        await rest('subscription_orders', `?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { status: 'failed' } });
        throw new HttpError(502, 'The payment gateway could not start the payment. Please try again.');
      }
      await rest('subscription_orders', `?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { gateway_order_id: made.gatewayOrderId } });
      // Cashfree has no plain payment address: its own script opens the checkout, on our bare page cf-pay.html
      const checkout = cfg.provider !== 'cashfree' ? made.checkoutUrl
        : made.sessionId ? `${base}/cf-pay.html#s=${encodeURIComponent(made.sessionId)}&m=${made.environment === 'production' ? 'production' : 'sandbox'}` : null;
      if (!checkout) throw new HttpError(502, 'The payment gateway could not start the payment. Please try again.');
      return { order: clean(row), checkout_url: checkout };
    },
    async plan_utr(b, me) {
      const o = await myOrder(me, b.order_id);
      if (o.provider !== 'manual' || o.status !== 'created') throw new HttpError(400, 'This payment cannot take a UTR now');
      const utr = String(b.utr || '').replace(/\s/g, '').toUpperCase();
      if (!/^[A-Z0-9]{10,22}$/.test(utr)) throw new HttpError(400, 'Enter the UTR shown in your UPI app');
      const used = await rest('subscription_orders', `?utr=eq.${utr}&status=in.(pending,paid)&select=id`);
      if (used && used.length) throw new HttpError(400, 'This UTR is already used');
      await rest('subscription_orders', `?id=eq.${o.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { utr, status: 'pending' } });
      return { status: 'pending' };
    },
    async plan_check(b, me) {
      limit('plan_check:' + me.id, 30, 60e3);
      return settle(await myOrder(me, b.order_id));
    },
    async plan_decide(b, me) {
      needSuper(me);
      if (!isSubOrder(b.order_id)) throw new HttpError(400, 'Invalid order');
      const o = await orderRow(b.order_id);
      if (!o || o.provider !== 'manual' || o.status !== 'pending') throw new HttpError(400, 'There is no UTR waiting on this payment');
      if (b.approve) return activate(o);
      await rest('subscription_orders', `?id=eq.${o.id}&status=eq.pending`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { status: 'failed', note: String(b.reason || 'UTR not found').slice(0, 200) } });
      return { status: 'failed' };
    },
  };
}

module.exports = { planActions, onWebhook, isSubOrder, config };
