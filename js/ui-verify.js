'use strict';
/* Central onboarding, police verification (PV), verification agents and the inquiry CRM.
 *
 *   Super admin : admin-pvw (PV workspace), admin-agents, admin-onb (fee, payments, checklist), admin-inq (leads)
 *   Owner       : pv-dash (own PGs only: verification + onboarding + landlord papers; read-only PV)
 *   Resident    : r-docs (fee, PV form, papers, remarks)
 *   Agent       : agent (assigned PGs / blocks / residents only)
 *
 * Nothing here decides anything: every screen calls /api/admin (WF.call), which checks the caller
 * against the record, and the database functions behind it repeat the rules that matter. In demo
 * mode (no server) DemoWF answers the same calls from this browser so the screens can be tried. */

ROLES.agent = ROLES.agent || { l: 'Verification agent', mods: [] };
const wfSuper = { when: () => isSuper() && !ctx().hostelId };

const WF = {
  call(action, payload = {}) { return CLOUD ? Backend.admin(action, payload) : DemoWF.run(action, payload); },
};
const wf = { s: {}, sel: new Map(), last: {}, refDraft: {}, paid: new Set(), due: new Map() };

/* ---------------------------------------------------------------- "police verification already done"
 * Certificate rules (the server checks them again): a photo (JPG / PNG / WebP; HEIC only where the
 * browser can read it, sent as JPEG/WebP) or a PDF, nothing else. Photos are shrunk to ~1600 px;
 * a PDF cannot be re-rendered safely, so it must already be under 3 MB. The first bytes decide the
 * real type, so a renamed .exe or an SVG is refused. */
const CERT_MAX = 3 * 1024 * 1024;
const CERT_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf';
async function realFileType(blob) {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer()), s = String.fromCharCode(...b);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && s.slice(1, 4) === 'PNG') return 'image/png';
  if (s.slice(0, 4) === 'RIFF' && s.slice(8, 12) === 'WEBP') return 'image/webp';
  if (s.slice(0, 5) === '%PDF-') return 'application/pdf';
  return null;
}
async function pvPrepareCert(file) {
  if (!file) throw new AppError('Upload the police verification certificate (photo or PDF)');
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  if (isPdf) {
    if (await realFileType(file) !== 'application/pdf') throw new AppError('This is not a real PDF. Upload the certificate as a photo or PDF.');
    if (file.size > CERT_MAX) throw new AppError('The PDF is larger than 3 MB. Upload a smaller PDF, or a photo of the certificate.');
    return { blob: file, mime: 'application/pdf' };
  }
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type || '') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '')) throw new AppError('Only a photo (JPG, PNG, WebP) or a PDF is accepted');
  const blob = await compressImage(file, 1600, 0.7);
  const real = await realFileType(blob);
  if (!real || real === 'application/pdf') throw new AppError('This photo could not be read. Upload a JPG or PNG photo, or a PDF.');
  if (blob.size > CERT_MAX) throw new AppError('The photo is too large even after shrinking (max 3 MB)');
  return { blob, mime: real };
}
const PV_REF_RE = /^[A-Z0-9][A-Z0-9 /._-]{3,39}$/;
const pvRefNorm = v => { const r = String(v || '').trim().replace(/\s+/g, ' ').toUpperCase(); return PV_REF_RE.test(r) && r.replace(/[^A-Z0-9]/g, '').length >= 4 ? r : null; };
// Is central onboarding with police verification on for the open PG? Asked once per PG (owner screens).
function wfOnbPrefetch() {
  const h = ctx().hostelId; if (!h || !isAdmin() || (wf.onbFor === h && Date.now() - (wf.onbAt || 0) < 60e3)) return wf.onbLoad;
  if (wf.onbFor !== h) wf.onbOn = undefined;
  wf.onbFor = h; wf.onbAt = Date.now();
  wf.onbLoad = WF.call('onb_settings_get').then(rows => { const r = rows.find(x => x.hostel_id === h) || rows.find(x => !x.hostel_id); wf.onbOn = !!(r && r.enabled && r.pv_required !== false); wf.onbFee = r && r.enabled && r.fee_enabled ? Number(r.amount) : 0; }).catch(() => { wf.onbOn = false; wf.onbFee = 0; });
  return wf.onbLoad;
}
const wfOnbOn = () => { wfOnbPrefetch(); return wf.onbOn === true; };
const wfOnbKnown = () => !isAdmin() || !ctx().hostelId || (wf.onbFor === ctx().hostelId && wf.onbOn !== undefined);
// Owner side: the certificate + reference for one resident (manual check-in, or later from the onboarding list).
async function onbPriorSubmit(resId, ref, prep, hostelId = ctx().hostelId) {
  if (!CLOUD) return WF.call('onb_prior_pv', { hostel_id: hostelId, res_id: resId, ref_no: ref, demo: { mime: prep.mime, data: prep.blob.size < 600e3 ? await fileToDataURL(prep.blob) : null } });
  await Store.flush().catch(() => {});
  let u = null;
  for (let i = 0; i < 4 && !u; i++) {
    try { u = await WF.call('onb_prior_upload', { hostel_id: hostelId, res_id: resId, mime: prep.mime, size: prep.blob.size }); }
    catch (e) { if (!/not saved yet/i.test(e.message) || i === 3) throw e; await new Promise(r => setTimeout(r, 1500)); await Store.flush().catch(() => {}); }
  }
  let r;
  try { r = await fetch(u.url, { method: 'PUT', headers: { 'Content-Type': prep.mime, 'x-upsert': 'false', apikey: CFG.SUPABASE_ANON_KEY }, body: prep.blob }); }
  catch (e) { throw new AppError('Upload failed — check your internet connection.'); }
  if (!r.ok) throw new AppError(`Upload failed (${r.status}). Please try again.`);
  return WF.call('onb_prior_pv', { hostel_id: hostelId, res_id: resId, ref_no: ref, ticket: u.ticket });
}
/* ---------------------------------------------------------------- owner's manual check-in
 * The same police verification details the QR form asks for, asked once. The parent / guardian
 * is one person with a relation (father, mother, uncle ...): when it is the father, his name is
 * not asked a second time. */
const GUARDIAN_RELATIONS = [['father', 'Father'], ['mother', 'Mother'], ['uncle', 'Uncle']].map(([v, l]) => ({ v, l }));
const GENDER_OPTS = [{ v: 'male', l: 'Male' }, { v: 'female', l: 'Female' }, { v: 'other', l: 'Other' }];
const pvStateOpts = () => (typeof PV_STATES !== 'undefined' ? PV_STATES : []).filter(x => x[0] !== 'OTHER').map(x => ({ v: x[1], l: x[1] }));
function pvCheckInFields() {
  const st = ((typeof PV_STATES !== 'undefined' ? PV_STATES : []).find(x => x[0] === ((S().police || {}).state)) || [])[1] || '';
  return [
    { type: 'section', label: 'Police verification details' },
    { name: 'fatherName', label: "Father's name", maxlength: 80, hidden: true },
    { name: 'gender', label: 'Gender', type: 'select', options: GENDER_OPTS, placeholder: 'Choose…', required: true },
    { name: 'dob', label: 'Date of birth', type: 'date', required: true },
    { name: 'policeStation', label: 'Area police station (of the permanent address)', maxlength: 80, required: true, plain: true },
    { name: 'district', label: 'District', maxlength: 60, required: true, plain: true },
    { name: 'pstate', label: 'State', type: 'select', options: pvStateOpts(), value: st, placeholder: 'Choose…', required: true },
  ];
}
// The form for the server from what the owner typed, or an error to show.
function pvCheckInForm(v, loose) {
  const rel = v.guardianRel || 'father', father = rel === 'father' ? v.guardian : String(v.fatherName || '').trim();
  if (!loose) {
  if (!father) return t("Enter the resident's father's name");
  if (!v.gender) return t('Choose the gender');
  if (!v.dob || v.dob > today() || v.dob < '1900-01-01') return t('Enter a valid date of birth');
  if (!String(v.policeStation || '').trim()) return t('Enter the area police station of the permanent address');
  if (!String(v.district || '').trim()) return t('Enter the district');
  if (!v.pstate) return t('Choose the state');
  }
  const h = Store.hostel() || {};
  return {
    name: v.name, father_name: father, gender: v.gender, dob: v.dob, mobile: phone10(v.phone), email: v.email, occupation: v.college,
    permanent_address: v.address, police_station: String(v.policeStation || '').trim(), district: String(v.district || '').trim(), state: v.pstate || '',
    current_address: [h.name, h.address, h.city].filter(Boolean).join(', '), id_type: 'aadhaar', id_ref: String(v.idNo || '').replace(/\D/g, ''),
    guardian_name: v.guardian, guardian_relation: rel, emergency_name: v.guardian, emergency_relation: rel, emergency_phone: phone10(v.guardianPhone), stay_from: v.checkIn,
  };
}
// A new resident row reaches the server a moment after the owner presses Check in: wait for it.
async function wfWhenSaved(fn) {
  await Store.flush().catch(() => {});
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) { if (!/not saved yet|No onboarding/i.test(e.message) || i >= 4) throw e; await new Promise(r => setTimeout(r, 1500)); await Store.flush().catch(() => {}); }
  }
}
async function onbAfterCheckIn(resId, { form, prior, phone, email, after }) {
  const hostel_id = ctx().hostelId;
  try { await wfWhenSaved(() => WF.call('onb_checkin_form', { hostel_id, res_id: resId, form, prior: !!prior })); }
  catch (e) { if (e.status !== 409) toast(t('Resident saved, but the police verification form was not: {m}', { m: e.message }), 'bad'); }
  if (prior) return onbPriorAfterCheckIn(resId, prior.ref, prior.prep);
  if (wf.onbFee) return onbShowPayQr(resId, phone, { email, after });
}
/* ---------------------------------------------------------------- check-in that waits for its fee
 * The owner's check-in is kept on the server like a QR application. The person becomes a resident
 * (bed, bills, login) only once the server has released it: fee paid, or certificate approved. */
const deskWaiting = () => signups().filter(a => a.desk && ['awaiting_payment', 'awaiting_approval'].includes(a.status)).sort(by('ts', -1));
function deskWaitingList() {
  const list = isAdmin() ? deskWaiting() : [];
  if (!list.length) return '';
  return group(t('Not added yet ({n})', { n: list.length }), list.map(a => li({
    icon: 'clock', ic: 'warn', t: a.name,
    d: `${a.phone} · ${t(a.status === 'awaiting_payment' ? 'Waiting for the payment' : 'Waiting for the certificate approval')}`,
    act: a.status === 'awaiting_payment' ? 'deskqr' : '', attrs: `data-id="${a.id}"`, chev: a.status === 'awaiting_payment',
    end: a.status === 'awaiting_payment' ? badge('Show QR', 'acc') : '',
  })).join(''), t('They are added by themselves as soon as the payment is received.'));
}
// Returns an error sentence for the form, or { open() } which shows the payment screen.
async function deskHold({ entry, desk, form, prior, files }) {
  const hostel_id = ctx().hostelId;
  const app = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  let out;
  try {
    const docs = [];
    let cert = null;
    if (Files.ready()) {
      for (const f of files) docs.push(await Files.upload(f.file, 'signup', app, f.type));
      if (prior) {
        const ext = { 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[prior.prep.mime] || 'jpg';
        const path = `${hostel_id}/signup/${app}/prior-certificate-${app.slice(0, 8)}.${ext}`;
        await Files.put(path, prior.prep.blob);
        cert = { ref: prior.ref, path };
      }
    } else if (CLOUD) return t('The documents cannot be uploaded right now. Try again in a minute.');
    else if (prior) cert = { ref: prior.ref, path: '' };
    out = await WF.call('onb_hold', { hostel_id, app, entry: { ...entry, docs }, desk, form, prior: cert });
    await Store.sync().catch(() => {});
  } catch (e) { return e.message; }
  if (out.prior) return { open: () => toast(t('Saved. {n} is added after the certificate is approved.', { n: entry.name }), 'ok') };
  return { open: () => onbShowPayQr(out.res_id, entry.phone, { email: entry.email }) };
}
// Adds the person the server has released. `deskFailed` stops a second try; the owner then admits by hand.
async function deskAdmit(id) {
  const a = Store.get(id);
  if (deskAdmit.busy || !isAdmin() || !a || !a.desk || a.status !== 'pending' || a.deskFailed) return null;
  deskAdmit.busy = true;
  try {
    const d = a.desk;
    const r = admitSignup(id, { roomId: d.roomId, bed: d.bed, rent: d.rent, deposit: d.deposit || 0, checkIn: d.checkIn, food: d.food, accessories: d.accessories, ...(d.prevRows && d.prevRows[0] ? { firstRent: d.prevRows[0].rent } : {}) });
    if (!CLOUD) DemoWF.adopt(id, r.id);
    const login = await finishCheckIn(r, d);
    return { r, login };
  } catch (e) {
    Store.patch(id, { deskFailed: e.message });
    toast(t('{n} paid but could not be added: {m}. Open the application and give a bed.', { n: a.name, m: e.message }), 'bad');
    return null;
  } finally { deskAdmit.busy = false; }
}
// Payments that arrived while the screen was closed (or a UPI payment approved later).
async function deskSweep() {
  if (!isAdmin() || ($('#modalRoot') && $('#modalRoot').innerHTML)) return;
  for (const a of signups().filter(x => x.desk && x.status === 'pending' && !x.deskFailed)) {
    const out = await deskAdmit(a.id);
    if (!out) continue;
    toast(t('Fee received: {n} is added', { n: out.r.name }), 'ok', { label: 'Open', run: () => go('residents/' + out.r.id) });
    render();
  }
}
// The payment just arrived on the open screen: fetch the released application and add the resident.
async function deskDone(P) {
  for (let i = 0; i < 5; i++) {
    await Store.sync().catch(() => {});
    if ((Store.get(P.resId) || {}).status === 'pending') break;
    await new Promise(r => setTimeout(r, 1500));
  }
  const out = await deskAdmit(P.resId);
  if (!out) return;
  P.added = out.r.name;
  P.after = () => {
    go('residents/' + out.r.id);
    if (S().wa.auto) waOpen(out.r.phone, welcomeMessage(resById(out.r.id), out.login), 'Send welcome');
  };
}
A.deskqr = el => { const a = Store.get(el.dataset.id); if (a) onbShowPayQr(a.id, a.phone, { email: a.email }); };
A.deskcancel = async () => {
  const P = wf.pay; if (!P || !P.held || P.state !== 'wait') return;
  await onbPayCheck(P);
  if (P.state !== 'wait') return;
  Store.patch(P.resId, { status: 'rejected', why: 'Check-in cancelled before payment', rejectedOn: today() });
  P.after = null; closeModal(); render(); toast(t('Check-in cancelled'));
};
/* ---------------------------------------------------------------- collecting the fee at the desk
 * The resident scans the owner's screen and pays on their own phone; the screen follows the payment
 * and ends on the same thank-you the self check-in shows. Only the server says that money arrived:
 * a gateway payment is asked about with the gateway, a manual UPI payment waits for the UTR approval.
 * `after` (the welcome message) runs when the screen is closed. */
async function onbShowPayQr(resId, phone, { email = '', after = null } = {}) {
  const hostel_id = ctx().hostelId;
  let r;
  try {
    r = await wfWhenSaved(() => WF.call('onb_link', { hostel_id, res_id: resId }));
    const P = wf.pay = { hostel_id, resId, held: resId.startsWith('signup-'), phone, email, after, url: r.url, amount: Number(r.amount) || 0, demo: !!r.demo, manual: !!r.manual, upi: r.upi || null, orderId: '', utr: '', state: 'wait', polls: 0 };
    // a manual UPI payment has no gateway page: its order is opened now, so the UTR has somewhere to go
    if (P.manual) {
      const o = await WF.call('onb_pay', { hostel_id, res_id: resId });
      if (o.already_paid || o.not_required) P.state = 'paid';
      else { P.orderId = o.order_id; P.amount = Number(o.amount) || P.amount; if (o.utr_pending) { P.state = 'utr'; P.utr = o.utr || ''; } }
    }
  } catch (e) {
    toast(resId.startsWith('signup-') ? t('Fee QR not ready: {m}. Open it again from Residents, under Not added yet.', { m: e.message }) : t('Fee QR not ready: {m}. Open Police verification to send the pay link.', { m: e.message }), 'bad');
    if (after) after(); return;
  }
  const msg = t('Please pay your HostelOS onboarding fee of {a} to complete your registration: {u}', { a: inr(wf.pay.amount), u: r.url });
  wf.payMsg = { phone, msg, url: r.url };
  if (wf.pay.state === 'wait' && !wf.pay.held) { wf.due.set(resId, wf.pay.amount); render(); }
  if (wf.pay.held && wf.pay.state === 'paid') await deskDone(wf.pay);
  onbPayDraw(wf.pay);
  if (wf.pay.state === 'wait') onbPayLater(wf.pay);
}
const onbUpiLink = P => `upi://pay?pa=${encodeURIComponent((P.upi || {}).id || '')}&pn=${encodeURIComponent((P.upi || {}).name || 'RahoMate')}&am=${P.amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent('PV fee ' + String(P.orderId).slice(-6))}`;
function onbPayDraw(P) {
  const amount = inr(P.amount), waiting = `<p class="onbwait" id="onbWait"><i class="onbspin"></i> ${esc(t('Waiting for the payment…'))}</p>`;
  let title = t('Onboarding fee · {a}', { a: amount }), body, foot;
  if (P.state === 'paid' || P.state === 'utr') {
    const paid = P.state === 'paid';
    title = paid ? t('Payment received') : t('Payment details received');
    body = `<div class="onbok">${ico('check')}</div>
      <p class="onbthanks">${esc(paid ? t('Thank you! The payment of {a} has been received. Police verification has started and is completed within 3 weeks.', { a: amount }) : t('Thank you! The payment is checked first. Police verification starts once it is approved.'))}</p>
      ${P.added ? `<p class="onbthanks"><b>${esc(t('{n} is now a resident.', { n: P.added }))}</b></p>` : P.held && !paid ? `<p class="onbthanks">${esc(t('The resident is added after this payment is approved.'))}</p>` : ''}
      ${!paid && P.utr ? `<p class="hint">UTR: <b>${esc(P.utr)}</b></p>` : ''}
      ${P.email ? `<p class="hint">${esc(paid ? t('A confirmation e-mail with the invoice goes to {e}.', { e: P.email }) : t('The confirmation e-mail with the invoice goes to {e} after approval.', { e: P.email }))}</p>` : ''}`;
    foot = btn('Done', 'close', '', 'primary block');
  } else if (P.manual) {
    body = `<div class="onbqr">${qrSvg(onbUpiLink(P), 6)}</div>
      <p><b>${esc(t('Ask the resident to scan this QR with any UPI app and pay {a}.', { a: amount }))}</b></p>
      <p class="hint">UPI ID: <b>${esc((P.upi || {}).id || '')}</b></p>
      <label class="f" for="onbUtr">${esc(t('After paying, type the UTR / transaction ID'))}</label>
      <input class="inp" id="onbUtr" maxlength="30" autocomplete="off" placeholder="412345678901">
      <p class="bad-t" id="onbUtrMsg"></p>`;
    foot = `${btn('Later', 'close')}${btn('Submit UTR', 'onbutr', '', 'primary')}`;
  } else {
    body = `<p><b>${esc(t('Ask the resident to scan this QR with their phone and pay {a}.', { a: amount }))}</b></p>
      <div class="onbqr">${qrSvg(P.url + '&go=1', 6)}</div>
      ${waiting}
      <p class="hint">${esc(t('This screen changes by itself after the payment. The QR stays valid for 30 days.'))}</p>
      ${P.demo ? `<div class="note warn">${esc(t('Demo mode: no money is taken.'))} ${btn('Mark as paid (demo)', 'onbdemopaid', '', 'sm')}</div>` : ''}`;
    foot = `${P.phone ? btn('Send on WhatsApp', 'onbpaywa', '', '', 'wa') : ''}${btn('Copy link', 'onbpaycopy', '', '', 'copy')}${btn('Check now', 'onbcheck', '', 'primary')}`;
  }
  if (P.held && P.state === 'wait') {
    body = `<div class="note warn">${esc(t('The resident is added only after the payment.'))}</div>${body}`;
    foot = btn('Cancel check-in', 'deskcancel', '', 'ghost') + foot;
  }
  sheet(title, `<div class="onbpay" id="onbPay">${body}</div>`, { foot });
  if (P.after) modalOnClose = () => { const f = P.after; P.after = null; if (f) f(); };
}
// on the owner's resident page while the fee is still due (the database keeps r.onboarding up to date)
function onbFeeCard(r) {
  // the database's note reaches this device with the next sync; a fee asked for just now is known before that
  const o = r.onboarding || (wf.due.has(r.id) ? { payment: 'pending', fee: wf.due.get(r.id) } : null);
  if (!isAdmin() || r.status === 'left' || !o || o.payment !== 'pending' || !(Number(o.fee) > 0) || wf.paid.has(r.id)) return '';
  return `<div class="card" style="margin-top:14px"><h3>${ico('shield', 'sm')} ${esc(t('Police verification fee'))}: ${inr(o.fee)}</h3><p class="muted sm">${esc(t('Not paid yet. Show the QR and the resident pays on their own phone.'))}</p>${btn('Collect fee', 'onbcollect', `data-res="${esc(r.id)}" data-p="${esc(phone10(r.phone) || '')}" data-e="${esc(r.email || '')}"`, 'primary block', 'qr')}</div>`;
}
const onbPayOpen = P => wf.pay === P && !!document.getElementById('onbPay');
// asks every few seconds while the screen is open, for about ten minutes
function onbPayLater(P) {
  clearTimeout(P.timer);
  P.timer = setTimeout(async () => { if (!onbPayOpen(P) || P.state !== 'wait') return; await onbPayCheck(P); if (++P.polls < 120 && P.state === 'wait') onbPayLater(P); }, 5000);
}
async function onbPayCheck(P) {
  try {
    const s = await WF.call('onb_status', { hostel_id: P.hostel_id, res_id: P.resId });
    let paid = !!s.onboarding && ['paid', 'waived'].includes(s.onboarding.payment_status);
    // the gateway is asked too: the screen must not depend on its webhook having arrived
    const open = !paid && !P.manual && (s.payments || []).find(p => ['created', 'pending', 'failed', 'cancelled'].includes(p.status));
    if (open) paid = ['paid', 'duplicate'].includes((await WF.call('onb_verify', { order_id: open.id })).status);
    if (paid && P.state !== 'paid' && onbPayOpen(P)) {
      P.state = 'paid'; wf.paid.add(P.resId); wf.due.delete(P.resId); wfDrop();
      if (P.held) await deskDone(P);
      render(); onbPayDraw(P);
    }
  } catch (e) { /* offline or busy: the next round asks again */ }
}
A.onbcheck = async () => {
  const P = wf.pay; if (!P || !onbPayOpen(P)) return;
  await onbPayCheck(P);
  if (P.state === 'wait') toast(t('Not paid yet'));
};
A.onbutr = async () => {
  const P = wf.pay, inp = document.getElementById('onbUtr'), msg = document.getElementById('onbUtrMsg'); if (!P || !inp) return;
  const utr = String(inp.value || '').replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z0-9]{6,30}$/.test(utr)) { msg.textContent = t('Enter the UTR / transaction ID from the UPI app (usually 12 digits).'); return; }
  try {
    const out = await WF.call('onb_utr', { hostel_id: P.hostel_id, res_id: P.resId, order_id: P.orderId, utr });
    P.utr = out.utr || utr; P.state = out.result === 'already_paid' ? 'paid' : 'utr'; wfDrop(); render(); onbPayDraw(P);
  } catch (e) { msg.textContent = e.message; }
};
A.onbdemopaid = async () => { const P = wf.pay; if (!P || !P.demo || CLOUD) return; await WF.call('onb_demo_paid', { hostel_id: P.hostel_id, res_id: P.resId }); await onbPayCheck(P); };
A.onbcollect = el => onbShowPayQr(el.dataset.res, el.dataset.p || '', { email: el.dataset.e || '' });
A.onbpaywa = () => { const m = wf.payMsg; if (m && typeof waOpen === 'function') waOpen(m.phone, m.msg, 'Send pay link'); };
A.onbpaycopy = async () => { const m = wf.payMsg; if (!m) return; try { await navigator.clipboard.writeText(m.url); toast(t('Link copied'), 'ok'); } catch (e) { toast(m.url); } };

