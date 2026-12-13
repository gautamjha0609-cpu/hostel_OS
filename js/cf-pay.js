'use strict';
/* Cashfree opens its checkout only through its own script. That script runs on this one bare page (nothing of the
 * app is loaded here), so the app's own security rules stay as strict as before. See _headers. */
(function () {
  const q = new URLSearchParams(location.hash.slice(1));
  const session = q.get('s') || '', mode = q.get('m') === 'production' ? 'production' : 'sandbox';
  const say = text => { document.getElementById('msg').textContent = text; };
  if (!/^[A-Za-z0-9_\-=.]{10,600}$/.test(session)) return say('This payment link is not complete. Go back and try again.');
  const sdk = document.createElement('script');
  sdk.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
  sdk.onload = () => {
    try { window.Cashfree({ mode }).checkout({ paymentSessionId: session, redirectTarget: '_self' }); }
    catch (e) { say('The payment page could not be opened. Go back and try again.'); }
  };
  sdk.onerror = () => say('No connection to the payment gateway. Check your internet and try again.');
  document.head.appendChild(sdk);
})();
