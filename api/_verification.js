'use strict';
/* Police verification (PV), outsourced verification agents (E-Mitra), the super-admin inquiry CRM
 * and the onboarding admin screens. These are /api/admin actions: every one starts by working out
 * who the caller is FOR THE RECORD IN QUESTION (super admin, the owner of that PG, the resident
 * themself, or an agent with an active assignment covering it) and refuses everyone else.
 * The database functions repeat the rules that matter (who may approve, upload official papers,
 * mark money paid), so a mistake here cannot open them up.
 *
 *   owner    : sees and downloads the papers of its own PGs; uploads only the landlord papers;
 *              never approves, rejects or edits a verification.
 *   resident : fills its own PV form, uploads / re-uploads its own papers, reads remarks.
 *   agent    : only assigned PGs / blocks / residents, never payments or settings; may upload,
 *              remark, submit, mark under verification / documents pending / resubmission;
 *              never approves or rejects.
 *   super    : everything.
 * Files starting with "_" are not routed by Vercel.
 */
const crypto = require('crypto');
const { URL_, HttpError, sb, rest, uuid, optUuid, cleanPhone, isValidEmail } = require('./_lib.js');
const Onb = require('./_onboarding.js');
const PvMail = require('./_pvmail.js');

const enc = encodeURIComponent;
const rpc = (fn, body) => rest('rpc/' + fn, '', { method: 'POST', body });
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const optDate = (v, what) => { if (v == null || v === '') return null; if (!DATE.test(String(v))) throw new HttpError(400, `Invalid ${what}`); return String(v); };
const resId = v => { const s = String(v || ''); if (!/^[\w-]{1,80}$/.test(s)) throw new HttpError(400, 'Invalid resident'); return s; };
const inList = ids => `(${ids.map(enc).join(',')})`;
const safeQ = q => str(q, 60).replace(/[^\p{L}\p{N}\s@.\-]/gu, '').trim();

const PV_STATUSES = ['not_started', 'form_pending', 'documents_pending', 'submitted', 'under_verification', 'approved', 'rejected', 'resubmission_required'];
const AGENT_STATUSES = ['under_verification', 'documents_pending', 'resubmission_required', 'submitted'];
const MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MAX_BYTES = 3 * 1024 * 1024;
const LEAD_STATUSES = ['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost'];

/* ------------------------------------------------------------------ who is asking */
const needSuper = me => { if (!me || !me.isSuper) throw new HttpError(403, 'Platform admin only'); };
const actorName = me => (me && (me.name || me.username)) || null;

async function agentOf(me) {
  if (!me) return null;
  if (me._agent !== undefined) return me._agent;
  const [a] = await rest('verification_agents', `?user_id=eq.${uuid(me.id, 'user')}&status=eq.active&select=*`);
  me._agent = a || null;
  return me._agent;
}
async function activeAssignments(agentId) {
  const d = istToday();
  return rest('verification_agent_assignments', `?agent_id=eq.${agentId}&revoked_at=is.null&starts_on=lte.${d}&or=(ends_on.is.null,ends_on.gte.${d})&select=*`);
}
const covers = (asg, v) => asg.some(a => a.hostel_id === v.hostel_id && (a.scope === 'hostel' || (a.scope === 'block' && a.block && a.block === v.block) || (a.scope === 'resident' && a.res_id === v.res_id)));

// Hostels this login runs as owner / manager (an org-wide membership covers every hostel of the org).
async function ownerHostels(me) {
  const mine = (me.members || []).filter(m => ['owner', 'manager'].includes(m.role));
  const direct = mine.filter(m => m.hostel_id).map(m => m.hostel_id);
  const orgs = [...new Set(mine.filter(m => !m.hostel_id).map(m => m.org_id))];
  if (orgs.length) {
    const hs = await rest('hostels', `?org_id=in.${inList(orgs)}&select=id`);
    direct.push(...hs.map(h => h.id));
  }
  return [...new Set(direct)];
}
const residentRef = (me, hostelId) => (me.members || []).filter(m => m.role === 'resident' && m.hostel_id === hostelId && m.ref_id).map(m => m.ref_id);