async function onbPriorAfterCheckIn(resId, ref, prep) {
  try {
    const out = await onbPriorSubmit(resId, ref, prep);
    wfDrop(); toast(t(out && out.duplicate ? 'Prior police verification saved. This reference ID is also used by another resident — the team will check it.' : 'Prior police verification saved — no onboarding fee'), out && out.duplicate ? 'bad' : 'ok');
  } catch (e) { toast(t('Resident saved, but the police verification certificate was not: {m}. Try again from Police verification.', { m: e.message }), 'bad'); }
}
// One cached answer per screen slot; a new key (other filters) loads again, render() runs when it arrives.
function wfGet(slot, key, fn) {
  const cur = wf.s[slot];
  if (cur && cur.key === key) return cur;
  const s = wf.s[slot] = { key, data: null, error: '', loading: true };
  Promise.resolve().then(fn).then(d => { if (wf.s[slot] === s) s.data = d; }).catch(e => { if (wf.s[slot] === s) s.error = e.message || String(e); })
    .finally(() => { if (wf.s[slot] === s) { s.loading = false; render(); } });
  return s;
}
const wfDrop = prefix => { for (const k of Object.keys(wf.s)) if (!prefix || k.startsWith(prefix)) delete wf.s[k]; };
const wfWait = title => `${head(title)}<div class="stack"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>`;
const wfErr = (title, msg) => `${head(title)}<div class="card">${empty('Could not load', msg, btn('Try again', 'wfreload'))}</div>`;
A.wfreload = () => { wfDrop(); render(); };
const wfRun = async (fn, ok) => { try { const out = await fn(); if (ok) toast(t(ok), 'ok'); wfDrop(); render(); return out; } catch (e) { toast(e.message || String(e), 'bad'); return null; } };
const isoDay = ts => (ts ? String(ts).slice(0, 10) : '');
const dt = ts => (ts ? fmtDate(isoDay(ts)) : '—');
// table cells keep short values on one line (the table scrolls sideways on a phone instead of squeezing them)
// a floor stored as "1" reads "Floor 1"; one stored as "Floor 1" or "1st" is shown as it is
const floorL = f => (f ? (/^[0-9]{1,3}$|^[A-Z]$/i.test(String(f)) ? t('Floor {f}', { f }) : String(f)) : '');
const nw = h => `<span style="white-space:nowrap">${h}</span>`;

/* ===================================================================== labels */
const PVC = {
  not_started: ['Waiting for resident', ''], form_pending: ['Waiting for resident', ''], documents_pending: ['Waiting for resident', ''],
  submitted: ['New application', 'info'], under_verification: ['With police', 'info'], approved: ['Approved', 'ok'],
  rejected: ['Rejected', 'bad'], resubmission_required: ['Sent back', 'bad'],
};
const PAYC = { paid: ['Paid', 'ok'], waived: ['Waived', 'info'], waived_prior_pv: ['No fee: prior PV', 'acc'], pending: ['Fee pending', 'warn'], not_required: ['No fee', ''], created: ['Started', ''], failed: ['Failed', 'bad'], cancelled: ['Cancelled', ''], expired: ['Expired', ''], duplicate: ['Duplicate — refund', 'bad'] };
const LEADC = { new: ['New', 'info'], contacted: ['Contacted', 'acc'], interested: ['Interested', 'warn'], follow_up: ['Follow-up', 'warn'], converted: ['Converted', 'ok'], lost: ['Lost', 'bad'] };
const pvBadge = s => badge(...(PVC[s] || [s || '—', '']));
const payBadge = s => (s ? badge(...(PAYC[s] || [s, ''])) : '');
const leadBadge = s => badge(...(LEADC[s] || [s, '']));
const stepBadge = (ok, l) => `<span class="badge ${ok ? 'ok' : 'warn'}">${ok ? ico('check', 'sm') : ico('clock', 'sm')} ${esc(t(l))}</span>`;
const ID_TYPES = [{ v: 'aadhaar', l: 'Aadhaar' }, { v: 'passport', l: 'Passport' }, { v: 'voter_id', l: 'Voter ID' }, { v: 'driving_licence', l: 'Driving licence' }, { v: 'pan', l: 'PAN' }, { v: 'other', l: 'Other' }];
const FORM_ROWS = [['name', 'Full name'], ['father_name', "Father's name"], ['mother_name', "Mother's name"], ['gender', 'Gender'], ['dob', 'Date of birth'], ['mobile', 'Mobile'], ['alt_mobile', 'Alternate mobile'], ['email', 'E-mail'], ['occupation', 'College / occupation'], ['permanent_address', 'Permanent address'], ['police_station', 'Area police station'], ['district', 'District'], ['state', 'State'], ['current_address', 'Current address'], ['previous_address', 'Previous address'], ['id_type', 'ID type'], ['id_ref', 'ID number'], ['emergency_name', 'Parent / guardian'], ['emergency_relation', 'Relation'], ['emergency_phone', 'Parent / guardian mobile'], ['stay_from', 'Staying from'], ['purpose', 'Purpose of stay']];
// The ID number is shown in full only to the team and the resident; the owner sees the last 4 digits.
const maskId = v => (v && String(v).length > 4 ? 'XXXX' + String(v).slice(-4) : v || '');

/* ===================================================================== shared: where one resident stands
 * The same rule as the server (api/_verification.js pvStage): category + stage, read from the fee and PV status. */
function pvStageOf(v, o, utrSent) {
  const tab = v.prior_verified ? 'prior' : o && o.payment_status === 'pending' && v.status !== 'approved' ? 'fee' : 'paid';
  let stage;
  if (v.status === 'approved') stage = 'approved';
  else if (v.status === 'rejected' || v.status === 'resubmission_required') stage = 'rejected';
  else if (tab === 'fee') stage = utrSent ? 'utr' : 'fee_due';
  else if (tab === 'prior') stage = 'review';
  else if (v.status === 'under_verification') stage = 'police';
  else if (v.status === 'submitted') stage = 'apply';
  else stage = 'waiting';
  return { tab, stage };
}
const PV_STAGE = { fee_due: ['Fee pending', 'warn'], utr: ['Payment to check', 'warn'], waiting: ['Waiting for resident', ''], apply: ['New application', 'info'], police: ['With police', 'info'], review: ['To review', 'info'], approved: ['Approved', 'ok'], rejected: ['Sent back / rejected', 'bad'] };
const PV_NEXT = { fee_due: 'Send a fee reminder', utr: 'Check the UTR and approve the payment', waiting: 'Form or photos still to come', apply: 'Apply to police, save the number', police: 'Add certificate or reference number', review: 'Check certificate, approve or reject', approved: 'Done', rejected: 'Waiting for corrected papers' };
const stageBadge = s => badge(...(PV_STAGE[s] || [s || '—', '']));
const PV_TABS_UI = [['fee', 'Fee pending'], ['paid', 'Fee paid'], ['prior', 'Already verified']];
const PV_CHIPS = {
  fee: [['all', 'All'], ['fee_due', 'Not paid'], ['utr', 'Payment to check']],
  paid: [['all', 'All'], ['new', 'New'], ['police', 'With police'], ['approved', 'Approved'], ['rejected', 'Sent back']],
  prior: [['all', 'All'], ['review', 'To review'], ['approved', 'Approved'], ['rejected', 'Rejected']],
};
const chipCount = (c, k) => (k === 'all' ? c.total : k === 'new' ? (c.apply || 0) + (c.waiting || 0) : c[k]) || 0;

/* ===================================================================== files: view, download (iPhone too) */
async function urlToBlob(url, mime) {
  if (/^data:/.test(url)) {   // demo mode: the security policy does not let fetch() read data: addresses
    const bin = atob(url.slice(url.indexOf(',') + 1)), buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return new Blob([buf], { type: mime });
  }
  const r = await fetch(url);
  if (!r.ok) throw new AppError('Could not open the file. Please try again.');
  return new Blob([await r.blob()], { type: mime });
}
async function pvOpenDoc(el, save) {
  try {
    const r = await WF.call('pv_doc_url', { doc_id: el.dataset.doc, download: save });
    const blob = await urlToBlob(r.url, r.mime);
    if (save) return saveBlob(blob, fileNameFor(el.dataset.l, r.mime));
    docView(URL.createObjectURL(blob), el.dataset.l || t('Document'), r.mime);
  } catch (e) { toast(e.message, 'bad'); }
}

