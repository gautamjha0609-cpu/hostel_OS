'use strict';
/* Central resident onboarding: the onboarding fee, its verification, the confirmation e-mail and
 * reconciliation. Used by both ways a resident arrives (QR self check-in in api/public.js and the
 * owner's manual check-in, through the docs trigger), so there is exactly one payment path.
 *
 * Rules this file keeps:
 *   - A browser never says "paid". Money is marked paid only by onboarding_confirm_payment(), and
 *     only after the gateway's own API (or a signature-checked webhook, re-checked with the API)
 *     reported SUCCESS for that order and that amount.
 *   - Every call is idempotent: the same gateway payment id is recorded once; a second capture
 *     becomes a 'duplicate' row to refund; the e-mail is claimed before it is sent, so it goes once.
 *   - The gateway is a small adapter (GATEWAYS) so another provider can be added without touching
 *     the flow.
 *   - The amount always comes from onboarding_payment_settings (never from the browser, never a
 *     constant in code).
 * Files starting with "_" are not routed by Vercel.
 */
const crypto = require('crypto');
const { HttpError, rest, sb, isValidEmail, sendViaSmtp } = require('./_lib.js');
const Cashfree = require('./_cashfree.js');
const Razorpay = require('./_razorpay.js');
const Mail = require('./_email.js');
const Pdf = require('./_pdf.js');

const rpc = (fn, body) => rest('rpc/' + fn, '', { method: 'POST', body });
const enc = encodeURIComponent;
const ORDER_ID = /^onb_[A-Za-z0-9_]{6,40}$/;
const isOnbOrder = id => ORDER_ID.test(String(id || ''));
const SUBJECT = 'Resident Registration & Payment Confirmation — RahoMate';
const PV_TIME = 'within 3 weeks';
const istDay = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

/* ------------------------------------------------------------------ the application reaches the hostel
 * A QR application is held ("awaiting_payment" / "awaiting_approval") and only now becomes a normal
 * application the owner sees, with one bell. Safe to call any number of times (webhook, return page,
 * reconciliation): only a held application of exactly that kind is released, and the bell has a fixed id. */
async function releaseApplication(onbId, from = 'awaiting_payment', note, extra = {}) {
  const [o] = await rest('resident_onboarding', `?id=eq.${enc(onbId)}&select=id,hostel_id,signup_id,res_id,resident_name,resident_phone`);
  if (!o || !o.signup_id || o.res_id) return { released: false };
  const [d] = await rest('docs', `?hostel_id=eq.${o.hostel_id}&id=eq.${enc(o.signup_id)}&kind=eq.signup&select=data`);
  if (!d || !d.data || d.data.status !== from) return { released: false };
  const at = new Date().toISOString(), day = istDay();
  await rest('docs', `?hostel_id=eq.${o.hostel_id}&id=eq.${enc(o.signup_id)}&kind=eq.signup`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { data: { ...d.data, ...extra, status: 'pending', releasedAt: at } } });
  await rest('docs?on_conflict=hostel_id,id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: [{
    hostel_id: o.hostel_id, id: 'ntf-' + o.signup_id, kind: 'ntf', res_id: null, room_id: null, day, deleted: false,
    data: { to: 'admin', resId: null, staffId: null, read: false, title: 'New resident application', body: `${o.resident_name || ''} · ${o.resident_phone || ''} · ${note || (from === 'awaiting_payment' ? 'fee paid' : 'police verification approved')}`, link: 'residents', date: day, ts: at },
  }] });
  return { released: true };
}
// The HostelOS team rejected an "already verified" application: it never reaches the hostel.
async function rejectApplication(onbId, why) {
  const [o] = await rest('resident_onboarding', `?id=eq.${enc(onbId)}&select=hostel_id,signup_id,res_id`);
  if (!o || !o.signup_id || o.res_id) return { rejected: false };
  const [d] = await rest('docs', `?hostel_id=eq.${o.hostel_id}&id=eq.${enc(o.signup_id)}&kind=eq.signup&select=data`);
  if (!d || !d.data || d.data.status !== 'awaiting_approval') return { rejected: false };
  await rest('docs', `?hostel_id=eq.${o.hostel_id}&id=eq.${enc(o.signup_id)}&kind=eq.signup`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { data: { ...d.data, status: 'rejected', why: String(why || 'Police verification certificate not accepted').slice(0, 300), rejectedOn: istDay() } } });
  return { rejected: true };
}

/* Police verification approved for someone who is not a resident yet: the application goes to (or stays in)
 * the PG owner's Approvals with the result on it. Only the owner admits or rejects. */
