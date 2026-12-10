/* Branded QR codes - one look everywhere a QR is shown (pay, registration, hostel page, UPI test).
 *
 * Built on vendor/qrcode.js with the HIGHEST error correction (H, up to 30% may be covered), so the small
 * Sarvlekh mark in the centre never stops a scan: the cleared centre is under 10% of the code. Dark green
 * modules on white (scanners need dark on light), rounded finder squares, a quiet zone of 3 modules.
 * Pure SVG, so it prints and scales sharply; the mark is drawn from /icons/sarvlekh-mark.png.
 *
 *   brandQr(text, { ink, logo }) -> '<svg ...>'  (needs qrcode() loaded first)
 */
(function () {
  'use strict';
  function brandQr(text, opt) {
    opt = opt || {};
    var ink = opt.ink || '#14281d', logo = opt.logo === false ? '' : (opt.logo || '/icons/sarvlekh-mark.png');
    var q = qrcode(0, 'H'); q.addData(String(text)); q.make();
    var n = q.getModuleCount(), m = 3, N = n + 2 * m;
    var finder = function (r, c) { return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7); };
    // the centre box: about a fifth of the code, odd so it sits exactly in the middle
    var L = Math.max(5, Math.round(n * 0.2)); if (L % 2 === 0) L += 1;
    var s = Math.floor((n - L) / 2), hole = function (r, c) { return logo && r >= s - 1 && r <= s + L && c >= s - 1 && c <= s + L; };
    var d = '';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c) && !finder(r, c) && !hole(r, c)) d += 'M' + (c + m) + ' ' + (r + m) + 'h1v1h-1z';
    var eye = function (x, y) {
      x += m; y += m;
      return '<rect x="' + x + '" y="' + y + '" width="7" height="7" rx="2" fill="' + ink + '"/>' +
        '<rect x="' + (x + 1) + '" y="' + (y + 1) + '" width="5" height="5" rx="1.4" fill="#fff"/>' +
        '<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" rx="0.9" fill="' + ink + '"/>';
    };
    var mid = '';
    if (logo) {
      var bx = s - 1 + m, bw = L + 2;
      mid = '<rect x="' + (bx + 0.25) + '" y="' + (bx + 0.25) + '" width="' + (bw - 0.5) + '" height="' + (bw - 0.5) + '" rx="1.6" fill="#fff" stroke="' + ink + '" stroke-width="0.35"/>' +
        '<image href="' + logo + '" x="' + (bx + 0.9) + '" y="' + (bx + 0.9) + '" width="' + (bw - 1.8) + '" height="' + (bw - 1.8) + '" preserveAspectRatio="xMidYMid meet"/>';
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + N + ' ' + N + '" width="100%" role="img" aria-label="QR code" style="display:block">' +
      '<rect width="' + N + '" height="' + N + '" rx="2" fill="#fff"/>' +
      '<path d="' + d + '" fill="' + ink + '" shape-rendering="crispEdges"/>' +
      eye(0, 0) + eye(n - 7, 0) + eye(0, n - 7) + mid + '</svg>';
  }
  // The same QR painted on a canvas (the payment card shared as a picture). Resolves when the mark is drawn.
  var logoImg = null;
  function loadLogo(src) {
    if (logoImg && logoImg.src.indexOf(src) >= 0 && logoImg.complete) return Promise.resolve(logoImg);
    return new Promise(function (res) { var im = new Image(); im.onload = function () { logoImg = im; res(im); }; im.onerror = function () { res(null); }; im.src = src; });
  }
  function brandQrDraw(ctx, text, x, y, size, opt) {
    opt = opt || {};
    var ink = opt.ink || '#14281d', src = opt.logo === false ? '' : (opt.logo || '/icons/sarvlekh-mark.png');
    var q = qrcode(0, 'H'); q.addData(String(text)); q.make();
    var n = q.getModuleCount(), m = 3, N = n + 2 * m, u = size / N;
    var finder = function (r, c) { return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7); };
    var L = Math.max(5, Math.round(n * 0.2)); if (L % 2 === 0) L += 1;
    var s = Math.floor((n - L) / 2), hole = function (r, c) { return src && r >= s - 1 && r <= s + L && c >= s - 1 && c <= s + L; };
    var rr = function (X, Y, w, h, R) { ctx.beginPath(); ctx.moveTo(X + R, Y); ctx.arcTo(X + w, Y, X + w, Y + h, R); ctx.arcTo(X + w, Y + h, X, Y + h, R); ctx.arcTo(X, Y + h, X, Y, R); ctx.arcTo(X, Y, X + w, Y, R); ctx.closePath(); };
    ctx.save();
    ctx.fillStyle = '#fff'; rr(x, y, size, size, u * 2); ctx.fill();
    ctx.fillStyle = ink;
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c) && !finder(r, c) && !hole(r, c)) ctx.fillRect(Math.floor(x + (c + m) * u), Math.floor(y + (r + m) * u), Math.ceil(u), Math.ceil(u));
    [[0, 0], [n - 7, 0], [0, n - 7]].forEach(function (e) {
      var ex = x + (e[0] + m) * u, ey = y + (e[1] + m) * u;
      ctx.fillStyle = ink; rr(ex, ey, 7 * u, 7 * u, 2 * u); ctx.fill();
      ctx.fillStyle = '#fff'; rr(ex + u, ey + u, 5 * u, 5 * u, 1.4 * u); ctx.fill();
      ctx.fillStyle = ink; rr(ex + 2 * u, ey + 2 * u, 3 * u, 3 * u, 0.9 * u); ctx.fill();
    });
    ctx.restore();
    if (!src) return Promise.resolve();
    var bx = x + (s - 1 + m) * u, bw = (L + 2) * u;
    ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = ink; ctx.lineWidth = Math.max(1, 0.35 * u);
    rr(bx + 0.25 * u, bx - x + y + 0.25 * u, bw - 0.5 * u, bw - 0.5 * u, 1.6 * u); ctx.fill(); ctx.stroke(); ctx.restore();
    return loadLogo(src).then(function (im) { if (im) ctx.drawImage(im, bx + 0.9 * u, bx - x + y + 0.9 * u, bw - 1.8 * u, bw - 1.8 * u); });
  }
  if (typeof window !== 'undefined') { window.brandQr = brandQr; window.brandQrDraw = brandQrDraw; }
  if (typeof module !== 'undefined') module.exports = { brandQr: brandQr, brandQrDraw: brandQrDraw };
})();