// The caller's role for one verification row, or 403.
async function roleFor(me, v) {
  if (me.isSuper) return 'super';
  if ((await ownerHostels(me)).includes(v.hostel_id)) return 'owner';
  if (v.res_id && residentRef(me, v.hostel_id).includes(v.res_id)) return 'resident';
  const a = await agentOf(me);
  if (a && covers(await activeAssignments(a.id), v)) return 'agent';
  throw new HttpError(403, 'Not allowed for this verification');
}
async function loadVer(id) {
  const [v] = await rest('resident_police_verifications', `?id=eq.${uuid(id, 'verification')}&select=*`);
  if (!v) throw new HttpError(404, 'Verification not found');
  return v;
}
async function touchAgent(me) {
  const a = await agentOf(me);
  if (a) await rest('verification_agents', `?id=eq.${a.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { last_activity_at: new Date().toISOString() } }).catch(() => {});
}
const log = (v, hostelId, action, me, role, remarks, internal, meta, docId) => rpc('pv_log', {
  p_ver: v, p_hostel: hostelId, p_action: action, p_prev: null, p_new: null, p_actor: me.id, p_role: role, p_name: actorName(me),
  p_remarks: remarks || null, p_internal: !!internal, p_meta: meta || {}, p_doc: docId || null,
});

/* ------------------------------------------------------------------ the standardised PV form */
const FORM_FIELDS = {
  name: 80, father_name: 80, mother_name: 80, dob: 10, mobile: 10, alt_mobile: 10, email: 120, occupation: 120,
  permanent_address: 300, current_address: 300, previous_address: 300, id_type: 20, id_ref: 30,
  emergency_name: 80, emergency_relation: 40, emergency_phone: 10, stay_from: 10, purpose: 120,
  gender: 10, guardian_name: 80, guardian_relation: 20, police_station: 80, district: 60, state: 60,
};
// What the police need: name, father's name, gender, date of birth, permanent address with its area police
// station, district and state, an ID, and one family contact (the parent / guardian, with how they are related).
const FORM_REQUIRED = ['name', 'father_name', 'gender', 'dob', 'mobile', 'permanent_address', 'police_station', 'district', 'state', 'id_type', 'id_ref', 'emergency_name', 'emergency_phone'];
const GENDERS = ['male', 'female', 'other'];
const RELATIONS = ['father', 'mother', 'brother', 'sister', 'uncle', 'aunt', 'grandfather', 'grandmother', 'spouse', 'guardian', 'other'];
const ID_TYPES = ['aadhaar', 'passport', 'voter_id', 'driving_licence', 'pan', 'other'];
function cleanForm(f, final) {
  const out = {};
  for (const [k, n] of Object.entries(FORM_FIELDS)) { const v = str((f || {})[k], n); if (v) out[k] = v; }
  for (const k of ['mobile', 'alt_mobile', 'emergency_phone']) if (out[k]) { const p = cleanPhone(out[k]); if (!p) throw new HttpError(400, `Enter a valid 10-digit number (${k.replace('_', ' ')})`); out[k] = p; }
  for (const k of ['dob', 'stay_from']) if (out[k] && !DATE.test(out[k])) throw new HttpError(400, 'Dates must be YYYY-MM-DD');
  if (out.dob && (out.dob > istToday() || out.dob < '1900-01-01')) throw new HttpError(400, 'Check the date of birth');
  if (out.email && !isValidEmail(out.email)) throw new HttpError(400, 'Enter a valid e-mail address');
  if (out.id_type && !ID_TYPES.includes(out.id_type)) throw new HttpError(400, 'Choose the ID type');
  if (out.id_type === 'aadhaar' && out.id_ref && !/^[2-9]\d{11}$/.test(out.id_ref.replace(/\s/g, ''))) throw new HttpError(400, 'Aadhaar number must be 12 digits');
  if (out.id_ref) out.id_ref = out.id_ref.replace(/\s/g, '');
  if (out.gender && !GENDERS.includes(out.gender)) throw new HttpError(400, 'Choose the gender');
  if (out.guardian_relation && !RELATIONS.includes(out.guardian_relation)) throw new HttpError(400, 'Choose how the parent / guardian is related');
  // the parent / guardian is the family contact; when it is the father, his name is the father's name (asked once)
  if (out.guardian_relation === 'father' && out.guardian_name && !out.father_name) out.father_name = out.guardian_name;
  if (out.guardian_name && !out.emergency_name) out.emergency_name = out.guardian_name;
  if (out.guardian_relation && !out.emergency_relation) out.emergency_relation = out.guardian_relation;
  if (final) { const miss = FORM_REQUIRED.filter(k => !out[k]); if (miss.length) throw new HttpError(400, 'Fill in: ' + miss.map(k => k.replace(/_/g, ' ')).join(', ')); }
  return out;
}

/* ------------------------------------------------------------------ upload tickets
 * The browser gets a one-time signed upload URL for ONE path, plus a ticket (HMAC of what it
 * may register). Registering checks the ticket, then the database reads the real file type and
 * size from Storage. */
const ticketKey = () => process.env.PV_UPLOAD_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || 'dev-only';
const signTicket = o => { const body = Buffer.from(JSON.stringify(o)).toString('base64url'); return body + '.' + crypto.createHmac('sha256', ticketKey()).update(body).digest('base64url'); };
function readTicket(t) {
  const [body, mac] = String(t || '').split('.');
  const want = body ? crypto.createHmac('sha256', ticketKey()).update(body).digest('base64url') : '';
  if (!body || !mac || mac.length !== want.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) throw new HttpError(400, 'Upload ticket is not valid');
  const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!o.exp || o.exp < Date.now()) throw new HttpError(400, 'The upload took too long. Please try again.');
  return o;
}

/* ------------------------------------------------------------------ real file type
 * A browser says what a file is; the first bytes say what it really is. A renamed .exe, an SVG or
 * an HTML page sent as "image/jpeg" fails here and is deleted before anything points at it. */
function sniffBytes(buf) {
  const b = buf && buf.length != null ? buf : Buffer.alloc(0);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 12 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.length >= 5 && b.slice(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}
const sbBase = () => (process.env.SUPABASE_URL || URL_ || '').replace(/\/$/, '');
async function removeObject(path) {
  await sb('/storage/v1/object/docs', { method: 'DELETE', body: { prefixes: [path] } }).catch(() => {});
}
// Reads the first bytes of a stored file (service role) and checks them against what was declared.
async function checkStoredFile(path, declared) {
  let r;
  try {
    r = await fetch(`${sbBase()}/storage/v1/object/authenticated/docs/${path}`, { headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY || '', Authorization: 'Bearer ' + (process.env.SUPABASE_SERVICE_ROLE_KEY || ''), Range: 'bytes=0-15' } });
  } catch (e) { throw new HttpError(502, 'Could not check the uploaded file. Please try again.'); }
  if (r.status === 404 || r.status === 400) throw new HttpError(400, 'The file was not uploaded');
  if (!r.ok) throw new HttpError(502, 'Could not check the uploaded file. Please try again.');
  const real = sniffBytes(Buffer.from(await r.arrayBuffer()).slice(0, 16));
  if (!real || (declared && real !== declared)) {
    await removeObject(path);
    throw new HttpError(400, 'This file is not a real photo (JPG, PNG, WebP) or PDF. Please upload the certificate as an image or PDF.');
  }
  return real;
}
// Previous police verification reference ID: trimmed, upper case, 4-40 of letters, digits, space / - . _
function normRef(v) {
  const ref = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().replace(/\s+/g, ' ').toUpperCase();
  const norm = ref.replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9][A-Z0-9 /._-]{3,39}$/.test(ref) || norm.length < 4) return null;
  return ref;
}

/* ------------------------------------------------------------------ list helpers */
const STATUS_GROUP = {
  pending: s => !['approved', 'rejected'].includes(s),
  completed: s => s === 'approved',
  documents_pending: s => s === 'documents_pending',
  under_verification: s => s === 'under_verification',
  rejected: s => s === 'rejected' || s === 'resubmission_required',
};
function pvCounts(rows) {
  const c = { total: rows.length, completed: 0, pending: 0, documents_pending: 0, under_verification: 0, rejected: 0, submitted: 0, form_pending: 0, outsourced: 0 };
  for (const r of rows) {
    if (r.status === 'approved') c.completed++; else if (r.status !== 'rejected') c.pending++;
    if (r.status === 'documents_pending') c.documents_pending++;
    if (r.status === 'under_verification') c.under_verification++;
    if (r.status === 'rejected' || r.status === 'resubmission_required') c.rejected++;
    if (r.status === 'submitted') c.submitted++;
    if (r.status === 'form_pending' || r.status === 'not_started') c.form_pending++;
    if (r.outsourced) c.outsourced++;
  }
  return c;
}

// Every verification the caller may see, with the filters applied. Returns { role, rows }.
async function scopedVerifications(me, b) {
  let role, q = '?select=id,request_no,hostel_id,org_id,onboarding_id,res_id,resident_name,room_id,room_no,bed,block,floor,status,outsourced,police_ref_no,prior_verified,prior_ref_no,prior_ref_dup,form_submitted_at,status_changed_at,created_at,updated_at&order=updated_at.desc&limit=5000';
  const hostel = optUuid(b.hostel_id, 'hostel');
  let asg = null;
  if (me.isSuper) { role = 'super'; if (hostel) q += `&hostel_id=eq.${hostel}`; if (b.outsourced === true) q += '&outsourced=is.true'; }
  else {
    const own = await ownerHostels(me);
    if (own.length) {
      role = 'owner';
      const hs = hostel ? own.filter(h => h === hostel) : own;
      if (!hs.length) throw new HttpError(403, 'Not allowed for this hostel');
      q += `&hostel_id=in.${inList(hs)}`;
    } else {
      const a = await agentOf(me);
      if (!a) throw new HttpError(403, 'Not allowed');
      role = 'agent';
      asg = await activeAssignments(a.id);
      const hs = [...new Set(asg.map(x => x.hostel_id))].filter(h => !hostel || h === hostel);
      if (!hs.length) return { role, rows: [] };
      q += `&hostel_id=in.${inList(hs)}`;
    }
  }
  if (b.status && PV_STATUSES.includes(b.status)) q += `&status=eq.${b.status}`;
  if (b.block) q += `&block=eq.${enc(str(b.block, 40))}`;
  if (b.floor) q += `&floor=eq.${enc(str(b.floor, 20))}`;
  if (b.room) q += `&room_no=eq.${enc(str(b.room, 20))}`;
  const from = optDate(b.from, 'date'), to = optDate(b.to, 'date');
  if (from) q += `&created_at=gte.${from}`;
  if (to) q += `&created_at=lt.${enc(new Date(Date.parse(to) + 864e5).toISOString())}`;
  let rows = await rest('resident_police_verifications', q);
  if (asg) rows = rows.filter(v => covers(asg, v));
  const s = safeQ(b.q);
  if (s) {
    const digits = s.replace(/\D/g, '');
    let phoneHits = new Set();
    if (digits.length >= 4) {
      const os = await rest('resident_onboarding', `?resident_phone=ilike.*${digits}*&select=id&limit=200`);
      phoneHits = new Set(os.map(o => o.id));
    }
    const low = s.toLowerCase();
    rows = rows.filter(v => String(v.resident_name || '').toLowerCase().includes(low) || String(v.request_no).toLowerCase().includes(low) || phoneHits.has(v.onboarding_id));
  }
  if (role === 'owner') rows = rows.map(({ prior_ref_dup, ...r }) => r);
  return { role, rows };
}
async function enrich(rows, role) {
  if (!rows.length) return rows;
  const hs = [...new Set(rows.map(r => r.hostel_id))], os = [...new Set(rows.map(r => r.onboarding_id).filter(Boolean))];
  const [hostels, onbs] = await Promise.all([
    rest('hostels', `?id=in.${inList(hs)}&select=id,name,city`),
    os.length ? rest('resident_onboarding', `?id=in.${inList(os)}&select=id,payment_status,admission_status,resident_phone,source,created_at`) : [],
  ]);
  const H = new Map(hostels.map(h => [h.id, h])), O = new Map(onbs.map(o => [o.id, o]));
  return rows.map(r => {
    const o = O.get(r.onboarding_id) || {};
    return {
      ...r, hostel_name: (H.get(r.hostel_id) || {}).name || '', registered_at: o.created_at || r.created_at,
      admission_status: o.admission_status || null, source: o.source || null,
      // an agent never sees money or contact details beyond the form itself
      ...(role === 'agent' ? {} : { payment_status: o.payment_status || null, resident_phone: o.resident_phone || null }),
    };
  });
}

/* ------------------------------------------------------------------ where one resident stands
 * Nothing new is stored: the category (tab) and the stage are read from the fee and PV statuses.
 *   tab   : fee (fee not paid) · paid (fee paid / waived / none) · prior (already police-verified)
 *   stage : fee_due | utr · waiting | apply | police · review · approved | rejected */
function pvStage(v, o, utrSent) {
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
const PV_TABS = ['fee', 'paid', 'prior'];
// one chip can cover two stages ("new" = ready to apply + still waiting for the resident)
const inChip = (stage, chip) => !chip || chip === 'all' || (chip === 'new' ? stage === 'apply' || stage === 'waiting' : chip === stage);
const EMAIL_KINDS = ['fee', 'approved', 'rejected'];
const FEE_MAIL_GAP = 24 * 3600e3;
// May this mail go now? Returns '' or the reason why not.
function mailBlock(kind, v, o, utrSent, lastSent, now = Date.now()) {
  const { stage } = pvStage(v, o, utrSent);
  if (kind === 'fee' && stage !== 'fee_due') return stage === 'utr' ? 'The resident already sent a UTR — check it instead' : 'No fee is pending';
  if (kind === 'approved' && stage !== 'approved') return 'This verification is not approved';
  if (kind === 'rejected' && stage !== 'rejected') return 'This verification is not rejected';
  if (!o || !isValidEmail(o.resident_email || '')) return 'No valid e-mail address on the registration';
  if (lastSent) {
    if (kind === 'fee' && now - Date.parse(lastSent) < FEE_MAIL_GAP) return 'A reminder was already sent in the last 24 hours';
    if (kind !== 'fee' && Date.parse(lastSent) >= Date.parse(v.status_changed_at || 0)) return 'This e-mail was already sent';
  }
  return '';
}
const mailInflight = new Set();
const emailLogs = ids => (ids.length ? rest('police_verification_activity_logs', `?verification_id=in.${inList(ids)}&action=like.email_*&order=created_at.desc&select=verification_id,action,created_at`) : Promise.resolve([]));
const utrWaiting = () => rest('resident_onboarding_payments', '?status=eq.pending&gateway=eq.upi_manual&bank_reference=not.is.null&select=onboarding_id&limit=2000').then(r => new Set(r.map(x => x.onboarding_id)));
const lastEmails = logs => { const out = {}; for (const l of logs) { const k = l.action.slice(6); const m = out[l.verification_id] = out[l.verification_id] || {}; if (!m[k] || Date.parse(l.created_at) > Date.parse(m[k])) m[k] = l.created_at; } return out; };

/* ================================================================== actions */
function verificationActions({ makeUser }) {
  const A = {};

  /* ---------------------------------------------------------------- PV lists & detail */
  A.pv_list = async (b, me) => {
    const { role, rows } = await scopedVerifications(me, b || {});
    const counts = pvCounts(rows);
    const grp = STATUS_GROUP[b.group];
    const list = grp ? rows.filter(r => grp(r.status)) : rows;
    const per = Math.min(200, Math.max(10, +b.limit || 50)), off = Math.max(0, +b.offset || 0);
    const page = await enrich(list.slice(off, off + per), role);
    // filter values for the dropdowns, from what this caller may see
    const facets = { blocks: [...new Set(rows.map(r => r.block).filter(Boolean))].sort(), floors: [...new Set(rows.map(r => r.floor).filter(Boolean))].sort(), rooms: [...new Set(rows.map(r => r.room_no).filter(Boolean))].sort((a, c) => String(a).localeCompare(String(c), undefined, { numeric: true })) };
    if (role === 'agent') await touchAgent(me);
    return { role, counts, total: list.length, rows: page, facets };
  };

  /* The platform admin's one screen: three categories with counts, one page of rows. */
  A.pv_board = async (b, me) => {
    needSuper(me);
    const hostel = optUuid(b.hostel_id, 'hostel'), only = hostel ? `&hostel_id=eq.${hostel}` : '';
    const [vers, onbs, utr] = await Promise.all([
      rest('resident_police_verifications', '?select=id,request_no,hostel_id,onboarding_id,res_id,resident_name,status,prior_verified,prior_ref_no,prior_ref_dup,police_ref_no,status_changed_at,created_at,updated_at&order=updated_at.desc&limit=5000' + only),
      rest('resident_onboarding', '?select=id,payment_status,fee_amount,resident_phone,resident_email&limit=5000' + only),
      utrWaiting(),
    ]);
    const O = new Map(onbs.map(o => [o.id, o]));
    const all = vers.map(v => { const o = O.get(v.onboarding_id) || null; return { v, o, ...pvStage(v, o, utr.has(v.onboarding_id)) }; });
    const counts = { fee: { total: 0 }, paid: { total: 0 }, prior: { total: 0 } };
    for (const x of all) { const c = counts[x.tab]; c.total++; c[x.stage] = (c[x.stage] || 0) + 1; }
    const tab = PV_TABS.includes(b.tab) ? b.tab : 'paid';
    let list = all.filter(x => x.tab === tab && inChip(x.stage, b.stage));
    const s = safeQ(b.q).toLowerCase();
    if (s) {
      const digits = s.replace(/\D/g, '');
      list = list.filter(x => String(x.v.resident_name || '').toLowerCase().includes(s) || String(x.v.request_no).toLowerCase().includes(s) || (digits.length >= 4 && String((x.o || {}).resident_phone || '').includes(digits)));
    }
    const per = 50, off = Math.max(0, +b.offset || 0), page = list.slice(off, off + per);
    const hs = [...new Set(page.map(x => x.v.hostel_id))];
    const [hostels, logs] = await Promise.all([hs.length ? rest('hostels', `?id=in.${inList(hs)}&select=id,name`) : [], emailLogs(page.map(x => x.v.id))]);
    const H = new Map(hostels.map(h => [h.id, h.name])), E = lastEmails(logs);
    return {
      tab, counts, total: list.length,
      // every id in this view, so "Select all" means all of them and not only the page on screen
      ids: tab === 'fee' ? list.filter(x => x.stage === 'fee_due').map(x => x.v.id).slice(0, 500) : [],
      rows: page.map(x => ({
        id: x.v.id, request_no: x.v.request_no, resident_name: x.v.resident_name, hostel_id: x.v.hostel_id, hostel_name: H.get(x.v.hostel_id) || '',
        phone: (x.o || {}).resident_phone || '', email: (x.o || {}).resident_email || '', fee_amount: (x.o || {}).fee_amount || 0, stage: x.stage, tab: x.tab,
        prior_ref_no: x.v.prior_ref_no || null, prior_ref_dup: !!x.v.prior_ref_dup, police_ref_no: x.v.police_ref_no || null, updated_at: x.v.updated_at, emails: E[x.v.id] || {},
      })),
    };
  };

  /* The three decisions of the workflow. "apply" = police application recorded, "approve", "reject".
   * Agents may apply or send back, never approve. */
  A.pv_decide = async (b, me) => {
    const v = await loadVer(b.id);
    const role = await roleFor(me, v);
    if (!['super', 'agent'].includes(role)) throw new HttpError(403, 'Only the verification team changes the status');
    const ref = str(b.ref_no, 60), why = str(b.remarks, 500);
    if (b.decision === 'apply') {
      if (ref.length < 3) throw new HttpError(400, 'Enter the police application number');
      if (v.status === 'approved') throw new HttpError(400, 'This verification is already approved');
      return A.pv_status({ id: v.id, status: 'under_verification', ref_no: ref }, me);
    }
    if (b.decision === 'approve') {
      if (role !== 'super') throw new HttpError(403, 'Agents cannot approve or reject a verification');
      if (ref && ref.length < 3) throw new HttpError(400, 'The reference number is too short');
      // the certificate, the reference number, or both
      if (!v.prior_verified && !ref) {
        const cert = await rest('police_verification_documents', `?verification_id=eq.${v.id}&doc_type=eq.police_certificate&deleted_at=is.null&status=neq.replaced&select=id&limit=1`);
        if (!cert.length) throw new HttpError(400, 'Upload the certificate or enter the reference number');
      }
      const out = await A.pv_status({ id: v.id, status: 'approved', ref_no: ref || null }, me);
      // the reference number takes the application number's place on the record, so keep that in the log
      if (ref && v.police_ref_no && v.police_ref_no !== ref) await log(v.id, v.hostel_id, 'police_application_no', me, role, null, true, { no: v.police_ref_no });
      return out;
    }
    if (b.decision === 'reject') {
      if (why.length < 3) throw new HttpError(400, 'Write the reason for the resident');
      // Only an "already verified" QR applicant who has no bed yet is rejected outright (and can register again).
      // Everyone else is sent back to correct the papers, so a fee already paid is never asked twice.
      const status = role === 'super' && v.prior_verified && !v.res_id ? 'rejected' : 'resubmission_required';
      return A.pv_status({ id: v.id, status, remarks: why }, me);
    }
    throw new HttpError(400, 'Unknown decision');
  };

  /* E-mail the platform admin sends by hand: fee reminder, approval, rejection. At most 5 residents a
   * call. Every mail sent is one row in the verification log, which is also what stops a second copy. */
  A.pv_email = async (b, me, req) => {
    needSuper(me);
    const kind = b.kind;
    if (!EMAIL_KINDS.includes(kind)) throw new HttpError(400, 'Unknown e-mail');
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : [b.id]).filter(Boolean))].slice(0, 5).map(x => uuid(x, 'verification'));
    if (!ids.length) throw new HttpError(400, 'Choose at least one resident');
    const [vers, logs, utr] = await Promise.all([
      rest('resident_police_verifications', `?id=in.${inList(ids)}&select=id,request_no,hostel_id,onboarding_id,res_id,room_no,resident_name,status,prior_verified,status_changed_at,resident_remarks`),
      emailLogs(ids), utrWaiting(),
    ]);
    const onbIds = vers.map(v => v.onboarding_id).filter(Boolean), hIds = [...new Set(vers.map(v => v.hostel_id))];
    const [onbs, hostels] = await Promise.all([
      onbIds.length ? rest('resident_onboarding', `?id=in.${inList(onbIds)}&select=id,payment_status,fee_amount,resident_email,resident_name`) : [],
      hIds.length ? rest('hostels', `?id=in.${inList(hIds)}&select=id,name,settings`) : [],
    ]);
    const O = new Map(onbs.map(o => [o.id, o])), H = new Map(hostels.map(h => [h.id, h])), E = lastEmails(logs);
    const results = [];
    for (const v of vers) {
      const o = O.get(v.onboarding_id) || null, h = H.get(v.hostel_id) || {}, name = v.resident_name || (o || {}).resident_name || '';
      const out = { id: v.id, name, to: (o || {}).resident_email || '' };
      const blocked = mailBlock(kind, v, o, utr.has(v.onboarding_id), (E[v.id] || {})[kind]);
      if (blocked) { results.push({ ...out, ok: false, reason: blocked }); continue; }
      const st = h.settings || {}, join = st.join || {};
      const data = { name, pg: h.name, amount: o.fee_amount, reason: v.resident_remarks, admitted: !!v.res_id, requestNo: v.request_no };
      // a rejected applicant with no bed gets the PG's registration QR to start again
      if (kind === 'rejected' && v.status === 'rejected' && !v.res_id && join.on !== false && join.key) {
        const q = new URLSearchParams({ h: h.id, k: join.key, n: h.name || '' });
        if ((st.police || {}).state) q.set('s', st.police.state);
        data.link = `${baseUrl(req)}/join.html?${q}`;
      }
      if (b.preview) {
        const w = PvMail.words(kind, { ...data, link: kind === 'fee' ? 'preview' : data.link });
        results.push({ ...out, ok: true, subject: w.subject, lines: w.lines, qr: kind === 'fee' || !!data.link });
        continue;
      }
      const key = v.id + ':' + kind;
      if (mailInflight.has(key)) { results.push({ ...out, ok: false, reason: 'Already being sent' }); continue; }
      mailInflight.add(key);
      try {
        if (kind === 'fee') data.link = Onb.payLink(baseUrl(req), o.id, await Onb.issueToken(o.id));
        const mail = PvMail.build(kind, data, !(process.env.SMTP_USER && process.env.SMTP_PASS));
        await Onb.sendMail({ to: String(o.resident_email).trim(), ...mail, ...(kind === 'fee' ? {} : { idempotencyKey: `pv-${key}-${Date.parse(v.status_changed_at || 0)}` }) });
        await log(v.id, v.hostel_id, 'email_' + kind, me, 'super', null, true, { to: o.resident_email });
        results.push({ ...out, ok: true });
      } catch (e) { results.push({ ...out, ok: false, reason: e.message }); }
      finally { mailInflight.delete(key); }
    }
    return { results };
  };

  A.pv_get = async (b, me) => {
    const v = await loadVer(b.id);
    const role = await roleFor(me, v);
    const team = role === 'super' || role === 'agent';
    const [docs, ownerDocs, logs, types, hostel, onb] = await Promise.all([
      rest('police_verification_documents', `?verification_id=eq.${v.id}&deleted_at=is.null&order=created_at.desc&select=id,doc_type,party,mime,size_bytes,status,official,uploaded_role,remarks,reviewed_at,created_at`),
      rest('police_verification_documents', `?hostel_id=eq.${v.hostel_id}&verification_id=is.null&deleted_at=is.null&status=neq.replaced&order=created_at.desc&select=id,doc_type,party,mime,size_bytes,status,remarks,created_at`),
      rest('police_verification_activity_logs', `?verification_id=eq.${v.id}&action=like.email_*&order=created_at.desc&limit=20&select=verification_id,action,created_at`),
      rest('police_verification_document_types', '?active=is.true&order=sort&select=*'),
      rest('hostels', `?id=eq.${v.hostel_id}&select=id,name,address,city,phone,org_id`).then(x => x[0] || {}),
      v.onboarding_id ? rest('resident_onboarding', `?id=eq.${v.onboarding_id}&select=id,source,registration_status,payment_status,pv_form_status,documents_status,admission_status,fee_amount,resident_phone,resident_email,created_at,admitted_at`).then(x => x[0] || null) : null,
    ]);
    const [org] = hostel.org_id ? await rest('orgs', `?id=eq.${hostel.org_id}&select=name,owner_name,phone`) : [];
    if (role === 'agent') await touchAgent(me);
    if (role === 'owner') { delete v.prior_ref_dup; delete v.prior_ref_norm; }
    const utr = onb && onb.payment_status === 'pending' ? (await utrWaiting()).has(onb.id) : false;
    const out = { role, verification: v, documents: docs, owner_documents: ownerDocs, ...pvStage(v, onb, utr), emails: team ? lastEmails(logs)[v.id] || {} : {}, types, hostel: { ...hostel, owner_name: (org || {}).owner_name || '', owner_phone: (org || {}).phone || '' }, onboarding: onb };
    if (onb && role === 'agent') { delete onb.payment_status; delete onb.fee_amount; }
    return out;
  };

  // The landlord / owner papers of one PG (asked once per PG, not per resident).
  A.pv_owner_docs = async (b, me) => {
    const h = uuid(b.hostel_id, 'hostel');
    let ok = me.isSuper || (await ownerHostels(me)).includes(h);
    if (!ok) { const a = await agentOf(me); ok = !!(a && (await activeAssignments(a.id)).some(x => x.hostel_id === h)); }
    if (!ok) throw new HttpError(403, 'Not allowed for this hostel');
    const [docs, types] = await Promise.all([
      rest('police_verification_documents', `?hostel_id=eq.${h}&verification_id=is.null&deleted_at=is.null&status=neq.replaced&order=created_at.desc&select=id,doc_type,party,mime,size_bytes,status,remarks,created_at`),
      rest('police_verification_document_types', '?active=is.true&party=eq.owner&order=sort&select=*'),
    ]);
    return { documents: docs, types };
  };

  /* ---------------------------------------------------------------- PV form */
  A.pv_form_save = async (b, me) => {
    const v = await loadVer(b.id);
    const role = await roleFor(me, v);
    if (role === 'owner') throw new HttpError(403, 'The PV form is filled by the resident or the verification team');
    const form = cleanForm(b.form, !!b.final);
    await rpc('pv_submit_form', { p_ver: v.id, p_form: form, p_actor: me.id, p_role: role, p_name: actorName(me), p_final: !!b.final });
    if (role === 'agent') await touchAgent(me);
    return { ok: true };
  };

  /* ---------------------------------------------------------------- documents */
  A.pv_upload_url = async (b, me) => {
    const mime = String(b.mime || ''), size = Number(b.size) || 0;
    if (!MIME[mime]) throw new HttpError(400, 'Upload a JPG, PNG, WebP photo or a PDF');
    if (size <= 0 || size > MAX_BYTES) throw new HttpError(400, 'The file is too large (max 3 MB)');
    const [t] = await rest('police_verification_document_types', `?code=eq.${enc(String(b.doc_type || ''))}&active=is.true&select=*`);
    if (!t) throw new HttpError(400, 'Unknown document type');
    if (!String(t.accept).split(',').includes(mime)) throw new HttpError(400, 'This file type is not accepted for ' + t.label);
    if (size > t.max_mb * 1048576) throw new HttpError(400, `The file is too large (max ${t.max_mb} MB)`);
    let v = null, role, hostelId;
    if (t.party === 'owner' && !b.id) {
      hostelId = uuid(b.hostel_id, 'hostel');
      role = me.isSuper ? 'super' : (await ownerHostels(me)).includes(hostelId) ? 'owner' : null;
      if (!role) { const a = await agentOf(me); if (a && (await activeAssignments(a.id)).some(x => x.hostel_id === hostelId)) role = 'agent'; }
      if (!role) throw new HttpError(403, 'Not allowed for this hostel');
    } else {
      v = await loadVer(b.id); hostelId = v.hostel_id;
      role = await roleFor(me, v);
    }
    if (t.party === 'official' && !['super', 'agent'].includes(role)) throw new HttpError(403, 'Only the verification team uploads police papers');
    if (t.party === 'owner' && role === 'resident') throw new HttpError(403, 'Owner papers are uploaded by the owner');
    // police verification is done by the HostelOS team: an owner only views papers (the one exception is the
    // certificate of an earlier verification, given at the owner's own check-in)
    if (role === 'owner' && t.code !== 'prior_certificate') throw new HttpError(403, 'Police verification papers are uploaded by the HostelOS verification team. Owners can view them.');
    if (v && v.status === 'approved' && !['super', 'agent'].includes(role)) throw new HttpError(400, 'This verification is already approved');
    const path = `${hostelId}/pv/${v ? v.id : 'owner'}/${t.code}-${crypto.randomBytes(6).toString('hex')}.${MIME[mime]}`;
    const out = await sb(`/storage/v1/object/upload/sign/docs/${path}`, { method: 'POST', body: {} });
    if (!out || !out.url) throw new HttpError(502, 'Could not start the upload');
    return { url: `${URL_ || (process.env.SUPABASE_URL || '').replace(/\/$/, '')}/storage/v1${out.url}`, ticket: signTicket({ v: v ? v.id : null, h: hostelId, t: t.code, p: path, r: role, u: me.id, m: mime, exp: Date.now() + 15 * 60e3 }) };
  };

  A.pv_doc_register = async (b, me) => {
    const tk = readTicket(b.ticket);
    if (tk.u !== me.id) throw new HttpError(403, 'This upload belongs to someone else');
    await checkStoredFile(tk.p, tk.m || null);
    const out = await rpc('pv_doc_register', { p_ver: tk.v, p_hostel: tk.h, p_type: tk.t, p_path: tk.p, p_actor: me.id, p_role: tk.r, p_name: actorName(me) });
    if (tk.r === 'agent') await touchAgent(me);
    return out;
  };

  // A short-lived link (2 minutes) to one paper. Every view / download is written to the PV history.
  A.pv_doc_url = async (b, me) => {
    const [d] = await rest('police_verification_documents', `?id=eq.${uuid(b.doc_id, 'document')}&deleted_at=is.null&select=*`);
    if (!d) throw new HttpError(404, 'Document not found');
    let role;
    if (d.verification_id) role = await roleFor(me, await loadVer(d.verification_id));
    else {
      role = me.isSuper ? 'super' : (await ownerHostels(me)).includes(d.hostel_id) ? 'owner' : null;
      if (!role) { const a = await agentOf(me); if (a && (await activeAssignments(a.id)).some(x => x.hostel_id === d.hostel_id)) role = 'agent'; }
      if (!role) throw new HttpError(403, 'Not allowed');
    }
    const download = !!b.download;
    const s = await sb(`/storage/v1/object/sign/docs/${d.storage_path}`, { method: 'POST', body: { expiresIn: 120 } });
    const signed = s && (s.signedURL || s.signedUrl);
    if (!signed) throw new HttpError(502, 'Could not open the document');
    await log(d.verification_id, d.hostel_id, download ? 'doc_download' : 'doc_view', me, role, null, false, { type: d.doc_type }, d.id).catch(() => {});
    const name = `${d.doc_type}.${MIME[d.mime] || 'bin'}`;
    return { url: `${URL_ || (process.env.SUPABASE_URL || '').replace(/\/$/, '')}/storage/v1${signed}${download ? `&download=${enc(name)}` : ''}`, mime: d.mime, expires_in: 120 };
  };

  // Take a wrongly uploaded police certificate off the record (kept in storage, hidden everywhere).
  A.pv_doc_remove = async (b, me) => {
    const [d] = await rest('police_verification_documents', `?id=eq.${uuid(b.doc_id, 'document')}&deleted_at=is.null&select=id,verification_id,hostel_id,doc_type`);
    if (!d || !d.verification_id) throw new HttpError(404, 'Document not found');
    const v = await loadVer(d.verification_id), role = await roleFor(me, v);
    if (!['super', 'agent'].includes(role)) throw new HttpError(403, 'Only the verification team removes the certificate');
    if (d.doc_type !== 'police_certificate') throw new HttpError(400, 'Only the police certificate can be removed');
    if (v.status === 'approved') throw new HttpError(400, 'This verification is already approved');
    await rest('police_verification_documents', `?id=eq.${d.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { deleted_at: new Date().toISOString() } });
    await log(v.id, v.hostel_id, 'doc_removed', me, role, null, false, { type: d.doc_type }, d.id);
    return { ok: true };
  };

  /* The certificate of one resident, for the viewer opened by clicking the name: the newest of the
   * previous-verification certificate and the team's police papers. Same access as the record
   * (owner: own PGs only); the view is written to the PV history. */
  A.pv_cert_view = async (b, me) => {
    const v = await loadVer(b.id);
    const role = await roleFor(me, v);
    const docs = await rest('police_verification_documents', `?verification_id=eq.${v.id}&deleted_at=is.null&status=neq.replaced&doc_type=in.(prior_certificate,police_certificate,police_ack)&order=created_at.desc&select=id,doc_type,mime,status,created_at`);
    const rank = { police_certificate: 0, prior_certificate: 1, police_ack: 2 };
    const d = docs.slice().sort((a, c) => rank[a.doc_type] - rank[c.doc_type] || String(c.created_at).localeCompare(a.created_at))[0];
    const head = { role, resident_name: v.resident_name, request_no: v.request_no, status: v.status, prior_verified: !!v.prior_verified, prior_ref_no: v.prior_ref_no || null, ...(role === 'owner' ? {} : { prior_ref_dup: !!v.prior_ref_dup }) };
    if (!d) return { ...head, none: true };
    const view = await A.pv_doc_url({ doc_id: d.id, download: false }, me);
    return { ...head, doc_id: d.id, doc_type: d.doc_type, doc_status: d.status, mime: d.mime, url: view.url, expires_in: view.expires_in };
  };

  A.pv_doc_review = async (b, me) => {
    const [d] = await rest('police_verification_documents', `?id=eq.${uuid(b.doc_id, 'document')}&deleted_at=is.null&select=id,verification_id,hostel_id`);
    if (!d) throw new HttpError(404, 'Document not found');
    const role = d.verification_id ? await roleFor(me, await loadVer(d.verification_id)) : (me.isSuper ? 'super' : null);
    if (!['super', 'agent'].includes(role)) throw new HttpError(403, 'Only the verification team reviews papers');
    await rpc('pv_doc_review', { p_doc: d.id, p_status: b.status, p_actor: me.id, p_role: role, p_name: actorName(me), p_remarks: str(b.remarks, 500) || null });
    if (role === 'agent') await touchAgent(me);
    return { ok: true };
  };

  A.pv_doc_delete = async (b, me) => {
    needSuper(me);
    await rpc('pv_doc_delete', { p_doc: uuid(b.doc_id, 'document'), p_actor: me.id, p_role: 'super', p_name: actorName(me), p_reason: str(b.reason, 300) || null });
    return { ok: true };   // the file itself goes with the next daily sweep
  };

  /* ---------------------------------------------------------------- status, remarks */
  A.pv_status = async (b, me) => {
    const v = await loadVer(b.id);
    const role = await roleFor(me, v);
    if (role === 'owner' || role === 'resident') throw new HttpError(403, 'Only the verification team changes the status');
    if (!PV_STATUSES.includes(b.status)) throw new HttpError(400, 'Unknown status');
    if (role === 'agent' && !AGENT_STATUSES.includes(b.status)) throw new HttpError(403, 'Agents cannot approve or reject a verification');
    const out = await rpc('pv_set_status', { p_ver: v.id, p_status: b.status, p_actor: me.id, p_role: role, p_name: actorName(me), p_remarks: str(b.remarks, 1000) || null, p_internal_note: str(b.internal, 1000) || null, p_ref_no: str(b.ref_no, 60) || null });
    // approved: a QR applicant goes to the owner's Approvals. Rejected "already verified": the application is closed.
    let handed = null, note = '';
    const refNo = str(b.ref_no, 60) || v.police_ref_no || v.prior_ref_no;
    if (v.onboarding_id && !v.res_id) {
      if (b.status === 'approved') handed = await Onb.handOver(v.onboarding_id, v.id, v.request_no, refNo).catch(e => { console.warn('[pv] hand over:', e.message); note = 'Approved, but the application did not reach the owner. Please contact support.'; return null; });
      if (b.status === 'rejected' && v.prior_verified) await Onb.rejectApplication(v.onboarding_id, str(b.remarks, 300)).catch(e => console.warn('[pv] reject:', e.message));
    }
    if (b.status === 'approved') {
      // a released application rings the owner by itself; everyone else gets a bell here
      await Onb.pvDoneBell(v.hostel_id, v.id, v.res_id || null, v.resident_name, refNo, !(handed && handed.released)).catch(e => console.warn('[pv] bell:', e.message));
    }
    if (role === 'agent') await touchAgent(me);
    return handed || note ? { ...out, sent_to_owner: !!(handed && handed.released), note } : out;
  };
  // Bulk status change for the super admin's workspace (never "approved": each approval is checked on its own).
  A.pv_bulk_status = async (b, me) => {
    needSuper(me);
    const ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 100).map(x => uuid(x, 'verification'));
    if (!['under_verification', 'documents_pending'].includes(b.status)) throw new HttpError(400, 'Bulk change supports "under verification" and "documents pending" only');
    const res = { ok: 0, failed: [] };
    for (const id of ids) {
      try { await rpc('pv_set_status', { p_ver: id, p_status: b.status, p_actor: me.id, p_role: 'super', p_name: actorName(me), p_remarks: str(b.remarks, 500) || null, p_internal_note: null, p_ref_no: null }); res.ok++; }
      catch (e) { res.failed.push({ id, error: e.message }); }
    }
    return res;
  };
  A.pv_remark = async (b, me) => {
    const v = await loadVer(b.id);
    const role = await roleFor(me, v);
    if (!['super', 'agent'].includes(role)) throw new HttpError(403, 'Only the verification team adds remarks');
    const text = str(b.remarks, 1000);
    if (text.length < 2) throw new HttpError(400, 'Write the remark');
    await log(v.id, v.hostel_id, b.internal ? 'internal_remark' : 'remark', me, role, text, !!b.internal);
    if (!b.internal) await rest('resident_police_verifications', `?id=eq.${v.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { resident_remarks: text } });
    if (role === 'agent') await touchAgent(me);
    return { ok: true };
  };

  /* ---------------------------------------------------------------- document checklist (super) */
  A.pv_types = async () => rest('police_verification_document_types', '?order=sort&select=*');
  A.pv_types_save = async (b, me) => {
    needSuper(me);
    const list = Array.isArray(b.types) ? b.types.slice(0, 40) : [];
    for (const t of list) {
      const code = String(t.code || '').toLowerCase();
      if (!/^[a-z0-9_]{2,40}$/.test(code)) throw new HttpError(400, 'Codes are 2-40 lowercase letters, digits or _');
      if (!['resident', 'owner', 'official'].includes(t.party)) throw new HttpError(400, 'Party must be resident, owner or official');
      const row = { code, label: str(t.label, 80) || code, party: t.party, mandatory: t.party === 'official' ? false : !!t.mandatory, active: t.active !== false, sort: Math.max(0, Math.min(999, +t.sort || 100)), max_mb: Math.min(3, Math.max(0.5, +t.max_mb || 3)) };
      await rest('police_verification_document_types?on_conflict=code', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: [row] });
    }
    return rest('police_verification_document_types', '?order=sort&select=*');
  };

  /* ---------------------------------------------------------------- agents (super) */
  async function agentStats(agentIds) {
    if (!agentIds.length) return {};
    const out = {};
    const asg = await rest('verification_agent_assignments', `?agent_id=in.${inList(agentIds)}&select=*&order=created_at.desc`);
    const d = istToday();
    const live = asg.filter(a => !a.revoked_at && a.starts_on <= d && (!a.ends_on || a.ends_on >= d));
    const hs = [...new Set(live.map(a => a.hostel_id))];
    const vers = hs.length ? await rest('resident_police_verifications', `?hostel_id=in.${inList(hs)}&select=id,hostel_id,block,res_id,status&limit=10000`) : [];
    const ids = vers.map(v => v.id);
    const missing = new Map();
    if (ids.length) {
      // documents still missing = verifications in documents_pending / resubmission_required
      for (const v of vers) if (['documents_pending', 'resubmission_required'].includes(v.status)) missing.set(v.id, true);
    }
    for (const id of agentIds) {
      const mine = live.filter(a => a.agent_id === id), list = vers.filter(v => covers(mine, v));
      const done = list.filter(v => v.status === 'approved').length;
      out[id] = {
        assignments: asg.filter(a => a.agent_id === id), live: mine.length, total: list.length, completed: done,
        pending: list.filter(v => !['approved', 'rejected'].includes(v.status)).length, missing_docs: list.filter(v => missing.has(v.id)).length,
        completion_rate: list.length ? Math.round((done / list.length) * 100) : 0,
      };
    }
    return out;
  }
  A.agent_list = async (b, me) => {
    needSuper(me);
    const agents = await rest('verification_agents', '?order=created_at.desc&select=*');
    const stats = await agentStats(agents.map(a => a.id));
    const profs = agents.filter(a => a.user_id).length ? await rest('profiles', `?id=in.${inList(agents.filter(a => a.user_id).map(a => a.user_id))}&select=id,username,active`) : [];
    const P = new Map(profs.map(p => [p.id, p]));
    return agents.map(a => ({ ...a, username: (P.get(a.user_id) || {}).username || null, login_active: (P.get(a.user_id) || {}).active !== false, stats: stats[a.id] || {} }));
  };
  A.agent_save = async (b, me) => {
    needSuper(me);
    const name = str(b.name, 80);
    if (name.length < 2) throw new HttpError(400, 'Agent name is required');
    const mobile = b.mobile ? cleanPhone(b.mobile) : null;
    if (b.mobile && !mobile) throw new HttpError(400, 'Enter a valid 10-digit mobile number');
    if (b.email && !isValidEmail(b.email)) throw new HttpError(400, 'Enter a valid e-mail address');
    const row = { name, mobile, email: b.email ? str(b.email, 120) : null, organization: str(b.organization, 120) || null, address: str(b.address, 300) || null };
    if (b.id) {
      const id = uuid(b.id, 'agent');
      await rest('verification_agents', `?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: row });
      return { ok: true, id };
    }
    const code = 'AG-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const u = await makeUser({ full_name: name, phone: mobile, username: b.username || `${name}.agent`, password: b.password || undefined });
    try {
      const [a] = await rest('verification_agents', '', { method: 'POST', headers: { Prefer: 'return=representation' }, body: [{ ...row, user_id: u.user_id, agent_code: code, status: 'active', created_by: me.id }] });
      return { ok: true, id: a.id, agent_code: code, username: u.username, password: u.password };
    } catch (e) {
      await sb(`/auth/v1/admin/users/${u.user_id}`, { method: 'DELETE' }).catch(() => {});
      throw e;
    }
  };
  A.agent_status = async (b, me) => {
    needSuper(me);
    const id = uuid(b.id, 'agent');
    if (!['active', 'inactive', 'revoked'].includes(b.status)) throw new HttpError(400, 'Unknown status');
    const [a] = await rest('verification_agents', `?id=eq.${id}&select=*`);
    if (!a) throw new HttpError(404, 'Agent not found');
    if (a.status === 'revoked' && b.status !== 'revoked') throw new HttpError(400, 'A revoked agent cannot be switched back on. Create a new agent.');
    await rest('verification_agents', `?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { status: b.status } });
    if (a.user_id) {
      const on = b.status === 'active';
      await rest('profiles', `?id=eq.${a.user_id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { active: on } });
      await sb(`/auth/v1/admin/users/${a.user_id}`, { method: 'PUT', body: { ban_duration: on ? 'none' : '876000h' } }).catch(() => {});
    }
    if (b.status === 'revoked') await rest('verification_agent_assignments', `?agent_id=eq.${id}&revoked_at=is.null`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { revoked_at: new Date().toISOString(), revoked_by: me.id } });
    return { ok: true };
  };
  A.agent_reset_password = async (b, me) => {
    needSuper(me);
    const [a] = await rest('verification_agents', `?id=eq.${uuid(b.id, 'agent')}&select=user_id,status`);
    if (!a || !a.user_id) throw new HttpError(404, 'Agent login not found');
    if (a.status === 'revoked') throw new HttpError(400, 'This agent is revoked');
    const pw = String(b.password || '').trim() || crypto.randomBytes(6).toString('base64url');
    if (pw.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    await sb(`/auth/v1/admin/users/${a.user_id}`, { method: 'PUT', body: { password: pw } });
    return { ok: true, password: pw };
  };
  A.agent_assign = async (b, me) => {
    needSuper(me);
    const agent = uuid(b.agent_id, 'agent'), hostel = uuid(b.hostel_id, 'hostel');
    const [a] = await rest('verification_agents', `?id=eq.${agent}&select=status`);
    if (!a || a.status !== 'active') throw new HttpError(400, 'Only an active agent can be assigned');
    if (!['hostel', 'block', 'resident'].includes(b.scope)) throw new HttpError(400, 'Choose PG, block or resident');
    const starts = optDate(b.starts_on, 'start date') || istToday(), ends = optDate(b.ends_on, 'end date');
    if (ends && ends < starts) throw new HttpError(400, 'The end date is before the start date');
    const base = { agent_id: agent, hostel_id: hostel, scope: b.scope, starts_on: starts, ends_on: ends, created_by: me.id };
    let rows;
    if (b.scope === 'hostel') rows = [base];
    else if (b.scope === 'block') { const blk = str(b.block, 40); if (!blk) throw new HttpError(400, 'Choose the block'); rows = [{ ...base, block: blk }]; }
    else {
      const ids = (Array.isArray(b.res_ids) ? b.res_ids : [b.res_id]).filter(Boolean).slice(0, 200).map(resId);
      if (!ids.length) throw new HttpError(400, 'Choose at least one resident');
      rows = ids.map(r => ({ ...base, res_id: r }));
    }
    await rest('verification_agent_assignments', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: rows });
    await rest('resident_police_verifications', `?hostel_id=eq.${hostel}&outsourced=is.false`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { outsourced: true } }).catch(() => {});
    return { ok: true, created: rows.length };
  };
  A.agent_unassign = async (b, me) => {
    needSuper(me);
    await rest('verification_agent_assignments', `?id=eq.${uuid(b.assignment_id, 'assignment')}&revoked_at=is.null`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { revoked_at: new Date().toISOString(), revoked_by: me.id } });
    return { ok: true };
  };
  A.agent_activity = async (b, me) => {
    needSuper(me);
    const [a] = await rest('verification_agents', `?id=eq.${uuid(b.id, 'agent')}&select=user_id`);
    if (!a || !a.user_id) return [];
    return rest('police_verification_activity_logs', `?actor_id=eq.${a.user_id}&order=created_at.desc&limit=100&select=id,verification_id,hostel_id,action,new_status,remarks,created_at`);
  };
  // The agent's own dashboard.
  A.agent_me = async (b, me) => {
    const a = await agentOf(me);
    if (!a) throw new HttpError(403, 'Not a verification agent');
    const asg = await activeAssignments(a.id);
    const hs = [...new Set(asg.map(x => x.hostel_id))];
    const hostels = hs.length ? await rest('hostels', `?id=in.${inList(hs)}&select=id,name,city`) : [];
    await touchAgent(me);
    return { agent: { id: a.id, name: a.name, agent_code: a.agent_code, organization: a.organization }, assignments: asg, hostels };
  };

  /* ---------------------------------------------------------------- onboarding (admin, owner, resident) */
  const baseUrl = req => {
    const h = req && req.headers ? (req.headers['x-forwarded-host'] || req.headers.host) : '';
    const p = req && req.headers ? String(req.headers['x-forwarded-proto'] || 'https').split(',')[0] : 'https';
    return process.env.APP_URL ? String(process.env.APP_URL).replace(/\/$/, '') : h ? `${p}://${h}` : 'https://rahomate.sarvlekh.in';
  };
  async function onbFor(me, hostelId, res) {
    const h = uuid(hostelId, 'hostel'), r = resId(res);
    let role = null;
    if (me.isSuper) role = 'super';
    else if ((await ownerHostels(me)).includes(h)) role = 'owner';
    else if (residentRef(me, h).includes(r)) role = 'resident';
    if (!role) throw new HttpError(403, 'Not allowed');
    // a check-in still waiting for its fee has no resident row yet: it is found by its application id
    const by = r.startsWith('signup-') ? 'signup_id' : 'res_id';
    const [o] = await rest('resident_onboarding', `?hostel_id=eq.${h}&${by}=eq.${enc(r)}&select=id,hostel_id,res_id,source,registration_status,payment_status,pv_form_status,documents_status,admission_status,fee_amount,fee_frequency,resident_name,resident_email,created_at,admitted_at`);
    return { role, o: o || null };
  }
  A.onb_status = async (b, me) => {
    const { role, o } = await onbFor(me, b.hostel_id, b.res_id);
    if (!o) return { onboarding: null };
    const [pays, ver, s] = await Promise.all([
      rest('resident_onboarding_payments', `?onboarding_id=eq.${o.id}&order=created_at.desc&limit=20&select=id,payment_type,amount,status,gateway_payment_id,paid_at,valid_until,email_status,email_sent_at,created_at`),
      rest('resident_police_verifications', `?onboarding_id=eq.${o.id}&select=id,request_no,status,resident_remarks,form_submitted_at,status_changed_at`).then(x => x[0] || null),
      Onb.settingsFor(o.hostel_id),
    ]);
    const lastPaid = pays.find(p => p.status === 'paid');
    const renewal = s && s.frequency === 'annual' && s.renewal_enabled && lastPaid && lastPaid.valid_until
      ? { due_on: lastPaid.valid_until, amount: Number(s.renewal_amount || s.amount), due: lastPaid.valid_until <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10) } : null;
    return { role, onboarding: o, payments: pays, verification: ver, renewal };
  };
  /* "Police verification already done" on the owner's manual check-in (and from the owner's
   * onboarding list later). Step 1: a signed upload URL for the certificate; step 2: the reference
   * ID + the upload ticket. Both are compulsory; the database refuses either missing. */
  async function priorTarget(b, me) {
    const t = await onbTarget(b, me);
    if (t.o.payment_status === 'paid') throw new HttpError(400, 'The onboarding fee is already paid for this resident');
    return t;
  }
  async function onbTarget(b, me) {
    const h = uuid(b.hostel_id, 'hostel'), r = resId(b.res_id);
    let role = me.isSuper ? 'super' : (await ownerHostels(me)).includes(h) ? 'owner' : residentRef(me, h).includes(r) ? 'resident' : null;
    if (!role) throw new HttpError(403, 'Not allowed');
    const s = await Onb.settingsFor(h);
    if (!s || !s.enabled) throw new HttpError(400, 'Central onboarding is switched off for this PG');
    if (!s.pv_required) throw new HttpError(400, 'Police verification is not part of onboarding for this PG');
    let [o] = await rest('resident_onboarding', `?hostel_id=eq.${h}&res_id=eq.${enc(r)}&select=id,payment_status`);
    if (!o) {
      // the resident row may have just been saved; the onboarding is opened the same way the database trigger does
      const [res] = await rest('docs', `?hostel_id=eq.${h}&id=eq.${enc(r)}&kind=eq.res&deleted=eq.false&select=data`);
      if (!res) throw new HttpError(404, 'The resident is not saved yet. Wait a moment and try again.');
      o = await rpc('onboarding_ensure', { p_hostel: h, p_res: r, p_signup: null, p_source: 'owner', p_name: res.data.name || null, p_phone: res.data.phone || null, p_email: res.data.email || null });
    }
    const [v] = await rest('resident_police_verifications', `?onboarding_id=eq.${o.id}&select=*`);
    if (!v) throw new HttpError(400, 'Police verification is not part of onboarding for this PG');
    return { role, o, v };
  }
  /* The owner's manual check-in collects the police verification form once, the way the QR form
   * does for a self check-in. After that only the resident or the verification team changes it. */
  A.onb_checkin_form = async (b, me) => {
    const { role, v } = await onbTarget(b, me);
    if (!['owner', 'super'].includes(role)) throw new HttpError(403, 'Not allowed');
    if (v.form_submitted_at) throw new HttpError(409, 'The police verification form is already submitted');
    // already police-verified: the team checks the certificate, so the detailed form is not required
    const form = cleanForm(b.form, !b.prior);
    await rpc('pv_submit_form', { p_ver: v.id, p_form: form, p_actor: me.id, p_role: role, p_name: actorName(me), p_final: true });
    return { ok: true, verification_id: v.id };
  };
  A.onb_prior_upload = async (b, me) => {
    const { v } = await priorTarget(b, me);
    return A.pv_upload_url({ id: v.id, doc_type: 'prior_certificate', mime: b.mime, size: b.size }, me);
  };
  A.onb_prior_pv = async (b, me) => {
    const ref = normRef(b.ref_no);
    if (!ref) throw new HttpError(400, 'Enter the police verification reference ID (4-40 letters, digits, / - . _)');
    if (!b.ticket) throw new HttpError(400, 'Upload the police verification certificate');
    const { role, o, v } = await priorTarget(b, me);
    const tk = readTicket(b.ticket);
    if (tk.t !== 'prior_certificate' || tk.v !== v.id) throw new HttpError(400, 'Upload the police verification certificate');
    await A.pv_doc_register({ ticket: b.ticket }, me);
    return rpc('onboarding_mark_prior_pv', { p_onb: o.id, p_ref: ref, p_actor: me.id, p_role: role === 'super' ? 'super' : role, p_name: actorName(me) });
  };

  /* Owner's check-in where a police verification fee applies: nobody becomes a resident before the
   * money arrives. The check-in is kept exactly like a QR application ("awaiting_payment", or
   * "awaiting_approval" for an earlier certificate), so payment, police verification and release
   * are the same code. `desk` holds what the owner chose (bed, rent, date); the owner's app admits
   * with it once the application is released. */
  A.onb_hold = async (b, me) => {
    const h = uuid(b.hostel_id, 'hostel');
    const role = me.isSuper ? 'super' : (await ownerHostels(me)).includes(h) ? 'owner' : null;
    if (!role) throw new HttpError(403, 'Only the owner or manager can check in a resident while the police verification fee applies');
    const s = await Onb.settingsFor(h);
    if (!s || !s.enabled || !s.fee_enabled || !s.pv_required) throw new HttpError(400, 'There is no police verification fee for this PG');
    const app = String(b.app || '');
    if (!/^[a-f0-9]{32}$/.test(app)) throw new HttpError(400, 'Invalid application');
    const e = b.entry || {}, desk = b.desk || {};
    const name = str(e.name, 80), phone = cleanPhone(e.phone);
    if (!name) throw new HttpError(400, 'Name is required');
    if (!phone) throw new HttpError(400, 'Enter a 10-digit mobile number');
    if (!e.email || !isValidEmail(e.email)) throw new HttpError(400, 'A valid email address is required');
    if (!desk.roomId || !desk.bed || JSON.stringify(desk).length > 20000) throw new HttpError(400, 'Choose a room and bed');
    const who = { name, phone, guardian: str(e.guardian, 80), guardianPhone: cleanPhone(e.guardianPhone) || '', guardianRelation: str(e.guardianRelation, 20),
      email: str(e.email, 120), college: str(e.college, 120), idNo: str(e.idNo, 40), address: str(e.address, 240), lang: e.lang === 'hi' ? 'hi' : 'en' };
    const where = `?hostel_id=eq.${h}&kind=eq.signup`;
    const ensure = id => rpc('onboarding_ensure', { p_hostel: h, p_res: null, p_signup: id, p_source: 'owner', p_name: name, p_phone: phone, p_email: who.email });
    // the same person sent again (the screen was closed and Check in pressed once more): the waiting one is updated
    const [old] = await rest('docs', `${where}&deleted=eq.false&data->>phone=eq.${phone}&data->>status=in.(awaiting_payment,awaiting_approval)&select=id,data&order=updated_at.desc&limit=1`);
    if (old) {
      await rest('docs', `${where}&id=eq.${enc(old.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { data: { ...old.data, ...who, desk } } });
      await ensure(old.id);
      return { ok: true, res_id: old.id, prior: old.data.status === 'awaiting_approval' };
    }
    let prior = null;
    const dir = `${h}/signup/${app}/`;
    const own = p => typeof p === 'string' && p.startsWith(dir) && /^[\w./-]{1,200}$/.test(p) && !p.includes('..');
    if (b.prior) {
      const ref = normRef(b.prior.ref);
      if (!ref) throw new HttpError(400, 'Enter the police verification reference ID (4-40 letters, digits, / - . _)');
      if (!own(b.prior.path) || !b.prior.path.startsWith(dir + 'prior-certificate-')) throw new HttpError(400, 'Upload the police verification certificate');
      prior = { ref, path: b.prior.path };
    }
    const form = cleanForm(b.form, !prior);
    const at = new Date().toISOString(), date = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), id = 'signup-' + app;
    const docs = (Array.isArray(e.docs) ? e.docs : []).filter(d => d && own(d.path)).slice(0, 8).map(d => ({ type: str(d.type, 60) || 'Document', path: d.path, ts: at }));
    const data = { status: prior ? 'awaiting_approval' : 'awaiting_payment', ...who, docs,
      pv: { refNo: prior ? prior.ref : '', state: str(e.pvState, 8), self: !!prior, ...(prior ? { prior: true } : {}) }, date, ts: at, desk };
    await rest('docs', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: [{ hostel_id: h, id, kind: 'signup', data, day: date, res_id: null, room_id: null, deleted: false }] });
    try {
      const o = await ensure(id);
      const [v] = await rest('resident_police_verifications', `?onboarding_id=eq.${o.id}&select=id`);
      if (v) {
        const by = { p_actor: me.id, p_role: role, p_name: actorName(me) };
        await rpc('pv_submit_form', { p_ver: v.id, p_form: form, ...by, p_final: true });
        const seen = new Set();
        for (const d of docs) {
          const code = /aadha?ar/i.test(d.type) ? (/back/i.test(d.type) ? 'aadhaar_back' : 'aadhaar_front') : /photo/i.test(d.type) ? 'photo' : 'other_id';
          if (seen.has(code) && code !== 'other_id') continue;
          seen.add(code);
          await rpc('pv_doc_register', { p_ver: v.id, p_hostel: h, p_type: code, p_path: d.path, ...by }).catch(err => console.warn('[desk] paper not registered:', err.message));
        }
        if (prior) {
          await rpc('pv_doc_register', { p_ver: v.id, p_hostel: h, p_type: 'prior_certificate', p_path: prior.path, ...by });
          await rpc('onboarding_mark_prior_pv', { p_onb: o.id, p_ref: prior.ref, ...by });
        }
      }
    } catch (err) {
      console.error('[desk] check-in could not be held:', err.message);
      await rest('docs', `${where}&id=eq.${enc(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { data: { ...data, status: 'error' } } }).catch(() => {});
      throw new HttpError(502, 'The check-in could not be saved. Please try again in a minute.');
    }
    return { ok: true, res_id: id, prior: !!prior };
  };
  A.onb_link = async (b, me, req) => {
    const { o } = await onbFor(me, b.hostel_id, b.res_id);
    if (!o) throw new HttpError(404, 'No onboarding for this resident');
    const token = await Onb.issueToken(o.id);
    const mode = await Onb.payMode();
    return { url: Onb.payLink(baseUrl(req), o.id, token), amount: o.fee_amount, manual: mode.manual, upi: mode.manual ? mode.upi : undefined };
  };
  // Manual UPI collected at the desk: the same UTR the resident's own pay page sends, for the Super Admin to approve
  A.onb_utr = async (b, me) => {
    const { o } = await onbFor(me, b.hostel_id, b.res_id);
    if (!o) throw new HttpError(404, 'No onboarding for this resident');
    const p = await Onb.getOrder(b.order_id);
    if (!p || p.onboarding_id !== o.id) throw new HttpError(404, 'Payment not found');
    try { return await Onb.submitUtr(p.id, b.utr); }
    catch (e) { throw e.status && e.status < 500 ? e : new HttpError(400, String(e.message || 'Could not save the UTR').replace(/^.*?:\s*/, '').slice(0, 160)); }
  };
  A.onb_pay = async (b, me, req) => {
    const { o } = await onbFor(me, b.hostel_id, b.res_id);
    if (!o) throw new HttpError(404, 'No onboarding for this resident');
    return Onb.openOrder({ onboardingId: o.id, type: b.type === 'renewal' ? 'renewal' : 'onboarding', baseUrl: baseUrl(req) });
  };
  A.onb_verify = async (b, me) => {
    const p = await Onb.getOrder(b.order_id);
    if (!p) throw new HttpError(404, 'Payment not found');
    if (!me.isSuper) await onbFor(me, p.hostel_id, p.res_id || '-');
    return Onb.confirmOrder(p.id, 'verify');
  };
  // Owner / super: every onboarding of a PG (the "pending admission" list).
  A.onb_list = async (b, me) => {
    const h = uuid(b.hostel_id, 'hostel');
    if (!me.isSuper && !(await ownerHostels(me)).includes(h)) throw new HttpError(403, 'Not allowed for this hostel');
    let q = `?hostel_id=eq.${h}&order=created_at.desc&limit=500&select=id,res_id,signup_id,source,resident_name,resident_phone,registration_status,payment_status,pv_form_status,documents_status,admission_status,fee_amount,created_at,admitted_at`;
    if (['pending', 'admitted', 'cancelled'].includes(b.admission)) q += `&admission_status=eq.${b.admission}`;
    return rest('resident_onboarding', q);
  };
  A.onb_settings_get = async (b, me) => {
    const rows = await rest('onboarding_payment_settings', '?select=*&order=created_at');
    if (!me.isSuper) {
      // owners see only what applies to their PGs
      const own = await ownerHostels(me);
      return rows.filter(r => !r.hostel_id || own.includes(r.hostel_id));
    }
    return rows;
  };
  A.onb_settings_save = async (b, me) => {
    needSuper(me);
    const hostel = optUuid(b.hostel_id, 'hostel');
    const amt = Number(b.amount);
    if (!(amt >= 1 && amt <= 100000) || Math.round(amt * 100) / 100 !== amt) throw new HttpError(400, 'Enter the fee in rupees (1 to 1,00,000, at most 2 decimals)');
    const ren = b.renewal_amount === '' || b.renewal_amount == null ? null : Number(b.renewal_amount);
    if (ren != null && !(ren >= 1 && ren <= 100000)) throw new HttpError(400, 'Enter a valid renewal fee');
    if (!['one_time', 'annual'].includes(b.frequency)) throw new HttpError(400, 'Frequency must be one-time or annual');
    const row = {
      enabled: !!b.enabled, fee_enabled: b.fee_enabled !== false, amount: amt, currency: 'INR', frequency: b.frequency,
      renewal_enabled: b.frequency === 'annual' && !!b.renewal_enabled, renewal_amount: ren,
      renewal_grace_days: Math.max(0, Math.min(365, parseInt(b.renewal_grace_days, 10) || 15)),
      pv_required: b.pv_required !== false, pv_retention_days: Math.max(30, Math.min(3650, parseInt(b.pv_retention_days, 10) || 180)),
      gateway: Onb.GATEWAYS[b.gateway] ? b.gateway : 'cashfree', updated_by: me.id,
    };
    // how the fee is collected is one platform-wide choice, kept on the "All PGs" row:
    // pay_mode is 'cashfree', 'razorpay' (both = the payment gateway) or 'manual_upi' ('gateway' = Cashfree, as before)
    if (!hostel && b.pay_mode !== undefined) {
      if (Onb.GATEWAYS[b.pay_mode]) row.gateway = b.pay_mode;
      else if (b.pay_mode === 'manual_upi' && !Onb.GATEWAYS[b.gateway]) delete row.gateway;   // keep the gateway chosen before
      const mode = b.pay_mode === 'manual_upi' ? 'manual_upi' : 'gateway', upi = str(b.upi_id, 80).replace(/\s/g, '');
      if (upi && !/^[\w.\-]{2,60}@[A-Za-z][A-Za-z0-9.\-]{1,30}$/.test(upi)) throw new HttpError(400, 'Enter a valid UPI ID, like name@okicici');
      if (mode === 'manual_upi' && !upi) throw new HttpError(400, 'Enter the UPI ID that receives the fee');
      Object.assign(row, { pay_mode: mode, upi_id: upi || null, upi_name: str(b.upi_name, 60) || null });
    }
    const [cur] = await rest('onboarding_payment_settings', hostel ? `?hostel_id=eq.${hostel}&select=id` : '?hostel_id=is.null&select=id');
    if (cur) await rest('onboarding_payment_settings', `?id=eq.${cur.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: row });
    else await rest('onboarding_payment_settings', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: [{ ...row, hostel_id: hostel }] });
    return A.onb_settings_get(b, me);
  };
  A.onb_settings_delete = async (b, me) => {
    needSuper(me);
    await rest('onboarding_payment_settings', `?hostel_id=eq.${uuid(b.hostel_id, 'hostel')}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    return { ok: true };
  };
  // Manual UPI (temporary): UTRs waiting for the Super Admin, and the decision on each
  A.onb_manual_list = async (b, me) => {
    needSuper(me);
    const all = !!b.all;
    const rows = await rest('resident_onboarding_payments', `?gateway=eq.upi_manual&bank_reference=not.is.null${all ? '' : '&status=eq.pending'}&order=updated_at.${all ? 'desc' : 'asc'}&limit=${all ? 2000 : 200}&select=id,onboarding_id,hostel_id,amount,bank_reference,gateway_snapshot,created_at,updated_at,payment_type,status,paid_at`);
    if (!rows.length) return [];
    const onbIds = [...new Set(rows.map(r => r.onboarding_id))], hIds = [...new Set(rows.map(r => r.hostel_id))];
    const [onbs, hs] = await Promise.all([
      rest('resident_onboarding', `?id=in.(${onbIds.join(',')})&select=id,resident_name,resident_phone,resident_email`),
      rest('hostels', `?id=in.(${hIds.join(',')})&select=id,name`),
    ]);
    const O = new Map(onbs.map(o => [o.id, o])), H = new Map(hs.map(h => [h.id, h.name]));
    // why a payment was rejected (the history row written when it was closed)
    const failed = rows.filter(r => r.status === 'failed').map(r => r.id), why = new Map();
    if (failed.length) for (const hrow of await rest('resident_payment_history', `?order_id=in.(${failed.map(encodeURIComponent).join(',')})&event=eq.failed&select=order_id,note,created_at`)) why.set(hrow.order_id, hrow);
    return rows.map(r => ({ order_id: r.id, amount: Number(r.amount), utr: r.bank_reference, submitted_at: (r.gateway_snapshot && r.gateway_snapshot.submitted_at) || r.updated_at, type: r.payment_type,
      status: r.status, decided_at: r.status === 'paid' ? r.paid_at : r.status === 'failed' ? ((why.get(r.id) || {}).created_at || r.updated_at) : null, note: String((why.get(r.id) || {}).note || '').replace(/^UTR rejected:\s*/, ''),
      name: (O.get(r.onboarding_id) || {}).resident_name || '', phone: (O.get(r.onboarding_id) || {}).resident_phone || '', email: (O.get(r.onboarding_id) || {}).resident_email || '', pg: H.get(r.hostel_id) || '' }));
  };
  A.onb_manual_approve = async (b, me) => { needSuper(me); return Onb.approveManual(str(b.order_id, 60), me.id); };
  A.onb_manual_reject = async (b, me) => { needSuper(me); return Onb.rejectManual(str(b.order_id, 60), str(b.reason, 200)); };
  A.onb_payments = async (b, me) => {
    needSuper(me);
    let q = '?select=id,onboarding_id,hostel_id,res_id,payment_type,amount,currency,gateway,gateway_payment_id,bank_reference,status,verified_via,paid_at,valid_until,email_status,email_attempts,email_sent_at,email_last_error,created_at&order=created_at.desc';
    const h = optUuid(b.hostel_id, 'hostel');
    if (h) q += `&hostel_id=eq.${h}`;
    if (['created', 'pending', 'paid', 'failed', 'cancelled', 'expired', 'duplicate'].includes(b.status)) q += `&status=eq.${b.status}`;
    if (['onboarding', 'renewal'].includes(b.type)) q += `&payment_type=eq.${b.type}`;
    if (b.email === 'failed') q += '&email_status=eq.failed';
    const from = optDate(b.from, 'date'), to = optDate(b.to, 'date');
    if (from) q += `&created_at=gte.${from}`;
    if (to) q += `&created_at=lt.${enc(new Date(Date.parse(to) + 864e5).toISOString())}`;
    const s = safeQ(b.q);
    if (s) q += `&or=(id.ilike.*${enc(s)}*,gateway_payment_id.ilike.*${enc(s)}*,res_id.ilike.*${enc(s)}*)`;
    const per = Math.min(200, Math.max(10, +b.limit || 50)), off = Math.max(0, +b.offset || 0);
    const rows = await rest('resident_onboarding_payments', q + `&limit=${per}&offset=${off}`);
    const os = [...new Set(rows.map(r => r.onboarding_id))], hs = [...new Set(rows.map(r => r.hostel_id))];
    const [onbs, hostels, sum] = await Promise.all([
      os.length ? rest('resident_onboarding', `?id=in.${inList(os)}&select=id,resident_name,resident_phone`) : [],
      hs.length ? rest('hostels', `?id=in.${inList(hs)}&select=id,name`) : [],
      rest('resident_onboarding_payments', '?select=status,amount,email_status&limit=20000'),
    ]);
    const O = new Map(onbs.map(o => [o.id, o])), H = new Map(hostels.map(x => [x.id, x.name]));
    const summary = { paid: 0, paid_amount: 0, pending: 0, failed: 0, duplicate: 0, email_failed: 0 };
    for (const r of sum) {
      if (r.status === 'paid') { summary.paid++; summary.paid_amount += Number(r.amount); }
      else if (r.status === 'created' || r.status === 'pending') summary.pending++;
      else if (r.status === 'duplicate') summary.duplicate++;
      else if (r.status === 'failed') summary.failed++;
      if (r.email_status === 'failed') summary.email_failed++;
    }
    return { rows: rows.map(r => ({ ...r, resident_name: (O.get(r.onboarding_id) || {}).resident_name || '', resident_phone: (O.get(r.onboarding_id) || {}).resident_phone || '', hostel_name: H.get(r.hostel_id) || '' })), summary };
  };
  A.onb_history = async (b, me) => {
    const id = uuid(b.onboarding_id, 'onboarding');
    const o = await Onb.getOnboarding(id);
    if (!me.isSuper && !(await ownerHostels(me)).includes(o.hostel_id)) throw new HttpError(403, 'Not allowed');
    return rest('resident_payment_history', `?onboarding_id=eq.${id}&order=created_at.asc&select=*`);
  };
  A.onb_waive = async (b, me) => {
    needSuper(me);
    await rpc('onboarding_waive', { p_onb: uuid(b.onboarding_id, 'onboarding'), p_actor: me.id, p_reason: str(b.reason, 300) });
    await Onb.releaseApplication(b.onboarding_id, 'awaiting_payment', 'fee waived').catch(() => {});
    return { ok: true };
  };
  A.onb_reconcile = async (b, me) => { needSuper(me); return Onb.reconcile({ limit: 50 }); };
  A.onb_email_retry = async (b, me) => {
    needSuper(me);
    const p = await Onb.getOrder(b.order_id);
    if (!p || p.status !== 'paid') throw new HttpError(400, 'Only a paid fee has a confirmation e-mail');
    if (p.email_status === 'sent') throw new HttpError(400, 'The confirmation e-mail was already delivered');
    await rest('resident_onboarding_payments', `?id=eq.${enc(p.id)}&email_status=in.(failed,skipped,pending)`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { email_status: 'failed', email_attempts: 0 } });
    return Onb.sendConfirmation(p.id);
  };

  /* ---------------------------------------------------------------- inquiries (super only) */
  A.inq_list = async (b, me) => {
    needSuper(me);
    let q = '?select=*&order=created_at.desc';
    const h = optUuid(b.hostel_id, 'hostel');
    if (h) q += `&hostel_id=eq.${h}`;
    if (LEAD_STATUSES.includes(b.status)) q += `&status=eq.${b.status}`;
    if (b.status === 'due') q += `&next_follow_up=lte.${istToday()}&status=not.in.(converted,lost)`;
    if (b.assigned) q += b.assigned === 'none' ? '&assigned_to=is.null' : `&assigned_to=eq.${uuid(b.assigned, 'user')}`;
    if (b.source) q += `&source=eq.${enc(str(b.source, 40))}`;
    const from = optDate(b.from, 'date'), to = optDate(b.to, 'date');
    if (from) q += `&created_at=gte.${from}`;
    if (to) q += `&created_at=lt.${enc(new Date(Date.parse(to) + 864e5).toISOString())}`;
    const s = safeQ(b.q);
    if (s) q += `&or=(name.ilike.*${enc(s)}*,phone.ilike.*${enc(s)}*,email.ilike.*${enc(s)}*)`;
    const per = Math.min(200, Math.max(10, +b.limit || 50)), off = Math.max(0, +b.offset || 0);
    const rows = await rest('inquiry_leads', q + `&limit=${per}&offset=${off}`);
    const hs = [...new Set(rows.map(r => r.hostel_id).filter(Boolean))];
    const hostels = hs.length ? await rest('hostels', `?id=in.${inList(hs)}&select=id,name`) : [];
    const H = new Map(hostels.map(x => [x.id, x.name]));
    return rows.map(r => ({ ...r, hostel_name: H.get(r.hostel_id) || '' }));
  };
  A.inq_get = async (b, me) => {
    needSuper(me);
    const id = String(b.id || '');
    if (!/^[\w-]{3,60}$/.test(id)) throw new HttpError(400, 'Invalid inquiry');
    const [l] = await rest('inquiry_leads', `?id=eq.${enc(id)}&select=*`);
    if (!l) throw new HttpError(404, 'Inquiry not found');
    const [f, h] = await Promise.all([rest('inquiry_followups', `?lead_id=eq.${enc(id)}&order=created_at.desc&select=*`), l.hostel_id ? rest('hostels', `?id=eq.${l.hostel_id}&select=name`) : []]);
    return { lead: { ...l, hostel_name: (h[0] || {}).name || '' }, followups: f };
  };
  A.inq_update = async (b, me) => {
    needSuper(me);
    const { lead } = await A.inq_get(b, me);
    const patch = {}, notes = [];
    if (b.status != null && b.status !== lead.status) {
      if (!LEAD_STATUSES.includes(b.status)) throw new HttpError(400, 'Unknown status');
      if (b.status === 'lost' && str(b.lost_reason, 200).length < 2) throw new HttpError(400, 'Say why the lead was lost');
      patch.status = b.status;
      if (b.status === 'converted') patch.converted_at = new Date().toISOString();
      if (b.status === 'lost') patch.lost_reason = str(b.lost_reason, 200);
      notes.push({ kind: 'status', prev_status: lead.status, new_status: b.status, note: patch.lost_reason || null });
    }
    if (b.assigned_to !== undefined) {
      const to = b.assigned_to ? uuid(b.assigned_to, 'user') : null;
      if (to) { const [p] = await rest('profiles', `?id=eq.${to}&is_super=is.true&select=id`); if (!p) throw new HttpError(400, 'Leads can be assigned to platform admins only'); }
      if (to !== lead.assigned_to) { patch.assigned_to = to; notes.push({ kind: 'assign', note: to ? 'Assigned' : 'Unassigned' }); }
    }
    if (b.next_follow_up !== undefined) patch.next_follow_up = optDate(b.next_follow_up, 'follow-up date');
    if (Object.keys(patch).length) await rest('inquiry_leads', `?id=eq.${enc(lead.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: patch });
    if (notes.length) await rest('inquiry_followups', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: notes.map(n => ({ lead_id: lead.id, actor_id: me.id, actor_name: actorName(me), ...n })) });
    return A.inq_get(b, me);
  };
  A.inq_followup = async (b, me) => {
    needSuper(me);
    const { lead } = await A.inq_get(b, me);
    const kind = ['note', 'call', 'whatsapp', 'visit'].includes(b.kind) ? b.kind : 'note';
    const note = str(b.note, 1000);
    if (note.length < 2) throw new HttpError(400, 'Write what happened');
    const next = optDate(b.follow_up, 'follow-up date');
    await rest('inquiry_followups', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: [{ lead_id: lead.id, kind, note, follow_up: next, done: true, actor_id: me.id, actor_name: actorName(me) }] });
    const patch = { next_follow_up: next };
    if (lead.status === 'new') patch.status = 'contacted';
    await rest('inquiry_leads', `?id=eq.${enc(lead.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: patch });
    return A.inq_get(b, me);
  };
  A.inq_stats = async (b, me) => {
    needSuper(me);
    const from = optDate(b.from, 'date') || new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), to = optDate(b.to, 'date') || istToday();
    const end = new Date(Date.parse(to) + 864e5).toISOString();
    const [leads, fups, admins] = await Promise.all([
      rest('inquiry_leads', `?created_at=gte.${from}&created_at=lt.${enc(end)}&select=id,status,source,hostel_id,created_at,converted_at,next_follow_up,assigned_to&limit=20000`),
      rest('inquiry_followups', `?created_at=gte.${from}&created_at=lt.${enc(end)}&select=lead_id,kind,actor_id,created_at&limit=20000`),
      rest('profiles', '?is_super=is.true&active=is.true&select=id,full_name'),
    ]);
    return inquiryInsights(leads, fups, admins, istToday());
  };
  return A;
}