async function handOver(onbId, verificationId, requestNo, ref) {
  const [o] = await rest('resident_onboarding', `?id=eq.${enc(onbId)}&select=id,hostel_id,signup_id,res_id`);
  if (!o || !o.signup_id || o.res_id) return { released: false };
  const where = `?hostel_id=eq.${o.hostel_id}&id=eq.${enc(o.signup_id)}&kind=eq.signup`;
  const [d] = await rest('docs', `${where}&select=data`);
  const a = d && d.data;
  if (!a || !['awaiting_approval', 'pending'].includes(a.status)) return { released: false };
  const pv = { status: 'verified', central: 'approved', verificationId, requestNo, refNo: ref || undefined, changedOn: istDay() };
  if (a.status === 'awaiting_approval') return releaseApplication(onbId, 'awaiting_approval', `police verification done${ref ? ' · Reference ' + ref : ''}`, { pv });
  await rest('docs', where, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { data: { ...a, pv } } });
  return { released: false };
}

// The bell for an approval: the PG owner, and the resident in their own panel.
async function pvDoneBell(hostelId, verId, resId, name, ref, ownerToo) {
  const day = istDay(), at = new Date().toISOString(), tail = ref ? ` · Reference ${ref}` : '';
  const row = (id, to, title, body, link, rid) => ({ hostel_id: hostelId, id, kind: 'ntf', res_id: rid, room_id: null, day, deleted: false,
    data: { to, resId: rid, staffId: null, read: false, title, body, link, date: day, ts: at } });
  const rows = [];
  if (ownerToo) rows.push(row('ntf-pvok-' + verId, 'admin', 'Police verification done', `${name || ''}${tail}`, resId ? 'residents/' + resId : 'residents', null));
  if (resId) rows.push(row('ntf-pvme-' + verId, 'res', 'Police verification approved', `Your police verification is complete${tail}`, 'r-docs', resId));
  if (rows.length) await rest('docs?on_conflict=hostel_id,id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: rows });
}

/* ------------------------------------------------------------------ gateway adapters */
const GATEWAYS = {
  cashfree: {
    name: 'cashfree',
    async createOrder({ orderId, amount, customer, returnUrl, notifyUrl, note, tags }) {
      const o = await Cashfree.createOrder({
        orderId, orderAmount: amount, orderCurrency: 'INR', customerDetails: customer,
        orderMeta: { return_url: returnUrl, notify_url: notifyUrl }, orderTags: tags, orderSplits: [], orderNote: note,
      });
      const env = Cashfree.getEnvConfig().environment;
      return {
        gatewayOrderId: o.cf_order_id || null, sessionId: o.payment_session_id || null, environment: env,
        checkoutUrl: o.payment_session_id ? `https://payments${env === 'production' ? '' : '-test'}.cashfree.com/order/#${o.payment_session_id}` : null,
      };
    },
    // The gateway's own answer for one order: paid (with payment id + amount), failed, expired, cancelled or pending.
    async fetchStatus(orderId) {
      const order = await Cashfree.getOrder(orderId);
      const pays = await Cashfree.getOrderPayments(orderId).catch(() => []);
      const ok = Array.isArray(pays) ? pays.find(p => p.payment_status === 'SUCCESS') : null;
      if (ok || order.order_status === 'PAID') {
        return {
          state: 'paid', paymentId: String((ok && ok.cf_payment_id) || ''), amount: Number(ok ? ok.payment_amount : order.order_amount),
          bankRef: (ok && ok.bank_reference) || '', snapshot: sanitize(ok || { order_status: order.order_status }),
        };
      }
      const failed = Array.isArray(pays) && pays.length && pays.every(p => ['FAILED', 'USER_DROPPED', 'CANCELLED'].includes(p.payment_status));
      const st = order.order_status;
      return { state: st === 'EXPIRED' ? 'expired' : st === 'TERMINATED' || st === 'CANCELLED' ? 'cancelled' : failed ? 'failed' : 'pending' };
    },
    // Signed webhook body -> what happened. Signature is checked by the caller (public.js webhook).
    parseWebhook(body) {
      const d = body.data || body;
      const pay = d.payment || {};
      return {
        orderId: (d.order && d.order.order_id) || body.orderId || '',
        paymentId: String(pay.cf_payment_id || pay.payment_id || ''),
        amount: Math.round(Number(pay.payment_amount || pay.amount || 0) * 100) / 100,
        bankRef: pay.bank_reference || '',
        state: (body.type === 'PAYMENT_SUCCESS_WEBHOOK' || pay.payment_status === 'SUCCESS') ? 'paid'
          : (body.type === 'PAYMENT_USER_DROPPED_WEBHOOK' || pay.payment_status === 'USER_DROPPED') ? 'cancelled' : 'failed',
      };
    },
  },
  // Razorpay: a hosted Payment Link per order. The link id is kept as gateway_order_id, its short URL as the "session"
  // (so a re-opened order sends the resident to the same page). reference_id = our order id.
  razorpay: {
    name: 'razorpay',
    async createOrder({ orderId, amount, customer, returnUrl, note, tags }) {
      const link = await Razorpay.createPaymentLink({
        referenceId: orderId, amount, description: note, callbackUrl: returnUrl, notes: tags || {},
        customer: { name: customer && customer.customer_name, phone: customer && customer.customer_phone, email: customer && customer.customer_email },
      });
      if (!link || !link.id || !/^https:\/\/[a-z0-9.-]+\//i.test(String(link.short_url || ''))) throw new Razorpay.RazorpayError(502, 'Razorpay did not return a payment link', 'NO_LINK');
      return { gatewayOrderId: link.id, sessionId: link.short_url, checkoutUrl: link.short_url, environment: Razorpay.getEnvConfig().environment };
    },
    async fetchStatus(orderId, row) {
      const linkId = row && row.gateway_order_id;
      if (!linkId) return { state: 'pending' };            // the link was never created: nothing can have been paid
      const link = await Razorpay.getPaymentLink(linkId);
      // the stored link must be THIS order's link (never settle one order with another order's payment)
      if (link.reference_id && link.reference_id !== orderId) throw new Razorpay.RazorpayError(409, 'Payment link does not belong to this order', 'LINK_MISMATCH');
      if (link.status === 'paid') {
        const list = Array.isArray(link.payments) ? link.payments : [];
        const hit = list.find(x => x && x.status === 'captured') || list[0];
        const payId = hit && (hit.payment_id || hit.id);
        if (!payId) return { state: 'pending' };           // paid, but the payment is not listed yet: ask again shortly
        let pay = null;
        try { pay = await Razorpay.getPayment(payId); } catch (e) { /* the link's own figures are used */ }
        if (pay && pay.status && !['captured'].includes(pay.status)) return { state: 'pending' };
        if (pay && pay.currency && pay.currency !== 'INR') return { state: 'failed' };   // only rupees can pay this fee
        const paise = Number((pay && pay.amount) || (hit && hit.amount) || link.amount_paid || link.amount || 0);
        const ad = (pay && pay.acquirer_data) || {};
        return {
          state: 'paid', paymentId: String(payId), amount: Math.round(paise) / 100,
          bankRef: String(ad.rrn || ad.upi_transaction_id || ad.bank_transaction_id || ''),
          snapshot: sanitize({ payment_id: payId, order_id: orderId, payment_status: (pay && pay.status) || 'captured', payment_amount: Math.round(paise) / 100, payment_currency: 'INR', payment_group: (pay && pay.method) || (hit && hit.method) || null, bank_reference: ad.rrn || ad.upi_transaction_id || null, order_status: 'paid' }),
        };
      }
      if (link.status === 'expired') return { state: 'expired' };
      if (link.status === 'cancelled') return { state: 'cancelled' };
      return { state: 'pending' };                         // created / partially_paid: the resident can still pay
    },
    parseWebhook(body) {
      const pl = (((body || {}).payload || {}).payment_link || {}).entity || {};
      const pay = (((body || {}).payload || {}).payment || {}).entity || {};
      const ev = String((body && body.event) || '');
      return {
        orderId: pl.reference_id || (pay.notes && pay.notes.order_id) || '',
        paymentId: String(pay.id || ''),
        amount: Math.round(Number(pay.amount || pl.amount_paid || 0)) / 100,
        bankRef: (pay.acquirer_data && (pay.acquirer_data.rrn || pay.acquirer_data.upi_transaction_id)) || '',
        state: ev === 'payment_link.paid' || ev === 'payment.captured' || (pl.status === 'paid') ? 'paid' : ev === 'payment_link.cancelled' ? 'cancelled' : 'failed',
      };
    },
  },
};
function gateway(name) {
  const g = GATEWAYS[name || 'cashfree'];
  if (!g) throw new HttpError(500, 'Payment gateway is not available');
  return g;
}
// Only what an audit needs; never card, account or VPA details.
function sanitize(p) {
  if (!p || typeof p !== 'object') return null;
  const keep = ['cf_payment_id', 'order_id', 'payment_status', 'payment_amount', 'payment_currency', 'payment_time', 'bank_reference', 'payment_group', 'order_status'];
  const out = {}; for (const k of keep) if (p[k] != null) out[k] = p[k];
  return out;
}

/* ------------------------------------------------------------------ settings & records */
async function settingsFor(hostelId) {
  const out = await rpc('onb_settings_for', { p_hostel: hostelId });
  return Array.isArray(out) ? out[0] : out;
}
async function getOnboarding(id) {
  const [o] = await rest('resident_onboarding', `?id=eq.${enc(id)}&select=*`);
  if (!o) throw new HttpError(404, 'Registration not found');
  return o;
}
async function getOrder(id) {
  if (!isOnbOrder(id)) throw new HttpError(400, 'Invalid order');
  const [p] = await rest('resident_onboarding_payments', `?id=eq.${enc(id)}&select=*`);
  return p || null;
}

/* ------------------------------------------------------------------ pay-link tokens
 * A QR applicant has no login; the link they pay from carries a random token. Only its hash is
 * stored. Issuing a new token kills the old link. */
const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');
async function issueToken(onbId, days = 30) {
  const token = crypto.randomBytes(24).toString('hex');
  await rest('resident_onboarding', `?id=eq.${enc(onbId)}`, {
    method: 'PATCH', headers: { Prefer: 'return=minimal' },
    body: { access_token_hash: hashToken(token), access_token_expires: new Date(Date.now() + days * 864e5).toISOString() },
  });
  return token;
}
async function checkToken(onbId, token) {
  const bad = () => new HttpError(403, 'This payment link is not valid any more. Ask the hostel for a new one.');
  if (!/^[0-9a-f-]{36}$/i.test(String(onbId || '')) || !/^[a-f0-9]{48}$/.test(String(token || ''))) throw bad();
  const o = await getOnboarding(onbId).catch(() => { throw bad(); });
  const want = Buffer.from(String(o.access_token_hash || '')), got = Buffer.from(hashToken(token));
  if (!o.access_token_hash || want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw bad();
  if (o.access_token_expires && new Date(o.access_token_expires) < new Date()) throw bad();
  return o;
}
const payLink = (base, onbId, token) => `${String(base || '').replace(/\/$/, '')}/pay.html?onb=${enc(onbId)}&t=${enc(token)}`;

/* ------------------------------------------------------------------ orders */
// Opens (or re-uses) the gateway order for this onboarding. The amount is the database's.
/* ------------------------------------------------------------------ manual UPI (temporary)
 * While the gateway cannot be used the platform admin switches the fee to "Manual UPI": the resident pays the
 * platform's UPI ID, enters the UTR, and the Super Admin approves it. The gateway code is untouched; switching back
 * to "Gateway" uses it again. One platform-wide setting (the "All PGs" row). */
async function payMode() {
  const [g] = await rest('onboarding_payment_settings', '?hostel_id=is.null&select=pay_mode,upi_id,upi_name,gateway').catch(() => []);
  if (g && g.pay_mode === 'manual_upi' && g.upi_id) return { manual: true, upi: { id: g.upi_id, name: g.upi_name || 'RahoMate' } };
  // the gateway the Super Admin picked for the whole platform (Cashfree unless Razorpay is chosen)
  return { manual: false, gateway: g && GATEWAYS[g.gateway] ? g.gateway : null };
}
async function openManualOrder(o, type, mode) {
  const [open] = await rest('resident_onboarding_payments', `?onboarding_id=eq.${o.id}&payment_type=eq.${type}&gateway=eq.upi_manual&status=in.(created,pending)&order=created_at.desc&limit=1&select=id,status,amount,bank_reference`);
  const base = { manual: true, upi: mode.upi, currency: 'INR' };
  if (open && open.status === 'pending' && open.bank_reference) return { ...base, order_id: open.id, amount: Number(open.amount), utr_pending: true, utr: open.bank_reference };
  if (open) return { ...base, order_id: open.id, amount: Number(open.amount), reused: true };
  const orderId = `onb_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  const r = await rpc('onboarding_open_order', { p_onb: o.id, p_type: type, p_order_id: orderId, p_gateway: 'upi_manual' });
  if (r.already_paid) return { already_paid: true };
  if (r.not_required) return { not_required: true };
  return { ...base, order_id: r.order_id, amount: Number(r.amount) };
}
// the resident's UTR: the order waits for the Super Admin
async function submitUtr(orderId, utr) {
  return rpc('onboarding_submit_utr', { p_order: orderId, p_utr: String(utr || '') });
}
// Super Admin approves: the same path as a gateway payment (paid, application released, mail + invoice), once
async function approveManual(orderId, actorId) {
  const p = await getOrder(orderId);
  if (!p) throw new HttpError(404, 'Payment not found');
  if (p.gateway !== 'upi_manual') throw new HttpError(400, 'This is not a manual UPI payment');
  if (p.status === 'paid') return { status: 'paid', order_id: p.id, already: true };
  if (p.status !== 'pending' || !p.bank_reference) throw new HttpError(400, 'There is no UTR to approve on this payment');
  const snap = { ...(p.gateway_snapshot || {}), mode: 'manual_upi', approved_by: actorId || null, approved_at: new Date().toISOString() };
  return record(p, { paymentId: 'UTR-' + p.bank_reference, amount: Number(p.amount), bankRef: p.bank_reference, snapshot: snap }, 'admin');
}
async function rejectManual(orderId, reason) {
  const p = await getOrder(orderId);
  if (!p || p.gateway !== 'upi_manual') throw new HttpError(404, 'Payment not found');
  if (p.status === 'paid') throw new HttpError(400, 'This payment is already approved');
  await rpc('onboarding_mark_order', { p_order: p.id, p_status: 'failed', p_source: 'admin', p_note: ('UTR rejected: ' + String(reason || 'not found in the bank statement')).slice(0, 300) });
  return { status: 'failed', order_id: p.id };
}

async function openOrder({ onboardingId, type = 'onboarding', baseUrl, token }) {
  const o = await getOnboarding(onboardingId);
  const mode = await payMode();
  if (mode.manual) return openManualOrder(o, type, mode);
  const s = await settingsFor(o.hostel_id);
  const g = gateway(mode.gateway || (s && s.gateway));
  const orderId = `onb_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  const r = await rpc('onboarding_open_order', { p_onb: o.id, p_type: type, p_order_id: orderId, p_gateway: g.name });
  if (r.already_paid) return { already_paid: true };
  if (r.not_required) return { not_required: true };
  const env = Cashfree.getEnvConfig().environment;
  if (r.reuse) {
    // an order opened a moment ago keeps its own gateway, even if the Super Admin switched since
    const live = await getOrder(r.order_id).catch(() => null);
    if (live && live.gateway === 'razorpay') {
      return { order_id: r.order_id, payment_session_id: r.payment_session_id, amount: Number(r.amount), currency: 'INR', reused: true, gateway: 'razorpay', environment: Razorpay.getEnvConfig().environment, checkout_url: r.payment_session_id };
    }
    return {
      order_id: r.order_id, payment_session_id: r.payment_session_id, amount: Number(r.amount), currency: 'INR', reused: true, environment: env, gateway: 'cashfree',
      checkout_url: `https://payments${env === 'production' ? '' : '-test'}.cashfree.com/order/#${r.payment_session_id}`,
    };
  }
  const [h] = await rest('hostels', `?id=eq.${o.hostel_id}&select=name`);
  const phone = String(o.resident_phone || '').replace(/\D/g, '').slice(-10);
  const back = (token ? payLink(baseUrl, o.id, token) + `&order_id=${enc(r.order_id)}` : `${baseUrl}/pay.html?onb=${enc(o.id)}&order_id=${enc(r.order_id)}`) + (g.name === 'razorpay' ? '&gw=razorpay' : '');
  let made;
  try {
    made = await g.createOrder({
      orderId: r.order_id, amount: Number(r.amount),
      customer: { customer_id: `onb_${o.id.replace(/-/g, '').slice(0, 20)}`, customer_name: o.resident_name || 'Resident', customer_phone: phone.length === 10 ? phone : '9999999999', customer_email: isValidEmail(o.resident_email || '') ? o.resident_email : `${phone || 'resident'}@resident.hostelos.in` },
      returnUrl: back, notifyUrl: `${baseUrl}/api/public?sub=webhook&provider=${g.name}`,
      note: `${type === 'renewal' ? 'Annual renewal' : 'Onboarding fee'} - ${(h && h.name) || 'Hostel'}`.slice(0, 200),
      tags: { kind: 'onboarding', onboarding_id: o.id, hostel_id: o.hostel_id, type },
    });
  } catch (e) {
    let why = String((e && (e.code ? e.code + ': ' : '') + (e.message || '')) || 'unknown').replace(/\s+/g, ' ').slice(0, 240);
    // which kind of key is in use (never the key itself): a TEST app id cannot work in production
    try { const c = Cashfree.getEnvConfig(); if (g.name === 'cashfree' && /authentication/i.test(why)) why += ` [env=${c.environment}, app id ${/^TEST/i.test(c.clientId) ? 'is a TEST key' : 'is not a TEST key'}, ${c.clientId.length} chars, secret ${/^cfsk_ma_test/i.test(c.clientSecret) ? 'is a TEST secret' : /^cfsk_ma_prod/i.test(c.clientSecret) ? 'is a PROD secret' : 'of unknown kind'}]`; } catch (x) { /* diagnosis only */ }
    // Razorpay: which kind of key is set (never the key itself)
    if (g.name === 'razorpay') { try { const c = Razorpay.getEnvConfig(); why += ` [razorpay key ${c.isConfigured ? c.environment === 'production' ? 'live' : 'test/other' : 'missing'}]`; } catch (x) { /* diagnosis only */ } }
    console.error(`[onboarding] ${g.name} refused order`, r.order_id, why);
    await rpc('onboarding_mark_order', { p_order: r.order_id, p_status: 'failed', p_source: 'api', p_note: 'Gateway refused the order: ' + why }).catch(() => {});
    throw new HttpError(502, 'The payment gateway could not start the payment. Please try again.');
  }
  await rpc('onboarding_set_session', { p_order: r.order_id, p_gateway_order: made.gatewayOrderId, p_session: made.sessionId });
  return { order_id: r.order_id, payment_session_id: made.sessionId, checkout_url: made.checkoutUrl, amount: Number(r.amount), currency: 'INR', environment: made.environment, gateway: g.name };
}

// Asks the gateway what happened to one order and records it. Safe to call any number of times.
const inflight = new Map();
async function confirmOrder(orderId, source = 'verify', opts = {}) {
  if (inflight.has(orderId)) return inflight.get(orderId);
  const job = (async () => {
    const p = await getOrder(orderId);
    if (!p) throw new HttpError(404, 'Payment not found');
    if (p.gateway === 'upi_manual') return { status: p.status, order_id: p.id, manual: true, utr_pending: p.status === 'pending' && !!p.bank_reference };
    // only a paid (or expired) order is final: a failed / dropped attempt can be followed by a successful one on
    // the same order (the resident retries in the UPI app), so those are asked about again
    if (['paid', 'duplicate', 'expired'].includes(p.status) && source !== 'webhook') return { status: p.status, order_id: p.id, cached: true };
    const st = await gateway(p.gateway).fetchStatus(p.id, p);
    if (st.state === 'paid') return record(p, st, source, opts);
    if (['failed', 'cancelled', 'expired'].includes(st.state)) {
      await rpc('onboarding_mark_order', { p_order: p.id, p_status: st.state, p_source: source, p_note: null });
      return { status: st.state, order_id: p.id };
    }
    return { status: 'pending', order_id: p.id };
  })();
  inflight.set(orderId, job);
  try { return await job; } finally { inflight.delete(orderId); }
}
// opts.deferMail: the resident's own page asks for the e-mail in a second call ("finish") so the thank-you shows at once
async function record(p, st, source, opts = {}) {
  if (!st.paymentId) throw new HttpError(502, 'The gateway did not return a payment id');
  const r = await rpc('onboarding_confirm_payment', {
    p_order: p.id, p_gateway_payment: st.paymentId, p_amount: st.amount, p_bank_ref: st.bankRef || null, p_source: source, p_snapshot: st.snapshot || null,
  });
  // paid (or the same payment again): the held application now reaches the hostel - once
  if ((r.result === 'paid' || r.result === 'replay') && p.payment_type === 'onboarding') await releaseApplication(p.onboarding_id).catch(e => console.warn('[onboarding] release later:', e.message));
  if (r.result === 'paid' && r.first_time && !opts.deferMail) await sendConfirmation(p.id).catch(e => console.warn('[onboarding] mail later:', e.message));
  // a webhook arriving after a deferred verify: the mail is claimed once, so this never sends a second one
  else if (r.result === 'replay' && source === 'webhook') await sendConfirmation(p.id).catch(e => console.warn('[onboarding] mail later:', e.message));
  const status = r.result === 'paid' || r.result === 'replay' ? 'paid' : r.result;
  return { status, order_id: p.id, result: r.result };
}

/* Webhook for an "onb_" order. The signature was already checked. The webhook's own figures are
 * not trusted on their own: the order is re-read from the gateway API. If that API cannot be
 * reached the signed webhook is used, because a signed webhook IS the gateway speaking. */
async function onWebhook(body, provider = 'cashfree') {
  const g = gateway(provider), w = g.parseWebhook(body);
  const p = await getOrder(w.orderId);
  if (!p) return { ok: false, message: 'Unknown onboarding order' };
  // a Razorpay webhook never settles a Cashfree order, nor the other way round
  if (p.gateway !== g.name) return { ok: false, message: 'This order belongs to another payment gateway' };
  if (w.state !== 'paid') {
    // one attempt failed or was dropped; the order itself may still be paid (or already was, by another attempt):
    // the gateway decides, the webhook alone does not
    let gs = null;
    try { gs = await g.fetchStatus(p.id, p); } catch (e) { /* gateway unreachable: fall back to the signed webhook */ }
    if (gs && gs.state === 'paid') return { ok: true, ...(await record(p, gs, 'webhook')) };
    if (gs && gs.state === 'pending') return { ok: true, status: 'pending', note: 'Attempt failed; the order can still be paid' };
    await rpc('onboarding_mark_order', { p_order: p.id, p_status: (gs && gs.state) || (w.state === 'cancelled' ? 'cancelled' : 'failed'), p_source: 'webhook', p_note: null });
    return { ok: true, status: (gs && gs.state) || w.state };
  }
  let st;
  try { st = await g.fetchStatus(p.id, p); } catch (e) { st = { state: 'paid', paymentId: w.paymentId, amount: w.amount, bankRef: w.bankRef, snapshot: { source: 'webhook' } }; }
  if (st.state !== 'paid') return { ok: true, status: 'pending', note: 'Gateway API does not confirm the payment yet' };
  return { ok: true, ...(await record(p, st, 'webhook')) };
}

/* ------------------------------------------------------------------ confirmation e-mail
 * Only to the resident, only after a verified payment, once. No ID numbers, no documents. */
// Invoice number from the order (one order = one invoice, the same number every time it is printed).
const invoiceNo = c => 'RM-' + (c.paid_at ? new Date(c.paid_at) : new Date()).toISOString().slice(0, 10).replace(/-/g, '') + '-' + String(c.order_id).replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase();
const feeLabel = c => (c.payment_type === 'renewal' ? 'Annual renewal - police verification & onboarding' : 'Police verification & onboarding fee');
// A one-page PDF invoice / payment receipt (no ID numbers, no documents).
function invoicePdf(c) {
  const doc = new Pdf.Pdf('Invoice ' + invoiceNo(c)), W = doc.W, L = 48, R = W - 48;
  const when = c.paid_at ? new Date(c.paid_at) : new Date();
  const date = when.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
  doc.rect(0, 0, W, 110, '#1e1b4b');
  doc.text('RahoMate', L, 34, { size: 24, bold: true, color: '#ffffff' });
  doc.text('A unit of Sarvlekh', L, 64, { size: 10, color: '#c7d2fe' });
  doc.text('INVOICE / PAYMENT RECEIPT', L, 40, { size: 12, bold: true, color: '#ffffff', align: 'right', w: R - L });
  doc.text(invoiceNo(c), L, 60, { size: 10, color: '#c7d2fe', align: 'right', w: R - L });
  let y = 140;
  const row = (k, v, bold) => { doc.text(k, L, y, { size: 10, color: '#64748b' }); doc.text(String(v || '-'), L + 160, y, { size: 10, bold, w: R - L - 160 }); y += 20; };
  doc.text('Billed to', L, y, { size: 11, bold: true }); y += 20;
  row('Name', c.name); row('E-mail', c.email); row('PG / hostel', c.pg_name);
  y += 10; doc.line(L, y, R, y); y += 18;
  doc.text('Payment', L, y, { size: 11, bold: true }); y += 20;
  row('Invoice date', date); row('Paid on', when.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })); row('Transaction ID', c.gateway_payment_id); row('Order ID', c.order_id); row('Paid through', /^UTR-/.test(String(c.gateway_payment_id || '')) ? 'UPI transfer (verified by RahoMate)' : /^pay_/.test(String(c.gateway_payment_id || '')) ? 'Razorpay (UPI / online)' : 'Cashfree (UPI / online)'); row('Status', 'PAID', true);
  y += 10;
  doc.rect(L, y, R - L, 28, '#eef2ff', 6);
  doc.text('Description', L + 12, y + 9, { size: 10, bold: true }); doc.text('Amount', L, y + 9, { size: 10, bold: true, align: 'right', w: R - L - 12 }); y += 36;
  doc.text(feeLabel(c), L + 12, y, { size: 10 }); doc.text(Pdf.money(c.amount), L, y, { size: 10, align: 'right', w: R - L - 12 }); y += 24;
  doc.line(L, y, R, y); y += 12;
  doc.text('Total paid', L + 12, y, { size: 12, bold: true }); doc.text(Pdf.money(c.amount), L, y, { size: 12, bold: true, align: 'right', w: R - L - 12 }); y += 40;
  for (const ln of doc.wrap('Your onboarding has started. The hostel allots your room and bed, and your police verification will be completed ' + PV_TIME + '.', R - L, 10)) { doc.text(ln, L, y, { size: 10, color: '#334155' }); y += 15; }
  doc.text('This is a computer-generated receipt and needs no signature.', L, 790, { size: 8, color: '#94a3b8' });
  return doc.build();
}
function confirmationMail(c) {
  const when = c.paid_at ? new Date(c.paid_at) : new Date();
  const date = when.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const body = [
    Mail.p(`<b style="color:#0f172a;font-size:17px">Hello ${Mail.esc(c.name || 'Resident')},</b>`),
    Mail.p(`Your payment has been received successfully and verified. <b>Your onboarding at ${Mail.esc(c.pg_name || 'your PG')} has started.</b>`),
    Mail.stat('Amount paid', Mail.inr(c.amount), 'Verified with the payment gateway', 'ok'),
    Mail.rows('Payment details', [['Invoice no.', invoiceNo(c)], ['Transaction ID', String(c.gateway_payment_id || c.order_id)], ['Order ID', String(c.order_id)], ['Date', date], ['Paid for', feeLabel(c)], ['PG name', c.pg_name || '']]),
    Mail.rows('What happens next', [['1. Room', 'The hostel allots your room and bed shortly'], ['2. Police verification', 'Completed ' + PV_TIME], ['3. Status', 'Documents section of the RahoMate app']]),
    Mail.p('Your invoice is attached to this e-mail.'),
    Mail.p('Regards,<br><b>Team RahoMate</b><br><span style="color:#64748b">A unit of Sarvlekh</span>'),
  ].join('');
  const html = Mail.shell({ preheader: 'Payment received - your onboarding has started', kicker: 'RahoMate · Registration', title: 'Payment received, onboarding started', hostel: c.pg_name || 'RahoMate', date: date.split(',')[0], body, footnote: 'This is an automatic message from RahoMate (a unit of Sarvlekh). Please do not reply with documents or ID numbers.' });
  const text = [`Hello ${c.name || 'Resident'},`, '', `Your payment has been received successfully and verified. Your onboarding at ${c.pg_name || 'your PG'} has started.`,
    `Amount paid: Rs. ${Number(c.amount).toFixed(2)}`, `Invoice no.: ${invoiceNo(c)}`, `Transaction ID: ${c.gateway_payment_id || c.order_id}`, `Date: ${date}`, `PG name: ${c.pg_name || ''}`, '',
    'The hostel allots your room and bed shortly. Your police verification will be completed ' + PV_TIME + '.', 'Your invoice is attached.', '', 'Regards,', 'Team RahoMate', 'A unit of Sarvlekh'].join('\n');
  return { subject: SUBJECT, html, text, attachments: [{ filename: `RahoMate-invoice-${invoiceNo(c)}.pdf`, content: invoicePdf(c).toString('base64') }] };
}
async function sendMail({ to, subject, html, text, attachments, idempotencyKey }) {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    // the plain SMTP path sends no attachment; the invoice goes with the mail provider (Resend)
    await sendViaSmtp({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port: +(process.env.SMTP_PORT || 465), user: process.env.SMTP_USER, pass: process.env.SMTP_PASS, from: `"RahoMate" <${process.env.SMTP_USER}>`, to, subject, html, text });
    return { id: null };
  }
  if (!process.env.RESEND_API_KEY) throw new Error('E-mail is not configured (RESEND_API_KEY)');
  const from = process.env.EMAIL_FROM || 'Sarvlekh <notifications@sarvlekh.in>';
  const m = from.match(/<([^>]+)>/);
  // a mail provider that hangs must not hold the payment webhook: give up after 10 s (the nightly job retries)
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: ctl.signal, headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({ from: m ? `"RahoMate" <${m[1]}>` : from, to: [to], subject, html, text, ...(attachments && attachments.length ? { attachments } : {}) }),
  });
  clearTimeout(timer);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Mail provider refused: ' + (j.message || r.status));
  return { id: j.id || null };
}
async function sendConfirmation(orderId) {
  const c = await rpc('onboarding_email_claim', { p_order: orderId });
  if (!c) return { skipped: true };
  if (!isValidEmail(c.email || '')) {
    await rpc('onboarding_email_done', { p_order: orderId, p_ok: false, p_error: 'No valid e-mail address on the registration', p_message_id: null });
    return { sent: false };
  }
  try {
    const out = await sendMail({ to: String(c.email).trim(), ...confirmationMail(c) });
    await rpc('onboarding_email_done', { p_order: orderId, p_ok: true, p_error: null, p_message_id: out.id });
    return { sent: true };
  } catch (e) {
    await rpc('onboarding_email_done', { p_order: orderId, p_ok: false, p_error: e.message, p_message_id: null });
    return { sent: false, error: e.message };
  }
}