/* ===================================================================== shared: the PV list (owner, agent) */
function hostelsFor(role) {
  if (role === 'super') return Store.hostels.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (role === 'agent') return (Store.agentHostels || []);
  if (role === 'owner') { const orgs = Store.members.filter(m => ['owner', 'manager'].includes(m.role)); return Store.hostels.filter(h => orgs.some(m => m.org_id === h.org_id && (!m.hostel_id || m.hostel_id === h.id))); }
  return [];
}
function pvList(page, role, title, after = '') {
  const F = k => curFlt(page + k, '');
  const base = { group: curFlt(page + 'g', 'all'), hostel_id: F('h') || (role === 'owner' ? ctx().hostelId : ''), q: ui.q[page + 'q'] || '' };
  const sig = JSON.stringify(base);
  if (wf.last[page] !== sig) { wf.last[page] = sig; ui.flt[page + 'o'] = 0; }
  const params = { ...base, offset: +F('o') || 0, limit: 50 };
  const s = wfGet('pvl:' + page, JSON.stringify(params), () => WF.call('pv_list', params));
  if (s.error) return wfErr(title, s.error);
  if (s.data) wf.last[page + 'd'] = s.data;
  const d = s.data || wf.last[page + 'd'];   // the old list stays while the new one loads (the search box keeps its focus)
  if (!d) return wfWait(title);
  const c = d.counts || {}, hs = hostelsFor(role);
  const cols = [
    { h: 'Resident', f: r => `<div class="row nw" style="gap:10px;min-width:0">${avatar(r.resident_name || '?')}<div style="min-width:0"><button type="button" class="pvname" data-act="go" data-to="${page}/${r.id}">${esc(r.resident_name || '—')}</button>${r.prior_verified ? ` <span class="badge acc">${esc(t('Already verified'))}</span>` : ''}<div class="muted sm">${esc(r.request_no)}${r.resident_phone ? ' · ' + esc(r.resident_phone) : ''}</div></div></div>` },
    ...(hs.length > 1 ? [{ h: 'PG', f: r => nw(esc(r.hostel_name)) }] : []),
    { h: 'Room', f: r => nw(esc(r.room_no ? `${r.room_no}${r.bed ? '-' + r.bed : ''}` : t('No bed yet'))) },
    { h: 'Status', f: r => pvBadge(r.status) },
    { h: '', acts: true, f: r => (role === 'owner' && r.status === 'approved' ? btn('Certificate', 'pvcert', `data-id="${r.id}"`, 'sm', 'eye') : '') + btn('Open', 'go', `data-to="${page}/${r.id}"`, 'sm primary') },
  ];
  const pager = d.total > 50 ? `<div class="row" style="justify-content:center;gap:10px;margin-top:12px">${params.offset > 0 ? btn('Previous', 'flt', `data-key="${page}o" data-v="${Math.max(0, params.offset - 50)}"`, 'sm') : ''}<span class="muted sm">${params.offset + 1}–${Math.min(d.total, params.offset + 50)} / ${d.total}</span>${params.offset + 50 < d.total ? btn('Next', 'flt', `data-key="${page}o" data-v="${params.offset + 50}"`, 'sm') : ''}</div>` : '';
  return `${head(title, t('{n} residents', { n: c.total || 0 }))}${after}
    ${chips(page + 'g', [['all', 'All'], ['pending', 'In progress'], ['completed', 'Approved'], ['rejected', 'Sent back / rejected']], 'all')}
    <div class="tool">${hs.length > 1 && role !== 'owner' ? `<select class="hsel" data-flt="${page}h" aria-label="${esc(t('PG'))}"><option value="">${esc(t('All PGs'))}</option>${hs.map(h => `<option value="${h.id}" ${h.id === base.hostel_id ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select>` : ''}
      ${searchBox(page + 'q', 'Search name or mobile')}<span class="sp"></span>${btn('', 'wfreload', `aria-label="${esc(t('Refresh'))}"`, 'sm', 'sync')}</div>
    ${table(cols, d.rows || [], { key: page, per: 50, emptyT: 'No residents here', empty: 'They appear when a resident registers.' })}${pager}`;
}

/* ===================================================================== e-mails the admin sends */
const MAIL_L = { fee: 'Send fee reminder', approved: 'Send approval e-mail', rejected: 'Send rejection e-mail' };
const mailSent = (emails, kind, changedAt) => { const at = (emails || {})[kind]; return at && (kind === 'fee' ? Date.now() - Date.parse(at) < 864e5 : !changedAt || Date.parse(at) >= Date.parse(changedAt)) ? at : null; };
async function pvMailSend(ids, kind) {
  const all = [];
  for (let i = 0; i < ids.length; i += 5) {
    if (ids.length > 5) toast(t('Sending {a} of {b}…', { a: Math.min(i + 5, ids.length), b: ids.length }));
    try { all.push(...(await WF.call('pv_email', { kind, ids: ids.slice(i, i + 5) })).results); }
    catch (e) { all.push(...ids.slice(i, i + 5).map(() => ({ ok: false, name: '', reason: e.message }))); }
  }
  wfDrop(); wf.sel.clear(); render();
  const ok = all.filter(x => x.ok).length, bad = all.filter(x => !x.ok);
  if (!bad.length) return toast(t('{n} e-mail(s) sent', { n: ok }), 'ok');
  setTimeout(() => sheet(t('{a} sent, {b} not sent', { a: ok, b: bad.length }), group('', bad.map(x => li({ icon: 'alert', ic: 'warn', t: x.name || '—', d: t(x.reason || ''), chev: false })).join(''))), 50);
}
// one resident: show the words first; many: ask once
async function pvMailAsk(ids, kind) {
  let p; try { p = (await WF.call('pv_email', { kind, ids: ids.slice(0, 1), preview: true })).results[0]; } catch (e) { return toast(e.message, 'bad'); }
  if (!p || (!p.ok && ids.length === 1)) return toast(t((p && p.reason) || 'This e-mail cannot be sent'), 'bad');
  const body = p.ok ? `<div class="pvmail"><p class="muted sm">${esc(t('To'))}: ${esc(ids.length > 1 ? t('{n} residents', { n: ids.length }) : p.to)}</p><p><b>${esc(p.subject)}</b></p>${p.lines.map(l => `<p>${esc(l)}</p>`).join('')}${p.qr ? `<p class="muted sm">${ico('link', 'sm')} ${esc(t('A QR code and button are included.'))}</p>` : ''}</div>`
    : `<p>${esc(t('Send to {n} residents? Anyone who cannot receive it is listed afterwards.', { n: ids.length }))}</p>`;
  confirmBox(body, () => pvMailSend(ids, kind), 'Send e-mail');
}
A.pvmail = el => pvMailAsk([el.dataset.id], el.dataset.k);

/* ===================================================================== shared: one verification */
function pvSteps(tab, stage) {
  const steps = tab === 'prior' ? ['Registered', 'Certificate received', 'Your review', 'Approved'] : ['Registered', tab === 'fee' ? 'Fee payment' : 'Fee done', 'Police application', 'With police', 'Approved'];
  const at = stage === 'approved' ? steps.length : tab === 'prior' ? 2 : ({ fee_due: 1, utr: 1, waiting: 2, apply: 2, police: 3, rejected: 2 })[stage] || 2;
  return `<ol class="pvsteps">${steps.map((l, i) => `<li class="${i < at ? 'done' : i === at ? (stage === 'rejected' ? 'bad' : 'now') : ''}"><i></i><span>${esc(t(l))}</span></li>`).join('')}</ol>`;
}
// An uploaded certificate, shown as a file: what it is, when it came, view and download.
// (No picture thumbnail: fetching the file is logged, so it is opened only when asked.)
function certFile(doc, v, label, removable) {
  const kind = doc.mime === 'application/pdf' ? 'PDF' : doc.mime === 'image/png' ? 'PNG' : doc.mime === 'image/webp' ? 'WEBP' : 'JPG';
  const attrs = `data-doc="${doc.id}" data-l="${esc(`${v.resident_name || ''} ${label}`)}"`;
  const icon = (act, name, ic) => `<button type="button" class="pvfile-i" data-act="${act}" ${attrs} aria-label="${esc(t(name))}" title="${esc(t(name))}">${ico(ic)}</button>`;
  return `<div class="pvfile">
    <button type="button" class="pvfile-open" data-act="pvdocview" ${attrs}>
      <span class="pvfile-pg ${kind === 'PDF' ? 'pdf' : ''}" aria-hidden="true">${ico('file')}<b>${kind}</b></span>
      <span class="pvfile-t"><b>${esc(t(label))}</b><small>${esc(t('Uploaded {d}', { d: dt(doc.created_at) }))}</small></span>
    </button>
    <div class="pvfile-a">${icon('pvdocview', 'View', 'eye')}${removable ? icon('pvdocx', 'Remove', 'x') : ''}</div>
  </div>`;
}
const certDrop = v => `<button type="button" class="pvdrop" data-act="pvdocup" data-id="${v.id}" data-type="police_certificate" data-accept="image/jpeg,image/png,image/webp,application/pdf"><span class="pvdrop-i">${ico('upload')}</span><span class="pvfile-t"><b>${esc(t('Upload certificate'))}</b><small>${esc(t('PDF, JPG or PNG, up to 3 MB'))}</small></span></button>`;
// The one card that says what to do now, with only the buttons that fit this stage.
function pvNext(d) {
  const v = d.verification, o = d.onboarding || {}, role = d.role, stage = d.stage, prior = d.tab === 'prior';
  const team = role === 'super' || role === 'agent', sup = role === 'super', at = `data-id="${v.id}"`;
  const cert = d.documents.find(x => x.doc_type === 'police_certificate' && x.status !== 'replaced');
  const prior0 = d.documents.find(x => x.doc_type === 'prior_certificate' && x.status !== 'replaced');
  const card = (title, text, extra = '') => `<div class="card pvnext ${stage === 'approved' ? 'ok' : stage === 'rejected' ? 'bad' : ''}"><h3>${esc(t(title))}</h3>${text ? `<p>${esc(t(text))}</p>` : ''}${extra}</div>`;
  const acts = html => (html ? `<div class="pvacts">${html}</div>` : '');
  const reason = v.resident_remarks && stage === 'rejected' ? `<div class="note warn">${ico('chat', 'sm')} ${esc(v.resident_remarks)}</div>` : '';
  if (role === 'resident') {
    const msg = { fee_due: 'Pay the fee to start your police verification.', utr: 'Your payment is being checked.', waiting: 'Fill the form and upload your photos below.', apply: 'We have your details. The team will apply to the police.', police: 'Your application is with the police.', review: 'The team is checking your certificate.', approved: 'Your police verification is approved.', rejected: 'Please correct the papers below.' }[stage];
    const ref = v.police_ref_no || v.prior_ref_no, done = d.documents.find(x => x.doc_type === (d.tab === 'prior' ? 'prior_certificate' : 'police_certificate') && x.status !== 'replaced');
    return card(PV_STAGE[stage][0], msg, reason + (stage === 'approved' ? (ref ? `<p class="pvref">${esc(t('Reference ID'))}: <b>${esc(ref)}</b></p>` : '') + (done ? certFile(done, v, d.tab === 'prior' ? 'Previous certificate' : 'Police certificate') : '') : ''));
  }
  if (role === 'owner') return card(PV_STAGE[stage][0], stage === 'approved' ? 'Police verification is complete.' : 'The RahoMate team is handling this. Nothing for you to do.');
  const mail = kind => {
    if (!sup) return '';
    const sent = mailSent(d.emails, kind, v.status_changed_at);
    return sent ? `<span class="badge ok">${ico('check', 'sm')} ${esc(t('E-mail sent {d}', { d: fmtTs(sent) }))}</span>` : btn(MAIL_L[kind], 'pvmail', `${at} data-k="${kind}"`, 'primary', 'chat');
  };
  const back = label => btn(label, 'pvreject', at, 'bad', 'x');
  const approve = label => btn(label, 'pvapprove', at, 'primary', 'check');
  const applyBox = label => `<form class="pvapply" data-pvapply="${v.id}"><input name="ref" maxlength="60" autocomplete="off" value="${esc(v.police_ref_no || '')}" placeholder="${esc(t('Police application number'))}" aria-label="${esc(t('Police application number'))}"><button type="submit" class="btn primary">${esc(t(label))}</button></form>`;
  const refLine = v.police_ref_no ? `<p class="pvref">${esc(t('Police number'))}: <b>${esc(v.police_ref_no)}</b></p>` : '';
  if (stage === 'fee_due') return card('Fee not paid yet', 'The resident moves to "Fee paid" by itself once the payment is confirmed.', acts(mail('fee') + (sup ? btn('Waive fee', 'onbwaive', `data-id="${o.id}"`, 'ghost') : '')));
  if (stage === 'utr') return card('Payment to check', 'The resident sent a UTR. Match it in your bank app, then approve it.', acts(sup ? btn('Open UPI approvals', 'pvupi', '', 'primary', 'rupee') : ''));
  if (stage === 'waiting') return card('Waiting for the resident', 'The form or the photos are still missing. You can also add them yourself below.', acts(v.form_submitted_at ? '' : btn('Fill the form', 'pvform', at, 'primary', 'edit')));
  if (stage === 'apply') return card('Next: apply to the police', 'Check the details and photos below. Apply to the police, then save the application number here.', applyBox('Save number') + acts(back('Send back')));
  if (stage === 'police') {
    // the certificate, the reference number, or both: either one is enough to approve
    const appNo = v.police_ref_no ? `<p class="pvref">${esc(t('Application number'))}: <b>${esc(v.police_ref_no)}</b></p>` : '';
    const file = `<div class="pvfield"><span>${esc(t('Police verification certificate'))}</span></div>${cert ? certFile(cert, v, 'Police certificate', true) : certDrop(v)}`;
    if (!sup) return card('Waiting for the police', 'When the police certificate arrives, upload it here.', appNo + file + acts(back('Send back')));
    return card('Waiting for the police', 'Add the certificate, the reference number, or both. Either one is enough to approve.', `${appNo}
      <label class="pvfield"><span>${esc(t('Police verification reference number'))}</span><input data-pvrefin="${v.id}" maxlength="60" autocomplete="off" value="${esc(wf.refDraft[v.id] || '')}" placeholder="${esc(t('Optional with a certificate'))}"></label>
      ${file}
      ${acts(approve('Approve') + back('Send back'))}`);
  }
  if (stage === 'review') {
    const blocked = !v.form_submitted_at;
    return card('Next: check and decide', 'This resident says police verification is already done. No fee is charged.',
      `<p class="pvref">${esc(t('Reference ID'))}: <b>${esc(v.prior_ref_no || '—')}</b></p>${v.prior_ref_dup ? `<div class="note warn">${ico('alert', 'sm')} ${esc(t('This reference ID is also used by another resident. Check before approving.'))}</div>` : ''}${blocked ? `<div class="note warn">${esc(t('The form is not filled yet. Fill it before approving.'))}</div>` : ''}
      ${prior0 ? certFile(prior0, v, 'Previous certificate') : `<div class="note warn">${esc(t('No certificate on file.'))}</div>`}
      ${acts((blocked ? btn('Fill the form', 'pvform', at, '', 'edit') : '') + (sup ? approve('Approve') + btn('Reject', 'pvreject', at, 'bad', 'x') : ''))}`);
  }
  if (stage === 'approved') return card('Approved', v.res_id ? 'Police verification is complete.' : 'The application is now in the owner’s Approvals, to review.', refLine + (prior ? (prior0 ? certFile(prior0, v, 'Previous certificate') : '') : cert ? certFile(cert, v, 'Police certificate') : '') );
  // sent back / rejected
  if (v.status === 'rejected') return card('Rejected', 'The resident can register again with the PG\'s QR.', reason + acts(mail('rejected')));
  return card('Sent back to the resident', 'When the corrected papers are in, continue here.', reason + (prior ? acts(mail('rejected') + (sup ? approve('Approve') : '')) : applyBox('Save number') + acts(mail('rejected'))));
}
function pvDetail(page, id, back) {
  const s = wfGet('pvd:' + id, id, () => WF.call('pv_get', { id }));
  if (s.error) return wfErr('Police verification', s.error);
  if (!s.data) return wfWait('Police verification');
  const d = s.data, v = d.verification, role = d.role, o = d.onboarding || {}, h = d.hostel || {}, f = v.form || {};
  const team = role === 'super' || role === 'agent';
  const locked = ['approved', 'under_verification'].includes(v.status) && role !== 'super';
  const canForm = ['resident', 'agent', 'super'].includes(role) && !locked && v.status !== 'rejected';
  const canUp = team || (role === 'resident' && !locked);
  const at = `data-id="${v.id}"`;
  const docsOf = code => d.documents.filter(x => x.doc_type === code && x.status !== 'replaced');
  // only what this verification needs: compulsory photos, the certificate(s), and anything already uploaded
  // a certificate already shown in the card above is not listed again
  const inCard = team || (role === 'resident' && d.stage === 'approved') ? (d.tab === 'prior' ? (['review', 'approved'].includes(d.stage) ? 'prior_certificate' : '') : d.stage === 'police' ? 'police_certificate' : d.stage === 'approved' && docsOf('police_certificate').length ? 'police_certificate' : '') : '';
  const types = d.types.filter(x => {
    const has = docsOf(x.code).length > 0;
    if (x.code === inCard) return false;
    if (x.code === 'police_certificate') return has || (team && d.tab === 'paid' && ['police', 'approved'].includes(d.stage));
    if (x.party !== 'resident') return false;
    if (x.code === 'prior_certificate') return has || !!v.prior_verified;
    return has || (x.mandatory && !v.prior_verified);
  });
  const docRow = ty => {
    const cur = docsOf(ty.code)[0], st = cur ? cur.status : 'missing';
    const upOk = ty.party === 'official' ? team : canUp;
    const acts = (cur ? btn('View', 'pvdocview', `data-doc="${cur.id}" data-l="${esc(ty.label)}"`, 'sm', 'eye') + btn('Download', 'pvdocdl', `data-doc="${cur.id}" data-l="${esc(`${v.resident_name || ''} ${ty.label}`)}"`, 'sm', 'download') : '') +
      (upOk ? btn(cur ? 'Replace' : 'Upload', 'pvdocup', `${at} data-type="${ty.code}" data-accept="${esc(ty.accept)}"`, `sm ${!cur || st === 'rejected' ? 'primary' : 'ghost'}`, 'upload') : '');
    return `<div class="pvdoc"><div class="pvdoc-t"><b>${esc(t(ty.label))}</b><span>${badge(cur ? (st === 'rejected' ? 'Rejected' : 'Uploaded') : ty.code === 'police_certificate' ? 'Not added' : 'Missing', cur ? (st === 'rejected' ? 'bad' : 'ok') : ty.code === 'police_certificate' ? '' : 'warn')}${cur ? ' ' + esc(dt(cur.created_at)) : ''}${cur && cur.remarks ? ' · ' + esc(cur.remarks) : ''}</span></div><div class="pvdoc-a">${acts}</div></div>`;
  };
  const formRows = FORM_ROWS.filter(([k]) => f[k]).map(([k, l]) => `<dt>${esc(t(l))}</dt><dd>${esc(k === 'id_ref' && role === 'owner' ? maskId(f[k]) : k === 'id_type' ? (ID_TYPES.find(x => x.v === f[k]) || {}).l || f[k] : k === 'dob' || k === 'stay_from' ? fmtDate(f[k]) : f[k])}</dd>`).join('');
  const contact = [o.resident_phone ? `<a href="tel:${esc(o.resident_phone)}">${esc(o.resident_phone)}</a>` : '', o.resident_email ? esc(o.resident_email) : ''].filter(Boolean).join(' · ');
  const room = v.room_no ? `${t('Room')} ${v.room_no}${v.bed ? '-' + v.bed : ''}` : t('No bed yet');
  return `<div class="row" style="margin:6px 0 10px">${btn(back.l, 'go', `data-to="${back.to}"`, 'ghost sm', 'back')}<span class="sp"></span>${btn('Print form', 'pvprint', at, 'sm', 'print')}</div>
    <div class="pvpage">
    ${role === 'resident' ? '' : `${head(v.resident_name || t('Resident'), `${esc(v.request_no)} · ${stageBadge(d.stage)}`)}
    <p class="pvwho">${esc(h.name || '')} · ${esc(room)}${contact ? '<br>' + contact : ''}</p>`}
    ${pvSteps(d.tab, d.stage)}
    ${pvNext(d)}
    ${types.length ? `<div class="group-t">${esc(t('Documents'))}</div><div class="group">${types.map(docRow).join('')}</div>` : ''}
    <details class="card pvform" ${role === 'resident' || d.stage === 'apply' ? 'open' : ''}><summary>${esc(t('Resident details'))}${v.form_submitted_at ? ` <span class="muted sm">· ${esc(t('submitted {d}', { d: dt(v.form_submitted_at) }))}</span>` : ''}</summary>
      ${formRows ? `<dl class="kv">${formRows}</dl>` : `<p class="muted">${esc(t('The form has not been filled yet.'))}</p>`}${canForm ? `<div style="margin-top:10px">${btn(v.form_submitted_at ? 'Edit form' : 'Fill the form', 'pvform', at, 'sm', 'edit')}</div>` : ''}</details>
    </div>`;
}
const pvData = id => ((wf.s['pvd:' + id] || {}).data) || null;
A.pvupi = () => { ui.tab.onbt = 'upi'; go('admin-onb'); };
document.addEventListener('submit', e => {
  const form = e.target && e.target.closest && e.target.closest('form[data-pvapply]'); if (!form) return;
  e.preventDefault();
  const ref = form.elements.ref.value.trim();
  if (ref.length < 3) return toast(t('Enter the police application number'), 'bad');
  wfRun(() => WF.call('pv_decide', { id: form.dataset.pvapply, decision: 'apply', ref_no: ref }), 'Saved — now waiting for the police');
});
A.pvapprove = async el => {
  const d = pvData(el.dataset.id); if (!d || wf.busy) return;
  const v = d.verification;
  const typed = String(wf.refDraft[v.id] || '').trim(), hasCert = d.documents.some(x => x.doc_type === 'police_certificate' && x.status !== 'replaced');
  if (d.stage === 'police' && !hasCert && typed.length < 3) {
    const box = $(`[data-pvrefin="${v.id}"]`); if (box) box.focus();
    return toast(t('Upload the certificate or enter the reference number'), 'bad');
  }
  wf.busy = true;
  try {
    const out = await WF.call('pv_decide', { id: v.id, decision: 'approve', ref_no: typed });
    delete wf.refDraft[v.id];
    wfDrop(); render();
    toast(out.note ? t(out.note) : out.sent_to_owner ? t('Approved — {n} is now in the owner’s Approvals ({pg})', { n: v.resident_name || '', pg: (d.hostel || {}).name || '' }) : t('Approved'), out.note ? 'bad' : 'ok');
  } catch (e) { toast(e.message, 'bad'); }
  finally { wf.busy = false; }
};
A.pvdocx = el => confirmBox(esc(t('Remove this certificate? You can upload another one.')), () => wfRun(() => WF.call('pv_doc_remove', { doc_id: el.dataset.doc }), 'Removed'), 'Remove');
document.addEventListener('input', e => { const el = e.target; if (el && el.dataset && el.dataset.pvrefin) wf.refDraft[el.dataset.pvrefin] = el.value; });
A.pvreject = el => {
  const d = pvData(el.dataset.id); if (!d) return;
  const v = d.verification, final = d.role === 'super' && d.tab === 'prior' && !v.res_id;
  formModal({
    title: d.tab === 'prior' ? 'Reject verification' : 'Send back to resident', submit: d.tab === 'prior' ? 'Reject' : 'Send back', danger: true,
    note: esc(t(final ? 'The resident can register again with the PG\'s QR.' : 'The resident corrects the papers and sends them again. No new fee.')),
    fields: [
      { name: 'why', label: 'Reason (the resident sees this)', required: true, maxlength: 500, full: true, plain: true },
      ...(d.role === 'super' ? [{ name: 'mail', label: 'Also e-mail this reason to the resident', type: 'checkbox', value: true, full: true }] : []),
    ],
    onSubmit: async x => {
      try { await WF.call('pv_decide', { id: v.id, decision: 'reject', remarks: x.why }); } catch (e) { return e.message; }
      wfDrop(); toast(t(d.tab === 'prior' ? 'Rejected' : 'Sent back'), 'ok'); closeModal(); render();
      if (x.mail) await pvMailSend([v.id], 'rejected');
      return false;
    },
  });
};

/* ----- document actions */
function pickFile(accept) {
  return new Promise(res => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept || 'image/*,application/pdf'; i.onchange = () => res((i.files && i.files[0]) || null); i.click(); });
}
async function pvUpload(file, o) {
  let blob = file;
  if (/^image\//.test(file.type)) blob = await compressImage(file, /photo/.test(o.doc_type) ? 480 : 1400, 0.72);
  else if (file.type !== 'application/pdf') throw new AppError('Upload a photo (JPG, PNG, WebP) or a PDF');
  if (!blob || blob.size > 3 * 1024 * 1024) throw new AppError('The file is too large (max 3 MB)');
  if (!CLOUD) {
    if (blob.size > 600e3) throw new AppError('Demo mode keeps only small files. Choose a file under 600 KB.');
    return DemoWF.run('pv_doc_demo', { ...o, mime: blob.type, data: await fileToDataURL(blob) });
  }
  const u = await WF.call('pv_upload_url', { ...o, mime: blob.type, size: blob.size });
  let r;
  try { r = await fetch(u.url, { method: 'PUT', headers: { 'Content-Type': blob.type, 'x-upsert': 'false', apikey: CFG.SUPABASE_ANON_KEY }, body: blob }); }
  catch (e) { throw new AppError('Upload failed — check your internet connection.'); }
  if (!r.ok) throw new AppError(`Upload failed (${r.status}). Please try again.`);
  return WF.call('pv_doc_register', { ticket: u.ticket });
}
A.pvdocup = async el => {
  const f = await pickFile(el.dataset.accept); if (!f) return;
  toast(t('Uploading…'));
  await wfRun(() => pvUpload(f, { id: el.dataset.id || null, hostel_id: el.dataset.h || null, doc_type: el.dataset.type }), 'Uploaded');
};
A.pvdocview = el => pvOpenDoc(el, false);
A.pvdocdl = el => pvOpenDoc(el, true);

/* ----- the certificate viewer ("View certificate"). Image inline, PDF inline through a local copy,
 * Download through the audited route. Read-only for owners. */
A.pvcert = async el => {
  let r; try { r = await WF.call('pv_cert_view', { id: el.dataset.id }); } catch (e) { return toast(e.message, 'bad'); }
  const title = `${t('Police verification certificate')} · ${r.resident_name || ''}`;
  const info = `<div class="row wrap" style="gap:6px;margin-bottom:10px">${pvBadge(r.status)}${r.prior_ref_no ? `<span class="muted sm">${esc(t('Reference ID'))}: <b>${esc(r.prior_ref_no)}</b></span>` : ''}${r.prior_ref_dup ? `<span class="badge bad">${esc(t('Ref ID reused'))}</span>` : ''}</div>`;
  if (r.none) return sheet(title, `${info}<div class="card">${empty('No certificate yet', 'The certificate appears here once the resident or the verification team uploads it.')}</div>`);
  const isPdf = r.mime === 'application/pdf';
  sheet(title, `${info}<div class="pvcert-view" id="pvcertv">${isPdf ? '<div class="spin"></div>' : `<img src="${esc(r.url)}" alt="${esc(t('Certificate'))}">`}</div>`,
    { foot: `<button class="btn primary" data-act="pvcertdl" data-doc="${r.doc_id}" data-n="${esc(r.resident_name || '')}">${ico('download', 'sm')} ${esc(t('Download'))}</button>` });
  if (isPdf) {
    const box = $('#pvcertv'); if (!box) return;
    try {
      const fr = document.createElement('iframe'); fr.title = t('Certificate'); fr.src = URL.createObjectURL(await urlToBlob(r.url, r.mime));
      box.innerHTML = ''; box.appendChild(fr);
    } catch (e) { box.innerHTML = `<p class="hint">${esc(t('The PDF cannot be shown here. Use Download.'))}</p>`; }
  }
};
A.pvcertdl = el => pvOpenDoc({ dataset: { doc: el.dataset.doc, l: `${el.dataset.n || ''} police certificate` } }, true);

/* ----- the PV form */
A.pvform = el => {
  const d = pvData(el.dataset.id); if (!d) return;
  const f = { ...(d.verification.form || {}) }, h = d.hostel || {};
  const me = isResident() && typeof meRes === 'function' ? meRes() : null;
  if (me) { f.gender = f.gender || me.gender; f.dob = f.dob || me.dob; f.police_station = f.police_station || me.policeStation; f.district = f.district || me.district; f.state = f.state || me.state; f.emergency_name = f.emergency_name || me.guardian; f.emergency_phone = f.emergency_phone || me.guardianPhone; f.emergency_relation = f.emergency_relation || me.guardianRelation; f.name = f.name || me.name; f.mobile = f.mobile || me.phone; f.email = f.email || me.email; f.permanent_address = f.permanent_address || me.address; f.id_ref = f.id_ref || me.idNo; f.occupation = f.occupation || me.college; f.stay_from = f.stay_from || me.checkIn; f.father_name = f.father_name || me.guardian; }
  f.current_address = f.current_address || [h.name, d.verification.room_no ? `${t('Room')} ${d.verification.room_no}` : '', h.address, h.city].filter(Boolean).join(', ');
  const fl = (name, label, extra = {}) => ({ name, label, value: f[name] || '', ...extra });
  formModal({
    title: 'Police verification form', submit: 'Save', wide: true,
    note: t('Fields with * are needed to submit. You can save and finish later.'),
    fields: [
      { type: 'section', label: 'Resident' }, fl('name', 'Full name *', { maxlength: 80 }), fl('father_name', "Father's name *", { maxlength: 80, plain: true }),
      fl('gender', 'Gender *', { type: 'select', options: GENDER_OPTS, placeholder: 'Choose…' }), fl('dob', 'Date of birth *', { type: 'date' }), fl('mobile', 'Mobile *', { type: 'tel' }), fl('alt_mobile', 'Alternate mobile', { type: 'tel' }), fl('email', 'E-mail', { type: 'email' }), fl('occupation', 'College / occupation', { maxlength: 120 }),
      { type: 'section', label: 'Addresses' }, fl('permanent_address', 'Permanent address *', { full: true, maxlength: 300 }),
      fl('police_station', 'Area police station *', { maxlength: 80, plain: true }), fl('district', 'District *', { maxlength: 60, plain: true }), fl('state', 'State *', { type: 'select', options: pvStateOpts(), placeholder: 'Choose…' }),
      fl('current_address', 'Current address', { full: true, maxlength: 300 }),
      { type: 'section', label: 'Identity' }, fl('id_type', 'ID type *', { type: 'select', options: ID_TYPES }), fl('id_ref', 'ID number *', { maxlength: 30, plain: true }),
      { type: 'section', label: 'Parent / guardian' }, fl('emergency_relation', 'Who is it *', { type: 'select', options: GUARDIAN_RELATIONS, placeholder: 'Choose…' }), fl('emergency_name', 'Name *', { maxlength: 80, plain: true }), fl('emergency_phone', 'Mobile *', { type: 'tel' }),
      { type: 'section', label: 'Stay' }, fl('stay_from', 'Staying from', { type: 'date' }), fl('purpose', 'Purpose of stay', { maxlength: 120 }),
      { name: 'final', label: 'Submit the form to the verification team now', type: 'checkbox', value: true, full: true },
    ],
    onSubmit: async v => {
      const { final, ...form } = v;
      try { await WF.call('pv_form_save', { id: el.dataset.id, form, final }); } catch (e) { return e.message; }
      wfDrop(); toast(t(final ? 'Form submitted' : 'Saved'), 'ok'); render();
    },
  });
};
A.pvprint = el => {
  const d = pvData(el.dataset.id); if (!d) return;
  const v = d.verification, f = v.form || {}, h = d.hostel || {};
  const w = window.open('', '_blank'); if (!w) return toast(t('Allow pop-ups to print the form'), 'bad');
  const rows = FORM_ROWS.map(([k, l]) => `<tr><th>${esc(t(l))}</th><td>${esc(k === 'id_ref' && d.role === 'owner' ? maskId(f[k]) : f[k] || '')}</td></tr>`).join('');
  w.document.write(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(v.request_no)}</title><style>body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0}h2{font-size:13px;margin:22px 0 6px;text-transform:uppercase;letter-spacing:.05em;color:#555}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #ccc;padding:7px 10px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{width:38%;background:#f5f5f7;font-weight:600}.sig{display:flex;gap:40px;margin-top:60px}.sig div{flex:1;border-top:1px solid #111;padding-top:6px;font-size:12px}</style>
    <h1>${esc(t('Police verification form'))} · ${esc(v.request_no)}</h1><div>${esc(h.name || '')}${h.address ? ' · ' + esc(h.address) : ''}</div>
    <h2>${esc(t('Resident'))}</h2><table>${rows}</table>
    <h2>${esc(t('PG / owner'))}</h2><table><tr><th>${esc(t('PG name'))}</th><td>${esc(h.name || '')}</td></tr><tr><th>${esc(t('Address'))}</th><td>${esc([h.address, h.city].filter(Boolean).join(', '))}</td></tr><tr><th>${esc(t('Owner'))}</th><td>${esc(h.owner_name || '')} ${esc(h.owner_phone || '')}</td></tr><tr><th>${esc(t('Room'))}</th><td>${esc([v.room_no, v.bed, v.block, v.floor].filter(Boolean).join(' / '))}</td></tr></table>
    <div class="sig"><div>${esc(t('Resident signature'))}</div><div>${esc(t('Owner / landlord signature'))}</div></div>`);
  w.document.close(); w.focus(); setTimeout(() => { try { w.print(); } catch (e) { /* print from the window */ } }, 300);
};
A.onbwaive = el => formModal({ title: 'Waive onboarding fee', submit: 'Waive', note: t('The resident still has to submit the PV form and documents. The waiver is logged with your name.'), fields: [{ name: 'why', label: 'Reason', required: true, full: true, maxlength: 300 }],
  onSubmit: async v => { try { await WF.call('onb_waive', { onboarding_id: el.dataset.id, reason: v.why }); } catch (e) { return e.message; } wfDrop(); toast(t('Fee waived'), 'ok'); render(); } });

