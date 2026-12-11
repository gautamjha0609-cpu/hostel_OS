// Razorpay client (Payment Links + webhook signature). Zero dependencies: Node 18+ fetch and crypto.
// Used only for the onboarding / police-verification fee (the QR registration payment). Cashfree stays untouched.
// Docs: https://razorpay.com/docs/api/payments/payment-links/
//
// Why Payment Links: the resident is sent to a Razorpay-hosted page (UPI / cards / netbanking). Nothing from Razorpay
// is loaded into our pages, so the strict Content-Security-Policy does not change.
//
// Secrets (Cloudflare Worker -> Settings -> Variables and Secrets), never in the repository:
//   RAZORPAY_KEY_ID          rzp_test_... or rzp_live_...
//   RAZORPAY_KEY_SECRET      shown once by Razorpay when the key is generated
//   RAZORPAY_WEBHOOK_SECRET  the "Secret" typed into the Razorpay webhook form (a different value from the key secret)

const crypto = require('crypto');

function getEnvConfig() {
  // trimmed: a key pasted into a dashboard often carries a space or a line break, which Razorpay rejects
  const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  return {
    keyId, keySecret, webhookSecret,
    baseUrl: 'https://api.razorpay.com/v1',
    // the key itself says which mode it is (rzp_test_ / rzp_live_), so there is no separate setting to get wrong
    environment: /^rzp_live_/.test(keyId) ? 'production' : 'sandbox',
    isConfigured: Boolean(keyId && keySecret),
  };
}

class RazorpayError extends Error {
  constructor(status, message, code = '', details = null) {
    super(message);
    this.name = 'RazorpayError';
    this.status = status; this.code = code; this.details = details;
  }
}

async function rzpRequest(endpoint, { method = 'GET', body, config = getEnvConfig(), timeout = 8000 } = {}) {
  if (!config.isConfigured) throw new RazorpayError(503, 'Razorpay keys are not configured', 'CONFIG_MISSING');
  const url = `${config.baseUrl}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64') },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { /* not JSON */ }
    if (!res.ok) {
      const e = (data && data.error) || {};
      throw new RazorpayError(res.status >= 500 ? 502 : res.status, e.description || `Razorpay API returned ${res.status}`, e.code || 'GATEWAY_ERROR', e);
    }
    return data;
  } catch (err) {
    if (err instanceof RazorpayError) throw err;
    if (err && err.name === 'AbortError') throw new RazorpayError(504, 'Razorpay API request timed out', 'GATEWAY_TIMEOUT');
    throw new RazorpayError(502, `Failed to communicate with Razorpay: ${err && err.message}`, 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }
}

/** A hosted payment page for one fixed amount. `referenceId` is OUR order id (max 40 chars). */
async function createPaymentLink({ referenceId, amount, description = '', customer = {}, callbackUrl, notes = {}, expireInDays = 2, config = getEnvConfig() }) {
  if (!referenceId || !/^[A-Za-z0-9_\-]{3,40}$/.test(referenceId)) throw new RazorpayError(400, 'Invalid reference id', 'BAD_ORDER_ID');
  const amt = Number(amount);
  if (!(amt >= 1) || Math.round(amt * 100) / 100 !== amt) throw new RazorpayError(400, 'Amount must be at least 1 rupee with at most 2 decimals', 'INVALID_AMOUNT');
  const phone = String(customer.phone || '').replace(/\D/g, '').slice(-10);
  const cust = { name: String(customer.name || 'Resident').slice(0, 50) };
  if (/^[6-9]\d{9}$/.test(phone)) cust.contact = '+91' + phone;   // a made-up number would only make Razorpay refuse the link
  if (customer.email) cust.email = String(customer.email).slice(0, 80);
  const cleanNotes = {};
  for (const [k, v] of Object.entries({ order_id: referenceId, ...notes }).slice(0, 15)) cleanNotes[String(k).slice(0, 30)] = String(v == null ? '' : v).slice(0, 250);
  const payload = {
    amount: Math.round(amt * 100),            // paise
    currency: 'INR',
    accept_partial: false,
    reference_id: referenceId,
    description: String(description || 'Payment').slice(0, 200),
    customer: cust,
    notify: { sms: false, email: false },     // our own page / mail does the talking
    reminder_enable: false,
    notes: cleanNotes,
    expire_by: Math.floor(Date.now() / 1000) + Math.max(1, expireInDays) * 86400,
  };
  if (callbackUrl) { payload.callback_url = callbackUrl; payload.callback_method = 'get'; }
  return rzpRequest('/payment_links', { method: 'POST', body: payload, config });
}
async function getPaymentLink(id, config = getEnvConfig()) {
  if (!/^plink_[A-Za-z0-9]+$/.test(String(id || ''))) throw new RazorpayError(400, 'Invalid payment link id', 'BAD_LINK_ID');
  return rzpRequest(`/payment_links/${id}`, { config });
}
async function getPayment(id, config = getEnvConfig()) {
  if (!/^pay_[A-Za-z0-9]+$/.test(String(id || ''))) throw new RazorpayError(400, 'Invalid payment id', 'BAD_PAYMENT_ID');
  return rzpRequest(`/payments/${id}`, { config });
}

/** Razorpay signs the RAW body: hex(HMAC-SHA256(rawBody, webhookSecret)) in the x-razorpay-signature header. */
function verifyWebhookSignature({ rawBody, signature = '', secret = '' }) {
  const key = String(secret || getEnvConfig().webhookSecret || '');
  if (!key || !signature) return false;
  const payload = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
  const want = Buffer.from(crypto.createHmac('sha256', key).update(payload).digest('hex'));
  const got = Buffer.from(String(signature).trim().toLowerCase());
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

module.exports = { RazorpayError, getEnvConfig, rzpRequest, createPaymentLink, getPaymentLink, getPayment, verifyWebhookSignature };
