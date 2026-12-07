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
const Mail = require('./_email.js');

const rpc = (fn, body) => rest('rpc/' + fn, '', { method: 'POST', body });
const enc = encodeURIComponent;
const ORDER_ID = /^onb_[A-Za-z0-9_]{6,40}$/;
const isOnbOrder = id => ORDER_ID.test(String(id || ''));
const SUBJECT = 'Resident Registration & Payment Confirmation — HostelOS';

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
async function openOrder({ onboardingId, type = 'onboarding', baseUrl, token }) {
  const o = await getOnboarding(onboardingId);
  const s = await settingsFor(o.hostel_id);
  const g = gateway(s && s.gateway);
  const orderId = `onb_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  const r = await rpc('onboarding_open_order', { p_onb: o.id, p_type: type, p_order_id: orderId, p_gateway: g.name });
  if (r.already_paid) return { already_paid: true };
  if (r.not_required) return { not_required: true };
  const env = Cashfree.getEnvConfig().environment;
  if (r.reuse) {
    return {
      order_id: r.order_id, payment_session_id: r.payment_session_id, amount: Number(r.amount), currency: 'INR', reused: true, environment: env,
      checkout_url: `https://payments${env === 'production' ? '' : '-test'}.cashfree.com/order/#${r.payment_session_id}`,
    };
  }
  const [h] = await rest('hostels', `?id=eq.${o.hostel_id}&select=name`);
  const phone = String(o.resident_phone || '').replace(/\D/g, '').slice(-10);
  const back = token ? payLink(baseUrl, o.id, token) + `&order_id=${enc(r.order_id)}` : `${baseUrl}/pay.html?onb=${enc(o.id)}&order_id=${enc(r.order_id)}`;
  let made;
  try {
    made = await g.createOrder({
      orderId: r.order_id, amount: Number(r.amount),
      customer: { customer_id: `onb_${o.id.replace(/-/g, '').slice(0, 20)}`, customer_name: o.resident_name || 'Resident', customer_phone: phone.length === 10 ? phone : '9999999999', customer_email: isValidEmail(o.resident_email || '') ? o.resident_email : `${phone || 'resident'}@resident.hostelos.in` },
      returnUrl: back, notifyUrl: `${baseUrl}/api/public?sub=webhook&provider=cashfree`,
      note: `${type === 'renewal' ? 'Annual renewal' : 'Onboarding fee'} - ${(h && h.name) || 'Hostel'}`.slice(0, 200),
      tags: { kind: 'onboarding', onboarding_id: o.id, hostel_id: o.hostel_id, type },
    });
  } catch (e) {
    await rpc('onboarding_mark_order', { p_order: r.order_id, p_status: 'failed', p_source: 'api', p_note: 'Gateway refused the order' }).catch(() => {});
    throw new HttpError(502, 'The payment gateway could not start the payment. Please try again.');
  }
  await rpc('onboarding_set_session', { p_order: r.order_id, p_gateway_order: made.gatewayOrderId, p_session: made.sessionId });
  return { order_id: r.order_id, payment_session_id: made.sessionId, checkout_url: made.checkoutUrl, amount: Number(r.amount), currency: 'INR', environment: made.environment };
}

// Asks the gateway what happened to one order and records it. Safe to call any number of times.
const inflight = new Map();
async function confirmOrder(orderId, source = 'verify') {
  if (inflight.has(orderId)) return inflight.get(orderId);
  const job = (async () => {
    const p = await getOrder(orderId);
    if (!p) throw new HttpError(404, 'Payment not found');
    if (['paid', 'duplicate', 'failed', 'cancelled', 'expired'].includes(p.status) && source !== 'webhook') return { status: p.status, order_id: p.id, cached: true };
    const st = await gateway(p.gateway).fetchStatus(p.id);
    if (st.state === 'paid') return record(p, st, source);
    if (['failed', 'cancelled', 'expired'].includes(st.state)) {
      await rpc('onboarding_mark_order', { p_order: p.id, p_status: st.state, p_source: source, p_note: null });
      return { status: st.state, order_id: p.id };
    }
    return { status: 'pending', order_id: p.id };
  })();
  inflight.set(orderId, job);
  try { return await job; } finally { inflight.delete(orderId); }
}
async function record(p, st, source) {
  if (!st.paymentId) throw new HttpError(502, 'The gateway did not return a payment id');
  const r = await rpc('onboarding_confirm_payment', {
    p_order: p.id, p_gateway_payment: st.paymentId, p_amount: st.amount, p_bank_ref: st.bankRef || null, p_source: source, p_snapshot: st.snapshot || null,
  });
  if (r.result === 'paid' && r.first_time) await sendConfirmation(p.id).catch(e => console.warn('[onboarding] mail later:', e.message));
  const status = r.result === 'paid' || r.result === 'replay' ? 'paid' : r.result;
  return { status, order_id: p.id, result: r.result };
}