/* ===================================================================== super admin: the police verification board */
PAGES['admin-pvw'] = {
  title: 'Police verification', ...wfSuper,
  render(arg) { return arg ? pvDetail('admin-pvw', arg, { l: 'All residents', to: 'admin-pvw' }) : pvBoard(); },
};
function pvBoard() {
  const tab = curFlt('pvqt', 'paid'), stage = curFlt('pvqs_' + tab, 'all');
  const base = { tab, stage, hostel_id: curFlt('pvqh', ''), q: ui.q.pvqq || '' };
  const sig = JSON.stringify(base);
  if (wf.last.pvq !== sig) { if (wf.last.pvq !== undefined) wf.sel.clear(); wf.last.pvq = sig; ui.flt.pvqo = 0; }
  const params = { ...base, offset: +curFlt('pvqo', 0) || 0 };
  const s = wfGet('pvb', JSON.stringify(params), () => WF.call('pv_board', params));
  if (s.error) return wfErr('Police verification', s.error);
  if (s.data) wf.board = s.data;
  const d = s.data || wf.board;
  if (!d) return wfWait('Police verification');
  const counts = d.counts, c = counts[tab] || { total: 0 }, hs = hostelsFor('super');
  const card = ([k, l]) => `<button type="button" class="pvtab ${k === tab ? 'on' : ''}" data-act="flt" data-key="pvqt" data-v="${k}" aria-pressed="${k === tab}"><b>${(counts[k] || {}).total || 0}</b><span>${esc(t(l))}</span></button>`;
  const chip = ([k, l]) => `<button type="button" class="chip ${stage === k ? 'on' : ''}" data-act="flt" data-key="pvqs_${tab}" data-v="${k}">${esc(t(l))} <span class="chip-n">${chipCount(c, k)}</span></button>`;
  const selectable = d.ids || [], picked = selectable.filter(id => wf.sel.has(id)).length;
  const bulk = d.tab === 'fee' && selectable.length ? `<div class="pvbulk"><button type="button" class="btn sm" data-act="pvselall">${esc(picked === selectable.length ? t('Clear selection') : t('Select all ({n})', { n: selectable.length }))}</button><span class="sp"></span>${picked ? btn(t('Send fee reminder ({n})', { n: picked }), 'pvbulkmail', '', 'sm primary', 'chat') : `<span class="muted sm">${esc(t('Select residents to e-mail them'))}</span>`}</div>` : '';
  const row = r => `<div class="pvq">
    ${d.tab === 'fee' && r.stage === 'fee_due' ? `<input type="checkbox" data-pvsel="${r.id}" ${wf.sel.has(r.id) ? 'checked' : ''} aria-label="${esc(t('Select'))} ${esc(r.resident_name || '')}">` : ''}
    <button type="button" class="pvq-open" data-act="go" data-to="admin-pvw/${r.id}">
      ${avatar(r.resident_name || '?')}
      <span class="pvq-m"><b>${esc(r.resident_name || '—')}</b><span>${esc([r.hostel_name, r.phone].filter(Boolean).join(' · '))}</span>${r.prior_ref_no ? `<span>${esc(t('Ref'))}: ${esc(r.prior_ref_no)}${r.prior_ref_dup ? ` <em>${esc(t('reused'))}</em>` : ''}</span>` : r.police_ref_no ? `<span>${esc(t('Police no.'))}: ${esc(r.police_ref_no)}</span>` : ''}</span>
      <span class="pvq-s">${stageBadge(r.stage)}<small>${esc(t(PV_NEXT[r.stage] || ''))}</small>${mailSent(r.emails, 'fee') && r.stage === 'fee_due' ? `<small>${ico('check', 'sm')} ${esc(t('Reminder sent {d}', { d: ago(r.emails.fee) }))}</small>` : ''}</span>
      ${ico('chev', 'chev')}
    </button></div>`;
  const pager = d.total > 50 ? `<div class="row" style="justify-content:center;gap:10px;margin-top:12px">${params.offset > 0 ? btn('Previous', 'flt', `data-key="pvqo" data-v="${Math.max(0, params.offset - 50)}"`, 'sm') : ''}<span class="muted sm">${params.offset + 1}–${Math.min(d.total, params.offset + 50)} / ${d.total}</span>${params.offset + 50 < d.total ? btn('Next', 'flt', `data-key="pvqo" data-v="${params.offset + 50}"`, 'sm') : ''}</div>` : '';
  return `${head('Police verification', '')}
    <div class="pvtabs">${PV_TABS_UI.map(card).join('')}</div>
    <div class="chips">${PV_CHIPS[tab].map(chip).join('')}</div>
    <div class="tool">${hs.length > 1 ? `<select class="hsel" data-flt="pvqh" aria-label="${esc(t('PG'))}"><option value="">${esc(t('All PGs'))}</option>${hs.map(h => `<option value="${h.id}" ${h.id === base.hostel_id ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select>` : ''}${searchBox('pvqq', 'Search name or mobile')}<span class="sp"></span>${btn('', 'wfreload', `aria-label="${esc(t('Refresh'))}"`, 'sm', 'sync')}</div>
    ${bulk}
    ${d.rows.length ? `<div class="group">${d.rows.map(row).join('')}</div>${pager}` : `<div class="card">${empty('No residents here', 'Change the tab or the filter above.')}</div>`}
    <div class="row" style="justify-content:center;margin-top:14px">${btn('Old records', 'go', 'data-to="admin-pv"', 'sm ghost')}</div>`;
}
document.addEventListener('change', e => {
  const el = e.target; if (!el || !el.dataset || !el.dataset.pvsel) return;
  if (el.checked) wf.sel.set(el.dataset.pvsel, true); else wf.sel.delete(el.dataset.pvsel);
  render();
});
A.pvselall = () => { const ids = (wf.board && wf.board.ids) || [], all = ids.every(id => wf.sel.has(id)); wf.sel.clear(); if (!all) ids.forEach(id => wf.sel.set(id, true)); render(); };
A.pvbulkmail = () => { const ids = [...wf.sel.keys()]; if (ids.length) pvMailAsk(ids, 'fee'); };

// Quick overview card shown on top of the old "Verification overview" (admin-pv) screen.
function pvOverviewCard() {
  const s = wfGet('pvov', 'x', () => WF.call('pv_board', {}));
  const c = (s.data && s.data.counts) || null;
  if (!c) return '';
  return `<div class="card" style="margin-bottom:12px"><h3>${ico('shield', 'sm')} ${esc(t('New registrations'))}<span class="sp"></span>${btn('Open police verification', 'go', 'data-to="admin-pvw"', 'sm primary')}</h3>
    <div class="mini-kpis" style="margin:10px 0 0">${PV_TABS_UI.map(([k, l]) => `<div><b>${(c[k] || {}).total || 0}</b><span>${esc(t(l))}</span></div>`).join('')}</div></div>`;
}
A.pvtypes = async () => {
  let types; try { types = await WF.call('pv_types'); } catch (e) { return toast(e.message, 'bad'); }
  const row = ty => li({ icon: 'file', ic: ty.active ? 'ok' : 'mute', t: `${ty.label}${ty.mandatory ? ' *' : ''}`, d: [t(ty.party), ty.mandatory ? t('Mandatory') : t('Optional'), ty.active ? '' : t('Switched off'), `${ty.max_mb} MB`].filter(Boolean).join(' · '), act: 'pvtypeedit', attrs: `data-code="${ty.code}"` });
  wf.types = types;
  sheet(t('Document checklist'), `${group('Resident', types.filter(x => x.party === 'resident').map(row).join(''))}${group('Police papers', types.filter(x => x.party === 'official').map(row).join(''))}`,
    { foot: btn('Add document type', 'pvtypeedit', 'data-code=""', 'primary', 'plus') });
};
A.pvtypeedit = el => {
  const cur = (wf.types || []).find(x => x.code === el.dataset.code) || { party: 'resident', mandatory: false, active: true, sort: 100, max_mb: 3 };
  formModal({
    title: cur.code ? cur.label : 'Add document type', submit: 'Save',
    fields: [
      { name: 'label', label: 'Name', value: cur.label || '', required: true, maxlength: 80, plain: true },
      ...(cur.code ? [] : [{ name: 'code', label: 'Code (a-z, 0-9, _)', required: true, maxlength: 40, plain: true }]),
      { name: 'party', label: 'Who provides it', type: 'select', value: cur.party, options: [{ v: 'resident', l: 'Resident' }, { v: 'owner', l: 'Owner / landlord' }, { v: 'official', l: 'Police / verification team' }] },
      { name: 'mandatory', label: 'Mandatory', type: 'checkbox', value: !!cur.mandatory }, { name: 'active', label: 'In use', type: 'checkbox', value: cur.active !== false },
      { name: 'sort', label: 'Order', type: 'number', value: cur.sort }, { name: 'max_mb', label: 'Max size (MB, up to 3)', type: 'number', step: 0.5, value: cur.max_mb },
    ],
    onSubmit: async v => {
      try { await WF.call('pv_types_save', { types: [{ ...cur, ...v, code: cur.code || String(v.code || '').toLowerCase() }] }); } catch (e) { return e.message; }
      toast(t('Saved'), 'ok'); wfDrop(); closeModal(); A.pvtypes(); return false;
    },
  });
};

A.onbhist = async el => {
  try {
    const rows = await WF.call('onb_history', { onboarding_id: el.dataset.id });
    sheet(t('Payment history'), group('', rows.map(r => li({ icon: r.event === 'paid' ? 'check' : /fail|dup|mismatch/.test(r.event) ? 'alert' : r.event.startsWith('email') ? 'mail' : 'rupee', ic: r.event === 'paid' ? 'ok' : /fail|dup|mismatch/.test(r.event) ? 'bad' : 'mute',
      t: `${t(r.event.replace(/_/g, ' '))}${r.amount != null ? ' · ' + inr(r.amount) : ''}`, d: [fmtTs(r.created_at), r.order_id, r.gateway_payment_id ? t('Txn {n}', { n: r.gateway_payment_id }) : '', r.source, r.note].filter(Boolean).join(' · '), chev: false })).join('')));
  } catch (e) { toast(e.message, 'bad'); }
};

/* ===================================================================== super admin: agents */
PAGES['admin-agents'] = {
  title: 'Agents', ...wfSuper,
  render(arg) {
    const s = wfGet('agents', 'x', () => WF.call('agent_list'));
    if (s.error) return wfErr('Verification agents', s.error);
    if (!s.data) return wfWait('Verification agents');
    if (arg) return agentDetail(s.data.find(a => a.id === arg));
    const q = (ui.q.agq || '').toLowerCase();
    const rows = s.data.filter(a => !q || [a.name, a.agent_code, a.mobile, a.organization, a.username].join(' ').toLowerCase().includes(q));
    const HN = new Map(Store.hostels.map(h => [h.id, h.name]));
    return `${head('Verification agents', t('{n} agents', { n: s.data.length }), btn('Add agent', 'agentedit', '', 'primary sm', 'plus'))}
      <div class="tool">${searchBox('agq', 'Search name, code, mobile')}</div>
      ${table([
        { h: 'Agent', f: a => `<b style="white-space:nowrap">${esc(a.name)}</b><div class="muted sm">${esc(a.agent_code)}${a.username ? ' · @' + esc(a.username) : ''}</div>` },
        { h: 'Organisation', f: a => esc(a.organization || '—') },
        { h: 'Mobile', f: a => esc(a.mobile || '—') },
        { h: 'Status', f: a => badge(a.status === 'active' ? 'Active' : a.status === 'inactive' ? 'Inactive' : 'Revoked', a.status === 'active' ? 'ok' : a.status === 'revoked' ? 'bad' : '') },
        { h: 'Assigned PGs', f: a => esc([...new Set(((a.stats || {}).assignments || []).filter(x => !x.revoked_at).map(x => HN.get(x.hostel_id) || '?'))].join(', ') || '—') },
        { h: 'Pending', f: a => (a.stats || {}).pending || 0 }, { h: 'Completed', f: a => (a.stats || {}).completed || 0 },
        { h: 'Missing docs', f: a => (a.stats || {}).missing_docs || 0 }, { h: 'Completion', f: a => `${(a.stats || {}).completion_rate || 0}%` },
        { h: 'Last activity', f: a => (a.last_activity_at ? ago(a.last_activity_at) : '—') },
        { h: '', acts: true, f: a => btn('Open', 'go', `data-to="admin-agents/${a.id}"`, 'sm', 'eye') },
      ], rows, { key: 'ag', emptyT: 'No agents yet', empty: 'Add an outsourced E-Mitra / verification agent and assign PGs to them.' })}`;
  },
};
function agentDetail(a) {
  if (!a) return `<div class="card">${empty('Agent not found', '', btn('Agents', 'go', 'data-to="admin-agents"'))}</div>`;
  const st = a.stats || {}, HN = new Map(Store.hostels.map(h => [h.id, h.name])), td = today();
  const act = wfGet('agact:' + a.id, a.id, () => WF.call('agent_activity', { id: a.id }));
  const live = x => !x.revoked_at && x.starts_on <= td && (!x.ends_on || x.ends_on >= td);
  return `<div class="row" style="margin:6px 0 10px">${btn('Agents', 'go', 'data-to="admin-agents"', 'ghost sm', 'back')}</div>
    ${head(a.name, `${esc(a.agent_code)} · ${badge(a.status, a.status === 'active' ? 'ok' : 'bad')}`)}
    <div class="mini-kpis"><div><b>${st.total || 0}</b><span>${esc(t('Assigned residents'))}</span></div><div class="bad"><b>${st.pending || 0}</b><span>${esc(t('Pending'))}</span></div><div><b>${st.completed || 0}</b><span>${esc(t('Completed'))}</span></div><div><b>${st.missing_docs || 0}</b><span>${esc(t('Missing docs'))}</span></div><div><b>${st.completion_rate || 0}%</b><span>${esc(t('Completion rate'))}</span></div><div><b>${a.last_activity_at ? esc(ago(a.last_activity_at)) : '—'}</b><span>${esc(t('Last activity'))}</span></div></div>
    <div class="card"><dl class="kv"><dt>${esc(t('Login'))}</dt><dd>${a.username ? '@' + esc(a.username) : '—'}</dd><dt>${esc(t('Mobile'))}</dt><dd>${esc(a.mobile || '—')}</dd><dt>${esc(t('E-mail'))}</dt><dd>${esc(a.email || '—')}</dd><dt>${esc(t('Organisation'))}</dt><dd>${esc(a.organization || '—')}</dd><dt>${esc(t('Address'))}</dt><dd>${esc(a.address || '—')}</dd></dl>
      <div class="row wrap" style="gap:8px;margin-top:12px">${a.status !== 'revoked' ? btn('Edit', 'agentedit', `data-id="${a.id}"`, 'sm', 'edit') + btn('Reset password', 'agentpw', `data-id="${a.id}"`, 'sm', 'key') + (a.status === 'active' ? btn('Deactivate', 'agentst', `data-id="${a.id}" data-st="inactive"`, 'sm') : btn('Activate', 'agentst', `data-id="${a.id}" data-st="active"`, 'sm primary')) + btn('Revoke', 'agentst', `data-id="${a.id}" data-st="revoked"`, 'sm bad') : ''}</div></div>
    <div class="group-t">${esc(t('Assignments'))}<span class="sp"></span></div>
    ${a.status === 'active' ? `<div style="margin-bottom:8px">${btn('Assign PG / block / residents', 'agentassign', `data-id="${a.id}"`, 'sm primary', 'plus')}</div>` : ''}
    ${table([
      { h: 'PG', f: x => esc(HN.get(x.hostel_id) || x.hostel_id) },
      { h: 'Scope', f: x => esc(x.scope === 'hostel' ? t('Whole PG') : x.scope === 'block' ? t('Block {b}', { b: x.block }) : t('Resident {r}', { r: x.res_id })) },
      { h: 'Period', f: x => `${fmtDate(x.starts_on)} → ${x.ends_on ? fmtDate(x.ends_on) : t('open')}` },
      { h: 'Status', f: x => (x.revoked_at ? badge('Revoked', 'bad') : live(x) ? badge('Active', 'ok') : badge('Not active', '')) },
      { h: '', acts: true, f: x => (x.revoked_at ? '' : btn('Revoke', 'agentunassign', `data-id="${x.id}"`, 'sm bad')) },
    ], st.assignments || [], { key: 'agas', emptyT: 'No assignments yet' })}
    ${group('Activity', act.data ? act.data.map(l => li({ icon: 'clock', ic: 'mute', t: t(l.action.replace(/_/g, ' ')) + (l.new_status ? ': ' + t((PVC[l.new_status] || [l.new_status])[0]) : ''), d: [fmtTs(l.created_at), l.remarks].filter(Boolean).join(' · '), act: l.verification_id ? 'go' : '', attrs: l.verification_id ? `data-to="admin-pvw/${l.verification_id}"` : '' })).join('') : '<div class="li noic"><span class="body"><div class="spin"></div></span></div>')}`;
}
A.agentedit = el => {
  const a = el.dataset.id ? ((wf.s.agents || {}).data || []).find(x => x.id === el.dataset.id) : null;
  formModal({
    title: a ? a.name : 'Add verification agent', submit: a ? 'Save' : 'Create agent',
    note: a ? '' : t('A login is created for the agent. They see only the PGs, blocks or residents you assign — never payments or settings.'),
    fields: [
      { name: 'name', label: 'Full name', value: a ? a.name : '', required: true }, { name: 'mobile', label: 'Mobile', type: 'tel', value: a ? a.mobile || '' : '' },
      { name: 'email', label: 'E-mail', type: 'email', value: a ? a.email || '' : '' }, { name: 'organization', label: 'Organisation (E-Mitra centre)', value: a ? a.organization || '' : '', plain: true },
      { name: 'address', label: 'Address', value: a ? a.address || '' : '', full: true, maxlength: 300 },
      ...(a ? [] : [{ name: 'username', label: 'User ID (optional)', plain: true, maxlength: 30 }, { name: 'password', label: 'Password (optional, min 8)', type: 'password' }]),
    ],
    onSubmit: async v => {
      let out; try { out = await WF.call('agent_save', { id: a ? a.id : null, ...v }); } catch (e) { return e.message; }
      wfDrop('agents'); render();
      if (!a && out && out.username) { closeModal(true); sheet(t('Agent created'), `<dl class="kv"><dt>${esc(t('User ID'))}</dt><dd><b>${esc(out.username)}</b></dd><dt>${esc(t('Password'))}</dt><dd><b>${esc(out.password || '')}</b></dd><dt>${esc(t('Agent ID'))}</dt><dd>${esc(out.agent_code)}</dd></dl><p class="hint">${esc(t('Share these with the agent privately. They are not shown again.'))}</p>`); return false; }
    },
  });
};
A.agentst = el => confirmBox(t(el.dataset.st === 'revoked' ? 'Revoke this agent? Their login is switched off and every assignment ends. This cannot be undone.' : el.dataset.st === 'inactive' ? 'Deactivate this agent? They cannot sign in until you activate them again.' : 'Activate this agent?'),
  () => wfRun(() => WF.call('agent_status', { id: el.dataset.id, status: el.dataset.st }), 'Saved'), 'Confirm', el.dataset.st === 'revoked' ? 'bad' : 'primary');
A.agentpw = el => formModal({ title: 'Reset password', submit: 'Reset', fields: [{ name: 'pw', label: 'New password (leave empty to generate one)', type: 'password' }],
  onSubmit: async v => { let out; try { out = await WF.call('agent_reset_password', { id: el.dataset.id, password: v.pw }); } catch (e) { return e.message; } closeModal(true); sheet(t('Password reset'), `<p>${esc(t('New password'))}: <b>${esc(out.password)}</b></p><p class="hint">${esc(t('Share it with the agent privately.'))}</p>`); return false; } });
A.agentunassign = el => confirmBox(t('End this assignment now?'), () => wfRun(() => WF.call('agent_unassign', { assignment_id: el.dataset.id }), 'Assignment ended'));
A.agentassign = el => {
  const hs = Store.hostels;
  formModal({
    title: 'Assign work', submit: 'Assign',
    fields: [
      { name: 'hostel', label: 'PG', type: 'select', required: true, placeholder: 'Choose a PG…', options: hs.map(h => ({ v: h.id, l: h.name })) },
      { name: 'scope', label: 'What', type: 'select', value: 'hostel', options: [{ v: 'hostel', l: 'The whole PG' }, { v: 'block', l: 'One block' }, { v: 'resident', l: 'Chosen residents' }] },
      { name: 'block', label: 'Block', type: 'select', options: [], hidden: true },
      { name: 'res', label: 'Residents', type: 'multi', options: [], full: true, hidden: true },
      { name: 'starts', label: 'From', type: 'date', value: today(), required: true }, { name: 'ends', label: 'Until (optional)', type: 'date' },
    ],
    onChange: async (v, form, ch) => {
      showField(form, 'block', v.scope === 'block'); showField(form, 'res', v.scope === 'resident');
      if ((ch === 'hostel' || ch === 'scope') && v.hostel) {
        const h = hs.find(x => x.id === v.hostel) || {};
        const bs = form.elements.block; if (bs) bs.innerHTML = (h.blocks || []).map(b => `<option value="${esc(b.k)}">${esc(b.l)}</option>`).join('') || `<option value="">${esc(t('This PG has no blocks'))}</option>`;
        if (v.scope === 'resident') {
          const box = $('#f_res', form); if (box) box.innerHTML = '<div class="spin"></div>';
          try { const r = await WF.call('pv_list', { hostel_id: v.hostel, limit: 200, group: 'pending' }); if (box) box.innerHTML = r.rows.filter(x => x.res_id).map(x => `<label><input type="checkbox" name="res" value="${esc(x.res_id)}">${esc(x.resident_name)} · ${esc(x.room_no || '')}</label>`).join('') || `<span class="hint">${esc(t('No pending residents'))}</span>`; } catch (e) { if (box) box.textContent = e.message; }
        }
      }
    },
    onSubmit: async v => {
      try { await WF.call('agent_assign', { agent_id: el.dataset.id, hostel_id: v.hostel, scope: v.scope, block: v.block, res_ids: v.res, starts_on: v.starts, ends_on: v.ends || null }); } catch (e) { return e.message; }
      wfDrop('agents'); toast(t('Assigned'), 'ok'); render();
    },
  });
};

/* ===================================================================== super admin: onboarding & fees */
PAGES['admin-onb'] = {
  title: 'Fees & payments', ...wfSuper,
  render() {
    const tab = curTab('onbt', 'settings');
    const tabs = seg('onbt', [['settings', 'Settings'], ['upi', 'UPI approvals'], ['payments', 'Payments'], ['checklist', 'Document checklist']], 'settings');
    // Manual UPI (temporary, while the gateway is off): UTRs sent by residents, approved here
    if (tab === 'upi') {
      const set = wfGet('onbset', 'x', () => WF.call('onb_settings_get')), q = wfGet('onbupi', 'x', () => WF.call('onb_manual_list'));
      if (q.error) return wfErr('Fees & payments', q.error);
      if (!q.data || !set.data) return wfWait('Fees & payments');
      const g = set.data.find(x => !x.hostel_id) || {}, manual = g.pay_mode === 'manual_upi';
      return `${head('Fees & payments', '', btn('Upload bank statement', 'onbupistmt', '', 'sm primary', 'upload') + btn('Download Excel', 'onbupixls', '', 'sm', 'download') + btn('Refresh', 'onbupirefresh', '', 'sm', 'sync'))}${tabs}
        ${manual ? `<div class="note">${ico('rupee', 'sm')} ${esc(t('Manual UPI is ON: residents pay {u} and enter the UTR. Check each UTR in your bank / UPI app, then approve it. Approving sends the confirmation e-mail with the invoice and gives the application to the hostel.', { u: g.upi_id || '' }))}</div>`
          : `<div class="note warn">${ico('alert', 'sm')} ${esc(t('Payments go through the gateway now. Switch to Manual UPI in Settings → All PGs if the gateway is not working.'))}</div>`}
        ${table([
          { h: 'Sent', f: r => nw(fmtTs(r.submitted_at)) },
          { h: 'Resident', f: r => `<b style="white-space:nowrap">${esc(r.name || '—')}</b><div class="muted sm">${esc(r.phone || '')}</div>` },
          { h: 'PG', f: r => nw(esc(r.pg)) },
          { h: 'Amount', f: r => nw(`<b>${inr(r.amount)}</b>`) },
          { h: 'UTR', f: r => `<code style="white-space:nowrap;font-size:14px">${esc(r.utr)}</code>` },
          { h: '', acts: true, f: r => btn('Approve', 'onbupiok', `data-id="${esc(r.order_id)}" data-utr="${esc(r.utr)}" data-amt="${esc(r.amount)}" data-n="${esc(r.name)}"`, 'sm primary', 'check') + btn('Reject', 'onbupino', `data-id="${esc(r.order_id)}" data-utr="${esc(r.utr)}"`, 'sm bad') },
        ], q.data, { key: 'oupi', emptyT: 'No UTR waiting for approval' })}`;
    }
    if (tab === 'settings') {
      const s = wfGet('onbset', 'x', () => WF.call('onb_settings_get'));
      if (s.error) return wfErr('Fees & payments', s.error);
      if (!s.data) return wfWait('Fees & payments');
      const g = s.data.find(x => !x.hostel_id) || {}, over = s.data.filter(x => x.hostel_id), HN = new Map(Store.hostels.map(h => [h.id, h.name]));
      // one setting, one meaning: police verification by HostelOS for new residents, and what it costs
      const line = r => !r.enabled ? t('OFF — new residents are checked in without a fee')
        : !r.fee_enabled ? t('ON · no fee') : `${t('ON')} · ${inr(r.amount)} ${t(r.frequency === 'annual' ? 'every year' : 'one-time')}`;
      return `${head('Fees & payments')}${tabs}
        ${!g.enabled ? `<div class="note warn">${ico('alert', 'sm')} ${esc(t('Police verification by HostelOS is OFF for new residents.'))}</div>` : !g.fee_enabled ? `<div class="note warn">${ico('alert', 'sm')} ${esc(t('Police verification is ON but no fee is charged. Open "All PGs" to set the fee.'))}</div>` : ''}
        ${g.pay_mode === 'manual_upi' ? `<div class="note">${ico('rupee', 'sm')} ${esc(t('Collected by manual UPI to {u} (temporary). Approve the UTRs in the "UPI approvals" tab.', { u: g.upi_id || '' }))}</div>` : ''}
        ${group('All PGs', li({ icon: 'shield', ic: g.enabled ? 'ok' : 'warn', t: t('Police verification fee'), d: line(g) + ' · ' + t(g.pay_mode === 'manual_upi' ? 'Manual UPI' : g.gateway === 'razorpay' ? 'Razorpay' : 'Cashfree'), act: 'onbedit', attrs: 'data-h=""' }), t('New residents (QR and owner check-in) pay this fee by QR; residents whose verification is already done upload their certificate instead and pay nothing.'))}
        ${group('Different fee for a PG', over.map(r => li({ icon: 'building', ic: 'mute', t: HN.get(r.hostel_id) || r.hostel_id, d: line(r), act: 'onbedit', attrs: `data-h="${r.hostel_id}"` })).join('') || `<div class="li noic"><span class="body muted">${esc(t('None — every PG uses the fee above.'))}</span></div>`)}
        <div style="margin-top:10px">${btn('Set a different fee for one PG', 'onbedit', 'data-h="new"', 'sm', 'plus')}</div>`;
    }
    if (tab === 'checklist') { setTimeout(() => { if (curTab('onbt') === 'checklist' && !$('#modalRoot').innerHTML) A.pvtypes(); }, 0); return `${head('Fees & payments')}${tabs}<div class="card">${empty('Document checklist', 'Which papers residents and owners must give, mandatory or optional.', btn('Open checklist', 'pvtypes', '', 'primary'))}</div>`; }
    const F = k => curFlt('op' + k, '');
    const p = { status: F('s'), type: F('t'), hostel_id: F('h'), email: F('e'), from: F('from'), to: F('to'), q: ui.q.opq || '', limit: 100 };
    const s = wfGet('onbpay', JSON.stringify(p), () => WF.call('onb_payments', p));
    if (s.error) return wfErr('Fees & payments', s.error);
    if (!s.data) return wfWait('Fees & payments');
    const sm = s.data.summary || {};
    const sel = (key, label, opts, cur) => `<select class="hsel" data-flt="op${key}" aria-label="${esc(t(label))}"><option value="">${esc(t(label))}</option>${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select>`;
    return `${head('Fees & payments', '', btn('Check pending with gateway', 'onbrecon', '', 'sm', 'sync'))}${tabs}
      <div class="mini-kpis"><div><b>${sm.paid || 0}</b><span>${esc(t('Paid'))}</span></div><div><b>${inr(sm.paid_amount || 0)}</b><span>${esc(t('Collected'))}</span></div><div><b>${sm.pending || 0}</b><span>${esc(t('Waiting'))}</span></div><div class="bad"><b>${sm.duplicate || 0}</b><span>${esc(t('Duplicates to refund'))}</span></div><div><b>${sm.failed || 0}</b><span>${esc(t('Failed'))}</span></div><div class="bad"><b>${sm.email_failed || 0}</b><span>${esc(t('E-mails failed'))}</span></div></div>
      <div class="tool">${sel('s', 'Any status', Object.keys(PAYC).filter(k => !['waived', 'not_required'].includes(k)).map(k => [k, PAYC[k][0]]), p.status)}${sel('t', 'Any type', [['onboarding', 'Onboarding'], ['renewal', 'Renewal']], p.type)}${sel('h', 'All PGs', Store.hostels.map(h => [h.id, h.name]), p.hostel_id)}${sel('e', 'Any e-mail', [['failed', 'E-mail failed']], p.email)}
        <input type="date" class="hsel" data-flt="opfrom" value="${esc(p.from)}" aria-label="${esc(t('From'))}"><input type="date" class="hsel" data-flt="opto" value="${esc(p.to)}" aria-label="${esc(t('To'))}">${searchBox('opq', 'Order, transaction or resident id')}</div>
      ${table([
        { h: 'Date', f: r => nw(fmtTs(r.paid_at || r.created_at)) },
        { h: 'Resident', f: r => `<b style="white-space:nowrap">${esc(r.resident_name || '—')}</b><div class="muted sm">${esc(r.resident_phone || '')}</div>` },
        { h: 'PG', f: r => nw(esc(r.hostel_name)) }, { h: 'Type', f: r => nw(esc(t(r.payment_type === 'renewal' ? 'Renewal' : 'Onboarding'))) },
        { h: 'Amount', f: r => nw(inr(r.amount)) }, { h: 'Status', f: r => nw(payBadge(r.status)) + (r.verified_via ? `<div class="muted sm">${nw(esc(t('via {s}', { s: r.verified_via })))}</div>` : '') },
        { h: 'Transaction', f: r => `<code class="sm" style="white-space:nowrap">${esc(r.gateway_payment_id || r.id)}</code>` },
        { h: 'E-mail', f: r => (r.status === 'paid' ? badge(r.email_status, r.email_status === 'sent' ? 'ok' : r.email_status === 'failed' ? 'bad' : '') + (r.email_last_error ? `<div class="muted sm">${esc(r.email_last_error)}</div>` : '') : '—') },
        { h: '', acts: true, f: r => [['created', 'pending'].includes(r.status) ? btn('Verify', 'onbverify', `data-id="${r.id}"`, 'sm') : '', r.status === 'paid' && r.email_status !== 'sent' ? btn('Resend e-mail', 'onbmail', `data-id="${r.id}"`, 'sm') : '', btn('', 'onbhist', `data-id="${r.onboarding_id}" aria-label="${esc(t('History'))}"`, 'sm', 'clock')].join('') },
      ], s.data.rows, { key: 'opay', emptyT: 'No payments yet' })}`;
  },
};
A.onbedit = el => {
  const s = wf.s.onbset; const rows = (s && s.data) || [];
  const isNew = el.dataset.h === 'new', hid = isNew ? '' : el.dataset.h;
  const cur = rows.find(r => (r.hostel_id || '') === hid) || rows.find(r => !r.hostel_id) || { enabled: false, fee_enabled: true, amount: 150, frequency: 'one_time', renewal_enabled: false, pv_required: true, pv_retention_days: 180, renewal_grace_days: 15 };
  formModal({
    title: isNew ? 'Different fee for one PG' : hid ? ((Store.hostels.find(h => h.id === hid) || {}).name || 'PG fee') : 'Police verification fee · All PGs', submit: 'Save',
    note: t('When ON, every new resident (QR or owner check-in) pays this fee by QR before admission. A resident whose police verification is already done gives the reference ID and certificate instead, with no fee.'),
    fields: [
      ...(isNew ? [{ name: 'hostel', label: 'PG', type: 'select', required: true, placeholder: 'Choose a PG…', options: Store.hostels.filter(h => !rows.some(r => r.hostel_id === h.id)).map(h => ({ v: h.id, l: h.name })) }] : []),
      { name: 'enabled', label: 'Police verification by HostelOS for new residents', type: 'checkbox', value: !!cur.enabled, full: true },
      { name: 'amount', label: 'Police verification fee (₹)', type: 'number', min: 1, step: 0.01, value: cur.amount, required: true },
      { name: 'frequency', label: 'Fee is paid', type: 'select', value: cur.frequency, options: [{ v: 'one_time', l: 'Once' }, { v: 'annual', l: 'Every year' }] },
      { name: 'renewal_enabled', label: 'Collect the yearly renewal', type: 'checkbox', value: !!cur.renewal_enabled },
      { name: 'renewal_amount', label: 'Renewal fee (₹, empty = same fee)', type: 'number', min: 1, step: 0.01, value: cur.renewal_amount == null ? '' : cur.renewal_amount },
      { name: 'renewal_grace_days', label: 'Days allowed to renew', type: 'number', min: 0, max: 365, value: cur.renewal_grace_days },
      ...(!isNew && !hid ? [
        { name: 'pay_mode', label: 'How residents pay the fee', type: 'select', value: cur.pay_mode === 'manual_upi' ? 'manual_upi' : cur.gateway === 'razorpay' ? 'razorpay' : 'cashfree', options: [{ v: 'cashfree', l: 'Payment gateway: Cashfree' }, { v: 'razorpay', l: 'Payment gateway: Razorpay' }, { v: 'manual_upi', l: 'Manual UPI + UTR (temporary)' }], full: true,
          info: t('Pick the gateway residents pay through (Cashfree or Razorpay), or Manual UPI: residents pay your UPI ID and enter the UTR; you approve it in "UPI approvals". Both gateways stay set up - switch any time. Payments already started finish on the gateway they began with.') },
        { name: 'upi_id', label: 'UPI ID that receives the fee', value: cur.upi_id || '', placeholder: 'name@okicici' },
        { name: 'upi_name', label: 'Name shown in the UPI app', value: cur.upi_name || '', placeholder: 'RahoMate' },
      ] : []),
    ],
    onChange: (v, form) => { showField(form, 'upi_id', v.pay_mode === 'manual_upi'); showField(form, 'upi_name', v.pay_mode === 'manual_upi'); showField(form, 'renewal_enabled', v.frequency === 'annual'); showField(form, 'renewal_amount', v.frequency === 'annual' && v.renewal_enabled); showField(form, 'renewal_grace_days', v.frequency === 'annual' && v.renewal_enabled); },
    danger: hid ? { label: 'Remove PG rule', run: async () => { await WF.call('onb_settings_delete', { hostel_id: hid }); closeModal(); wfDrop('onbset'); render(); } } : null,
    onSubmit: async v => {
      if (!(v.amount >= 1)) return t('Enter the fee in rupees');
      if (v.pay_mode === 'manual_upi' && !String(v.upi_id || '').trim()) return t('Enter the UPI ID that receives the fee');
      // the fee is always charged and the PV form + papers are always part of it (the old separate switches)
      try { await WF.call('onb_settings_save', { hostel_id: isNew ? v.hostel : hid || null, ...v, fee_enabled: true, pv_required: true, pv_retention_days: cur.pv_retention_days || 180, renewal_amount: isNaN(v.renewal_amount) ? null : v.renewal_amount }); } catch (e) { return e.message; }
      wfDrop('onbset'); toast(t('Saved'), 'ok'); render();
    },
  });
  setTimeout(() => { const f = $('#mform'); if (f) f.dispatchEvent(new Event('change', { bubbles: true })); }, 0);
};
A.onbupirefresh = () => { wfDrop('onbupi'); render(); };
/* ---- UPI approvals: Excel and bank-statement reconciliation ---- */
const UPI_ST = { pending: 'Waiting for approval', paid: 'Approved', failed: 'Rejected', duplicate: 'Duplicate', expired: 'Expired', cancelled: 'Cancelled' };
async function upiXlsx(fileName, sheetName, list, extra) {
  if (typeof Xlsx === 'undefined') await loadScript('/js/xlsx.js');
  const H = ['Sent on', 'Resident', 'Phone', 'E-mail', 'Hostel / PG', 'Amount (Rs.)', 'UTR', 'Status', 'Approved / rejected on', 'Reason', 'Order ID', ...(extra ? extra.head : [])];
  const day = v => (v ? String(v).slice(0, 10) : '');
  const rows = [H.map(h => ({ v: h, s: 'thL' })), ...list.map(r => [
    { v: day(r.submitted_at), t: r.submitted_at ? 'd' : undefined, s: 'tdDate' }, { v: r.name || '', s: 'td' }, { v: r.phone || '', s: 'td' }, { v: r.email || '', s: 'td' }, { v: r.pg || '', s: 'td' },
    { v: Number(r.amount) || 0, s: 'tdM' }, { v: String(r.utr || ''), s: 'td' }, { v: t(UPI_ST[r.status] || r.status || 'Waiting for approval'), s: r.status === 'failed' ? 'bad' : 'td' },
    { v: day(r.decided_at), t: r.decided_at ? 'd' : undefined, s: 'tdDate' }, { v: r.note || '', s: 'tdW' }, { v: r.order_id || '', s: 'td' }, ...(extra ? extra.cells(r) : []),
  ])];
  const bytes = Xlsx.build({ title: sheetName, author: 'RahoMate', sheets: [{ name: sheetName, cols: [12, 22, 13, 26, 22, 12, 18, 20, 16, 30, 26, ...(extra ? extra.widths : [])], rows, freeze: { row: 1 }, filter: `A1:${String.fromCharCode(64 + H.length)}${rows.length}` }] });
  download(fileName, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
// every manual UPI payment, all statuses, with the hostel
A.onbupixls = () => wfRun(async () => {
  const list = await WF.call('onb_manual_list', { all: true });
  if (!list.length) return toast(t('No UPI payments yet'));
  await upiXlsx(`UPI payments ${today()}.xlsx`, 'UPI payments', list);
});
// upload a statement (any bank, any layout): open UTRs only, found = UTR in a credit row with the same amount
A.onbupistmt = () => {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.xlsx,.xls,.csv,.txt,.htm,.html';
  inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) upiReco(f); };
  inp.click();
};
async function upiReco(file) {
  let rows, open;
  try {
    toast(t('Reading the statement...'));
    [rows, open] = await Promise.all([readBankStatementFile(file), WF.call('onb_manual_list', {})]);
  } catch (e) { return toast(e.message || String(e), 'bad'); }
  const m = matchUtrClaims(rows, open), meta = rows.meta || {};
  ui.upiReco = { m, file: file.name };
  const line = (x, extra) => `<div class="li noic"><span class="body"><span class="t">${esc(x.claim.name || '—')} · ${esc(x.claim.pg || '')}</span><span class="d">UTR ${esc(x.claim.utr)} · ${inr(x.claim.amount)}${extra ? ' · ' + extra : ''}</span></span></div>`;
  const box = (n, lbl, cls) => `<div class="stm-c ${cls}"><b>${n}</b><span>${esc(t(lbl))}</span></div>`;
  sheet(t('Statement check'), `<div class="stm-p">
      <div class="stm-h">${esc(file.name)} <span class="muted xs">· ${esc(t('{n} credits, heading on line {l}', { n: m.credits, l: meta.headerRow || 1 }))}</span></div>
      <div class="stm-g">${box(m.matched.length, 'Received (UTR + amount match)', 'ok')}${box(m.amountDiff.length, 'UTR found, amount differs', 'warn')}${box(m.wrongUtr.length, 'Wrong UTR (certain)', 'warn')}${box(m.notFound.length, 'Not in this statement', 'bad')}</div>
      ${open.length ? '' : `<div class="note">${esc(t('There is no UTR waiting for approval.'))}</div>`}
      ${m.matched.length ? `<div class="stm-t">${esc(t('Received - ready to approve'))}</div>${m.matched.map(x => line(x)).join('')}` : ''}
      ${m.amountDiff.length ? `<div class="stm-t">${esc(t('Check these yourself - the amount is different'))}</div>${m.amountDiff.map(x => line(x, `${esc(t('statement'))} ${inr(x.row.amount)}`)).join('')}` : ''}
      ${m.wrongUtr.length ? `<div class="stm-t">${esc(t('Wrong UTR entered - check and decide yourself'))}</div>${m.wrongUtr.map(x => line(x, esc(t(x.reason)))).join('')}` : ''}
      ${m.notFound.length ? `<div class="stm-t">${esc(t('Not found in this statement'))}</div>${m.notFound.slice(0, 8).map(x => line(x)).join('')}${m.notFound.length > 8 ? `<div class="muted xs">+${m.notFound.length - 8} ${esc(t('more - in the Excel'))}</div>` : ''}` : ''}
    </div>`,
    { foot: `${m.notFound.length + m.amountDiff.length + m.wrongUtr.length ? btn('Download not-received (Excel)', 'onbupimiss', '', '', 'download') : ''}<span class="sp"></span>${m.matched.length ? btn(t('Approve all {n}', { n: m.matched.length }), 'onbupiall', '', 'primary', 'check') : btn('Close', 'close')}` });
}
// the ones the statement does not show (and those whose amount differs), with the hostel
A.onbupimiss = () => wfRun(async () => {
  const r = ui.upiReco; if (!r) return;
  const list = [...r.m.wrongUtr.map(x => ({ ...x.claim, _why: 'Wrong UTR: ' + x.reason, _stmt: x.row ? x.row.amount : null, _sugg: x.suggested || '' })),
    ...r.m.amountDiff.map(x => ({ ...x.claim, _why: `UTR found, amount in statement Rs. ${x.row.amount}`, _stmt: x.row.amount })), ...r.m.notFound.map(x => ({ ...x.claim, _why: 'Not found in the statement' }))];
  await upiXlsx(`UPI not received ${today()}.xlsx`, 'Not received', list, { head: ['Statement check', 'Amount in statement', 'Correct UTR in statement'], widths: [44, 16, 20],
    cells: x => [{ v: x._why, s: 'bad' }, x._stmt != null ? { v: x._stmt, s: 'tdM' } : { v: '', s: 'td' }, { v: x._sugg || '', s: 'td' }] });
});
// approve every payment the statement confirms; one at a time (each sends the resident's e-mail)
A.onbupiall = async el => {
  const r = ui.upiReco; if (!r || !r.m.matched.length) return;
  const list = r.m.matched; let ok = 0; const bad = [];
  el.disabled = true;
  for (let i = 0; i < list.length; i++) {
    el.innerHTML = `<span class="spin sm"></span> ${esc(t('Approving {i} of {n}...', { i: i + 1, n: list.length }))}`;
    try { await WF.call('onb_manual_approve', { order_id: list[i].claim.order_id }); ok++; } catch (e) { bad.push(`${list[i].claim.name}: ${e.message}`); }
    if (i < list.length - 1) await new Promise(res => setTimeout(res, 600));   // the mail service takes about 2 a second
  }
  closeModal(); ui.upiReco = null; wfDrop('onbupi'); render();
  toast(bad.length ? t('{ok} approved, {n} failed: {e}', { ok, n: bad.length, e: bad.join('; ') }) : t('{n} payments approved - confirmation e-mails sent', { n: ok }), bad.length ? 'bad' : 'ok');
};
A.onbupiok = el => confirmBox(t('Approve {n}\'s payment of {a}? Check that UTR {u} is in your bank / UPI app first. The resident gets the confirmation e-mail and invoice, and the hostel gets the application.', { n: el.dataset.n || '', a: inr(+el.dataset.amt || 0), u: el.dataset.utr || '' }),
  () => wfRun(() => WF.call('onb_manual_approve', { order_id: el.dataset.id }), 'Approved - confirmation e-mail sent'), 'Approve');
A.onbupino = el => formModal({
  title: t('Reject UTR {u}', { u: el.dataset.utr || '' }), submit: 'Reject', danger: true,
  fields: [{ name: 'reason', label: 'Reason (the resident can pay and send a UTR again)', value: 'UTR not found in the bank statement', required: true }],
  onSubmit: async v => { try { await WF.call('onb_manual_reject', { order_id: el.dataset.id, reason: v.reason }); } catch (e) { return e.message; } closeModal(); wfDrop('onbupi'); toast(t('Rejected'), 'ok'); render(); },
});
A.onbrecon = () => wfRun(async () => { const r = await WF.call('onb_reconcile'); toast(t('Checked {c} · paid {p} · closed {x} · e-mails {m}', { c: r.checked || 0, p: r.paid || 0, x: r.closed || 0, m: r.mails || 0 }), 'ok'); });
A.onbverify = el => wfRun(async () => { const r = await WF.call('onb_verify', { order_id: el.dataset.id }); toast(t('Gateway says: {s}', { s: r.status }), r.status === 'paid' ? 'ok' : 'bad'); });
A.onbmail = el => wfRun(async () => { const r = await WF.call('onb_email_retry', { order_id: el.dataset.id }); toast(t(r.sent ? 'E-mail sent' : 'E-mail not sent: {e}', { e: r.error || '' }), r.sent ? 'ok' : 'bad'); });

/* ===================================================================== super admin: inquiries & leads */
PAGES['admin-inq'] = {
  title: 'Inquiries & leads', ...wfSuper,
  render(arg) {
    if (arg) return inqDetail(arg);
    const tab = curTab('inqt', 'leads');
    const tabs = seg('inqt', [['leads', 'Leads'], ['insights', 'Insights']], 'leads');
    if (tab === 'insights') {
      const p = { from: curFlt('iqfrom', addDays(today(), -90)), to: curFlt('iqto', today()) };
      const s = wfGet('inqst', JSON.stringify(p), () => WF.call('inq_stats', p));
      if (s.error) return wfErr('Inquiries & leads', s.error);
      if (!s.data) return wfWait('Inquiries & leads');
      const d = s.data, c = d.counts, HN = new Map(Store.hostels.map(h => [h.id, h.name]));
      const tb = (rows, label, nameOf = x => x) => table([{ h: label, f: r => esc(nameOf(r.key)) }, { h: 'Leads', f: r => r.leads }, { h: 'Converted', f: r => r.converted }, { h: 'Conversion', f: r => `${r.rate}%` }], rows.slice().reverse(), { key: 'iq' + label, per: 12 });
      return `${head('Inquiries & leads')}${tabs}<div class="tool"><input type="date" class="hsel" data-flt="iqfrom" value="${esc(p.from)}" aria-label="${esc(t('From'))}"><input type="date" class="hsel" data-flt="iqto" value="${esc(p.to)}" aria-label="${esc(t('To'))}"></div>
        <div class="mini-kpis"><div><b>${c.total}</b><span>${esc(t('Total'))}</span></div><div><b>${c.new || 0}</b><span>${esc(t('New'))}</span></div><div class="bad"><b>${c.pending_followups}</b><span>${esc(t('Pending follow-ups'))}</span></div><div><b>${c.contacted || 0}</b><span>${esc(t('Contacted'))}</span></div><div><b>${c.interested || 0}</b><span>${esc(t('Interested'))}</span></div><div><b>${c.converted || 0}</b><span>${esc(t('Converted'))}</span></div><div><b>${c.lost || 0}</b><span>${esc(t('Lost'))}</span></div><div><b>${d.conversion_rate}%</b><span>${esc(t('Conversion rate'))}</span></div><div class="bad"><b>${c.overdue_followups}</b><span>${esc(t('Overdue follow-ups'))}</span></div></div>
        ${seg('iqper', [['monthly', 'Monthly'], ['weekly', 'Weekly'], ['daily', 'Daily']], 'monthly')}${tb(d[curTab('iqper', 'monthly')] || [], 'Period')}
        <div class="group-t">${esc(t('By source'))}</div>${tb(d.by_source, 'Source')}
        <div class="group-t">${esc(t('By PG'))}</div>${tb(d.by_hostel, 'PG', k => HN.get(k) || (k === 'none' ? t('No PG') : k))}
        <div class="group-t">${esc(t('Follow-up performance'))}</div>${table([{ h: 'Admin', f: r => esc(r.name) }, { h: 'Follow-ups logged', f: r => r.followups }, { h: 'Leads worked', f: r => r.leads }], d.followup_performance, { key: 'iqperf', emptyT: 'No follow-ups logged in this period' })}`;
    }
    const F = k => curFlt('iq' + k, '');
    const p = { status: F('s'), hostel_id: F('h'), from: F('lfrom'), to: F('lto'), q: ui.q.iqq || '', limit: 200 };
    const s = wfGet('inql', JSON.stringify(p), () => WF.call('inq_list', p));
    if (s.error) return wfErr('Inquiries & leads', s.error);
    if (!s.data) return wfWait('Inquiries & leads');
    return `${head('Inquiries & leads', t('{n} shown', { n: s.data.length }))}${tabs}
      ${chips('iqs', [['', 'All'], ['new', 'New'], ['due', 'Follow-up due'], ['contacted', 'Contacted'], ['interested', 'Interested'], ['follow_up', 'Follow-up'], ['converted', 'Converted'], ['lost', 'Lost']], '')}
      <div class="tool"><select class="hsel" data-flt="iqh" aria-label="${esc(t('PG'))}"><option value="">${esc(t('All PGs'))}</option>${Store.hostels.map(h => `<option value="${h.id}" ${h.id === p.hostel_id ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select>
        <input type="date" class="hsel" data-flt="iqlfrom" value="${esc(p.from)}" aria-label="${esc(t('From'))}"><input type="date" class="hsel" data-flt="iqlto" value="${esc(p.to)}" aria-label="${esc(t('To'))}">${searchBox('iqq', 'Search name, mobile, e-mail')}<span class="sp"></span>${btn('', 'wfreload', `aria-label="${esc(t('Refresh'))}"`, 'sm', 'sync')}</div>
      ${table([
        { h: 'Lead', f: l => `<b style="white-space:nowrap">${esc(l.name)}</b><div class="muted sm">${esc(l.phone || '')}${l.email ? ' · ' + esc(l.email) : ''}</div>` },
        { h: 'PG', f: l => nw(esc(l.hostel_name || '—')) }, { h: 'Wants', f: l => nw(esc([l.room_type, l.budget ? inr(l.budget) : '', l.move_in_date ? fmtDate(l.move_in_date) : ''].filter(Boolean).join(' · ') || '—')) },
        { h: 'Status', f: l => leadBadge(l.status) }, { h: 'Follow-up', f: l => (l.next_follow_up ? `<span style="white-space:nowrap" class="${l.next_follow_up < today() && !['converted', 'lost'].includes(l.status) ? 'bad-t' : ''}">${fmtDate(l.next_follow_up)}</span>` : '—') },
        { h: 'Received', f: l => nw(fmtTs(l.created_at)) }, { h: '', acts: true, f: l => btn('Open', 'go', `data-to="admin-inq/${l.id}"`, 'sm', 'eye') },
      ], s.data, { key: 'inql', emptyT: 'No inquiries', empty: 'Inquiries from every PG page arrive here.' })}`;
  },
};
function inqDetail(id) {
  const s = wfGet('inqd:' + id, id, () => WF.call('inq_get', { id }));
  if (s.error) return wfErr('Inquiry', s.error);
  if (!s.data) return wfWait('Inquiry');
  const l = s.data.lead, f = s.data.followups;
  const admins = (typeof adm !== 'undefined' && adm.data && adm.data.profiles ? adm.data.profiles.filter(p => p.is_super) : []);
  const who = (admins.find(a => a.id === l.assigned_to) || {}).full_name;
  return `<div class="row" style="margin:6px 0 10px">${btn('Inquiries', 'go', 'data-to="admin-inq"', 'ghost sm', 'back')}</div>
    ${head(l.name, `${leadBadge(l.status)} · ${esc(l.hostel_name || '')}`)}
    <div class="card"><dl class="kv"><dt>${esc(t('Mobile'))}</dt><dd>${l.phone ? `<a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>` : '—'}</dd><dt>${esc(t('E-mail'))}</dt><dd>${esc(l.email || '—')}</dd><dt>${esc(t('Room type'))}</dt><dd>${esc(l.room_type || '—')}</dd><dt>${esc(t('Budget'))}</dt><dd>${l.budget ? inr(l.budget) : '—'}</dd><dt>${esc(t('Occupants'))}</dt><dd>${esc(l.occupants || '—')}</dd><dt>${esc(t('Move-in'))}</dt><dd>${l.move_in_date ? fmtDate(l.move_in_date) : '—'}</dd><dt>${esc(t('Source'))}</dt><dd>${esc(l.source)}</dd><dt>${esc(t('Message'))}</dt><dd>${esc(l.message || '—')}</dd><dt>${esc(t('Assigned to'))}</dt><dd>${esc(who || (l.assigned_to ? t('Admin') : '—'))}</dd><dt>${esc(t('Next follow-up'))}</dt><dd>${l.next_follow_up ? fmtDate(l.next_follow_up) : '—'}</dd>${l.lost_reason ? `<dt>${esc(t('Lost because'))}</dt><dd>${esc(l.lost_reason)}</dd>` : ''}</dl>
    <div class="row wrap" style="gap:8px;margin-top:12px">${btn('Log follow-up', 'inqfu', `data-id="${esc(l.id)}"`, 'sm primary', 'chat')}${btn('Change status', 'inqst', `data-id="${esc(l.id)}"`, 'sm', 'edit')}${btn('Assign', 'inqas', `data-id="${esc(l.id)}"`, 'sm', 'user')}${l.phone ? `<a class="btn sm wa" href="https://wa.me/91${esc(l.phone)}" target="_blank" rel="noopener">${ico('wa', 'sm')} WhatsApp</a>` : ''}</div></div>
    ${group('History', f.map(x => li({ icon: x.kind === 'status' ? 'tag' : x.kind === 'call' ? 'phone' : x.kind === 'assign' ? 'user' : 'chat', ic: 'mute', t: x.kind === 'status' ? `${t((LEADC[x.prev_status] || [x.prev_status || ''])[0])} → ${t((LEADC[x.new_status] || [x.new_status])[0])}` : `${t(x.kind)}: ${x.note || ''}`, d: [fmtTs(x.created_at), x.actor_name, x.follow_up ? t('next {d}', { d: fmtDate(x.follow_up) }) : '', x.kind === 'status' ? x.note : ''].filter(Boolean).join(' · '), chev: false })).join(''))}`;
}
A.inqfu = el => formModal({ title: 'Log follow-up', submit: 'Save', fields: [{ name: 'kind', label: 'How', type: 'select', value: 'call', options: [{ v: 'call', l: 'Call' }, { v: 'whatsapp', l: 'WhatsApp' }, { v: 'visit', l: 'Visit' }, { v: 'note', l: 'Note' }] }, { name: 'follow', label: 'Next follow-up', type: 'date' }, { name: 'note', label: 'What happened', required: true, full: true, maxlength: 1000, plain: true }],
  onSubmit: async v => { try { await WF.call('inq_followup', { id: el.dataset.id, kind: v.kind, note: v.note, follow_up: v.follow || null }); } catch (e) { return e.message; } wfDrop('inq'); render(); } });
A.inqst = el => formModal({ title: 'Change status', submit: 'Save', fields: [{ name: 'status', label: 'Status', type: 'select', options: Object.keys(LEADC).map(k => ({ v: k, l: LEADC[k][0] })) }, { name: 'follow', label: 'Next follow-up', type: 'date' }, { name: 'why', label: 'Reason (needed for Lost)', full: true, maxlength: 200, plain: true }],
  onSubmit: async v => { try { await WF.call('inq_update', { id: el.dataset.id, status: v.status, lost_reason: v.why, ...(v.follow ? { next_follow_up: v.follow } : {}) }); } catch (e) { return e.message; } wfDrop('inq'); render(); } });
A.inqas = el => {
  const admins = (typeof adm !== 'undefined' && adm.data && adm.data.profiles ? adm.data.profiles.filter(p => p.is_super && p.active !== false) : [{ id: Store.me.id, full_name: Store.me.full_name }]);
  formModal({ title: 'Assign lead', submit: 'Save', fields: [{ name: 'to', label: 'Platform admin', type: 'select', placeholder: 'Nobody', options: admins.map(a => ({ v: a.id, l: a.full_name })) }],
    onSubmit: async v => { try { await WF.call('inq_update', { id: el.dataset.id, assigned_to: v.to || null }); } catch (e) { return e.message; } wfDrop('inq'); render(); } });
};

/* ===================================================================== owner: verification & onboarding */
PAGES['pv-dash'] = {
  title: 'Police verification', when: () => ['owner', 'manager'].includes(ctx().role) && !!ctx().hostelId,
  render(arg) {
    if (arg) return pvDetail('pv-dash', arg, { l: 'Verification', to: 'pv-dash' });
    const tab = curTab('pvdt', 'pv');
    const tabs = seg('pvdt', [['pv', 'Verification'], ['onb', 'Registration & fee']], 'pv');
    if (tab !== 'onb') return pvList('pv-dash', 'owner', 'Police verification', tabs);
    {
      const s = wfGet('onbl', ctx().hostelId, () => WF.call('onb_list', { hostel_id: ctx().hostelId }));
      if (s.error) return wfErr('Police verification', s.error);
      if (!s.data) return wfWait('Police verification');
      const pend = s.data.filter(o => o.admission_status === 'pending');
      return `${head('Police verification', t('{n} waiting for admission', { n: pend.length }))}${tabs}
        <div class="note">${ico('shield', 'sm')} ${esc(t('Every new resident — QR or added by you — is admitted only after the server confirms the onboarding fee, and the PV form and ID papers are in.'))}</div>
        ${table([
          { h: 'Resident', f: o => `<b style="white-space:nowrap">${esc(o.resident_name || '—')}</b><div class="muted sm">${esc(o.resident_phone || '')} · ${esc(t(o.source === 'qr' ? 'QR self check-in' : 'Added by owner'))}</div>` },
          { h: 'Steps', f: o => `<div class="row wrap" style="gap:4px">${stepBadge(o.registration_status === 'complete', o.res_id ? 'Bed given' : 'Needs a bed')}${stepBadge(['paid', 'waived', 'waived_prior_pv', 'not_required'].includes(o.payment_status), ({ paid: 'Fee paid', pending: 'Fee pending', waived_prior_pv: 'No fee: prior PV' })[o.payment_status] || 'No fee')}${stepBadge(o.pv_form_status !== 'pending', 'PV form')}${stepBadge(o.documents_status !== 'missing', 'Papers')}</div>` },
          { h: 'Admission', f: o => badge(o.admission_status === 'admitted' ? 'Admitted' : o.admission_status === 'cancelled' ? 'Cancelled' : 'Pending', o.admission_status === 'admitted' ? 'ok' : o.admission_status === 'cancelled' ? '' : 'warn') },
          { h: 'Started', f: o => fmtTs(o.created_at) },
          { h: '', acts: true, f: o => (o.res_id && o.payment_status === 'pending' ? btn('Collect fee', 'onbcollect', `data-res="${esc(o.res_id)}" data-p="${esc(o.resident_phone || '')}"`, 'sm primary', 'qr') + btn('Send pay link', 'onblink', `data-res="${esc(o.res_id)}" data-p="${esc(o.resident_phone || '')}"`, 'sm', 'wa') : '') },
        ], s.data, { key: 'onbl', emptyT: 'No onboarding yet', empty: 'New residents appear here once central onboarding is switched on for your PG.' })}`;
    }
  },
};
A.onbprior = el => formModal({
  title: t('Police verification already done · {n}', { n: el.dataset.n || '' }), submit: 'Save',
  note: t('No onboarding fee is charged. The HostelOS verification team checks the reference ID and the certificate before approving.'),
  fields: [{ name: 'ref', label: 'Previous PV reference ID', required: true, maxlength: 40, plain: true, full: true }, { name: 'cert', label: 'Certificate (photo or PDF, max 3 MB)', type: 'file', accept: CERT_ACCEPT, required: true, full: true }],
  onSubmit: async v => {
    const ref = pvRefNorm(v.ref); if (!ref) return t('Enter the reference ID: 4-40 letters, digits, / - . _');
    let prep; try { prep = await pvPrepareCert((v.cert || [])[0]); } catch (e) { return e.message; }
    try { const out = await onbPriorSubmit(el.dataset.res, ref, prep); toast(t(out && out.duplicate ? 'Saved. This reference ID is also used by another resident — the team will check it.' : 'Saved — no onboarding fee'), out && out.duplicate ? 'bad' : 'ok'); }
    catch (e) { return e.message; }
    wfDrop(); render();
  },
});
A.onblink = async el => {
  try {
    const r = await WF.call('onb_link', { hostel_id: ctx().hostelId, res_id: el.dataset.res });
    const msg = t('Please pay your HostelOS onboarding fee of {a} to complete your registration: {u}', { a: inr(r.amount || 0), u: r.url });
    if (typeof waOpen === 'function' && el.dataset.p) waOpen(el.dataset.p, msg, 'Send pay link');
    else { await navigator.clipboard.writeText(msg).catch(() => {}); toast(t('Pay link copied'), 'ok'); }
  } catch (e) { toast(e.message, 'bad'); }
};

/* ===================================================================== resident: documents */
PAGES['r-docs'] = {
  title: 'Documents', when: () => isResident(),
  render(arg) {
    const r = typeof meRes === 'function' ? meRes() : null;
    if (!r) return typeof noRecord === 'function' ? noRecord() : '';
    const s = wfGet('rdoc', r.id, () => WF.call('onb_status', { hostel_id: ctx().hostelId, res_id: r.id }));
    if (s.error) return wfErr('Documents', s.error);
    if (!s.data) return wfWait('Documents');
    const { onboarding: o, verification: v, payments = [], renewal } = s.data;
    if (!o) return `${head('Documents')}<div class="card">${empty('Nothing to do here', 'Your hostel keeps your papers. If something is missing, the owner will tell you.')}</div>`;
    const paid = payments.find(p => p.status === 'paid');
    const fee = o.payment_status === 'waived_prior_pv' ? `<div class="note">${ico('shield', 'sm')} ${esc(t('No onboarding fee: you said your police verification is already done. The verification team checks your reference ID and certificate.'))}</div>` : o.payment_status === 'pending' ? `<div class="card"><h3>${ico('rupee', 'sm')} ${esc(t('Onboarding fee'))}</h3><p>${esc(t('Pay {a} to complete your registration. Your admission is confirmed only after the bank confirms the payment.', { a: inr(o.fee_amount || 0) }))}</p>${btn('Pay {a}'.replace('{a}', inr(o.fee_amount || 0)), 'rdocpay', '', 'primary block', 'rupee')}</div>`
      : paid ? group('Onboarding fee', li({ icon: 'check', ic: 'ok', t: `${inr(paid.amount)} · ${t('Paid')}`, d: [fmtTs(paid.paid_at), paid.gateway_payment_id ? t('Txn {n}', { n: paid.gateway_payment_id }) : '', paid.email_status === 'sent' ? t('confirmation e-mailed') : ''].filter(Boolean).join(' · '), chev: false })) : '';
    const ren = renewal && renewal.due ? `<div class="note warn">${ico('repeat', 'sm')} ${esc(t('Annual renewal of {a} is due on {d}.', { a: inr(renewal.amount), d: fmtDate(renewal.due_on) }))} ${btn('Pay renewal', 'rdocpay', 'data-type="renewal"', 'sm primary')}</div>` : '';
    return `<div class="narrow">${head('Documents', o.admission_status === 'admitted' ? t('Registration complete') : t('Complete these steps to finish your registration'))}
      ${ren}${fee}${v ? pvDetail('r-docs', v.id, { l: 'Home', to: 'r-home' }).replace(/<div class="row" style="margin:6px 0 10px">[\s\S]*?<\/div>/, '') : ''}</div>`;
  },
};
A.rdocpay = async el => {
  const r = meRes(); if (!r) return;
  try {
    const out = await WF.call('onb_link', { hostel_id: ctx().hostelId, res_id: r.id });
    location.assign(out.url + '&go=1' + (el.dataset.type === 'renewal' ? '&type=renewal' : ''));
  } catch (e) { toast(e.message, 'bad'); }
};
// The short note on the resident's home screen while onboarding or PV is still open.
function onbResidentBanner(r) {
  const o = r && r.onboarding, pv = (r && r.pv) || {};
  if (o && o.status === 'pending' && o.payment === 'pending' && Number(o.fee) > 0) {
    return `<div class="card"><h3>${ico('shield', 'sm')} ${esc(t('Police verification fee'))}: ${inr(o.fee)}</h3><p class="muted sm">${esc(t('Pay it to complete your registration. You get an e-mail once the payment is verified.'))}</p>${btn(t('Pay {a}', { a: inr(o.fee) }), 'rdocpay', '', 'primary block', 'rupee')}</div>`;
  }
  if (o && o.status === 'pending') {
    const todo = [o.payment === 'pending' ? t('pay the onboarding fee') : '', o.pvForm === 'pending' ? t('fill the PV form') : '', o.documents === 'missing' ? t('upload your ID papers') : '', o.registration !== 'complete' ? t('wait for the hostel to give you a bed') : ''].filter(Boolean);
    return `<div class="note warn">${ico('alert', 'sm')} <span>${esc(t('Finish your registration: {l}.', { l: todo.join(', ') }))}</span> ${btn('Open', 'go', 'data-to="r-docs"', 'sm primary')}</div>`;
  }
  if (pv.central && pv.central !== 'approved') return `<div class="note">${ico('shield', 'sm')} <span>${esc(t('Police verification: {s}', { s: t((PVC[pv.central] || [pv.central])[0]) }))}</span> ${btn('Details', 'go', 'data-to="r-docs"', 'sm')}</div>`;
  return '';
}

/* ===================================================================== agent workspace */
PAGES.agent = {
  title: 'My verifications', when: () => ctx().role === 'agent',
  render(arg) {
    if (arg) return pvDetail('agent', arg, { l: 'My verifications', to: 'agent' });
    const me = wfGet('agme', 'x', () => WF.call('agent_me'));
    if (me.data) Store.agentHostels = me.data.hostels || [];
    const top = me.data ? `<div class="note">${ico('badge', 'sm')} ${esc(t('{n} · {c} — you see only the PGs, blocks and residents assigned to you.', { n: me.data.agent.name, c: me.data.agent.agent_code }))}</div>` : '';
    return top + pvList('agent', 'agent', 'My verifications');
  },
};

// Owners no longer have an inquiries screen (inquiries are the platform's sales pipeline now).
if (PAGES.inquiries) PAGES.inquiries.when = () => false;

/* ===================================================================== demo mode
 * No server: the same calls answered from this browser, so every screen can be opened and tried.
 * Payments are never really taken here, and uploads need the cloud version. */
const DemoWF = {
  KEY: 'hostelos.demo.wf.v4', db: null,
  load() {
    if (this.db) return this.db;
    this.db = LS.get(this.KEY);
    if (!this.db) this.db = this.seed();
    return this.db;
  },
  save() { LS.set(this.KEY, this.db); },
  seed() {
    const D = Demo.load(), now = nowIso(), db = { settings: [{ id: 's0', hostel_id: null, enabled: true, fee_enabled: true, amount: 150, currency: 'INR', frequency: 'one_time', renewal_enabled: false, renewal_amount: null, renewal_grace_days: 15, pv_required: true, pv_retention_days: 180, gateway: 'cashfree' }],
      types: [['photo', 'Passport-size photo', 'resident', true], ['aadhaar_front', 'Aadhaar card (front)', 'resident', true], ['aadhaar_back', 'Aadhaar card (back)', 'resident', true], ['other_id', 'Other government ID', 'resident', false], ['address_proof', 'Permanent address proof', 'resident', false], ['signed_form', 'Signed police verification form', 'resident', false], ['owner_id', 'Owner / landlord ID proof', 'owner', true], ['property_proof', 'Property ownership / rent agreement', 'owner', true], ['prior_certificate', 'Previous police verification certificate', 'resident', false], ['police_ack', 'Police acknowledgement', 'official', false], ['police_certificate', 'Police verification certificate', 'official', false]]
        .map(([code, label, party, mandatory], i) => ({ code, label, party, mandatory, active: true, sort: (i + 1) * 10, accept: 'image/jpeg,image/png,image/webp,application/pdf', max_mb: 3 })),
      vers: [], docs: [], logs: [], onbs: [], pays: [], agents: [{ id: 'ag1', user_id: 'u13', agent_code: 'AG-DEMO1', name: 'Demo Verification Agent', mobile: '9876500013', email: '', organization: 'E-Mitra Kendra, Kota', address: '', status: 'active', created_at: now, last_activity_at: null }],
      asg: [{ id: 'as1', agent_id: 'ag1', hostel_id: 'h1', scope: 'hostel', block: null, res_id: null, starts_on: addDays(today(), -10), ends_on: null, revoked_at: null, created_at: now }],
      leads: [], fups: [] };
    const sts = ['form_pending', 'documents_pending', 'submitted', 'under_verification', 'approved', 'resubmission_required'];
    let n = 0;
    // Demo residents exist only once a hostel was opened; until then a few stand-ins are used.
    const stand = [['h1', 'Aman Gupta', '101', 'A', '1'], ['h1', 'Rohit Verma', '102', 'A', '1'], ['h1', 'Neha Singh', '201', 'B', '2'], ['h1', 'Kabir Khan', '202', 'B', '2'], ['h1', 'Isha Patel', '203', 'B', '2'], ['h3', 'Meera Iyer', 'G1', '', 'G'], ['h3', 'Dev Malhotra', 'G2', '', 'G']];
    const hasRes = D.hostels.some(h => Object.values(D.docs[h.id] || {}).some(x => x.kind === 'res'));
    for (const h of D.hostels) {
      const docs = hasRes ? Object.values(D.docs[h.id] || {}) : stand.filter(x => x[0] === h.id).flatMap(([, name, no, block, floor], i) => [
        { kind: 'room', id: `sr-${h.id}-${i}`, data: { no, block, floor } },
        { kind: 'res', id: `sres-${h.id}-${i}`, data: { name, phone: '98120000' + String(10 + i), status: 'active', roomId: `sr-${h.id}-${i}`, bed: 'A', address: 'Jaipur', guardian: 'Parent', guardianPhone: '9876500099' } }]), rooms = new Map(docs.filter(x => x.kind === 'room').map(x => [x.id, x.data]));
      for (const x of docs.filter(x => x.kind === 'res' && !x.deleted && ['active', 'notice'].includes(x.data.status)).slice(0, 8)) {
        const st = sts[n % sts.length], rm = rooms.get(x.data.roomId) || {}, oid = 'onb' + n, vid = 'pv' + n;
        const pay = st === 'form_pending' ? 'pending' : 'paid';
        db.onbs.push({ id: oid, hostel_id: h.id, res_id: x.id, source: n % 2 ? 'qr' : 'owner', resident_name: x.data.name, resident_phone: x.data.phone, registration_status: 'complete', payment_status: pay, pv_form_status: st === 'form_pending' ? 'pending' : 'submitted', documents_status: ['form_pending', 'documents_pending'].includes(st) ? 'missing' : 'submitted', admission_status: ['form_pending', 'documents_pending'].includes(st) ? 'pending' : 'admitted', fee_amount: 150, created_at: addDays(today(), -n) + 'T09:00:00Z' });
        db.vers.push({ id: vid, request_no: `PV-2026-${String(100 + n).padStart(6, '0')}`, hostel_id: h.id, onboarding_id: oid, res_id: x.id, resident_name: x.data.name, room_id: x.data.roomId, room_no: rm.no || '', bed: x.data.bed, block: rm.block || null, floor: rm.floor || null, status: st, outsourced: h.id === 'h1', form: st === 'form_pending' ? {} : { name: x.data.name, father_name: x.data.guardian || 'Father', dob: '2003-05-14', mobile: x.data.phone, permanent_address: x.data.address || 'Jaipur', id_type: 'aadhaar', id_ref: '234567891234', emergency_name: x.data.guardian || 'Guardian', emergency_phone: x.data.guardianPhone || '9876500099' }, form_submitted_at: st === 'form_pending' ? null : now, resident_remarks: st === 'resubmission_required' ? 'Aadhaar back photo is blurred. Please upload again.' : null, police_ref_no: st === 'approved' ? 'RJ-KOTA-2026-1182' : null, created_at: addDays(today(), -n) + 'T09:00:00Z', updated_at: now, status_changed_at: now });
        if (pay === 'paid') db.pays.push({ id: 'onb_demo' + n, onboarding_id: oid, hostel_id: h.id, res_id: x.id, payment_type: 'onboarding', amount: 150, currency: 'INR', gateway: 'cashfree', gateway_payment_id: 'cf_pay_demo' + n, status: 'paid', verified_via: n % 2 ? 'webhook' : 'verify', paid_at: addDays(today(), -n) + 'T09:05:00Z', email_status: n === 3 ? 'failed' : 'sent', email_last_error: n === 3 ? 'Mail provider refused' : null, created_at: addDays(today(), -n) + 'T09:01:00Z' });
        db.logs.push({ id: 'l' + n, verification_id: vid, hostel_id: h.id, action: 'created', new_status: 'not_started', actor_role: 'system', actor_name: 'System', remarks: 'Verification request opened', internal: false, created_at: addDays(today(), -n) + 'T09:00:00Z' });
        n++;
      }
      for (const q of docs.filter(x => x.kind === 'inquiry')) db.leads.push({ id: q.id, hostel_id: h.id, name: q.data.name, phone: q.data.phone, email: q.data.email, source: 'public_page', room_type: q.data.roomType, budget: q.data.budget, status: q.data.status === 'closed' ? 'lost' : (q.data.status || 'new'), next_follow_up: q.data.followUpDate || null, message: q.data.message, created_at: q.data.createdAt || now });
    }
    const pic = (title, name) => {
      if (typeof document === 'undefined') return null;
      try {
        const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 400); g.strokeStyle = '#1e3a8a'; g.lineWidth = 6; g.strokeRect(12, 12, 576, 376);
        g.fillStyle = '#1e3a8a'; g.font = 'bold 28px sans-serif'; g.fillText(title, 40, 90);
        g.font = '22px sans-serif'; g.fillStyle = '#111'; g.fillText(name + ' (demo)', 40, 180);
        return c.toDataURL('image/png');
      } catch (e) { return null; }
    };
    // [status, fee, extra]
    const plan = [['documents_pending', 'pending'], ['submitted', 'paid'], ['under_verification', 'paid'], ['approved', 'paid'], ['submitted', 'waived_prior_pv', 'prior'], ['submitted', 'paid'], ['documents_pending', 'pending'], ['resubmission_required', 'paid'], ['approved', 'waived_prior_pv', 'prior'], ['under_verification', 'paid', 'cert'], ['submitted', 'waived_prior_pv', 'prior'], ['form_pending', 'pending']];
    db.vers.forEach((v, i) => {
      const [status, pay, extra] = plan[i % plan.length], o = db.onbs.find(x => x.id === v.onboarding_id), prior = extra === 'prior';
      const formed = status !== 'form_pending';
      Object.assign(v, { status, form_submitted_at: formed ? now : null, police_ref_no: ['under_verification', 'approved'].includes(status) && !prior ? 'APP-2026-' + (4400 + i) : null, resident_remarks: status === 'resubmission_required' ? 'Aadhaar back photo is blurred. Please upload again.' : null });
      if (formed && !v.form.name) v.form = { name: v.resident_name, father_name: 'Father', dob: '2003-05-14', mobile: o.resident_phone, permanent_address: 'Jaipur', id_type: 'aadhaar', id_ref: '234567891234', emergency_name: 'Guardian', emergency_phone: '9876500099' };
      Object.assign(o, { payment_status: pay, resident_email: 'resident' + i + '@example.com', pv_form_status: formed ? 'submitted' : 'pending' });
      if (pay !== 'paid') db.pays = db.pays.filter(p => p.onboarding_id !== o.id);
      else if (!db.pays.some(p => p.onboarding_id === o.id)) db.pays.push({ id: 'onb_demo' + i, onboarding_id: o.id, hostel_id: v.hostel_id, res_id: v.res_id, payment_type: 'onboarding', amount: 150, currency: 'INR', gateway: 'cashfree', gateway_payment_id: 'cf_pay_demo' + i, status: 'paid', verified_via: 'webhook', paid_at: o.created_at, email_status: 'sent', created_at: o.created_at });
      const add = (code, title) => { const url = pic(title, v.resident_name); if (url) db.docs.push({ id: 'd-' + code + '-' + i, verification_id: v.id, hostel_id: v.hostel_id, doc_type: code, party: code === 'police_certificate' ? 'official' : 'resident', mime: 'image/png', status: 'submitted', uploaded_role: 'resident', created_at: now, demoUrl: url }); };
      // one "already verified" applicant has no bed yet, so Reject (and register again) can be tried
      if (prior && status === 'submitted') { Object.assign(v, { res_id: null, room_no: null, bed: null, block: null, floor: null }); o.res_id = null; o.resident_phone = '98980001' + String(10 + i); }
      if (prior) { add('prior_certificate', 'Police Verification Certificate'); const ref = 'RJ/KOTA/PV/2025/' + (4471 + i); Object.assign(v, { prior_verified: true, prior_ref_no: ref, prior_ref_norm: ref.replace(/[^A-Z0-9]/g, '') }); }
      else if (!['documents_pending', 'form_pending'].includes(status)) { add('photo', 'Passport-size photo'); add('aadhaar_front', 'Aadhaar card (front)'); add('aadhaar_back', 'Aadhaar card (back)'); }
      if (extra === 'cert' || (status === 'approved' && !prior)) add('police_certificate', 'Police Verification Certificate');
    });
    if (!db.leads.length) ['Riya Mehta', 'Karan Joshi', 'Sneha Rao', 'Vivek Jain', 'Pooja Nair', 'Arjun Das'].forEach((nm, i) => db.leads.push({ id: 'inq-demo' + i, hostel_id: D.hostels[i % D.hostels.length].id, name: nm, phone: '98290000' + (10 + i), email: null, source: i % 3 ? 'public_page' : 'walk_in', room_type: i % 2 ? 'Double sharing' : 'Single', budget: 6000 + i * 500, status: ['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost'][i], next_follow_up: i < 4 ? addDays(today(), i - 2) : null, message: 'Looking for a PG near college', created_at: addDays(today(), -i * 6) + 'T10:00:00Z' }));
    return db;
  },
  role() { const c = ctx(); if (Store.me && Store.me.is_super) return 'super'; if (c.role === 'agent') return 'agent'; if (['owner', 'manager'].includes(c.role)) return 'owner'; if (c.role === 'resident') return 'resident'; return null; },
  visible(v) {
    const r = this.role(), db = this.load();
    if (r === 'super') return true;
    if (r === 'owner') return v.hostel_id === ctx().hostelId;
    if (r === 'resident') return v.hostel_id === ctx().hostelId && v.res_id === ctx().refId;
    if (r === 'agent') { const td = today(); return db.asg.some(a => a.agent_id === 'ag1' && !a.revoked_at && a.starts_on <= td && (!a.ends_on || a.ends_on >= td) && a.hostel_id === v.hostel_id && (a.scope === 'hostel' || (a.scope === 'block' && a.block === v.block) || (a.scope === 'resident' && a.res_id === v.res_id))); }
    return false;
  },
  // the demo's stand-in for the database trigger: a resident gets an onboarding + PV request
  ensure(hostelId, resId) {
    const db = this.load(), r = Store.get(resId) || {}, fee = (db.settings.find(x => !x.hostel_id) || {}).amount || 0;
    let o = db.onbs.find(x => x.hostel_id === hostelId && x.res_id === resId);
    if (!o) { o = { id: uid('onb'), hostel_id: hostelId, res_id: resId, source: 'owner', resident_name: r.name, resident_phone: r.phone, registration_status: 'complete', payment_status: 'pending', pv_form_status: 'pending', documents_status: 'missing', admission_status: 'pending', fee_amount: fee, created_at: nowIso() }; db.onbs.push(o); }
    if (!db.vers.some(x => x.onboarding_id === o.id)) db.vers.push({ id: uid('pv'), request_no: 'PV-2026-' + String(200 + db.vers.length).padStart(6, '0'), hostel_id: hostelId, onboarding_id: o.id, res_id: resId, resident_name: r.name || o.resident_name, room_no: (Store.get(r.roomId) || {}).no || '', bed: r.bed, status: 'form_pending', form: {}, created_at: nowIso(), updated_at: nowIso() });
    return o;
  },
  log(v, action, extra = {}) { this.load().logs.push({ id: uid('l'), verification_id: v.id, hostel_id: v.hostel_id, action, actor_role: this.role(), actor_name: Store.me.full_name, internal: false, created_at: nowIso(), ...extra }); },
  // the resident made from a waiting check-in takes over its records (the database does this in the cloud)
  adopt(signupId, resId) {
    const db = this.load();
    for (const list of [db.onbs, db.vers, db.pays]) for (const x of list) if (x.res_id === signupId) x.res_id = resId;
    this.save();
  },
  // the same rules as api/_verification.js, on this browser's data
  stage(v) { return pvStageOf(v, this.load().onbs.find(o => o.id === v.onboarding_id), false); },
  emails(v) { const out = {}; for (const l of this.load().logs.filter(x => x.verification_id === v.id && /^email_/.test(x.action))) out[l.action.slice(6)] = l.created_at; return out; },
  async run(action, b) {
    const db = this.load(), role = this.role(), hn = id => (Store.hostels.find(h => h.id === id) || Demo.load().hostels.find(h => h.id === id) || {}).name || '';
    const need = ok => { if (!ok) throw new AppError('Not allowed'); };
    const ver = id => { const v = db.vers.find(x => x.id === id); if (!v || !this.visible(v)) throw new AppError('Verification not found'); return v; };
    const out = (() => {
      switch (action) {
        case 'agent_me': { if (!Store.me || Store.me.id !== 'u13') throw new AppError('Not a verification agent'); const a = db.agents[0]; if (a.status !== 'active') throw new AppError('Not a verification agent'); return { agent: a, assignments: db.asg.filter(x => !x.revoked_at), hostels: Demo.load().hostels.filter(h => db.asg.some(x => !x.revoked_at && x.hostel_id === h.id)) }; }
        case 'pv_list': {
          let rows = db.vers.filter(v => this.visible(v));
          if (b.hostel_id) rows = rows.filter(v => v.hostel_id === b.hostel_id);
          const all = rows;
          if (b.status) rows = rows.filter(v => v.status === b.status);
          for (const [k, c] of [['block', 'block'], ['floor', 'floor'], ['room', 'room_no']]) if (b[k]) rows = rows.filter(v => String(v[c]) === String(b[k]));
          if (b.q) { const q = String(b.q).toLowerCase(); rows = rows.filter(v => [v.resident_name, v.request_no, (db.onbs.find(o => o.id === v.onboarding_id) || {}).resident_phone].join(' ').toLowerCase().includes(q)); }
          const G = { pending: s => !['approved', 'rejected'].includes(s), completed: s => s === 'approved', documents_pending: s => s === 'documents_pending', under_verification: s => s === 'under_verification', rejected: s => ['rejected', 'resubmission_required'].includes(s) };
          const counts = { total: rows.length, completed: 0, pending: 0, documents_pending: 0, under_verification: 0, rejected: 0, outsourced: 0 };
          for (const v of rows) { if (v.status === 'approved') counts.completed++; else if (v.status !== 'rejected') counts.pending++; if (v.status === 'documents_pending') counts.documents_pending++; if (v.status === 'under_verification') counts.under_verification++; if (['rejected', 'resubmission_required'].includes(v.status)) counts.rejected++; if (v.outsourced) counts.outsourced++; }
          const list = G[b.group] ? rows.filter(v => G[b.group](v.status)) : rows;
          const page = list.slice(+b.offset || 0, (+b.offset || 0) + (+b.limit || 50)).map(v => { const o = db.onbs.find(x => x.id === v.onboarding_id) || {}; return { ...v, hostel_name: hn(v.hostel_id), registered_at: o.created_at, admission_status: o.admission_status, ...(role === 'agent' ? {} : { payment_status: o.payment_status, resident_phone: o.resident_phone }) }; });
          return { role, counts, total: list.length, rows: page, facets: { blocks: [...new Set(all.map(v => v.block).filter(Boolean))], floors: [...new Set(all.map(v => v.floor).filter(Boolean))], rooms: [...new Set(all.map(v => v.room_no).filter(Boolean))] } };
        }
        case 'pv_board': {
          need(role === 'super');
          const all = db.vers.filter(v => !b.hostel_id || v.hostel_id === b.hostel_id).map(v => ({ v, o: db.onbs.find(x => x.id === v.onboarding_id) || {}, ...this.stage(v) }));
          const counts = { fee: { total: 0 }, paid: { total: 0 }, prior: { total: 0 } };
          for (const x of all) { counts[x.tab].total++; counts[x.tab][x.stage] = (counts[x.tab][x.stage] || 0) + 1; }
          const tab = ['fee', 'paid', 'prior'].includes(b.tab) ? b.tab : 'paid', chip = b.stage || 'all';
          let list = all.filter(x => x.tab === tab && (chip === 'all' || (chip === 'new' ? ['apply', 'waiting'].includes(x.stage) : x.stage === chip)));
          if (b.q) { const q = String(b.q).toLowerCase(); list = list.filter(x => [x.v.resident_name, x.v.request_no, x.o.resident_phone].join(' ').toLowerCase().includes(q)); }
          const off = +b.offset || 0;
          return { tab, counts, total: list.length, ids: tab === 'fee' ? list.filter(x => x.stage === 'fee_due').map(x => x.v.id) : [], rows: list.slice(off, off + 50).map(x => ({ id: x.v.id, request_no: x.v.request_no, resident_name: x.v.resident_name, hostel_name: hn(x.v.hostel_id), phone: x.o.resident_phone || '', email: x.o.resident_email || '', stage: x.stage, tab: x.tab, prior_ref_no: x.v.prior_ref_no || null, prior_ref_dup: !!x.v.prior_ref_dup, police_ref_no: x.v.police_ref_no || null, updated_at: x.v.updated_at, emails: this.emails(x.v) })) };
        }
        case 'pv_decide': {
          need(['super', 'agent'].includes(role)); const v = ver(b.id), ref = String(b.ref_no || '').trim(), why = String(b.remarks || '').trim();
          const set = (status, extra) => { this.log(v, 'status_change', { prev_status: v.status, new_status: status }); Object.assign(v, { status, status_changed_at: nowIso(), updated_at: nowIso(), ...extra }); return { ok: true }; };
          if (b.decision === 'apply') { if (ref.length < 3) throw new AppError('Enter the police application number'); return set('under_verification', { police_ref_no: ref }); }
          if (b.decision === 'approve') {
            need(role === 'super');
            if (ref && ref.length < 3) throw new AppError('The reference number is too short');
            if (!v.prior_verified && !ref && !db.docs.some(x => x.verification_id === v.id && x.doc_type === 'police_certificate' && x.status !== 'replaced')) throw new AppError('Upload the certificate or enter the reference number');
            if (!v.form_submitted_at) throw new AppError('The PV form has not been submitted');
            set('approved', ref ? { police_ref_no: ref } : {});
            const o = db.onbs.find(x => x.id === v.onboarding_id) || {}, at = nowIso();
            const done = v.police_ref_no || v.prior_ref_no || '', tail = done ? ' · Reference ' + done : '';
            const pv = { status: 'verified', central: 'approved', verificationId: v.id, requestNo: v.request_no, refNo: done || undefined, changedOn: today() };
            const row = (id, kind, resId, data, roomId = null) => ({ hostel_id: v.hostel_id, id, kind, res_id: resId, room_id: roomId, day: kind === 'ntf' ? today() : null, deleted: false, data });
            const bell = (id, to, title, body, link, rid) => row(id, 'ntf', rid, { id, to, resId: rid, staffId: null, read: false, title, body, link, date: today(), ts: at });
            const stored = Demo.load().docs[v.hostel_id] || {}, rows = [];
            if (v.res_id) {
              const old = stored[v.res_id];
              if (old) rows.push(row(v.res_id, 'res', v.res_id, { ...old.data, pv }, old.room_id || null));
              rows.push(bell('ntf-pvok-' + v.id, 'admin', 'Police verification done', v.resident_name + tail, 'residents/' + v.res_id, null),
                bell('ntf-pvme-' + v.id, 'res', 'Police verification approved', 'Your police verification is complete' + tail, 'r-docs', v.res_id));
            } else {
              // not a resident yet: the application reaches the owner, who reviews or rejects it
              const sid = o.signup_id || 'signup-' + v.id, old = stored[sid];
              rows.push(row(sid, 'signup', null, { ...(old ? old.data : { id: sid, name: v.resident_name, phone: o.resident_phone || '', email: o.resident_email || '', date: today(), ts: at, docs: [] }), status: 'pending', pv }),
                bell('ntf-' + sid, 'admin', 'New resident application', v.resident_name + tail + ' · police verification done', 'residents', null));
            }
            Backend.push(rows).catch(() => {});
            return { ok: true, sent_to_owner: !v.res_id };
          }
          if (why.length < 3) throw new AppError('Write the reason for the resident');
          return set(role === 'super' && v.prior_verified && !v.res_id ? 'rejected' : 'resubmission_required', { resident_remarks: why });
        }
        case 'pv_email': {
          need(role === 'super');
          const MAIL = { fee: ['Police verification fee pending', 'Your police verification fee is still pending. Scan the QR code or press the button to pay.'], approved: ['Police verification approved', 'Good news: your police verification is approved.'], rejected: ['Police verification not approved', 'We could not approve your police verification.'] };
          const results = (b.ids || []).slice(0, 5).map(id => {
            const v = ver(id), o = db.onbs.find(x => x.id === v.onboarding_id) || {}, st = this.stage(v).stage, sent = this.emails(v)[b.kind];
            const out = { id, name: v.resident_name, to: o.resident_email || '' };
            const want = { fee: 'fee_due', approved: 'approved', rejected: 'rejected' }[b.kind];
            const why = st !== want ? 'This e-mail does not fit the current status' : !o.resident_email ? 'No valid e-mail address on the registration' : sent && (b.kind === 'fee' ? Date.now() - Date.parse(sent) < 864e5 : Date.parse(sent) >= Date.parse(v.status_changed_at || 0)) ? 'This e-mail was already sent' : '';
            if (why) return { ...out, ok: false, reason: why };
            if (b.preview) return { ...out, ok: true, subject: MAIL[b.kind][0] + ' (demo)', lines: [MAIL[b.kind][1], ...(b.kind === 'rejected' ? ['Reason: ' + (v.resident_remarks || '')] : [])], qr: b.kind !== 'approved' };
            this.log(v, 'email_' + b.kind, { internal: true });
            return { ...out, ok: true };
          });
          return { results };
        }
        case 'pv_doc_remove': {
          need(['super', 'agent'].includes(role));
          db.docs = db.docs.filter(x => !(x.id === b.doc_id && x.doc_type === 'police_certificate'));
          return { ok: true };
        }
        case 'pv_doc_demo': {
          const v = ver(b.id);
          db.docs.filter(x => x.verification_id === v.id && x.doc_type === b.doc_type).forEach(x => { x.status = 'replaced'; });
          db.docs.push({ id: uid('d'), verification_id: v.id, hostel_id: v.hostel_id, doc_type: b.doc_type, party: b.doc_type === 'police_certificate' ? 'official' : 'resident', mime: b.mime, status: 'submitted', uploaded_role: role, created_at: nowIso(), demoUrl: b.data });
          return { ok: true };
        }
        case 'pv_get': { const v = ver(b.id); const o = db.onbs.find(x => x.id === v.onboarding_id) || null; const h = Demo.load().hostels.find(x => x.id === v.hostel_id) || {}; return { role, ...this.stage(v), emails: this.emails(v), verification: v, documents: db.docs.filter(d => d.verification_id === v.id), owner_documents: db.docs.filter(d => !d.verification_id && d.hostel_id === v.hostel_id), logs: db.logs.filter(l => l.verification_id === v.id && (['super', 'agent'].includes(role) || !l.internal)).slice().reverse(), types: db.types.filter(x => x.active), hostel: { ...h, owner_name: 'Ramesh Sharma' }, onboarding: o && role === 'agent' ? { ...o, payment_status: undefined } : o }; }
        case 'pv_status': { need(['super', 'agent'].includes(role)); const v = ver(b.id); if (role === 'agent' && ['approved', 'rejected'].includes(b.status)) throw new AppError('Agents cannot approve or reject a verification'); if (['rejected', 'resubmission_required'].includes(b.status) && String(b.remarks || '').trim().length < 3) throw new AppError('Write a remark for the resident'); if (b.status === 'approved' && !v.form_submitted_at) throw new AppError('The PV form has not been submitted'); this.log(v, 'status_change', { prev_status: v.status, new_status: b.status, remarks: b.remarks }); if (b.internal) this.log(v, 'internal_remark', { remarks: b.internal, internal: true }); Object.assign(v, { status: b.status, resident_remarks: b.remarks || v.resident_remarks, police_ref_no: b.ref_no || v.police_ref_no, updated_at: nowIso() }); return { ok: true }; }
        case 'pv_bulk_status': { need(role === 'super'); for (const id of b.ids) { const v = ver(id); this.log(v, 'status_change', { prev_status: v.status, new_status: b.status }); v.status = b.status; } return { ok: b.ids.length, failed: [] }; }
        case 'pv_remark': { need(['super', 'agent'].includes(role)); const v = ver(b.id); this.log(v, b.internal ? 'internal_remark' : 'remark', { remarks: b.remarks, internal: !!b.internal }); if (!b.internal) v.resident_remarks = b.remarks; return { ok: true }; }
        case 'pv_form_save': { const v = ver(b.id); need(role !== 'owner'); v.form = { ...b.form }; if (b.final) { v.form_submitted_at = nowIso(); if (['not_started', 'form_pending', 'resubmission_required'].includes(v.status)) v.status = 'documents_pending'; const o = db.onbs.find(x => x.id === v.onboarding_id); if (o) o.pv_form_status = 'submitted'; } this.log(v, b.final ? 'form_submitted' : 'form_saved'); return { ok: true }; }
        case 'pv_owner_docs': return { documents: db.docs.filter(d => !d.verification_id && d.hostel_id === b.hostel_id), types: db.types.filter(x => x.party === 'owner' && x.active) };
        case 'pv_types': return db.types;
        case 'pv_types_save': { need(role === 'super'); for (const ty of b.types) { const i = db.types.findIndex(x => x.code === ty.code); const row = { accept: 'image/jpeg,image/png,image/webp,application/pdf', ...ty }; if (i >= 0) db.types[i] = { ...db.types[i], ...row }; else db.types.push(row); } return db.types; }
        case 'pv_doc_url': { const d = db.docs.find(x => x.id === b.doc_id); if (d && d.demoUrl) { ver(d.verification_id); return { url: d.demoUrl, mime: d.mime }; } throw new AppError('Documents need the cloud version. In demo mode nothing is uploaded.'); }
        case 'pv_upload_url': case 'pv_doc_register': case 'onb_prior_upload': throw new AppError('Documents need the cloud version. In demo mode nothing is uploaded.');
        case 'pv_cert_view': {
          const v = ver(b.id), d = db.docs.filter(x => x.verification_id === v.id && ['prior_certificate', 'police_certificate', 'police_ack'].includes(x.doc_type) && x.status !== 'replaced').pop();
          const head = { role, resident_name: v.resident_name, request_no: v.request_no, status: v.status, prior_verified: !!v.prior_verified, prior_ref_no: v.prior_ref_no || null, ...(role === 'owner' ? {} : { prior_ref_dup: !!v.prior_ref_dup }) };
          if (!d || !d.demoUrl) return { ...head, none: true };
          this.log(v, 'doc_view', { document_id: d.id });
          return { ...head, doc_id: d.id, doc_type: d.doc_type, doc_status: d.status, mime: d.mime, url: d.demoUrl };
        }
        case 'onb_prior_pv': {
          need(['owner', 'super'].includes(role));
          const ref = pvRefNorm(b.ref_no); if (!ref) throw new AppError('Enter the reference ID: 4-40 letters, digits, / - . _');
          if (!b.demo || !b.demo.mime) throw new AppError('Upload the police verification certificate');
          const o = this.ensure(b.hostel_id, b.res_id);
          if (o.payment_status === 'paid') throw new AppError('The onboarding fee is already paid for this resident');
          const v = db.vers.find(x => x.onboarding_id === o.id);
          const norm = ref.replace(/[^A-Z0-9]/g, ''), dup = db.vers.some(x => x.id !== v.id && x.prior_ref_norm === norm);
          db.docs.push({ id: uid('d'), verification_id: v.id, hostel_id: b.hostel_id, doc_type: 'prior_certificate', party: 'resident', mime: b.demo.mime, status: 'submitted', uploaded_role: role, created_at: nowIso(), demoUrl: b.demo.data });
          Object.assign(v, { prior_verified: true, prior_ref_no: ref, prior_ref_norm: norm, prior_ref_dup: dup, updated_at: nowIso() });
          if (dup) db.vers.filter(x => x.prior_ref_norm === norm).forEach(x => { x.prior_ref_dup = true; });
          o.payment_status = 'waived_prior_pv'; o.documents_status = 'submitted';
          this.log(v, 'prior_verification', { remarks: 'Previous police verification reference ' + ref });
          return { ok: true, ref, duplicate: dup, verification_id: v.id };
        }
        case 'agent_list': need(role === 'super'); return db.agents.map(a => { const mine = db.asg.filter(x => x.agent_id === a.id); const list = db.vers.filter(v => mine.some(x => !x.revoked_at && x.hostel_id === v.hostel_id && (x.scope === 'hostel' || x.res_id === v.res_id || x.block === v.block))); const done = list.filter(v => v.status === 'approved').length; return { ...a, username: a.user_id === 'u13' ? 'agent.demo' : null, stats: { assignments: mine, total: list.length, completed: done, pending: list.filter(v => !['approved', 'rejected'].includes(v.status)).length, missing_docs: list.filter(v => ['documents_pending', 'resubmission_required'].includes(v.status)).length, completion_rate: list.length ? Math.round(done / list.length * 100) : 0 } }; });
        case 'agent_save': { need(role === 'super'); if (b.id) { Object.assign(db.agents.find(a => a.id === b.id), { name: b.name, mobile: b.mobile, email: b.email, organization: b.organization, address: b.address }); return { ok: true }; } const a = { id: uid('ag'), user_id: null, agent_code: 'AG-' + Math.random().toString(16).slice(2, 8).toUpperCase(), name: b.name, mobile: b.mobile, email: b.email, organization: b.organization, address: b.address, status: 'active', created_at: nowIso() }; db.agents.push(a); return { ok: true, id: a.id, agent_code: a.agent_code, username: slug(b.username || b.name + '.agent'), password: b.password || 'demo-not-created' }; }
        case 'agent_status': { need(role === 'super'); const a = db.agents.find(x => x.id === b.id); if (a.status === 'revoked') throw new AppError('A revoked agent cannot be switched back on.'); a.status = b.status; if (b.status === 'revoked') db.asg.filter(x => x.agent_id === a.id).forEach(x => { x.revoked_at = x.revoked_at || nowIso(); }); return { ok: true }; }
        case 'agent_reset_password': need(role === 'super'); return { ok: true, password: 'demo-' + Math.random().toString(36).slice(2, 8) };
        case 'agent_assign': { need(role === 'super'); const ids = b.scope === 'resident' ? (b.res_ids || []) : [null]; for (const r of ids) db.asg.push({ id: uid('as'), agent_id: b.agent_id, hostel_id: b.hostel_id, scope: b.scope, block: b.scope === 'block' ? b.block : null, res_id: r, starts_on: b.starts_on || today(), ends_on: b.ends_on || null, revoked_at: null, created_at: nowIso() }); return { ok: true }; }
        case 'agent_unassign': { need(role === 'super'); const x = db.asg.find(a => a.id === b.assignment_id); if (x) x.revoked_at = nowIso(); return { ok: true }; }
        case 'agent_activity': return db.logs.filter(l => l.actor_role === 'agent').slice(-50).reverse();
        case 'onb_settings_get': return db.settings;
        case 'onb_settings_save': { need(role === 'super'); if (!(+b.amount >= 1)) throw new AppError('Enter the fee in rupees'); const row = { enabled: !!b.enabled, fee_enabled: b.fee_enabled !== false, amount: +b.amount, frequency: b.frequency, renewal_enabled: b.frequency === 'annual' && !!b.renewal_enabled, renewal_amount: b.renewal_amount || null, renewal_grace_days: +b.renewal_grace_days || 15, pv_required: b.pv_required !== false, pv_retention_days: +b.pv_retention_days || 180 }; if (!b.hostel_id && b.pay_mode !== undefined) Object.assign(row, { pay_mode: b.pay_mode === 'manual_upi' ? 'manual_upi' : 'gateway', upi_id: b.upi_id || null, upi_name: b.upi_name || null }); const cur = db.settings.find(s => (s.hostel_id || null) === (b.hostel_id || null)); if (cur) Object.assign(cur, row); else db.settings.push({ id: uid('s'), hostel_id: b.hostel_id, ...row }); return db.settings; }
        case 'onb_settings_delete': need(role === 'super'); db.settings = db.settings.filter(s => s.hostel_id !== b.hostel_id); return { ok: true };
        case 'onb_payments': { need(role === 'super'); let rows = db.pays.slice(); if (b.status) rows = rows.filter(p => p.status === b.status); if (b.hostel_id) rows = rows.filter(p => p.hostel_id === b.hostel_id); if (b.email === 'failed') rows = rows.filter(p => p.email_status === 'failed'); const summary = { paid: db.pays.filter(p => p.status === 'paid').length, paid_amount: db.pays.filter(p => p.status === 'paid').reduce((a, p) => a + p.amount, 0), pending: 0, failed: 0, duplicate: 0, email_failed: db.pays.filter(p => p.email_status === 'failed').length }; return { rows: rows.map(p => { const o = db.onbs.find(x => x.id === p.onboarding_id) || {}; return { ...p, resident_name: o.resident_name, resident_phone: o.resident_phone, hostel_name: hn(p.hostel_id) }; }), summary }; }
        case 'onb_history': return db.pays.filter(p => p.onboarding_id === b.onboarding_id).flatMap(p => [{ event: 'order_created', amount: p.amount, order_id: p.id, created_at: p.created_at, source: 'api' }, { event: 'paid', amount: p.amount, order_id: p.id, gateway_payment_id: p.gateway_payment_id, created_at: p.paid_at, source: p.verified_via }, { event: p.email_status === 'sent' ? 'email_sent' : 'email_failed', order_id: p.id, created_at: p.paid_at, source: 'mail', note: p.email_last_error }]);
        case 'onb_status': { const o = db.onbs.find(x => x.hostel_id === b.hostel_id && x.res_id === b.res_id) || null; if (!o) return { onboarding: null }; return { role, onboarding: o, payments: db.pays.filter(p => p.onboarding_id === o.id), verification: db.vers.find(v => v.onboarding_id === o.id) || null, renewal: null }; }
        case 'onb_list': return db.onbs.filter(o => o.hostel_id === b.hostel_id);
        case 'onb_link': { const o = db.onbs.find(x => x.hostel_id === b.hostel_id && x.res_id === b.res_id); if (!o) throw new AppError('No onboarding for this resident'); const g = db.settings.find(x => !x.hostel_id) || {}, manual = g.pay_mode === 'manual_upi' && !!g.upi_id; return { url: location.origin + '/pay.html?onb=demo-' + o.id + '&t=demo', amount: o.fee_amount || 0, demo: true, manual, upi: manual ? { id: g.upi_id, name: g.upi_name || 'RahoMate' } : null }; }
        case 'onb_pay': {
          const g = db.settings.find(x => !x.hostel_id) || {}, o = db.onbs.find(x => x.hostel_id === b.hostel_id && x.res_id === b.res_id);
          if (!o || g.pay_mode !== 'manual_upi') throw new AppError('Payments need the cloud version. In demo mode no money is taken.');
          return { manual: true, order_id: 'onb_demo_' + o.id, amount: o.fee_amount || 0 };
        }
        case 'onb_hold': {
          need(['owner', 'super'].includes(role));
          const waiting = Store.all('signup').find(a => a.desk && a.phone === b.entry.phone && ['awaiting_payment', 'awaiting_approval'].includes(a.status));
          const id = waiting ? waiting.id : 'signup-' + b.app, status = b.prior ? 'awaiting_approval' : 'awaiting_payment';
          Store.put('signup', { ...(waiting || {}), ...b.entry, id, status, desk: b.desk, pv: { refNo: b.prior ? b.prior.ref : '', self: !!b.prior }, date: today(), ts: nowIso() });
          const o = this.ensure(b.hostel_id, id), v = db.vers.find(x => x.onboarding_id === o.id);
          Object.assign(v, { form: { ...b.form }, form_submitted_at: nowIso(), status: 'documents_pending', updated_at: nowIso() });
          o.pv_form_status = 'submitted';
          return { ok: true, res_id: id, prior: status === 'awaiting_approval' };
        }
        case 'onb_utr': return { result: 'ok', utr: b.utr };
        case 'onb_demo_paid': {
          need(['owner', 'super'].includes(role));
          const o = this.ensure(b.hostel_id, b.res_id); o.payment_status = 'paid';
          if (b.res_id.startsWith('signup-')) Store.patch(b.res_id, { status: 'pending' });
          else Store.patch(b.res_id, { onboarding: { status: 'pending', registration: 'complete', payment: 'paid', pvForm: o.pv_form_status, fee: o.fee_amount } });
          db.pays.push({ id: 'onb_demo_' + o.id, onboarding_id: o.id, hostel_id: b.hostel_id, res_id: b.res_id, payment_type: 'onboarding', amount: o.fee_amount || 0, status: 'paid', gateway_payment_id: 'DEMO-' + o.id, paid_at: nowIso(), created_at: nowIso(), email_status: 'sent' });
          return { ok: true };
        }
        case 'onb_checkin_form': {
          need(['owner', 'super'].includes(role));
          const o = this.ensure(b.hostel_id, b.res_id), v = db.vers.find(x => x.onboarding_id === o.id);
          if (v.form_submitted_at) throw Object.assign(new AppError('The police verification form is already submitted'), { status: 409 });
          if (!b.prior) for (const k of ['name', 'father_name', 'gender', 'dob', 'permanent_address', 'police_station', 'district', 'state']) if (!b.form[k]) throw new AppError('Fill in: ' + k.replace(/_/g, ' '));
          Object.assign(v, { form: { ...b.form }, form_submitted_at: nowIso(), status: 'documents_pending', updated_at: nowIso() });
          o.pv_form_status = 'submitted'; this.log(v, 'form_submitted');
          Store.patch(b.res_id, { onboarding: { status: 'pending', registration: 'complete', payment: o.payment_status, pvForm: 'submitted', fee: o.fee_amount } });
          return { ok: true, verification_id: v.id };
        }
        case 'onb_waive': { need(role === 'super'); const o = db.onbs.find(x => x.id === b.onboarding_id); o.payment_status = 'waived'; return { ok: true }; }
        case 'onb_reconcile': return { checked: 0, paid: 0, closed: 0, mails: 0 };
        case 'onb_manual_list': { need(role === 'super'); return []; }
        case 'onb_manual_approve': case 'onb_manual_reject': { need(role === 'super'); return { ok: true }; }
        case 'onb_verify': return { status: (db.pays.find(p => p.id === b.order_id) || {}).status || 'pending' };
        case 'onb_email_retry': { const p = db.pays.find(x => x.id === b.order_id); p.email_status = 'sent'; p.email_last_error = null; return { sent: true }; }
        case 'inq_list': { need(role === 'super'); let rows = db.leads.slice().sort((a, c) => String(c.created_at).localeCompare(a.created_at)); if (b.status === 'due') rows = rows.filter(l => l.next_follow_up && l.next_follow_up <= today() && !['converted', 'lost'].includes(l.status)); else if (b.status) rows = rows.filter(l => l.status === b.status); if (b.hostel_id) rows = rows.filter(l => l.hostel_id === b.hostel_id); if (b.q) { const q = b.q.toLowerCase(); rows = rows.filter(l => [l.name, l.phone, l.email].join(' ').toLowerCase().includes(q)); } return rows.map(l => ({ ...l, hostel_name: hn(l.hostel_id) })); }
        case 'inq_get': { need(role === 'super'); const l = db.leads.find(x => x.id === b.id); if (!l) throw new AppError('Inquiry not found'); return { lead: { ...l, hostel_name: hn(l.hostel_id) }, followups: db.fups.filter(f => f.lead_id === l.id).slice().reverse() }; }
        case 'inq_update': { need(role === 'super'); const l = db.leads.find(x => x.id === b.id); if (b.status && b.status !== l.status) { if (b.status === 'lost' && String(b.lost_reason || '').trim().length < 2) throw new AppError('Say why the lead was lost'); db.fups.push({ id: uid('f'), lead_id: l.id, kind: 'status', prev_status: l.status, new_status: b.status, note: b.lost_reason, actor_name: Store.me.full_name, created_at: nowIso() }); l.status = b.status; if (b.status === 'lost') l.lost_reason = b.lost_reason; } if (b.assigned_to !== undefined) l.assigned_to = b.assigned_to; if (b.next_follow_up !== undefined) l.next_follow_up = b.next_follow_up; return this.run('inq_get', b); }
        case 'inq_followup': { need(role === 'super'); const l = db.leads.find(x => x.id === b.id); db.fups.push({ id: uid('f'), lead_id: l.id, kind: b.kind, note: b.note, follow_up: b.follow_up, actor_id: Store.me.id, actor_name: Store.me.full_name, created_at: nowIso() }); l.next_follow_up = b.follow_up; if (l.status === 'new') l.status = 'contacted'; return this.run('inq_get', b); }
        case 'inq_stats': {
          need(role === 'super');
          const ls = db.leads.filter(l => isoDay(l.created_at) >= b.from && isoDay(l.created_at) <= b.to), c = { total: ls.length, pending_followups: 0, overdue_followups: 0 }, by = (key) => { const m = {}; for (const l of ls) { const k = key(l); m[k] = m[k] || { key: k, leads: 0, converted: 0 }; m[k].leads++; if (l.status === 'converted') m[k].converted++; } return Object.values(m).sort((a, z) => String(a.key).localeCompare(z.key)).map(x => ({ ...x, rate: x.leads ? Math.round(x.converted / x.leads * 1000) / 10 : 0 })); };
          for (const l of ls) { c[l.status] = (c[l.status] || 0) + 1; if (l.next_follow_up && !['converted', 'lost'].includes(l.status)) { c.pending_followups++; if (l.next_follow_up < today()) c.overdue_followups++; } }
          return { counts: c, conversion_rate: ls.length ? Math.round((c.converted || 0) / ls.length * 1000) / 10 : 0, daily: by(l => isoDay(l.created_at)), weekly: by(l => isoDay(l.created_at).slice(0, 8) + '01'), monthly: by(l => isoDay(l.created_at).slice(0, 7)), by_source: by(l => l.source), by_hostel: by(l => l.hostel_id || 'none'), followup_performance: [{ id: Store.me.id, name: Store.me.full_name, followups: db.fups.filter(f => !['status', 'assign'].includes(f.kind)).length, leads: new Set(db.fups.map(f => f.lead_id)).size }] };
        }
        default: throw new AppError('Unknown action');
      }
    })();
    const res = await out;
    this.save();
    return clone(res);
  },
};
