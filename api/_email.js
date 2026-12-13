'use strict';
// Premium e-mail layout for everything Sarvlekh sends. One place, so every mail has the same
// branding. Table layout + inline styles because mail apps (Gmail, Outlook, Apple Mail) ignore
// most modern CSS. No dependencies. Files starting with "_" are not routed by Vercel.

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const appUrl = () => String(process.env.APP_URL || 'https://rahomate.sarvlekh.in').replace(/\/$/, '');
const inr = n => 'Rs. ' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Math.round((+n || 0) * 100) / 100);
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = '#0f172a', MUTED = '#64748b', LINE = '#e6ebe7', BRAND = '#1f5c3d', GOLD = '#f5b942';

const p = (html, o = {}) => `<tr><td style="padding:0 32px 14px;font-family:${FONT};font-size:15px;line-height:1.65;color:${o.color || '#334155'}">${html}</td></tr>`;
const button = (label, url) => `<tr><td align="center" style="padding:10px 32px 22px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${GOLD}" style="border-radius:12px;background:${GOLD}"><a href="${esc(url)}" style="display:inline-block;padding:15px 36px;font-family:${FONT};font-size:16px;font-weight:800;color:#1b1b1b;text-decoration:none;letter-spacing:.01em">${esc(label)} &rarr;</a></td></tr></table></td></tr>`;
// a big number card: tone = 'warn' | 'ok' | 'info'
const stat = (label, value, note, tone = 'info') => {
  const c = { warn: ['#fff7ed', '#fed7aa', '#c2410c'], ok: ['#f0fdf4', '#bbf7d0', '#15803d'], info: ['#f0f7f2', '#cfe3d6', BRAND], bad: ['#fef2f2', '#fecaca', '#b91c1c'] }[tone] || [];
  return `<tr><td style="padding:0 32px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="${c[0]}" style="background:${c[0]};border:1px solid ${c[1]};border-radius:16px;padding:20px 16px;font-family:${FONT}">
    <div style="font-size:11.5px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:${c[2]}">${esc(label)}</div>
    <div style="font-size:34px;font-weight:800;letter-spacing:-.02em;color:${c[2]};margin:6px 0 2px">${esc(value)}</div>
    ${note ? `<div style="font-size:12.5px;color:${MUTED}">${esc(note)}</div>` : ''}</td></tr></table></td></tr>`;
};
// label / value rows in a soft panel
const rows = (title, list) => list.length ? `<tr><td style="padding:0 32px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:14px;background:#fafcfa">
    ${title ? `<tr><td colspan="2" style="padding:12px 16px 4px;font-family:${FONT};font-size:11.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${MUTED}">${esc(title)}</td></tr>` : ''}
    ${list.map((r, i) => `<tr><td style="padding:9px 16px;font-family:${FONT};font-size:14px;color:${MUTED};${i < list.length - 1 ? `border-bottom:1px solid ${LINE};` : ''}">${esc(r[0])}</td><td align="right" style="padding:9px 16px;font-family:${FONT};font-size:14px;font-weight:${r[2] ? 800 : 650};color:${r[2] || INK};${i < list.length - 1 ? `border-bottom:1px solid ${LINE};` : ''}">${esc(r[1])}</td></tr>`).join('')}
  </table></td></tr>` : '';
const mono = text => `<tr><td style="padding:0 32px 18px"><div style="border:1px solid ${LINE};border-radius:14px;background:#fafcfa;padding:14px 16px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;line-height:1.7;color:${INK}">${esc(text).replace(/\n/g, '<br>')}</div></td></tr>`;