// Pure: the numbers on the inquiry dashboard. Exported for the tests.
function inquiryInsights(leads, fups, admins, today) {
  const c = { total: leads.length, new: 0, contacted: 0, interested: 0, follow_up: 0, converted: 0, lost: 0, pending_followups: 0, overdue_followups: 0 };
  const day = {}, week = {}, month = {}, source = {}, hostel = {};
  const wk = d => { const x = new Date(d.slice(0, 10) + 'T00:00:00Z'); const dow = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - dow); return x.toISOString().slice(0, 10); };
  for (const l of leads) {
    c[l.status] = (c[l.status] || 0) + 1;
    const open = !['converted', 'lost'].includes(l.status);
    if (open && l.next_follow_up) { c.pending_followups++; if (l.next_follow_up < today) c.overdue_followups++; }
    const d = String(l.created_at).slice(0, 10);
    for (const [m, k] of [[day, d], [week, wk(d)], [month, d.slice(0, 7)]]) { m[k] = m[k] || { leads: 0, converted: 0 }; m[k].leads++; if (l.status === 'converted') m[k].converted++; }
    const s = l.source || 'unknown'; source[s] = source[s] || { leads: 0, converted: 0 }; source[s].leads++; if (l.status === 'converted') source[s].converted++;
    const h = l.hostel_id || 'none'; hostel[h] = hostel[h] || { leads: 0, converted: 0 }; hostel[h].leads++; if (l.status === 'converted') hostel[h].converted++;
  }
  const rate = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  const series = m => Object.entries(m).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ key: k, ...v, rate: rate(v.converted, v.leads) }));
  const names = new Map((admins || []).map(a => [a.id, a.full_name]));
  const perf = {};
  for (const f of fups) { if (['status', 'assign'].includes(f.kind)) continue; const k = f.actor_id || 'system'; perf[k] = perf[k] || { name: names.get(k) || 'Admin', followups: 0, leads: new Set() }; perf[k].followups++; perf[k].leads.add(f.lead_id); }
  return {
    counts: c, conversion_rate: rate(c.converted, c.total),
    daily: series(day), weekly: series(week), monthly: series(month),
    by_source: series(source), by_hostel: series(hostel),
    followup_performance: Object.entries(perf).map(([id, p]) => ({ id, name: p.name, followups: p.followups, leads: p.leads.size })),
  };
}

module.exports = { pvStage, mailBlock, verificationActions, inquiryInsights, cleanForm, pvCounts, covers, signTicket, readTicket, sniffBytes, checkStoredFile, removeObject, normRef, FORM_REQUIRED, PV_STATUSES, RELATIONS };
