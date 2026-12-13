// Cashfree Production UPI Pay Portal (pay.html)
// Pure vanilla JavaScript, adheres to CSP (no inline script).
(function () {
  'use strict';

  var q = new URLSearchParams(location.search);
  if (q.get('onb')) return;   // onboarding fee: js/onboard-pay.js runs this page
  var orderIdParam = q.get('order_id') || '';
  var invIdParam = q.get('inv_id') || '';
  var hostelIdParam = q.get('hostel_id') || '';
  var resIdParam = q.get('res_id') || '';
  var rawPa = q.get('pa') || '', rawPn = q.get('pn') || '', rawAm = parseFloat(q.get('am') || '0'), rawTn = q.get('tn') || '', rawH = q.get('h') || rawPn;

  var T = {
    pay: 'Pay',
    payWithCf: 'Pay Securely via Cashfree UPI',
    openApp: 'Select UPI Application',
    scanQr: 'Or scan this QR with any UPI app',
    verified: 'Payment Verified Successfully!',
    verifying: 'Verifying payment with Cashfree...',
    wait: 'Please wait, do not close or refresh this page',
    failed: 'Payment was not completed or was cancelled',
    retry: 'Try Again',
    downloadReceipt: 'Download / Print Receipt',
    txnRef: 'Transaction ID (Cashfree)',
    utrRef: 'Bank Reference (UTR)',
    amtPaid: 'Amount Paid',
    date: 'Date',
    copyUpi: 'Copy UPI ID',
    copied: 'Copied',
    manualHint: 'If UPI app does not open, pay to UPI ID below and enter UTR.',
    loading: 'Loading payment details...',
    alreadyPaid: 'This invoice has already been paid in full!',
    badLink: 'This payment link is not valid or has expired. Please ask the hostel for a new link.',
    amountToPay: 'Amount to pay', payUpi: 'Pay with UPI app', opensApps: 'Opens GPay, PhonePe, Paytm and more',
    onComputer: 'Open this page on your phone to pay, or scan the QR with your phone\'s UPI app.', noApp: 'No UPI app opened? Scan the QR or copy the UPI ID.',
    copyAmount: 'Copy amount', typeAmount: 'Enter this amount in your UPI app.', utrTitle: 'Your UTR', utrSub: 'Enter the UTR from your UPI app. The owner checks it and sends your receipt.',
    utrPh: 'UTR / transaction ID', submitUtr: 'Send', backPay: 'Back to payment', alreadyPaidLink: 'Already paid? Enter UTR', badUtr: 'Please enter the UTR from your UPI app', badLink: 'This link is not linked to a resident. Ask the owner for a new link.', sending: 'Sending...', sent: 'Sent to the owner', already: 'Already sent', failedSend: 'Could not send. Please try again.', network: 'Network problem. Please try again.', secure: 'Secure payment', noUpi: 'The owner has not added a UPI ID yet.', forWho: 'for'
  };
  var isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') || ((navigator.maxTouchPoints || 0) > 1 && /Macintosh/i.test(navigator.userAgent || ''));
  var placeholder = function (v) { return !v || v === 'Resident' || v === 'Hostel / PG Property'; };

  var esc = function (s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var inr = function (n) {
    return '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  var box = document.getElementById('box');
  if (!box) return;

  var state = {
    info: null,
    orderId: orderIdParam,
    sessionId: null,
    amount: rawAm,
    step: 'pay', utr: '',
    status: 'INITIAL', // 'INITIAL', 'LOADING', 'CHECKOUT', 'POLLING', 'SUCCESS', 'FAILED'
    pollTimer: null,
    pollCount: 0,
    paymentResult: null
  };

  // the RahoMate QR look (Sarvlekh mark in the centre); the plain QR is used until it has loaded
  (function () { if (typeof brandQr === 'function') return; var me = document.currentScript && document.currentScript.src, s = document.createElement('script'); s.src = '/js/qr-brand.js' + ((/\?v=[^&]+/.exec(me || '') || [''])[0]); s.onload = function () { try { if (document.querySelector('#box svg')) render(); } catch (e) { /* not drawn yet */ } }; document.head.appendChild(s); })();
  function renderQrSvg(text) {
    if (typeof qrcode === 'undefined') return '';
    if (typeof brandQr === 'function') { try { return brandQr(text); } catch (_) { /* fall back to the plain one */ } }
    try {
      var c = qrcode(0, 'M');
      c.addData(text);
      c.make();
      return c.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
    } catch (_) {
      return '';
    }
  }

  // Fetch authoritative info if inv_id or order_id given
  async function fetchPayInfo() {
    if (!orderIdParam && !invIdParam && !hostelIdParam) {
      // Fallback to URL query params
      state.info = {
        hostel: { name: rawH || 'Hostel / PG' },
        resident: { name: rawPn || 'Resident' },
        invoice: { title: rawTn || 'Rent Payment', balance: rawAm, total: rawAm },
        settlement: { payee_name: rawPn, upi_id: rawPa }
      };
      state.amount = rawAm;
      render();
      return;
    }

    box.innerHTML = '<div class="card" style="text-align:center;padding:32px 16px"><div class="spin"></div><p style="margin-top:12px" class="muted">' + esc(T.loading) + '</p></div>';

    try {
      var url = '/api/public?sub=pay_info&' + new URLSearchParams({
        order_id: orderIdParam,
        inv_id: invIdParam,
        hostel_id: hostelIdParam,
        res_id: resIdParam
      }).toString();

      var r = await fetch(url);
      var j = await r.json();
      if (j && j.ok) {
        state.info = j;
        state.amount = j.order ? j.order.amount : (j.invoice?.balance || rawAm);
        if (j.parts && j.parts.length && !orderIdParam) {
          // the link's own account says which part it was made for; either can be paid first
          usePart(j.parts.filter(function (p) { return p.upi === rawPa; })[0] || j.parts[0]);
        }
        if (j.order && j.order.status === 'SUCCESS') {
          state.status = 'SUCCESS';
          state.paymentResult = j.transaction || {
            payment_id: j.order.payment_id || j.order.id,
            amount: j.order.amount,
            utr: j.order.utr,
            receipt_no: j.transaction?.receipt_no
          };
          render();
          return;
        } else if (orderIdParam) {
          // Returning from Cashfree checkout or tracking an existing order: verify authoritatively
          state.status = 'LOADING';
          render();
          verifyPaymentNow();
          return;
        }
      }
      state.failed = !(j && j.ok) && !!(hostelIdParam && resIdParam) && !orderIdParam;
    } catch (err) {
      console.warn('Could not load pay info:', err);
      state.failed = !!(hostelIdParam && resIdParam) && !orderIdParam;
    }
    render();
  }

  // Rent and electricity are two payments, each to its own UPI ID and with its own UTR.
  function usePart(p) {
    state.kind = p.kind; rawPa = p.upi; rawAm = p.amount; state.amount = p.amount;
    state.step = 'pay'; state.utr = '';
    state.info.invoice = { title: p.label, total: 0, balance: p.amount };
  }
  function partNow() { return ((state.info && state.info.parts) || []).filter(function (p) { return p.kind === state.kind; })[0] || null; }
  function partsHtml() {
    var parts = ((state.info && state.info.parts) || []).filter(function (p) { return !p.sent; });
    if (parts.length < 2) return '';
    return '<div class="pq-parts">' + parts.map(function (p) {
      return '<button type="button" class="pq-part' + (p.kind === state.kind ? ' on' : '') + '" data-part="' + p.kind + '"><b>' + esc(p.label) + '</b><span>' + inr(p.amount) + '</span><small>To pay</small></button>';
    }).join('') + '</div>';
  }
  // the bills behind one part: rent with late fees and other charges, or the electricity bill
  function linesHtml(p) {
    if (!p || !p.items || !p.items.length) return '';
    var row = function (t, a) { return '<div><span>' + esc(t) + '</span><b>' + a + '</b></div>'; };
    return '<div class="pq-lines">' + p.items.map(function (x) { return row(x.title, inr(x.amount)); }).join('') +
      (p.waiting > 0 ? row('Already sent, being checked', '− ' + inr(p.waiting)) : '') + '</div>';
  }
  function checkingHtml() {
    var w = (state.info && state.info.waiting) || [];
    return w.map(function (x) { return '<p class="pq-to">' + esc(x.label) + ' ' + inr(x.amount) + ' sent · the owner is checking it</p>'; }).join('');
  }
  function bindParts() {
    var list = document.querySelectorAll('#box [data-part]');
    for (var i = 0; i < list.length; i++) list[i].onclick = function () {
      var k = this.getAttribute('data-part');
      usePart(state.info.parts.filter(function (p) { return p.kind === k; })[0]); render();
    };
  }

  // Authoritatively verifies payment with Cashfree upon customer return
  async function verifyPaymentNow() {
    try {
      var r = await fetch('/api/public?sub=verify_payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: state.orderId || orderIdParam })
      });
      var j = await r.json().catch(function () { return {}; });
      if (j && j.verified && j.status === 'SUCCESS') {
        state.status = 'SUCCESS';
        state.paymentResult = j;
        render();
        return;
      }
    } catch (_) {}
    state.status = 'CHECKOUT';
    render();
    startPollingVerification();
  }

  // Initiates Cashfree order
  async function initiateCashfreeOrder() {
    state.status = 'LOADING';
    render();

    var payload = {
      hostel_id: state.info?.hostel?.id || hostelIdParam,
      res_id: state.info?.resident?.id || resIdParam || 'resident',
      inv_id: state.info?.invoice?.id || invIdParam || undefined,
      amount: state.amount,
      return_url: location.href
    };

    try {
      var r = await fetch('/api/public?sub=create_payment_order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      var j = await r.json();
      if (j && j.ok && j.order_id) {
        state.orderId = j.order_id;
        state.sessionId = j.payment_session_id;

        // Request official UPI session intent & QR payload
        var sRes = await fetch('/api/public?sub=pay_session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payment_session_id: state.sessionId, channel: 'intent' })
        }).catch(function () { return null; });

        var sData = sRes ? await sRes.json().catch(function () { return null; }) : null;
        state.sessionData = sData?.data?.data?.payload || null;
        state.status = 'CHECKOUT';
        startPollingVerification();
      } else {
        alert(j.error || 'Failed to initialize Cashfree order');
        state.status = 'INITIAL';
      }
    } catch (err) {
      alert('Network error while connecting to payment gateway');
      state.status = 'INITIAL';
    }
    render();
  }

  // Authoritative server-side verification polling with exponential backoff & hard limits
  var BACKOFF_DELAYS = [3000, 4000, 6000, 9000, 14000, 20000, 30000]; // 7 attempts over ~86s
  var lastCheckTime = 0;

  function stopPollingVerification() {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function startPollingVerification() {
    stopPollingVerification();
    state.pollCount = 0;
    state.pollingStopped = false;
    scheduleNextPoll();
  }

  function scheduleNextPoll() {
    if (state.status !== 'CHECKOUT' && state.status !== 'LOADING') return;
    if (state.pollCount >= BACKOFF_DELAYS.length) {
      // Reached hard polling limit - stop automatic requests to prevent continuous server load
      state.pollingStopped = true;
      render();
      return;
    }
    var delay = BACKOFF_DELAYS[state.pollCount];
    state.pollTimer = setTimeout(async function () {
      if (document.visibilityState === 'hidden') {
        // Tab is hidden (e.g. resident inside UPI app). Pause poll to avoid wasting API calls.
        // Will check immediately on visibilitychange when user returns to browser.
        scheduleNextPoll();
        return;
      }
      state.pollCount++;
      await checkStatusOnce();
      scheduleNextPoll();
    }, delay);
  }

  async function checkStatusOnce(force) {
    var now = Date.now();
    if (!force && now - lastCheckTime < 2500) return false; // Enforce minimum 2.5s cooldown to prevent API hammering
    if (force && now - lastCheckTime < 2500) {
      await new Promise(function (r) { setTimeout(r, 2500 - (now - lastCheckTime)); });
    }
    lastCheckTime = Date.now();

    if (!state.orderId || (state.status !== 'CHECKOUT' && state.status !== 'LOADING')) return false;
    try {
      var r = await fetch('/api/public?sub=verify_payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: state.orderId })
      });
      var j = await r.json().catch(function () { return {}; });
      if (j && j.verified && j.status === 'SUCCESS') {
        stopPollingVerification();
        state.status = 'SUCCESS';
        state.paymentResult = j;
        render();
        return true;
      }
    } catch (_) { /* network transient */ }
    return false;
  }

  // Reactive verification: when resident completes UPI payment in GPay/PhonePe and returns to browser
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && (state.status === 'CHECKOUT' || state.status === 'LOADING')) {
      checkStatusOnce();
    }
  });

  function downloadReceipt() {
    window.print();
  }

  function render() {
    var info = state.info;
    var hostelName = (!placeholder(info?.hostel?.name) && info.hostel.name) || rawH || 'Sarvlekh PG';
    var residentName = (!placeholder(info?.resident?.name) && info.resident.name) || '';
    var invTitle = (info?.invoice?.title && info.invoice.title !== 'Rent Invoice' && info.invoice.title) || rawTn || info?.invoice?.title || 'Hostel Rent';
    var amt = state.amount || rawAm;

    // 1. Success state
    if (state.status === 'SUCCESS') {
      var res = state.paymentResult || {};
      box.innerHTML =
        '<div class="card" style="text-align:center;padding:28px 16px">' +
        '<div style="margin-bottom:12px"><svg viewBox="0 0 24 24" style="width:52px;height:52px;color:#1a8f3c;display:block;margin:0 auto" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
        '<h2 style="color:#28a745;margin-bottom:4px">' + esc(T.verified) + '</h2>' +
        '<p class="muted" style="margin-top:0">' + esc(hostelName) + '</p>' +
        '<div class="hero" style="margin:20px 0;background:#f0fff4;border:1px solid #b7eb8f;border-radius:12px;padding:16px">' +
        '<div class="muted sm">' + esc(T.amtPaid) + '</div>' +
        '<div class="big" style="color:#28a745;font-weight:700">' + inr(res.amount || amt) + '</div>' +
        '<div class="sm muted" style="margin-top:4px">' + esc(residentName) + ' · ' + esc(invTitle) + '</div>' +
        '</div>' +
        '<dl class="kv" style="text-align:left;margin:16px 0;font-size:13px">' +
        '<dt>' + esc(T.txnRef) + '</dt><dd><code>' + esc(res.payment_id || state.orderId) + '</code></dd>' +
        (res.utr ? '<dt>' + esc(T.utrRef) + '</dt><dd><b>' + esc(res.utr) + '</b></dd>' : '') +
        (res.receipt_no ? '<dt>Receipt No</dt><dd><b>' + esc(res.receipt_no) + '</b></dd>' : '') +
        '<dt>' + esc(T.date) + '</dt><dd>' + new Date().toLocaleDateString('en-IN') + '</dd>' +
        '</dl>' +
        '<div class="row" style="margin-top:20px;gap:8px">' +
        '<button class="btn primary block" id="btn-rcpt">' + esc(T.downloadReceipt) + '</button>' +
        '</div>' +
        '</div>';
      var btnRcpt = document.getElementById('btn-rcpt');
      if (btnRcpt) btnRcpt.onclick = downloadReceipt;
      return;
    }

    // 2. Loading state
    if (state.status === 'LOADING') {
      box.innerHTML =
        '<div class="card" style="text-align:center;padding:36px 16px">' +
        '<div class="spin"></div>' +
        '<h3 style="margin-top:16px">' + esc(T.payWithCf) + '</h3>' +
        '<p class="muted sm">' + esc(T.wait) + '</p>' +
        '</div>';
      return;
    }

    // 3. Checkout state (Intent / QR Code active)
    if (state.status === 'CHECKOUT') {
      var p = state.sessionData || {};
      var gpayUri = p.gpay || p.default || '';
      var phonepeUri = p.phonepe || p.default || '';
      var paytmUri = p.paytm || p.default || '';
      var bhimUri = p.bhim || p.default || '';
      var genericUri = p.default || gpayUri || `upi://pay?pa=cf@cashfree&am=${amt}&cu=INR`;
      var qrSvg = renderQrSvg(genericUri);

      box.innerHTML =
        '<div class="card">' +
        '<div style="text-align:center">' +
        '<img class="logo" src="icons/icon.svg" alt="RahoMate" width="72" height="72"><div class="unit">A Unit of Sarvlekh</div>' +
        '<h2 style="margin:8px 0 2px">' + esc(hostelName) + '</h2>' +
        '<div class="muted sm">' + esc(residentName) + ' · ' + esc(invTitle) + '</div>' +
        '<div class="big" style="margin:16px 0 4px;font-weight:700">' + inr(amt) + '</div>' +
        '<div class="badge ok" style="margin-bottom:16px">Cashfree Official UPI Gateway</div>' +
        '</div>' +

        '<div class="upi-apps" style="display:flex;flex-direction:column;gap:10px;margin-top:14px">' +
        (phonepeUri ? '<a class="btn block" style="background:#5f259f;color:#fff" href="' + esc(phonepeUri) + '">Pay with PhonePe</a>' : '') +
        (gpayUri ? '<a class="btn block" style="background:#1a73e8;color:#fff" href="' + esc(gpayUri) + '">Pay with Google Pay</a>' : '') +
        (paytmUri ? '<a class="btn block" style="background:#00b9f5;color:#fff" href="' + esc(paytmUri) + '">Pay with Paytm</a>' : '') +
        (bhimUri ? '<a class="btn block" style="background:#005a9c;color:#fff" href="' + esc(bhimUri) + '">Pay with BHIM UPI</a>' : '') +
        '<a class="btn primary block" href="' + esc(genericUri) + '">Pay with any UPI app</a>' +
        '</div>' +

        (qrSvg ?
          '<div style="text-align:center;margin-top:20px;padding-top:16px;border-top:1px solid #e5e5ea">' +
          '<p class="hint" style="margin-bottom:8px"><b>' + esc(T.scanQr) + '</b></p>' +
          '<div class="qr" style="display:inline-block;padding:8px;background:#fff;border-radius:12px;box-shadow:0 2px 8px rgba(0,0,0,0.08)">' + qrSvg + '</div>' +
          '</div>' : '') +

        (state.pollingStopped ?
          '<div style="text-align:center;margin-top:20px;padding:12px;background:#f9f9fb;border-radius:8px">' +
          '<div class="sm muted">Automatic status checks paused to preserve network & battery. If you completed payment in your UPI app:</div>' +
          '</div>' :
          '<div style="text-align:center;margin-top:20px;padding:12px;background:#f9f9fb;border-radius:8px">' +
          '<div class="sm" style="color:#007aff;display:flex;align-items:center;justify-content:center;gap:6px">' +
          '<span class="spin sm"></span> ' + esc(T.verifying) + '</div>' +
          '<p class="hint sm" style="margin:4px 0 0">' + esc(T.wait) + '</p>' +
          '</div>') +

        '<div class="row" style="justify-content:center;margin-top:14px">' +
        '<button class="btn sm' + (state.pollingStopped ? ' primary' : '') + '" id="btn-manual-refresh">Check Status Now</button>' +
        '</div>' +
        '</div>';

      var btnRefresh = document.getElementById('btn-manual-refresh');
      if (btnRefresh) {
        btnRefresh.onclick = async function () {
          btnRefresh.disabled = true;
          btnRefresh.textContent = 'Checking...';
          var ok = await checkStatusOnce(true);
          if (!ok && state.status !== 'SUCCESS') {
            btnRefresh.textContent = 'Not Confirmed Yet';
            setTimeout(function () {
              if (btnRefresh) {
                btnRefresh.disabled = false;
                btnRefresh.textContent = 'Check Status Now';
              }
            }, 3000);
          }
        };
      }
      return;
    }

    // 3b. No invoice found and nothing to pay: a wrong or expired link must never claim "paid in full".
    if (!(Number(amt) > 0) && !(info && info.invoice && Number(info.invoice.total) > 0)) {
      box.innerHTML = '<div class="card" style="text-align:center;padding:28px 16px"><h2 style="margin-bottom:8px">' + esc(T.badLink) + '</h2></div>';
      return;
    }

    // 4. Settled / Already Paid Invoice State (Prevents duplicate payment attempts)
    if (amt <= 0 ||(info?.invoice && Number(info.invoice.total) > 0 && Number(info.invoice.balance || 0) <= 0)) {
      box.innerHTML =
        '<div class="card" style="text-align:center;padding:28px 16px">' +
        '<div style="margin-bottom:12px"><svg viewBox="0 0 24 24" style="width:52px;height:52px;color:#1a8f3c;display:block;margin:0 auto" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
        '<h2 style="color:#28a745;margin-bottom:4px">' + esc(T.alreadyPaid) + '</h2>' +
        '<p class="muted" style="margin-top:0">' + esc(hostelName) + '</p>' +
        '<div class="hero" style="margin:20px 0;background:#f0fff4;border:1px solid #b7eb8f;border-radius:12px;padding:16px">' +
        '<div class="muted sm">' + esc(invTitle) + '</div>' +
        '<div class="big" style="color:#28a745;font-weight:700">' + inr(info?.invoice?.paid || info?.invoice?.total || 0) + '</div>' +
        '<div class="sm muted" style="margin-top:4px">' + esc(residentName) + ' · Zero dues pending</div>' +
        '</div>' +
        '</div>';
      return;
    }

    // 5. Initial state (Pre-checkout review & "Pay Now")
    // the link names the account (rent or electricity, floor or room); it is used only if it is one of this hostel's UPI IDs
    var allowedUpis = (info && info.settlement && info.settlement.allowed_upis) || [];
    var upiId = (rawPa && allowedUpis.indexOf(rawPa) >= 0) ? rawPa : (info?.settlement?.upi_id || rawPa || '');
    var payeeName = info?.settlement?.payee_name || rawPn || hostelName;
    var genericUri = upiId ? ('upi://pay?pa=' + encodeURIComponent(upiId) + '&pn=' + encodeURIComponent(payeeName) + '&cu=INR') : '';
    var qrSvg = genericUri ? renderQrSvg(genericUri) : '';

    var who = [residentName, info?.resident?.room ? 'Room ' + info.resident.room : ''].filter(Boolean).join(' · ');
    var upiOk = !!upiId;
    // Where the person is: paying (QR + Pay Now), or has paid and is sending the proof (the UTR).
    // After Pay Now takes them to their UPI app, coming back to this page lands them on the proof step.
    var flagKey = 'pay-went-' + (resIdParam || '') + '-' + (state.kind || '') + amt;
    var part = partNow();
    // the bill could not be read: paying from an old link without it could pay the same thing twice
    if (state.failed) {
      box.innerHTML = '<div class="pq"><p class="pq-host">' + esc(hostelName) + '</p><div class="pq-done"><b>Could not load your latest bill</b><span>Check your internet and try again.</span></div>' +
        '<button type="button" class="pq-btn" id="pp-retry">Try again</button></div>';
      document.getElementById('pp-retry').onclick = function () { location.reload(); };
      return;
    }
    if (state.info && state.info.settled && !orderIdParam) {
      box.innerHTML = '<div class="pq"><p class="pq-host">' + esc(hostelName) + '</p><div class="pq-done"><b>No payment pending</b><span>There is nothing to pay right now.</span></div>' + checkingHtml() + '</div>';
      return;
    }
    if (part && part.sent) {
      var other = state.info.parts.filter(function (p) { return !p.sent; })[0];
      box.innerHTML = '<div class="pq"><p class="pq-host">' + esc(hostelName) + '</p>' + partsHtml() +
        '<div class="pq-done"><b>' + esc(part.label) + ' payment sent</b><span>The owner is checking it.</span></div>' +
        (other ? '<button type="button" class="pq-btn" id="pp-next">Pay ' + esc(other.label) + ' · ' + inr(other.amount) + '</button>' : '<p class="pq-to">No payment pending.</p>') + '</div>';
      var nx = document.getElementById('pp-next'); if (nx) nx.onclick = function () { usePart(other); render(); window.scrollTo(0, 0); };
      bindParts();
      return;
    }
    var wentAt = 0; try { wentAt = +localStorage.getItem(flagKey) || 0; } catch (e) { /* private mode */ }
    if (state.step === 'pay' && wentAt && Date.now() - wentAt < 45 * 60 * 1000 && hostelIdParam) state.step = 'proof';
    var proofStep = state.step === 'proof' && !!hostelIdParam;

    var proofHtml = hostelIdParam ?
      '<section class="pq-utr"><b>' + esc(T.utrTitle) + '</b><span>' + esc(T.utrSub) + '</span>' +
      '<form id="form-utr"><input type="text" id="inp-utr" inputmode="text" autocomplete="off" placeholder="' + esc(T.utrPh) + '" maxlength="30" value="' + esc(state.utr) + '" required>' +
      '<button type="submit" class="pp-send pq-send" id="btn-sub-utr">' + esc(T.submitUtr) + '</button></form>' +
      '<div id="utr-msg" class="pp-msg"></div></section>' : '';

    box.innerHTML = proofStep
      ? '<div class="pq"><p class="pq-host">' + esc(hostelName) + '</p>' + partsHtml() + '<h1 class="pq-h">' + (part ? esc(part.label) + ' p' : 'P') + 'ayment proof</h1><div class="pq-amt">' + inr(amt) + '</div>' + (who ? '<p class="pq-to">' + esc(who) + '</p>' : '') + linesHtml(part) + proofHtml +
        '<button type="button" class="pq-link" id="pp-back">' + esc(T.backPay) + '</button></div>'
      : '<div class="pq">' +
        '<p class="pq-host">' + esc(hostelName) + '</p>' + partsHtml() +
        (upiOk && qrSvg ? '<div class="pq-qr"><div class="pq-frame">' + qrSvg + '</div></div>' : '<div class="pp-warn">' + esc(T.noUpi) + '</div>') +
        (part ? '<h1 class="pq-h">' + esc(part.label) + ' payment</h1>' : '<h1 class="pq-h">Payment</h1>') +
        '<div class="pq-amt">' + inr(amt) + '</div>' +
        (who ? '<p class="pq-to">' + esc(who) + '</p>' : '') +
        linesHtml(part) + checkingHtml() +
        (upiOk ? '<p class="pq-to">' + esc(T.typeAmount) + '</p>' : '') +
        (upiOk ? (isMobile ? '<a class="pq-btn" id="pp-open" href="' + esc(genericUri) + '">Pay Now</a>' : '<button type="button" class="pq-btn" id="pp-open">Pay Now</button>') + '<p class="pp-fb" id="pp-fb" hidden></p>' : '') +
        (upiOk ? '<button type="button" class="pq-copy" id="btn-cp-upi">' + esc(upiId) + ' <b>' + esc(T.copyUpi) + '</b></button>' : '') +
        (hostelIdParam ? '<button type="button" class="pq-link" id="pp-paid">' + esc(T.alreadyPaidLink) + '</button>' : '') +
        '</div>';

    bindParts();
    var toStep = function (st) { state.step = st; render(); window.scrollTo(0, 0); };
    var openBtn = document.getElementById('pp-open');
    if (openBtn) openBtn.onclick = function () {
      var fb = document.getElementById('pp-fb'); if (!fb) return;
      if (!isMobile) { fb.textContent = T.onComputer; fb.hidden = false; return; }
      // remember that this person went to pay: when they come back, the page asks for the UTR
      try { localStorage.setItem(flagKey, String(Date.now())); } catch (e) { /* private mode */ }
      // if no UPI app took the link, the page is still in front a moment later: say what to do instead
      setTimeout(function () { if (document.visibilityState === 'visible') { fb.textContent = T.noApp; fb.hidden = false; } }, 1800);
    };
    var btnPaid = document.getElementById('pp-paid'); if (btnPaid) btnPaid.onclick = function () { toStep('proof'); };
    var btnBack = document.getElementById('pp-back'); if (btnBack) btnBack.onclick = function () { try { localStorage.removeItem(flagKey); } catch (e) { /* private mode */ } toStep('pay'); };
    var btnCp = document.getElementById('btn-cp-upi');
    if (btnCp) {
      btnCp.onclick = function () {
        var b = this;
        (navigator.clipboard ? navigator.clipboard.writeText(upiId) : Promise.reject())
          .then(function () { b.textContent = T.copied; })
          .catch(function () { prompt('UPI ID', upiId); });
      };
    }

    var inpUtr = document.getElementById('inp-utr'); if (inpUtr) inpUtr.oninput = function () { state.utr = inpUtr.value; };
    var formUtr = document.getElementById('form-utr');
    if (formUtr) {
      var sending = false;
      formUtr.onsubmit = async function (e) {
        e.preventDefault();
        if (sending) return;
        var inp = document.getElementById('inp-utr'), msg = document.getElementById('utr-msg'), btn = document.getElementById('btn-sub-utr');
        if (!inp || !btn) return;
        var utrVal = inp.value.trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        if (utrVal.length < 6) { msg.innerHTML = '<span style="color:#d93025">' + esc(T.badUtr) + '</span>'; return; }
        var resId = state.info?.resident?.id || resIdParam, hostelId = state.info?.hostel?.id || hostelIdParam;
        if (!resId || !hostelId) { msg.innerHTML = '<span style="color:#d93025">' + esc(T.badLink) + '</span>'; return; }
        sending = true; btn.disabled = true; btn.textContent = T.sending;
        try {
          var r = await fetch('/api/public?sub=submit_claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hostel_id: hostelId, res_id: resId, amount: amt, utr: utrVal, kind: state.kind || undefined })
          });
          var j = await r.json().catch(function () { return {}; });
          if (j && j.ok) {
            try { localStorage.removeItem(flagKey); } catch (e2) { /* private mode */ }
            var done = j.duplicate ? (j.message || T.already) : T.sent;
            formUtr.parentElement.innerHTML = '<div class="pq-done"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><b>' + esc(done) + '</b><span>UTR ' + esc(utrVal) + ' · ' + inr(amt) + '</span></div>';
            var back2 = document.getElementById('pp-back'); if (back2) back2.remove();
            var now = partNow();
            if (now) { now.sent = true; state.step = 'pay'; setTimeout(render, 900); }
          } else {
            msg.innerHTML = '<span style="color:#d93025">' + esc((j && j.error) || T.failedSend) + '</span>';
            sending = false; btn.disabled = false; btn.textContent = T.submitUtr;
          }
        } catch (err) {
          msg.innerHTML = '<span style="color:#d93025">' + esc(T.network) + '</span>';
          sending = false; btn.disabled = false; btn.textContent = T.submitUtr;
        }
      };
    }
  }

  // back from the UPI app: show the UTR step instead of the QR and Pay Now
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || state.step !== 'pay' || !hostelIdParam) return;
    var at = 0; try { at = +localStorage.getItem('pay-went-' + (resIdParam || '') + '-' + (state.amount || rawAm)) || 0; } catch (e) { /* private mode */ }
    if (at && Date.now() - at > 2500 && Date.now() - at < 45 * 60 * 1000 && state.status === 'INITIAL') { state.step = 'proof'; render(); window.scrollTo(0, 0); }
  });

  fetchPayInfo();
})();