function shell({ preheader = '', kicker = '', title = '', hostel = 'Hostel', date = '', body = '', footnote = '' }) {
  const year = new Date().getFullYear();
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#eef2ee;-webkit-font-smoothing:antialiased">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eef2ee" style="background:#eef2ee"><tr><td align="center" style="padding:26px 12px">
 <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">
  <tr><td style="padding:0 6px 14px;font-family:${FONT}"><table role="presentation" width="100%"><tr>
    <td style="color:${INK}"><span style="font-size:17px;letter-spacing:-.01em;font-weight:800;color:${BRAND}">Raho<span style="color:#c98a12">Mate</span></span> <span style="font-size:11px;font-weight:600;letter-spacing:.04em;color:${MUTED}">&nbsp;A UNIT OF SARVLEKH</span></td>
    <td align="right" style="font-size:12px;color:${MUTED}">${esc(date)}</td></tr></table></td></tr>
  <tr><td style="border-radius:22px;overflow:hidden;background:#ffffff;box-shadow:0 10px 34px rgba(15,31,23,.10)"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:22px;overflow:hidden">
    <tr><td bgcolor="#14281d" style="background:#14281d;background-image:linear-gradient(135deg,#0f1f17 0%,#1f3a2b 55%,#2d5a40 100%);padding:34px 32px 30px;font-family:${FONT}">
      ${kicker ? `<div style="display:inline-block;padding:5px 13px;border-radius:99px;background:rgba(245,185,66,.18);font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#f7d58b">${esc(kicker)}</div>` : ''}
      <div style="font-size:28px;line-height:1.2;font-weight:800;letter-spacing:-.02em;color:#ffffff;margin-top:14px">${esc(title)}</div>
      <div style="font-size:14px;color:#cfe3d6;margin-top:8px">${esc(hostel)}</div></td></tr>
    <tr><td style="height:24px;line-height:24px;font-size:0">&nbsp;</td></tr>
    ${body}
    ${footnote ? `<tr><td style="padding:6px 32px 26px;font-family:${FONT};font-size:12.5px;line-height:1.6;color:${MUTED};border-top:1px solid ${LINE}"><div style="padding-top:16px">${esc(footnote)}</div></td></tr>` : '<tr><td style="height:10px;font-size:0">&nbsp;</td></tr>'}
  </table></td></tr>
  <tr><td align="center" style="padding:20px 10px 4px;font-family:${FONT};font-size:12px;line-height:1.7;color:${MUTED}">
    <b style="color:#475569">${esc(hostel)}</b> &middot; sent through RahoMate, a unit of Sarvlekh<br>
    <a href="${esc(appUrl())}" style="color:${BRAND};text-decoration:none">${esc(appUrl().replace(/^https?:\/\//, ''))}</a> &middot; &copy; ${year}</td></tr>
 </table></td></tr></table></body></html>`;
}

// The notice / bill / agreement mail. Same arguments the app has always passed.
// what is due, one line per bill: from a.items ({ label, amount, due, overdue }) or, for older apps, from
// "Title: Rs. 1,234" lines; anything else (a notice) is shown as plain text
function billItems(a) {
  if (Array.isArray(a.items) && a.items.length) return a.items.slice(0, 30).map(x => ({ label: String(x.label || 'Bill').slice(0, 80), amount: +x.amount || 0, due: x.due ? String(x.due).slice(0, 10) : '', overdue: !!x.overdue }));
  const lines = String(a.bodyLines || '').split('\n').map(s => s.trim()).filter(Boolean), out = [];
  for (const l of lines) { const m = /^(.+?):\s*(?:Rs\.?|\u20b9|INR)\s*([\d,]+(?:\.\d+)?)\s*$/i.exec(l); if (!m) return null; out.push({ label: m[1], amount: +m[2].replace(/,/g, ''), due: '', overdue: false }); }
  return out.length ? out : null;
}
const niceDay = d => { const t = new Date(d + 'T00:00:00Z'); return isNaN(t) ? d : t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' }); };
function billTable(list, total) {
  const cell = `font-family:${FONT};font-size:14px;padding:11px 16px;border-bottom:1px solid ${LINE}`;
  return `<tr><td style="padding:0 32px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:14px;background:#fafcfa">
    <tr><td colspan="2" style="padding:12px 16px 6px;font-family:${FONT};font-size:11.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${MUTED}">Bill details</td></tr>
    ${list.map(x => `<tr><td style="${cell};color:${INK}">${esc(x.label)}${x.due ? `<div style="font-size:12px;margin-top:2px;color:${x.overdue ? '#b91c1c' : MUTED}">${x.overdue ? 'Overdue since' : 'Due'} ${esc(niceDay(x.due))}</div>` : ''}</td><td align="right" style="${cell};font-weight:700;color:${x.overdue ? '#b91c1c' : INK};white-space:nowrap">${esc(inr(x.amount))}</td></tr>`).join('')}
    <tr><td style="font-family:${FONT};font-size:15px;font-weight:800;padding:13px 16px;color:${INK}">Total</td><td align="right" style="font-family:${FONT};font-size:17px;font-weight:800;padding:13px 16px;color:${BRAND};white-space:nowrap">${esc(inr(total))}</td></tr>
  </table></td></tr>`;
}
// Rent and electricity on two UPI IDs: one mail, a QR for each, and one button for the pay page.
const PART_NAME = { rent: 'Rent', elec: 'Electricity' };
function twoQr(links) {
  const parts = ['rent', 'elec'].map(kind => {
    const x = links.find(l => l && l.kind === kind); if (!x) return null;
    let u; try { u = new URL(String(x.url)); } catch (e) { return null; }
    const hostel = u.searchParams.get('hostel_id'), resId = u.searchParams.get('res_id'), upi = u.searchParams.get('pa');
    if (!hostel || !resId || !upi) return null;
    return { kind, amount: +x.amount || 0, url: x.url, upi, qr: `${appUrl()}/api/public?sub=payqr&hostel_id=${encodeURIComponent(hostel)}&res_id=${encodeURIComponent(resId)}&kind=${kind}` };
  }).filter(Boolean);
  if (parts.length !== 2 || parts[0].upi === parts[1].upi) return '';   // one account: the bill and one button say it all
  const card = (x, i) => `<tr><td style="padding:0 32px 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:14px;background:#fafcfa">
    <tr><td align="center" style="padding:16px 16px 4px;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${MUTED}">${i + 1}. ${PART_NAME[x.kind]} QR</td></tr>
    <tr><td align="center" style="font-family:${FONT};font-size:24px;font-weight:800;color:${BRAND}">${esc(inr(x.amount))}</td></tr>
    <tr><td align="center" style="padding:10px 16px 6px"><img src="${esc(x.qr)}" width="200" alt="${PART_NAME[x.kind]} UPI QR code" style="display:block;width:200px;max-width:100%;height:auto;margin:0 auto"></td></tr>
    <tr><td align="center" style="padding:0 16px 16px;font-family:${FONT};font-size:13px;color:#475569">${esc(x.upi)}</td></tr></table></td></tr>`;
  return p(`Rent and electricity are <b>two separate payments</b>. Pay either one first, and send each its own UTR.`)
    + parts.map(card).join('')
    + button('Pay now with UPI', parts[0].url)
    + `<tr><td align="center" style="padding:0 32px 18px;font-family:${FONT};font-size:12.5px;line-height:1.6;color:${MUTED}">The button opens a page that shows only what is still to be paid, with Pay Now and the box for your UTR.</td></tr>`;
}

// The notice / bill / reminder / agreement mail. Same arguments the app has always passed (+ optional kind, items).
function brandMail(a = {}) {
  const hostel = a.hostelName || 'Hostel', amt = +a.amountDue || 0;
  const items = amt > 0 || a.items ? billItems(a) : null, overdue = !!(items && items.some(x => x.overdue));
  const kind = a.kind === 'reminder' || a.kind === 'bill' ? a.kind : (amt > 0 ? 'bill' : 'notice');
  const st = kind === 'reminder' ? ['Still pending', overdue ? 'Some of it is overdue. Please pay at the earliest to avoid a late fee.' : 'Please pay at the earliest to avoid a late fee.', overdue ? 'bad' : 'warn']
    : ['Amount due', overdue ? 'Includes an overdue bill. Please pay at the earliest.' : 'Please pay by the due date.', overdue ? 'warn' : 'info'];
  const qrPair = Array.isArray(a.payLinks) && a.payLinks.length > 1 ? twoQr(a.payLinks) : '';
  // one button, always: the page behind it shows rent and electricity apart, and only what is still unpaid
  const payLink = (Array.isArray(a.payLinks) && a.payLinks[0] && a.payLinks[0].url) || a.payLink;
  const payButtons = qrPair || (payLink ? button('Pay now with UPI', payLink) : '');
  const body = [
    p(`<b style="color:${INK};font-size:17px">Hello ${esc(a.recipientName || 'Resident')},</b>`),
    a.intro || kind === 'notice' ? p(esc(a.intro || `Here are your latest notice and stay details for ${hostel}.`).replace(/\n/g, '<br>')) : '',
    amt > 0 ? stat(st[0], inr(amt), st[1], st[2]) : '',
    items ? billTable(items, amt || items.reduce((s, x) => s + x.amount, 0)) : (a.bodyLines ? p(esc(a.bodyLines).replace(/\n/g, '<br>')) : ''),
    payButtons,
    payButtons ? `<tr><td align="center" style="padding:0 32px 18px;font-family:${FONT};font-size:12.5px;color:${MUTED}">Works with Google Pay, PhonePe, Paytm and any UPI app</td></tr>` : '',
    amt > 0 ? p(`<span style="font-size:13px;color:${MUTED}">Already paid? Add the UTR / reference number under <b>Payments</b> in the <a href="${esc(appUrl())}" style="color:${BRAND};font-weight:600;text-decoration:none">RahoMate app</a>, or tell the hostel office. If it is done, please ignore this mail.</span>`) : '',
    p(`<span style="font-size:13px;color:${MUTED}">Regards,<br><b style="color:#475569">${esc(hostel)}</b></span>`),
  ].join('');
  const pre = amt > 0 ? `${kind === 'reminder' ? 'Reminder' : 'Your bill'}: ${inr(amt)} ${kind === 'reminder' ? 'still pending' : 'due'} at ${hostel}` : (a.intro || a.headline || a.title || '');
  return shell({ preheader: pre, kicker: a.title || 'Notice', title: a.headline || a.title || 'Notice', hostel, date: a.date || '', body, footnote: amt > 0 ? 'This is an automatic message from your hostel through RahoMate. Never share your UPI PIN or OTP with anyone.' : '' });
}

// What the owner receives after a resident leaves. The PDF carries the detail; this is the cover note.
function checkoutMail(d) {
  const r = d.resident || {}, s = d.settlement || {}, t = d.totals || {};
  const owes = +s.balancePayable > 0, refund = +s.refund > 0;
  const body = [
    p(`<b style="color:${INK};font-size:17px">Hello,</b>`),
    p(`<b>${esc(r.name || 'The resident')}</b> has checked out of <b>${esc(d.hostel && d.hostel.name || 'your hostel')}</b>${r.left ? ` on ${esc(r.left)}` : ''}. Their complete record is attached as a PDF: details, every bill and payment, the deposit settlement and the papers on file.`),
    owes ? stat('Balance still to collect', inr(s.balancePayable), 'Left unpaid at checkout', 'bad')
      : refund ? stat('Deposit refund', inr(s.refund), s.status === 'paid' ? 'Paid back to the resident' : 'To be paid back to the resident', 'ok')
      : stat('Fully settled', inr(0), 'Nothing to pay either way', 'ok'),
    rows('Stay at a glance', [
      ['Resident', r.name || ''], ['Room', [r.room, r.bed].filter(Boolean).join(' / ')],
      ['Stayed', [r.checkIn, r.left].filter(Boolean).join('  to  ')],
      ['Billed in total', inr(t.billed)], ['Paid in total', inr(t.paid)],
    ].filter(x => x[1])),
    p(`<span style="font-size:13px;color:${MUTED}"><b>Please keep the attached PDF.</b> To protect the resident's privacy, Sarvlekh removes their personal details and papers from the system ${d.keepDays || 60} days after checkout. Your accounts (bills and payment amounts) stay.</span>`),
  ].join('');
  return shell({ preheader: `${r.name || 'Resident'} checked out - full report attached`, kicker: 'Checkout report', title: `${r.name || 'Resident'} has checked out`, hostel: (d.hostel && d.hostel.name) || 'Hostel', date: d.generatedOn || '', body, footnote: 'This report was generated automatically when the checkout was saved.' });
}

module.exports = { shell, brandMail, checkoutMail, esc, inr, p, stat, rows, mono, button };
