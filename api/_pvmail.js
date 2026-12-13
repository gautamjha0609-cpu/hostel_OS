'use strict';
/* The three police verification e-mails the platform admin sends by hand: fee reminder, approval,
 * rejection. No ID numbers and no documents are ever put in a mail.
 * Files starting with "_" are not routed by Vercel. */
const zlib = require('zlib');
const Mail = require('./_email.js');
const qrcode = require('../vendor/qrcode.js');

/* ------------------------------------------------------------------ QR as a PNG (mail apps do not show SVG) */
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function qrPng(text, cell = 6, margin = 4) {
  const qr = qrcode(0, 'M');
  qr.addData(String(text)); qr.make();
  const n = qr.getModuleCount(), size = (n + margin * 2) * cell;
  const raw = Buffer.alloc((size + 1) * size, 255);          // grayscale, one filter byte per row
  for (let y = 0; y < size; y++) {
    raw[y * (size + 1)] = 0;
    const r = Math.floor(y / cell) - margin;
    for (let x = 0; x < size; x++) {
      const c = Math.floor(x / cell) - margin;
      if (r >= 0 && r < n && c >= 0 && c < n && qr.isDark(r, c)) raw[y * (size + 1) + 1 + x] = 0;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Shown where a payment QR was, once that part is sent: a plain tick, so nobody pays it a second time.
function donePng(size = 246) {
  const raw = Buffer.alloc((size + 1) * size, 255), c = size / 2;
  const near = (x, y, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy))); return Math.hypot(x - x1 - t * dx, y - y1 - t * dy); };
  for (let y = 0; y < size; y++) {
    raw[y * (size + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const ring = Math.abs(Math.hypot(x - c, y - c) - size * 0.4) < 4;
      const tick = Math.min(near(x, y, size * 0.3, size * 0.52, size * 0.44, size * 0.66), near(x, y, size * 0.44, size * 0.66, size * 0.72, size * 0.36)) < 9;
      if (ring || tick) raw[y * (size + 1) + 1 + x] = 90;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* ------------------------------------------------------------------ the words
 * d: { name, pg, amount, link, reason, admitted, requestNo } — link is the payment link (fee) or the
 * PG's registration link (rejected). */
function words(kind, d) {
  const hello = `Hello ${d.name || 'Resident'},`, pg = d.pg || 'your PG';
  if (kind === 'fee') {
    return {
      subject: `Police verification fee pending — ${pg}`,
      title: 'Your police verification fee is pending',
      lines: [`Your registration at ${pg} is waiting for the police verification fee of ${Mail.inr(d.amount)}.`,
        'Scan the QR code below or press the button to pay. Your verification starts after the payment is confirmed.',
        'Please use this new link. Any older payment link no longer works.'],
      action: 'Pay ' + Mail.inr(d.amount),
    };
  }
  if (kind === 'approved') {
    return {
      subject: `Police verification approved — ${pg}`,
      title: 'Your police verification is approved',
      lines: [`Good news: your police verification for ${pg} is approved.`,
        d.admitted ? 'You can see the status in the Documents section of the RahoMate app.'
          : `Your application is now with ${pg}. The hostel will contact you about your room and bed.`],
      action: '',
    };
  }
  return {
    subject: `Police verification not approved — ${pg}`,
    title: 'Your police verification needs attention',
    lines: [`We could not approve your police verification for ${pg}.`, `Reason: ${d.reason || 'Not given'}`,
      d.link ? 'To start again, scan the QR code below or press the button, and register with the correct details.'
        : d.admitted ? 'Please open the Documents section of the RahoMate app, upload the correct papers and submit again.'
          : `Please contact ${pg} and share the corrected papers, so the verification can continue. No new fee is needed.`],
    action: d.link ? 'Register again' : '',
  };
}
// inlineQr: the mail provider can carry an inline image (the plain SMTP path sends no attachment)
function build(kind, d, inlineQr) {
  const w = words(kind, d), qr = d.link && inlineQr ? qrPng(d.link) : null;
  const body = [
    Mail.p(`<b style="color:#0f172a;font-size:17px">Hello ${Mail.esc(d.name || 'Resident')},</b>`),
    ...w.lines.map(l => Mail.p(Mail.esc(l))),
    qr ? '<tr><td align="center" style="padding:0 32px 12px"><img src="cid:pvqr" width="220" alt="QR code" style="display:block;width:220px;max-width:100%;height:auto;margin:0 auto"></td></tr>' : '',
    d.link ? Mail.button(w.action, d.link) : '',
    Mail.p('Regards,<br><b>Team RahoMate</b><br><span style="color:#64748b">A unit of Sarvlekh</span>'),
  ].join('');
  const html = Mail.shell({ preheader: w.title, kicker: 'RahoMate · Police verification', title: w.title, hostel: d.pg || 'RahoMate', body, footnote: 'Please do not reply to this message with documents or ID numbers.' });
  const text = [`Hello ${d.name || 'Resident'},`, '', ...w.lines, ...(d.link ? ['', `${w.action}: ${d.link}`] : []), '', 'Regards,', 'Team RahoMate', 'A unit of Sarvlekh'].join('\n');
  return {
    subject: w.subject, html, text,
    attachments: qr ? [{ filename: kind === 'fee' ? 'payment-qr.png' : 'registration-qr.png', content: qr.toString('base64'), content_id: 'pvqr' }] : [],
  };
}

module.exports = { build, words, qrPng, donePng };
