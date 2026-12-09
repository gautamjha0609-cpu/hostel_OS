/* "Install the app" card for the public registration and payment pages (join.html, pay.html).
 *
 * Shown ONLY on the last screen (thank-you / payment confirmed), never during the form: the browser's
 * own install banner is held back until then. Nothing is shown where installing is impossible
 * (in-app browsers such as WhatsApp or Instagram, Firefox on a computer) or when the app is already
 * installed. iPhone has no install button for web pages, so there it says the two taps to make.
 */
(function () {
  'use strict';
  if (window.RmInstall) return;
  var evt = null, ua = navigator.userAgent || '';
  var hi = (navigator.language || '').toLowerCase().indexOf('hi') === 0;
  var ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var inApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|Snapchat|MicroMessenger|WhatsApp|Twitter|LinkedInApp|GSA\/|; wv\)|Telegram/i.test(ua);
  var chromium = /Chrome|CriOS|Chromium|Edg|OPR|SamsungBrowser/.test(ua) && !/Firefox|FxiOS/.test(ua);
  var standalone = function () { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; };

  // the page becomes installable (the app's manifest + service worker), but the browser's own banner waits
  if (!document.querySelector('link[rel="manifest"]')) { var l = document.createElement('link'); l.rel = 'manifest'; l.href = '/manifest.webmanifest'; document.head.appendChild(l); }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(function () {});
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); evt = e; });
  window.addEventListener('appinstalled', function () { evt = null; var c = document.getElementById('rm-install'); if (c) c.remove(); });

  var T = hi ? { title: 'RahoMate ऐप', sub: 'किराया, रसीदें और अपडेट, एक टैप में', btn: 'ऐप इंस्टॉल करें', ios: 'नीचे Share दबाएँ, फिर "Add to Home Screen"', menu: 'ब्राउज़र मेन्यू ⋮ खोलें, फिर "Install app"' }
                 : { title: 'RahoMate app', sub: 'Rent, receipts and updates in one tap', btn: 'Install app', ios: 'Tap Share, then "Add to Home Screen"', menu: 'Open the browser menu ⋮, then "Install app"' };

  function mount(after) {
    if (standalone() || inApp || (!ios && !chromium) || document.getElementById('rm-install')) return;
    var host = after || document.querySelector('.card:last-of-type') || document.body;
    var c = document.createElement('div');
    c.id = 'rm-install';
    c.style.cssText = 'margin:16px auto 0;max-width:440px;display:flex;align-items:center;gap:14px;padding:14px 16px;border-radius:18px;background:linear-gradient(135deg,#1f3a2b,#0f1f17);color:#fff;box-shadow:0 10px 30px rgba(15,31,23,.28);text-align:left';
    c.innerHTML = '<img src="/icons/icon-192.png" alt="" width="48" height="48" style="border-radius:12px;flex:none;box-shadow:0 2px 8px rgba(0,0,0,.3)">' +
      '<div style="flex:1;min-width:0"><div style="font-weight:700;font-size:16px;letter-spacing:.2px">' + T.title + '</div>' +
      '<div class="rm-sub" style="font-size:13px;opacity:.78;margin-top:2px;line-height:1.35">' + T.sub + '</div></div>' +
      '<button type="button" style="flex:none;border:0;border-radius:999px;padding:10px 16px;font:600 14px/1 inherit;background:#f5b942;color:#1b1b1b;cursor:pointer">' + T.btn + '</button>';
    var sub = c.querySelector('.rm-sub');
    c.querySelector('button').addEventListener('click', function () {
      if (evt) { var e = evt; evt = null; e.prompt(); e.userChoice.then(function (r) { if (r && r.outcome === 'accepted') c.remove(); }).catch(function () {}); return; }
      sub.textContent = ios ? T.ios : T.menu; sub.style.opacity = '1';
    });
    host.parentNode ? host.parentNode.insertBefore(c, host.nextSibling) : host.appendChild(c);
    // installed already (Chrome can tell): take the card away again
    if (navigator.getInstalledRelatedApps) navigator.getInstalledRelatedApps().then(function (a) { if (a && a.length) c.remove(); }).catch(function () {});
  }
  window.RmInstall = { mount: mount };
})();
