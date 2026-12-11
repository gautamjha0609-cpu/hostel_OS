/* RahoMate QR codes - one branded look everywhere a QR is shown (pay, registration, hostel page, UPI test,
 * the shared payment card): the Sarvlekh eagle behind a white card that holds the QR, "A UNIT OF SARVLEKH" below.
 * Only the drawing changes. The data is whatever the caller passes, encoded fresh by vendor/qrcode.js every time.
 *
 * Built for scanning first (checked with two independent decoders):
 *  - error correction H; the RahoMate name in the middle clears under 10% of the code
 *  - every dark module is a deep green; gold is used only on light modules (pale dots) and as a thin accent
 *  - finder squares keep their dark ring and dark centre; 2.5-module white margin inside the card
 *
 *   brandQr(text, {frame:false})  -> '<svg ...>' (frame:false = just the card)
 *   brandQrDraw(ctx, text, x, y, width, opt) -> Promise (canvas; height = width * brandQrDraw.aspect)
 *   brandQrShapes(text, opt) -> { W, H, items }   (needs qrcode() loaded first)
 */
(function () {
  'use strict';
  var C = { card: '#ffffff', g1: '#14532d', g2: '#1f6b3a', g3: '#0f3d22', paleGold: '#f3dfa2', gold: '#e6a817', goldText: '#f2b632', line: '#1f6b3a' };
  var FRAME = { src: '/icons/qr-eagle.webp', w: 640, h: 748, card: { x: 130, y: 208, s: 380 } };   // card = 59% of the width: the QR stays large and scans like a plain one
  function hash(r, c) { var h = (r * 73856093) ^ (c * 19349663); h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

  function brandQrShapes(text, opt) {
    opt = opt || {};
    var q = qrcode(0, 'H'); q.addData(String(text)); q.make();
    var n = q.getModuleCount(), m = 2.5, N = n + 2 * m, items = [];   // white margin inside the card (the card edge + eagle sit outside it)
    var framed = opt.frame !== false;
    var W = framed ? FRAME.w : 100, H = framed ? FRAME.h : 100;
    var card = FRAME.card, cx0 = framed ? card.x : 0, cy0 = framed ? card.y : 0, cs = framed ? card.s : 100, ms = 0.95;
    var u = cs / N, X = function (c) { return cx0 + (c + m) * u; }, Y = function (r) { return cy0 + (r + m) * u; };
    if (framed) items.push({ t: 'image', href: FRAME.src, x: 0, y: 0, w: W, h: H });
    items.push({ t: 'rect', x: cx0, y: cy0, w: cs, h: cs, rx: u * 1.8, fill: C.card, stroke: framed ? '#d9e4dc' : null, sw: u * 0.25 });
    var finder = function (r, c) { return (r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8); };
    // the clear area for the name: about 36% x 26% of the code, centred
    var lw = Math.round(n * 0.36), lh = Math.round(n * 0.26), lr = Math.floor((n - lh) / 2), lc = Math.floor((n - lw) / 2);
    var hole = function (r, c) { return r >= lr && r < lr + lh && c >= lc && c < lc + lw; };
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
      if (finder(r, c) || hole(r, c)) continue;
      var k = hash(r, c);
      if (q.isDark(r, c)) items.push({ t: 'rect', x: X(c) + u * (1 - ms) / 2, y: Y(r) + u * (1 - ms) / 2, w: u * ms, h: u * ms, rx: u * 0.26, fill: k < 0.45 ? C.g1 : (k < 0.85 ? C.g2 : C.g3) });
      else if (c > n * 0.55 - r * 0.25 || r < 6) items.push({ t: 'circle', cx: X(c) + u / 2, cy: Y(r) + u / 2, r: u * 0.3, fill: C.paleGold });
    }
    // finder squares: dark green ring, white gap, dark green centre with a gold edge
    [[0, 0], [n - 7, 0], [0, n - 7]].forEach(function (e) {
      var x = X(e[0]), y = Y(e[1]);
      items.push({ t: 'rect', x: x, y: y, w: 7 * u, h: 7 * u, rx: u * 1.6, fill: C.g1 });
      items.push({ t: 'rect', x: x + u, y: y + u, w: 5 * u, h: 5 * u, rx: u * 1.05, fill: C.card });
      items.push({ t: 'rect', x: x + 2 * u, y: y + 2 * u, w: 3 * u, h: 3 * u, rx: u * 0.8, fill: C.g2, stroke: C.gold, sw: u * 0.28 });
    });
    // RahoMate: roof line, "Raho" in gold, "Mate" in green
    var hx = X(lc), hy = Y(lr), hw = lw * u, hh = lh * u, mid = hx + hw / 2;
    items.push({ t: 'poly', pts: [[hx + hw * 0.06, hy + hh * 0.36], [mid, hy + hh * 0.06], [hx + hw * 0.94, hy + hh * 0.36]], stroke: C.line, sw: u * 0.45 });
    items.push({ t: 'rect', x: mid - u * 0.45, y: hy + hh * 0.2, w: u * 0.9, h: u * 0.9, rx: u * 0.15, fill: C.gold });
    items.push({ t: 'text', x: mid, y: hy + hh * 0.64, size: hh * 0.3, s: 'Raho', fill: C.goldText, stroke: C.g1, sw: u * 0.22 });
    items.push({ t: 'text', x: mid, y: hy + hh * 0.95, size: hh * 0.3, s: 'Mate', fill: C.g1, stroke: null, sw: 0 });
    return { W: W, H: H, n: n, u: u, items: items };
  }

  var FAM = "'Arial Rounded MT Bold','Segoe UI',Arial,sans-serif";
  /* One size rule for every screen: the eagle picture is wider than a bare QR, so it gets the room it needs and the QR
   * inside stays as large as the old plain one. Older fixed sizes (210px boxes, pixelated rendering) are overridden here. */
  var styled = false;
  function addStyle() {
    if (styled || typeof document === 'undefined' || !document.head) return; styled = true;
    var st = document.createElement('style'); st.id = 'rmqr-style';
    st.textContent = 'svg.rmqr{display:block!important;width:min(400px,92vw)!important;height:auto!important;max-width:100%;margin:0 auto;image-rendering:auto!important}' +
      '.qr:has(>svg.rmqr),.onbqr:has(>svg.rmqr),.qrp-frame .qr:has(>svg.rmqr){padding:4px!important;max-width:none!important;width:auto!important}' +
      '.pq-frame:has(>svg.rmqr){width:min(96%,420px)!important;padding:6px!important}' +
      '.qrpop-c:has(svg.rmqr){width:min(440px,100%)!important}';
    document.head.appendChild(st);
  }
  var f = function (v) { return Math.round(v * 100) / 100; };
  function brandQr(text, opt) {
    var S = brandQrShapes(text, opt), out = [];
    S.items.forEach(function (it) {
      var st = it.stroke ? ' stroke="' + it.stroke + '" stroke-width="' + f(it.sw) + '"' : '';
      if (it.t === 'rect') out.push('<rect x="' + f(it.x) + '" y="' + f(it.y) + '" width="' + f(it.w) + '" height="' + f(it.h) + '" rx="' + f(it.rx || 0) + '" fill="' + it.fill + '"' + st + '/>');
      else if (it.t === 'circle') out.push('<circle cx="' + f(it.cx) + '" cy="' + f(it.cy) + '" r="' + f(it.r) + '" fill="' + it.fill + '"/>');
      else if (it.t === 'poly') out.push('<polyline points="' + it.pts.map(function (p) { return f(p[0]) + ',' + f(p[1]); }).join(' ') + '" fill="none" stroke="' + it.stroke + '" stroke-width="' + f(it.sw) + '" stroke-linejoin="round" stroke-linecap="round"/>');
      else if (it.t === 'text') out.push('<text x="' + f(it.x) + '" y="' + f(it.y) + '" text-anchor="middle" font-family="' + FAM.replace(/'/g, '&#39;') + '" font-weight="800" font-size="' + f(it.size) + '" fill="' + it.fill + '"' + (it.stroke ? ' stroke="' + it.stroke + '" stroke-width="' + f(it.sw * 2) + '" stroke-linejoin="round" paint-order="stroke"' : '') + '>' + it.s + '</text>');
      else if (it.t === 'image') out.push('<image href="' + it.href + '" x="0" y="0" width="' + it.w + '" height="' + it.h + '"/>');
    });
    addStyle();
    return '<svg xmlns="http://www.w3.org/2000/svg" class="rmqr" viewBox="0 0 ' + S.W + ' ' + S.H + '" width="100%" role="img" aria-label="QR code" style="display:block">' + out.join('') + '</svg>';
  }

  // The same picture on a canvas (the payment card shared as an image). Resolves once everything is drawn.
  var imgs = {};
  function loadImg(src) {
    if (imgs[src]) return imgs[src];
    imgs[src] = new Promise(function (res) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { delete imgs[src]; res(null); }; im.src = src; });
    return imgs[src];
  }
  function brandQrDraw(ctx, text, x, y, width, opt) {
    var S = brandQrShapes(text, opt), k = width / S.W;
    var frame = S.items[0].t === 'image' ? S.items[0] : null;
    return (frame ? loadImg(frame.href) : Promise.resolve(null)).then(function (im) {
      var P = function (v) { return v * k; };
      var rr = function (X, Y, w, h, R) { ctx.beginPath(); ctx.moveTo(X + R, Y); ctx.arcTo(X + w, Y, X + w, Y + h, R); ctx.arcTo(X + w, Y + h, X, Y + h, R); ctx.arcTo(X, Y + h, X, Y, R); ctx.arcTo(X, Y, X + w, Y, R); ctx.closePath(); };
      S.items.forEach(function (it) {
        ctx.save();
        if (it.t === 'image') { if (im) ctx.drawImage(im, x, y, P(it.w), P(it.h)); }
        else if (it.t === 'rect') {
          rr(x + P(it.x), y + P(it.y), P(it.w), P(it.h), P(it.rx || 0)); ctx.fillStyle = it.fill; ctx.fill();
          if (it.stroke) { ctx.strokeStyle = it.stroke; ctx.lineWidth = P(it.sw); ctx.stroke(); }
        } else if (it.t === 'circle') { ctx.beginPath(); ctx.arc(x + P(it.cx), y + P(it.cy), P(it.r), 0, Math.PI * 2); ctx.fillStyle = it.fill; ctx.fill(); }
        else if (it.t === 'poly') {
          ctx.beginPath(); it.pts.forEach(function (p, i) { ctx[i ? 'lineTo' : 'moveTo'](x + P(p[0]), y + P(p[1])); });
          ctx.strokeStyle = it.stroke; ctx.lineWidth = P(it.sw); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
        } else if (it.t === 'text') {
          ctx.font = '800 ' + P(it.size) + 'px ' + FAM; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
          if (it.stroke) { ctx.strokeStyle = it.stroke; ctx.lineWidth = P(it.sw) * 2; ctx.lineJoin = 'round'; ctx.strokeText(it.s, x + P(it.x), y + P(it.y)); }
          ctx.fillStyle = it.fill; ctx.fillText(it.s, x + P(it.x), y + P(it.y));
        }
        ctx.restore();
      });
    });
  }
  brandQrDraw.aspect = FRAME.h / FRAME.w;
  if (typeof window !== 'undefined') { window.brandQr = brandQr; window.brandQrDraw = brandQrDraw; window.brandQrShapes = brandQrShapes; }
  if (typeof module !== 'undefined') module.exports = { brandQr: brandQr, brandQrDraw: brandQrDraw, brandQrShapes: brandQrShapes };
})();