/* Webhook for an "onb_" order. The signature was already checked. The webhook's own figures are
 * not trusted on their own: the order is re-read from the gateway API. If that API cannot be
 * reached the signed webhook is used, because a signed webhook IS the gateway speaking. */
async function onWebhook(body) {
  const g = gateway('cashfree'), w = g.parseWebhook(body);
  const p = await getOrder(w.orderId);
  if (!p) return { ok: false, message: 'Unknown onboarding order' };
  if (w.state !== 'paid') {
    await rpc('onboarding_mark_order', { p_order: p.id, p_status: w.state === 'cancelled' ? 'cancelled' : 'failed', p_source: 'webhook', p_note: null });
    return { ok: true, status: w.state };
  }
  let st;
  try { st = await g.fetchStatus(p.id); } catch (e) { st = { state: 'paid', paymentId: w.paymentId, amount: w.amount, bankRef: w.bankRef, snapshot: { source: 'webhook' } }; }
  if (st.state !== 'paid') return { ok: true, status: 'pending', note: 'Gateway API does not confirm the payment yet' };
  return { ok: true, ...(await record(p, st, 'webhook')) };
}

/* ------------------------------------------------------------------ confirmation e-mail
 * Only to the resident, only after a verified payment, once. No ID numbers, no documents. */
function confirmationMail(c) {
  const when = c.paid_at ? new Date(c.paid_at) : new Date();
  const date = when.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const body = [
    Mail.p(`<b style="color:#0f172a;font-size:17px">Hello ${Mail.esc(c.name || 'Resident')},</b>`),
    Mail.p(`Your registration at <b>${Mail.esc(c.pg_name || 'your PG')}</b> and your ${c.payment_type === 'renewal' ? 'annual renewal fee' : 'onboarding fee'} payment have been received and verified.`),
    Mail.stat('Amount paid', Mail.inr(c.amount), 'Verified with the payment gateway', 'ok'),
    Mail.rows('Payment details', [['Transaction ID', String(c.gateway_payment_id || c.order_id)], ['Order ID', String(c.order_id)], ['Date', date], ['PG name', c.pg_name || '']]),
    Mail.p('Your police verification will be completed within <b>3–5 working days</b>. You can follow its status in the Documents section of the HostelOS resident app.'),
    Mail.p('Regards,<br><b>HostelOS Team / Sarvlekh</b>'),
  ].join('');
  const html = Mail.shell({ preheader: 'Your registration and payment are confirmed', kicker: 'Registration', title: 'Registration & payment confirmed', hostel: c.pg_name || 'HostelOS', date: date.split(',')[0], body, footnote: 'This is an automatic message. Please do not reply with documents or ID numbers.' });
  const text = [`Hello ${c.name || 'Resident'},`, '', `Your registration at ${c.pg_name || 'your PG'} and your payment have been verified.`,
    `Amount paid: Rs. ${Number(c.amount).toFixed(2)}`, `Transaction ID: ${c.gateway_payment_id || c.order_id}`, `Date: ${date}`, `PG name: ${c.pg_name || ''}`, '',
    'Your police verification will be completed within 3-5 working days.', '', 'Regards,', 'HostelOS Team / Sarvlekh'].join('\n');
  return { subject: SUBJECT, html, text };
}
async function sendMail({ to, subject, html, text }) {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    await sendViaSmtp({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port: +(process.env.SMTP_PORT || 465), user: process.env.SMTP_USER, pass: process.env.SMTP_PASS, from: `"HostelOS" <${process.env.SMTP_USER}>`, to, subject, html, text });
    return { id: null };
  }
  if (!process.env.RESEND_API_KEY) throw new Error('E-mail is not configured (RESEND_API_KEY)');
  const from = process.env.EMAIL_FROM || 'Sarvlekh <notifications@sarvlekh.in>';
  const m = from.match(/<([^>]+)>/);
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: m ? `"HostelOS" <${m[1]}>` : from, to: [to], subject, html, text }),
  });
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
  const open = await rest('resident_onboarding_payments', `?status=in.(created,pending)&created_at=lt.${enc(old)}&order=created_at.asc&limit=${limit}&select=id,created_at`);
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
  const mails = await rest('resident_onboarding_payments', `?status=eq.paid&email_status=in.(pending,failed)&email_attempts=lt.5&order=paid_at.asc&limit=${limit}&select=id`);
  for (const m of mails) { const r = await sendConfirmation(m.id).catch(() => ({})); if (r.sent) out.mails++; }
  return out;
}

module.exports = { GATEWAYS, gateway, isOnbOrder, settingsFor, getOnboarding, getOrder, issueToken, checkToken, payLink, openOrder, confirmOrder, onWebhook, confirmationMail, sendConfirmation, reconcile, SUBJECT, rpc };
