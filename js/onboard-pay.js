// Onboarding fee on pay.html: pay.html?onb=<registration id>&t=<link token>[&order_id=onb_...]
// Opened by a QR applicant right after registering, or from the link the owner / resident app
// shares. The amount comes from the server (Super Admin's setting). The page NEVER decides that a
// payment succeeded: it only asks the server, which asks the payment gateway.
// Pure vanilla JavaScript (CSP: no inline script). pay.js stays idle when ?onb= is present.
(function () {
  'use strict';
  var q = new URLSearchParams(location.search);
  var ONB = q.get('onb') || '', TOKEN = q.get('t') || '';
  if (!ONB) return;
  var box = document.getElementById('box');
  if (!box) return;
  var orderId = q.get('order_id') || '';
  var TYPE = q.get('type') === 'renewal' ? 'renewal' : 'onboarding';
  var GO = q.get('go') === '1';
  // Razorpay: the resident pays on Razorpay's page and returns here with ?gw=razorpay&razorpay_payment_link_status=... (the page only
  // uses it to start confirming at once; whether the money arrived is decided by the server, never by these parameters)
  var GW = q.get('gw') === 'razorpay' ? 'razorpay' : '';
  var RZ_BACK = GW === 'razorpay' && q.get('razorpay_payment_link_status') === 'paid';
  // the install card waits for the last screen (and holds back the browser's own banner until then)
  (function () { var me = document.currentScript && document.currentScript.src, s = document.createElement('script'); s.src = '/js/install-card.js' + ((/\?v=[^&]+/.exec(me || '') || [''])[0]); document.head.appendChild(s); })();
  function installCard() { var go = function () { if (window.RmInstall) window.RmInstall.mount(box.querySelector('.card')); }; if (window.RmInstall) go(); else setTimeout(go, 1200); }   // came straight from the registration form: open the payment without another click
  var DONE_MSG = 'Your payment has been received successfully. Your onboarding has started and your police verification will be completed within 3 weeks. Your room will be allocated shortly.';
  var st = { info: null, status: 'LOADING', upi: null, amount: 0, polls: 0, timer: null, msg: '' };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var inr = function (n) { return '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); };
  document.title = 'Police verification fee';

  function api(action, extra) {
    return fetch('/api/public?sub=onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action: action, id: ONB, t: TOKEN }, extra || {})) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.'); return j; }); });
  }
  // the RahoMate QR look (Sarvlekh mark in the centre); the plain QR is used until it has loaded
  (function () { if (typeof brandQr === 'function') return; var me = document.currentScript && document.currentScript.src, s = document.createElement('script'); s.src = '/js/qr-brand.js' + ((/\?v=[^&]+/.exec(me || '') || [''])[0]); s.onload = function () { try { if (document.querySelector('#box svg')) render(); } catch (e) { /* not drawn yet */ } }; document.head.appendChild(s); })();
  function qr(text) {
    if (typeof qrcode === 'undefined' || !text) return '';
    if (typeof brandQr === 'function') { try { return brandQr(text); } catch (e) { /* fall back to the plain one */ } }
    try { var c = qrcode(0, 'M'); c.addData(text); c.make(); return c.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); } catch (e) { return ''; }
  }
  function card(inner) { box.innerHTML = '<img class="logo" src="icons/icon.svg" alt="RahoMate" width="72" height="72"><div class="unit">A Unit of Sarvlekh</div><div class="card" style="text-align:center">' + inner + '</div>'; bind(); }
  function bind() {
    var b = document.getElementById('onb-pay'); if (b) b.onclick = startPay;
    var c = document.getElementById('onb-check'); if (c) c.onclick = function () { st.polls = 0; check(true); };
    var u = document.getElementById('onb-utr-go'); if (u) u.onclick = sendUtr;
    var cp = document.getElementById('onb-upi-copy'); if (cp) cp.onclick = function () { try { navigator.clipboard.writeText((st.upi || {}).id || ''); cp.textContent = 'Copied'; } catch (e) { /* old browser */ } };
  }
  // Manual UPI (temporary, while the gateway is off): the UTR goes to the Super Admin, who approves it
  function sendUtr() {
    var inp = document.getElementById('onb-utr'), msg = document.getElementById('onb-utr-msg'), go = document.getElementById('onb-utr-go');
    var v = String(inp && inp.value || '').replace(/\s/g, '').toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(v)) { msg.textContent = 'Enter the UTR / transaction ID from your UPI app (usually 12 digits).'; return; }
    go.disabled = true; inp.disabled = true; go.textContent = 'Sending…'; msg.textContent = '';
    api('utr', { order_id: orderId, utr: v }).then(function (r) {
      if (r.result === 'already_paid') { st.status = 'PAID'; return load(); }
      st.utr = r.utr || v; st.status = 'UTR_SENT'; render();
    }).catch(function (e) { go.disabled = false; inp.disabled = false; go.textContent = 'Submit UTR'; msg.textContent = e.message; });
  }

  function render() {
    var i = st.info || {};
    if (st.status === 'LOADING') return card('<div class="spin"></div><p class="muted">Loading…</p>');
    if (st.status === 'ERROR') return card('<h2>Payment link</h2><p>' + esc(st.msg) + '</p>');
    if (st.status === 'REDIRECT') return card('<div class="spin"></div><p class="muted">Opening the secure payment page…</p>');
    if (st.status === 'CONFIRMING') return card('<div class="spin"></div><h3 style="margin:10px 0 4px">Payment received</h3><p class="muted">Confirming with the bank. Please do not close this page.</p>' + (st.polls > 15 ? '<p class="hint" style="margin-top:10px">This is taking longer than usual. Your payment is safe: you will get a confirmation e-mail as soon as the bank confirms it.</p>' : ''));
    var head = '<h2 style="margin:6px 0 2px">' + esc(i.pg || 'Your PG') + '</h2><div class="muted sm">' + esc(i.name ? 'Hi ' + i.name + ' · ' : '') + 'Police verification fee</div>';
    // police verification already done elsewhere: there is no fee to pay at all (not a payment)
    if (i.payment_status === 'waived_prior_pv' && TYPE === 'onboarding') { card(head + '<h3 style="margin-top:16px">No fee to pay</h3><p>Your application has been sent for approval. The RahoMate verification team will check your police verification reference ID and certificate; after approval the hostel will allocate your room.</p>'); return installCard(); }
    if (st.status === 'PAID' || (TYPE === 'onboarding' && (i.payment_status === 'paid' || i.payment_status === 'waived'))) {
      // the one and only confirmation the resident sees
      card('<div style="margin:18px 0"><svg viewBox="0 0 24 24" style="width:56px;height:56px;color:#1a8f3c;display:block;margin:0 auto" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
        '<h3 style="color:#1a8f3c;line-height:1.4">' + esc(i.payment_status === 'waived' ? 'Your registration has been received. Your room will be allocated shortly.' : DONE_MSG) + '</h3>');
      return installCard();
    }
    if (st.status === 'UTR_SENT') {
      card('<div style="margin:18px 0"><svg viewBox="0 0 24 24" style="width:56px;height:56px;color:#1a8f3c;display:block;margin:0 auto" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
        '<h3 style="color:#1a8f3c;line-height:1.4">Thank you! Your payment details have been received.</h3>' +
        (st.utr ? '<p class="hint">UTR: <b>' + esc(st.utr) + '</b></p>' : '') +
        '<p style="margin-top:10px">Your payment will be verified shortly. Once it is approved you will get a confirmation e-mail with your invoice, your onboarding will start and your room will be allocated.</p>');
      return installCard();
    }
    if (st.status === 'UPI') {
      var u = st.upi || {}, q = 'pa=' + encodeURIComponent(u.id || '') + '&pn=' + encodeURIComponent(u.name || 'RahoMate') + '&am=' + Number(st.amount || i.amount || 0).toFixed(2) + '&cu=INR&tn=' + encodeURIComponent('PV fee ' + String(orderId).slice(-6));
      var link = function (label, uri, bg) { return '<a class="btn block" style="background:' + bg + ';color:#fff;margin-top:8px" href="' + esc(uri) + '">' + esc(label) + '</a>'; };
      return card(head + '<div class="big" style="margin:14px 0 4px;font-weight:700">' + inr(st.amount || i.amount) + '</div>' +
        '<div class="hint" style="margin-bottom:6px">Pay this amount to the UPI ID below, then enter the UTR.</div>' +
        link('Pay with Google Pay', 'tez://upi/pay?' + q, '#1a73e8') + link('Pay with PhonePe', 'phonepe://pay?' + q, '#5f259f') + link('Pay with Paytm', 'paytmmp://pay?' + q, '#00baf2') + link('Pay with any UPI app', 'upi://pay?' + q, '#0f766e') +
        '<div style="margin:14px auto;max-width:400px">' + qr('upi://pay?' + q) + '</div><div class="hint">Or scan this QR with any UPI app</div>' +
        '<p style="margin:10px 0 0">UPI ID: <b>' + esc(u.id) + '</b> <button type="button" class="btn sm" id="onb-upi-copy" style="margin-left:6px">Copy</button></p>' +
        '<div style="text-align:left;margin-top:18px;padding-top:14px;border-top:1px solid rgba(0,0,0,.08)"><label for="onb-utr" style="font-weight:700;display:block;margin-bottom:6px">After paying, enter the UTR / transaction ID</label>' +
        '<input id="onb-utr" inputmode="text" autocomplete="off" maxlength="30" placeholder="e.g. 412345678901" style="width:100%;padding:12px;border-radius:10px;border:1px solid rgba(0,0,0,.18);font-size:16px">' +
        '<div class="hint" style="margin-top:6px">Find it in your UPI app under the payment details (12-digit UTR / UPI Ref No.).</div>' +
        '<div id="onb-utr-msg" style="color:#b91c1c;margin-top:6px"></div>' +
        '<button class="btn primary block" id="onb-utr-go" style="margin-top:10px">Submit UTR</button></div>');
    }
    if (st.status === 'CHECKOUT') {
      var p = st.upi || {}, any = p.default || p.gpay || p.phonepe || p.paytm || '';
      var app = function (label, uri, bg) { return uri ? '<a class="btn block" style="background:' + bg + ';color:#fff;margin-top:8px" href="' + esc(uri) + '">' + esc(label) + '</a>' : ''; };
      return card(head + '<div class="big" style="margin:14px 0 4px;font-weight:700">' + inr(st.amount) + '</div>' +
        app('Pay with PhonePe', p.phonepe, '#5f259f') + app('Pay with Google Pay', p.gpay, '#1a73e8') + app('Pay with Paytm', p.paytm, '#00baf2') + app('Pay with any UPI app', p.default || p.bhim, '#0f766e') +
        (any ? '<div style="margin:14px auto;max-width:400px">' + qr(any) + '</div><div class="hint">Or scan this QR with any UPI app</div>' : '<p class="hint">Opening the payment page…</p>') +
        (st.checkout ? '<a class="btn primary block" style="margin-top:10px" href="' + esc(st.checkout) + '">Open the payment page</a>' : (!any ? '<button class="btn primary block" id="onb-pay" style="margin-top:10px">Open the payment page</button>' : '')) +
        '<p class="hint" id="onb-msg" style="margin-top:12px">Waiting for the bank to confirm… do not close this page.</p>' +
        '<button class="btn block" id="onb-check" style="margin-top:8px">I have paid — check now</button>');
    }
    if (st.status === 'FAILED') {
      return card(head + '<p style="margin:16px 0;color:#b91c1c">' + esc(st.msg || 'The payment was not completed.') + '</p><button class="btn primary block" id="onb-pay">Try again · ' + inr(i.amount) + '</button>');
    }
    if (TYPE === 'renewal') return card(head + '<p style="margin:16px 0">Annual renewal of your HostelOS registration.</p><button class="btn primary block" id="onb-pay">Pay renewal fee</button>');
    return card(head + '<div class="big" style="margin:16px 0 4px;font-weight:700">' + inr(i.amount) + '</div><div class="hint" style="margin-bottom:14px">Police verification fee, set by HostelOS. Paid securely through our payment partner.</div>' +
      '<button class="btn primary block" id="onb-pay">Pay ' + inr(i.amount) + '</button>' +
      '<p class="hint" style="margin-top:10px">Your registration is confirmed only after the bank confirms the payment.</p>');
  }

  function startPay() {
    st.status = 'LOADING'; render();
    api('pay', { type: TYPE }).then(function (o) {
      if (o.already_paid || o.not_required) { st.status = 'PAID'; return load(); }
      orderId = o.order_id; st.amount = o.amount;
      if (o.manual) {
        try { history.replaceState(null, '', location.pathname + '?onb=' + encodeURIComponent(ONB) + '&t=' + encodeURIComponent(TOKEN) + '&order_id=' + encodeURIComponent(orderId) + (TYPE === 'renewal' ? '&type=renewal' : '')); } catch (e) { /* ignore */ }
        st.upi = o.upi; st.utr = o.utr || ''; st.status = o.utr_pending ? 'UTR_SENT' : 'UPI'; return render();
      }
      if (o.gateway === 'razorpay') GW = 'razorpay';
      try { history.replaceState(null, '', location.pathname + '?onb=' + encodeURIComponent(ONB) + '&t=' + encodeURIComponent(TOKEN) + '&order_id=' + encodeURIComponent(orderId) + (TYPE === 'renewal' ? '&type=renewal' : '') + (GW ? '&gw=razorpay' : '')); } catch (e) { /* ignore */ }
      // Razorpay: the resident pays on Razorpay's own page and comes back here (?order_id=...), where the server checks it
      if (o.gateway === 'razorpay' && /^https:\/\//.test(String(o.checkout_url || ''))) { st.status = 'REDIRECT'; render(); return location.assign(o.checkout_url); }
      return fetch('/api/public?sub=pay_session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payment_session_id: o.payment_session_id, channel: 'intent' }) })
        .then(function (r) { return r.json().catch(function () { return null; }); }).catch(function () { return null; })
        .then(function (s) {
          st.upi = (s && s.data && s.data.data && s.data.data.payload) || null;
          st.status = 'CHECKOUT'; render(); poll();
          if (!st.upi && o.checkout_url) location.assign(o.checkout_url);
        });
    }).catch(function (e) { st.status = 'FAILED'; st.msg = e.message; render(); });
  }
  // Ask the server (which asks the gateway). Back-off: 3 s, then slower, stop after ~5 minutes.
  function poll() { clearTimeout(st.timer); if (st.polls > 40 && st.status !== 'CONFIRMING') return; if (st.polls > 90) return; st.timer = setTimeout(function () { check(false); }, st.status === 'CONFIRMING' ? Math.min(4000, 1000 + st.polls * 200) : Math.min(15000, 3000 + st.polls * 500)); }
  function check(manual) {
    if (!orderId) return;
    st.polls++;
    api('verify', { order_id: orderId, defer: GW === 'razorpay' }).then(function (r) {
      // Razorpay: thank-you at once; the e-mail is asked for right after (it must not hold the page back)
      if (GW === 'razorpay' && (r.status === 'paid' || r.status === 'duplicate')) { st.status = 'PAID'; clearTimeout(st.timer); render(); api('finish', { order_id: orderId }).catch(function () { /* the server also sends it from the webhook / nightly job */ }); return load(); }
      if (r.status === 'paid') { st.status = 'PAID'; clearTimeout(st.timer); return load(); }
      if (r.manual) { clearTimeout(st.timer); st.polls = 99; return startPay(); }
      if (r.status === 'duplicate') { st.status = 'PAID'; return load(); }
      if (['failed', 'cancelled', 'expired'].indexOf(r.status) >= 0) { clearTimeout(st.timer); st.status = 'FAILED'; st.msg = 'The payment was ' + r.status + '. No money was taken for this attempt.'; return render(); }
      if (st.status === 'CONFIRMING') { render(); return poll(); }
      var m = document.getElementById('onb-msg'); if (m && manual) m.textContent = 'Not confirmed by the bank yet. If money was debited it is confirmed automatically, usually within minutes.';
      poll();
    }).catch(function () { poll(); });
  }
  function load() {
    return api('status').then(function (i) {
      st.info = i; st.amount = st.amount || i.amount;
      if (TYPE === 'onboarding' && (i.payment_status === 'paid' || i.payment_status === 'waived')) st.status = 'PAID';
      else if (st.status === 'CONFIRMING' || st.status === 'PAID') { /* already confirming / done */ }
      else if (i.utr_pending && st.status !== 'FAILED') st.status = 'UTR_SENT';
      else if (orderId && GW === 'razorpay' && st.status !== 'FAILED') st.status = 'READY';   // came back without paying: just the pay button
      else if (orderId && st.status !== 'FAILED') { st.status = 'CHECKOUT'; poll(); }
      else if (st.status === 'LOADING') st.status = 'READY';
      if (st.status === 'READY' && GO) { GO = false; return startPay(); }
      render();
    }).catch(function (e) { st.status = 'ERROR'; st.msg = e.message; render(); });
  }
  // back from the Razorpay page with the browser's Back button: show the pay button again, not the spinner
  window.addEventListener('pageshow', function (e) { if (e.persisted && st.status === 'REDIRECT') { st.status = 'READY'; render(); } });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && orderId && st.status === 'CHECKOUT') { st.polls = Math.min(st.polls, 30); check(false); } });
  // returned from Razorpay after paying: confirm immediately (no 3 second wait, no "I have paid" button)
  if (RZ_BACK && orderId) { st.status = 'CONFIRMING'; render(); check(false); }
  load();
})();