/* ------------------------------------------------------------------ reconciliation (daily cron + button)
 * Orders that never got a webhook are asked about; orders older than 3 days are closed; e-mails
 * that failed are retried (5 attempts). */
async function reconcile({ limit = 25 } = {}) {
  const out = { checked: 0, paid: 0, closed: 0, mails: 0, errors: 0 };
  const old = new Date(Date.now() - 3 * 60e3).toISOString(), stale = new Date(Date.now() - 3 * 864e5).toISOString();
  const open = await rest('resident_onboarding_payments', `?status=in.(created,pending)&gateway=neq.upi_manual&created_at=lt.${enc(old)}&order=created_at.asc&limit=${limit}&select=id,created_at`);
  // a failed / dropped attempt from the last day may have been followed by a successful one on the same order
  const retried = await rest('resident_onboarding_payments', `?status=in.(failed,cancelled)&gateway=neq.upi_manual&created_at=gt.${enc(new Date(Date.now() - 864e5).toISOString())}&order=created_at.asc&limit=${limit}&select=id,created_at`).catch(() => []);
  for (const p of retried) { try { const r = await confirmOrder(p.id, 'reconcile'); if (r.status === 'paid') out.paid++; } catch (e) { out.errors++; } }
  for (const p of open) {
    out.checked++;
    try {
      const r = await confirmOrder(p.id, 'reconcile');
      if (r.status === 'paid') out.paid++;
      else if (r.status === 'pending' && p.created_at < stale) {
        await rpc('onboarding_mark_order', { p_order: p.id, p_status: 'expired', p_source: 'reconcile', p_note: 'No payment within 3 days' });
        out.closed++;
      }
    } catch (e) { out.errors++; }
  }
  // safety net: a paid registration whose application was not released (a network failure at that moment)
  const paidHeld = await rest('resident_onboarding', `?payment_status=eq.paid&res_id=is.null&signup_id=not.is.null&admission_status=eq.pending&order=updated_at.desc&limit=${limit}&select=id`).catch(() => []);
  out.released = 0;
  for (const o of paidHeld) { const r = await releaseApplication(o.id).catch(() => ({})); if (r.released) out.released++; }
  const mails = await rest('resident_onboarding_payments', `?status=eq.paid&email_status=in.(pending,failed)&email_attempts=lt.5&order=paid_at.asc&limit=${limit}&select=id`);
  for (const m of mails) { const r = await sendConfirmation(m.id).catch(() => ({})); if (r.sent) out.mails++; }
  return out;
}

module.exports = { sendMail, payMode, submitUtr, approveManual, rejectManual, GATEWAYS, gateway, isOnbOrder, settingsFor, getOnboarding, getOrder, issueToken, checkToken, payLink, openOrder, confirmOrder, onWebhook, confirmationMail, invoicePdf, invoiceNo, sendConfirmation, reconcile, releaseApplication, rejectApplication, handOver, pvDoneBell, SUBJECT, PV_TIME, rpc };
