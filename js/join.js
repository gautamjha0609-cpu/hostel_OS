// Public resident self-registration (join.html). Opened from the QR the owner prints or sends;
// no login, no app install. The new resident fills in who they are and uploads their papers,
// and it arrives as an APPLICATION — not a tenancy. Room, bed, rent and deposit are never on
// this form, because a stranger holding the QR must not be able to give themselves a bed or
// set their own rent; the owner picks all of that when they admit the application.
//
// Police verification is offered here too: the resident is the one with the Aadhaar and the
// photo, so letting them file it at registration saves the owner the job. Whatever reference
// number comes back is carried onto the resident record, and the owner can still do it later
// if the resident skipped it.
//
// In demo mode (no Supabase configured) the application is kept in this browser and the demo
// app picks it up, so the whole flow can be tried on one machine.
(function () {
  'use strict';
  var q = new URLSearchParams(location.search);
  var H = q.get('h') || '', K = q.get('k') || '', NAME = q.get('n') || '';
  var CFG = window.HOSTELOS_CONFIG || {}, CLOUD = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
  var hi = (navigator.language || '').toLowerCase().indexOf('hi') === 0;
  var ME = document.currentScript && document.currentScript.src;
  (function () { var s = document.createElement('script'); s.src = '/js/install-card.js' + ((/\?v=[^&]+/.exec(ME || '') || [''])[0]); document.head.appendChild(s); })();
  (function freshForm() {
    var me = ME, mine = (/[?&]v=([^&]+)/.exec(me || '') || [])[1];
    if (!mine || !window.fetch) return;
    fetch('/join.html?fresh=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (html) {
      var live = (/js\/join\.js\?v=([^"'&]+)/.exec(html || '') || [])[1];
      if (!live || live === mine) return;
      var key = 'joinReload:' + live;
      try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch (e) { return; }
      var u = new URL(location.href); u.searchParams.set('r', live); location.replace(u.href);
    }).catch(function () {});
  })();
  var T = hi ? {
    title: 'नया रजिस्ट्रेशन', sub: 'अपनी जानकारी भरें', you: 'आपकी जानकारी',
    name: 'पूरा नाम', phone: 'मोबाइल नंबर (WhatsApp)', email: 'ईमेल', college: 'कॉलेज / ऑफिस',
    idNo: 'आधार / ID नंबर', address: 'स्थायी पता', lang: 'भाषा',
    guardianSec: 'परिवार / अभिभावक', guardian: 'अभिभावक का नाम', guardianPhone: 'अभिभावक का मोबाइल',
    docsSec: 'दस्तावेज़', docsHint: 'सिर्फ़ फ़ोटो (अपने आप छोटी हो जाती है)। साफ़ कैमरा फ़ोटो अपलोड करें। सीधे हॉस्टल के सुरक्षित फ़ोल्डर में जाते हैं।',
    docsLater: 'अभी यहाँ अपलोड नहीं हो सकता। ये दस्तावेज़ साथ लेकर आइए — हॉस्टल पहुँचने पर ले लिए जाएँगे:',
    pvSec: 'पुलिस वेरिफिकेशन', pvHint: 'किरायेदार का पुलिस वेरिफिकेशन कानूनन ज़रूरी है। आप इसे अभी खुद कर सकते हैं, या हॉस्टल बाद में कर देगा।',
    pvOpen: 'पुलिस पोर्टल खोलें', pvCopy: 'अपनी जानकारी कॉपी करें', pvCopied: 'कॉपी हो गया — पोर्टल पर पेस्ट करें',
    pvDone: 'मैंने पुलिस वेरिफिकेशन भर दिया है', pvRef: 'रेफरेंस / पावती नंबर',
    note: 'कुछ और बताना चाहें?', submit: 'रजिस्ट्रेशन भेजें', sending: 'भेज रहे हैं…', uploading: 'दस्तावेज़ भेजे जा रहे हैं…',
    done: 'धन्यवाद! आपका फ़ॉर्म भेज दिया गया है।',
    doneSub: 'हॉस्टल मालिक इसे देखकर आपका कमरा तय करेंगे। उसके बाद आपको WhatsApp पर लॉगिन मिल जाएगा।',
    bad: 'यह QR अब मान्य नहीं है। कृपया हॉस्टल से नया QR माँगें।',
    need: 'कृपया नाम और 10 अंकों का मोबाइल नंबर भरें।',
    needG: 'कृपया अभिभावक का 10 अंकों का मोबाइल नंबर भरें।',
    fail: 'फ़ॉर्म नहीं भेजा जा सका। कृपया फिर कोशिश करें।', noRoom: 'कमरा और किराया हॉस्टल मालिक तय करेंगे।',
    noServer: 'यह फ़ॉर्म अभी चालू नहीं है — हॉस्टल का सर्वर अभी लाइव नहीं हुआ है। कृपया हॉस्टल को बताएं।',
  } : {
    title: 'New resident registration', sub: 'Tell us about yourself', you: 'About you',
    name: 'Full name', phone: 'Mobile number (WhatsApp)', email: 'Email', college: 'College / office',
    idNo: 'Aadhaar / ID number', address: 'Permanent address', lang: 'Language',
    guardianSec: 'Parent / guardian', guardian: 'Parent or guardian name', guardianPhone: 'Their mobile number',
    docsSec: 'Documents', docsHint: 'Photos only (shrunk automatically to save space). Clear camera photos recommended. Stored in the hostel’s private folder.',
    docsLater: 'These cannot be uploaded here yet. Please bring them with you — the hostel will take them when you arrive:',
    pvSec: 'Police verification', pvHint: 'Police verification of tenants is required by law. You can do it yourself now, or leave it and the hostel will do it for you.',
    pvOpen: 'Open the police portal', pvCopy: 'Copy my details', pvCopied: 'Copied — paste it into the portal',
    pvDone: 'I have filled the police verification form', pvRef: 'Reference / acknowledgement number',
    note: 'Anything else we should know?', submit: 'Send registration', sending: 'Sending…', uploading: 'Uploading documents…',
    done: 'Thank you! Your form has been sent.',
    doneSub: 'The hostel will review it and allot your room. You will get your app login on WhatsApp after that.',
    bad: 'This QR code is not valid any more. Please ask the hostel for a new one.',
    need: 'Please enter your name and a 10-digit mobile number.',
    needG: 'Please enter a 10-digit mobile number for your parent or guardian.',
    fail: 'Could not send the form. Please try again.', noRoom: 'Your room and rent are decided by the hostel.',
    noServer: 'This form is not switched on yet — the hostel’s server is not live. Please let the hostel know.',
  };
  // Mirrors PV_STATES in js/domain.js for the handful of states a resident is likely to be in.
  // The owner's own override is not visible from here, so this is only a convenience link.
  var PORTALS = {
    AP: 'https://citizen.appolice.gov.in/', AS: 'https://police.assam.gov.in/', BR: 'https://police.bihar.gov.in/',
    CG: 'https://cgpolice.gov.in/', CH: 'https://chandigarhpolice.gov.in/', DL: 'https://cctns.delhipolice.gov.in/citizenservices/',
    GA: 'https://citizen.goapolice.gov.in/', GJ: 'https://police.gujarat.gov.in/', HR: 'https://haryanapolice.gov.in/',
    HP: 'https://himachal.nic.in/police', JH: 'https://jhpolice.gov.in/', JK: 'https://jkpolice.gov.in/',
    KA: 'https://ksp.karnataka.gov.in/', KL: 'https://thuna.keralapolice.gov.in/', MH: 'https://citizen.mahapolice.gov.in/Citizen/MH/index.aspx',
    ML: 'https://megpolice.gov.in/', MP: 'https://citizen.mppolice.gov.in/', OD: 'https://police.odisha.gov.in/',
    PB: 'https://ppsaanjh.in/', RJ: 'https://police.rajasthan.gov.in/', TN: 'https://eservices.tnpolice.gov.in/CCTNSNICSDC/Index?0',
    TR: 'https://police.tripura.gov.in/', TS: 'https://www.tspolice.gov.in/', UK: 'https://uttarakhandpolice.uk.gov.in/',
    UP: 'https://uppolice.gov.in/', WB: 'https://wbpolice.gov.in/',
  };
  var NATIONAL = 'https://digitalpolice.gov.in/';

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var cleanPhone = function (s) {
    if (!s || typeof s !== 'string') return null;
    if (/[a-zA-Z]/.test(s)) return null;
    var d = s.replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    if (d.length === 10 && /^[0-9]{10}$/.test(d)) return d;
    return null;
  };
  var box = document.getElementById('box');
  var DOCS = [], PV = { on: false, state: '' }, ONB = { on: false };
  // The standard police verification form (central onboarding). Labels stay English + Hindi.
  var F = hi ? {
    sec: 'पुलिस वेरिफिकेशन फ़ॉर्म', hint: 'यह जानकारी पुलिस वेरिफिकेशन के लिए ज़रूरी है।', father: 'पिता का नाम', mother: 'माता का नाम', dob: 'जन्म तिथि',
    alt: 'दूसरा मोबाइल नंबर', prev: 'पिछला पता', idType: 'पहचान पत्र', emName: 'आपातकालीन संपर्क का नाम', emRel: 'रिश्ता', emPhone: 'आपातकालीन संपर्क मोबाइल',
    fee: 'पुलिस वेरिफिकेशन फ़ीस: {a}', pay: 'पुलिस वेरिफिकेशन फ़ीस {a} जमा करें', payHint: 'भुगतान की पुष्टि होने के बाद आपको ईमेल मिलेगा।',
    need: 'पुलिस वेरिफिकेशन फ़ॉर्म में सभी * वाली जानकारी भरें।',
    priorQ: 'क्या आपका पुलिस वेरिफिकेशन पहले से हो चुका है?', yes: 'हाँ', no: 'नहीं', priorRef: 'पिछले पुलिस वेरिफिकेशन का रेफरेंस ID',
    priorCert: 'पुलिस वेरिफिकेशन सर्टिफिकेट', priorHint: 'सिर्फ़ फ़ोटो (JPG, PNG, WebP) या PDF, अधिकतम 3 MB। फ़ोटो अपने आप छोटी हो जाती है।',
    priorNoFee: 'पुलिस वेरिफिकेशन पहले से है: कोई ऑनबोर्डिंग फ़ीस नहीं। टीम आपका सर्टिफिकेट जाँचेगी।', needRef: 'सही रेफरेंस ID भरें (4-40 अक्षर/अंक, / - . _)', needCert: 'पुलिस वेरिफिकेशन सर्टिफिकेट अपलोड करें (फ़ोटो या PDF)',
    badCert: 'सिर्फ़ फ़ोटो (JPG, PNG, WebP) या PDF ही चलेगा।', bigPdf: 'PDF 3 MB से बड़ा है। छोटा PDF या सर्टिफिकेट की फ़ोटो अपलोड करें।', readCert: 'यह फ़ाइल पढ़ी नहीं जा सकी। JPG/PNG फ़ोटो या PDF अपलोड करें।',
  } : {
    sec: 'Police verification form', hint: 'Needed for your police verification. Fields with * are compulsory.', father: "Father's name", mother: "Mother's name", dob: 'Date of birth',
    alt: 'Alternate mobile', prev: 'Previous address', idType: 'ID proof type', emName: 'Emergency contact name', emRel: 'Relation', emPhone: 'Emergency contact mobile',
    fee: 'Police verification fee: {a}', pay: 'Pay police verification fee {a}', payHint: 'You get an e-mail once the payment is verified.',
    need: 'Fill in every field marked * in the police verification form.',
    priorQ: 'Is your police verification already done?', yes: 'Yes', no: 'No', priorRef: 'Previous police verification reference ID',
    priorCert: 'Police verification certificate', priorHint: 'Only a photo (JPG, PNG, WebP) or a PDF, max 3 MB. Photos are shrunk automatically.',
    priorNoFee: 'Police verification already done: no onboarding fee. The verification team will check your certificate.', needRef: 'Enter a valid reference ID (4-40 letters or digits, / - . _)', needCert: 'Upload your police verification certificate (photo or PDF)',
    badCert: 'Only a photo (JPG, PNG, WebP) or a PDF is accepted.', bigPdf: 'The PDF is larger than 3 MB. Upload a smaller PDF or a photo of the certificate.', readCert: 'This file could not be read. Upload a JPG/PNG photo or a PDF.',
  };
  var CERT_MAX = 3 * 1024 * 1024, PRIOR = null;
  // the parent / guardian is asked once, with who they are; when it is the father his name is not asked again
  var RELS = hi ? [['father', 'पिता'], ['mother', 'माता'], ['uncle', 'चाचा / मामा']] : [['father', 'Father'], ['mother', 'Mother'], ['uncle', 'Uncle']];
  var STATES = ['Andaman & Nicobar', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra & Nagar Haveli and Daman & Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu & Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];
  var G = hi ? { rel: 'अभिभावक कौन हैं', gender: 'लिंग', male: 'पुरुष', female: 'महिला', other: 'अन्य', ps: 'स्थायी पते का थाना (पुलिस स्टेशन)', district: 'ज़िला', state: 'राज्य', choose: 'चुनें…' }
    : { rel: 'Parent / guardian is your', gender: 'Gender', male: 'Male', female: 'Female', other: 'Other', ps: 'Area police station (of the permanent address)', district: 'District', state: 'State', choose: 'Choose…' };
  var selHtml = function (id, label, opts, req) { return '<div class="full"><label class="f" for="' + id + '">' + esc(label) + (req ? ' *' : '') + '</label><select id="' + id + '"><option value="">' + esc(G.choose) + '</option>' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('') + '</select></div>'; };
  var refOk = function (v) { var r = String(v || '').trim().replace(/\s+/g, ' ').toUpperCase(); return /^[A-Z0-9][A-Z0-9 \/._-]{3,39}$/.test(r) && r.replace(/[^A-Z0-9]/g, '').length >= 4 ? r : null; };
  // what the first bytes say the file is (a renamed .exe or an SVG is none of these)
  function realType(blob) {
    return blob.slice(0, 16).arrayBuffer().then(function (ab) {
      var b = new Uint8Array(ab), s = String.fromCharCode.apply(null, b);
      if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
      if (b[0] === 0x89 && s.slice(1, 4) === 'PNG') return 'image/png';
      if (s.slice(0, 4) === 'RIFF' && s.slice(8, 12) === 'WEBP') return 'image/webp';
      if (s.slice(0, 5) === '%PDF-') return 'application/pdf';
      return null;
    });
  }
  // the certificate, ready to upload: a PDF as it is (max 3 MB), a photo shrunk to ~1600 px
  function prepCert(file) {
    if (!file) return Promise.reject(new Error(F.needCert));
    var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    if (isPdf) return realType(file).then(function (t) { if (t !== 'application/pdf') throw new Error(F.badCert); if (file.size > CERT_MAX) throw new Error(F.bigPdf); return { blob: file, mime: 'application/pdf' }; });
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type || '') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '')) return Promise.reject(new Error(F.badCert));
    return compress(file, 1600, 0.7).then(function (blob) {
      if (!blob) throw new Error(F.readCert);
      return realType(blob).then(function (t) { if (!t || t === 'application/pdf' || blob.size > CERT_MAX) throw new Error(F.readCert); return { blob: blob, mime: t }; });
    });
  }
  var rupees = function (n) { return '₹' + Number(n || 0).toLocaleString('en-IN'); };

  var api = function (body) {
    return fetch('/api/public/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ h: H, k: K }, body)) })
      .then(function (r) {
        return r.text().then(function (txt) {
          var d = null; try { d = JSON.parse(txt); } catch (e) { /* not our endpoint */ }
          if (!r.ok) {
            // our own refusals always arrive as JSON; anything else means the endpoint is not there
            var e2 = new Error(d && d.error ? d.error : (d ? T.fail : T.noServer));
            e2.status = r.status; e2.noServer = !d;
            throw e2;
          }
          return d || {};
        });
      });
  };
  var shell = function (inner) {
    box.innerHTML = '<img class="logo" src="icons/icon.svg" alt="RahoMate" width="96" height="96"><div class="unit">A Unit of Sarvlekh</div><h1>' + esc(NAME || T.title) + '</h1><p class="sub">' + esc(T.sub) + '</p>' + inner;
  };
  var fail = function (msg) { shell('<div class="card"><div class="empty">' + esc(msg) + '</div></div>'); };
  var val = function (id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; };

  // Same budget as an upload from the app (compressImage in core.js, which this page does not
  // load): 1200 px reads an Aadhaar number, 400 px is plenty for a face. WebP where the phone
  // can write it, JPEG where it cannot (Safari hands back a PNG instead). Photos only.
  var DOC_MAX = 1.5 * 1024 * 1024;
  function compress(file, max, q) {
    q = q || 0.68;
    return new Promise(function (res) {
      if (!file) return res(null);
      if (!/^image\//.test(file.type)) return res(null);
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        c.toBlob(function (b) {
          if (b && b.type === 'image/webp') return res(b);
          c.toBlob(function (j) { res(j && j.size <= DOC_MAX ? j : null); }, 'image/jpeg', q);
        }, 'image/webp', q);
      };
      im.onerror = function () { res(null); };
      im.src = url;
    });
  }
  // One id per filled-in form, chosen here so the papers and the form end up in one folder.
  var APP = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(10)), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');

  function sec(label) { return '<div class="full group-t" style="padding:10px 2px 0">' + esc(label) + '</div>'; }
  function fld(id, label, attrs, hint) {
    return '<div class="full"><label class="f" for="' + id + '">' + esc(label) + '</label><input id="' + id + '" ' + (attrs || '') +
      ' autocomplete="one-off" data-form-type="other" data-lpignore="true">' + (hint ? '<div class="hint" style="margin-top:4px">' + esc(hint) + '</div>' : '') + '</div>';
  }

  function form(info) {
    var docList = info.upload ? (info.docs || []) : [];
    var docRows = docList.map(function (d, i) {
      return '<div class="full"><label class="f" for="j_doc' + i + '">' + esc(d) + ' *</label>' +
        '<input id="j_doc' + i + '" type="file" accept="image/jpeg,image/png,image/webp" data-label="' + esc(d) + '"><div class="hint" id="j_docv' + i + '" style="margin-top:4px"></div></div>';
    }).join('');
    var portal = PORTALS[PV.state] || NATIONAL;

    shell('<form id="jf" class="card" novalidate autocomplete="off"><div class="fgrid">' +
      sec(T.you) +
      fld('j_name', T.name + ' *', 'type="text" maxlength="80" required') +
      fld('j_phone', T.phone + ' *', 'type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit mobile" pattern="[0-9]{10}" required') +
      fld('j_email', T.email + ' *', 'type="email" maxlength="120" required') +
      fld('j_college', T.college + ' *', 'type="text" maxlength="120" required') +
      fld('j_idno', T.idNo + ' *', 'type="text" inputmode="numeric" maxlength="12" placeholder="12-digit Aadhaar" pattern="[0-9]{12}" required') +
      fld('j_address', T.address + ' *', 'type="text" maxlength="240" required') +
      sec(T.guardianSec) +
      selHtml('j_grel', G.rel, RELS, true).replace('<option value="father">', '<option value="father" selected>') +
      fld('j_guardian', T.guardian + ' *', 'type="text" maxlength="80" required') +
      fld('j_gphone', T.guardianPhone + ' *', 'type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit mobile" pattern="[0-9]{10}" required') +
      ((info.docs || []).length
        ? sec(T.docsSec) + (info.upload
          ? '<div class="full"><div class="hint">' + esc(T.docsHint) + '</div></div>' + docRows
          : '<div class="full"><div class="hint">' + esc(T.docsLater) + '</div><ul class="doclist">' +
            (info.docs || []).map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') + '</ul></div>')
        : '') +
      (PV.on ? sec(T.pvSec) +
        '<div class="full"><div class="hint">' + esc(T.pvHint) + '</div>' +
        '<div class="row wrap" style="gap:8px;margin-top:10px">' +
        '<a class="btn sm primary" href="' + esc(portal) + '" target="_blank" rel="noopener noreferrer">' + esc(T.pvOpen) + '</a>' +
        '<button class="btn sm" type="button" id="j_pvcopy">' + esc(T.pvCopy) + '</button>' +
        '<span class="hint" id="j_pvmsg"></span></div>' +
        '<label class="row nw" style="gap:10px;font-weight:600;font-size:15px;min-height:44px;margin-top:8px">' +
        '<input type="checkbox" id="j_pvdone"> <span>' + esc(T.pvDone) + '</span></label>' +
        '<div id="j_pvref" hidden style="margin-top:6px"><label class="f" for="j_pvrefno">' + esc(T.pvRef) + '</label>' +
        '<input id="j_pvrefno" type="text" maxlength="60" autocomplete="one-off"></div></div>' : '') +
      (ONB.on && ONB.pv ? sec(F.priorQ) +
        '<div class="full"><input type="hidden" id="j_prior" value="no"><div class="row nw" style="gap:10px">' +
        '<button type="button" class="btn primary" data-prior="no" aria-pressed="true" style="flex:1;min-height:48px">' + esc(F.no) + '</button>' +
        '<button type="button" class="btn" data-prior="yes" aria-pressed="false" style="flex:1;min-height:48px">' + esc(F.yes) + '</button></div></div>' +
        '<div class="full" id="j_priorbox" hidden><div class="fgrid">' + fld('j_priorref', F.priorRef + ' *', 'type="text" maxlength="40"') +
        '<div class="full"><label class="f" for="j_priorcert">' + esc(F.priorCert) + ' *</label><input id="j_priorcert" type="file" accept="image/*,application/pdf,.pdf">' +
        '<div id="j_certv" class="hint" style="margin-top:6px"></div><div class="hint" style="margin-top:4px">' + esc(F.priorHint) + '</div></div>' +
        '<div class="full"><div class="note">' + esc(F.priorNoFee) + '</div></div></div></div>' : '') +
      // the detailed form is only for a verification HostelOS does; "already done" sends the certificate instead
      (ONB.on && ONB.pv ? '<div class="full" id="j_pvformbox"><div class="fgrid">' + sec(F.sec) + '<div class="full"><div class="hint">' + esc(F.hint) + '</div></div>' +
        '<div class="full" id="j_fatherw" hidden>' + fld('j_father', F.father + ' *', 'type="text" maxlength="80"') + '</div>' +
        selHtml('j_gender', G.gender, [['male', G.male], ['female', G.female], ['other', G.other]], true) +
        fld('j_dob', F.dob + ' *', 'type="date" required') +
        fld('j_ps', G.ps + ' *', 'type="text" maxlength="80" required') +
        fld('j_district', G.district + ' *', 'type="text" maxlength="60" required') +
        selHtml('j_state', G.state, STATES.map(function (x) { return [x, x]; }), true) + '</div></div>' : '') +
      sec('') + fld('j_note', T.note, 'type="text" maxlength="240"') +
      (ONB.on && ONB.fee ? '<div class="note" id="j_feenote" style="margin-top:12px">' + esc(F.fee.replace('{a}', rupees(ONB.amount))) + '</div>' : '') +
      '</div><div class="note" style="margin-top:12px">' + esc(T.noRoom) + '</div>' +
      '<div class="ferr" id="j_err" role="alert"></div>' +
      '<button class="btn primary block" type="submit" id="j_go" style="margin-top:14px">' + esc(T.submit) + '</button></form>');

    var jf = document.getElementById('jf');
    var sanitizeJoin = function (el) {
      if (!el) return;
      if (el.id === 'j_phone' || el.id === 'j_gphone') {
        var v = el.value.replace(/\D/g, '');
        if (v.length > 10 && v.startsWith('91')) v = v.slice(2);
        else if (v.length > 10 && v.startsWith('0')) v = v.slice(1);
        el.value = v.slice(0, 10);
      } else if (el.id === 'j_idno') {
        el.value = el.value.replace(/\D/g, '').slice(0, 12);
      } else if (el.id === 'j_name' || el.id === 'j_guardian') {
        try { el.value = el.value.replace(/[^\p{L}\p{M}\s.\-']/gu, '').replace(/\s{2,}/g, ' ').slice(0, 80); }
        catch (_) { el.value = el.value.replace(/[^a-zA-Z\s.\-']/g, '').slice(0, 80); }
      }
    };
    // the picked file opens in a panel on this page (no new browser tab, nothing typed is lost)
    function joinDocView(url, name, mime) {
      // Android's browser cannot show a PDF inside the page: open it in its own tab there
      if (!/^image\//.test(mime) && /Android/i.test(navigator.userAgent)) { window.open(url, '_blank', 'noopener'); return; }
      var root = document.createElement('div'); root.className = 'dv';
      root.innerHTML = '<div class="dv-bg"></div><div class="dv-c"><header><b></b><button type="button" class="dv-b dv-x" aria-label="' + (hi ? 'बंद करें' : 'Close') + '"><svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="dv-v"></div></div>';
      root.querySelector('b').textContent = name;
      var v = root.querySelector('.dv-v'), el = document.createElement(/^image\//.test(mime) ? 'img' : 'iframe'); el.src = url; v.appendChild(el);
      var close = function () { root.remove(); };
      root.querySelector('.dv-bg').onclick = close; root.querySelector('.dv-x').onclick = close;
      document.body.appendChild(root);
    }
    // let the applicant look at what they picked before it is sent (cross-check the Aadhaar / photo)
    // the police verification certificate gets the same card (photo or PDF)
    [].forEach.call(jf.querySelectorAll('input[type=file]'), function (inp) {
      var note = document.getElementById(inp.id === 'j_priorcert' ? 'j_certv' : inp.id.replace('j_doc', 'j_docv')), last = null;
      if (!note) return;
      inp.addEventListener('change', function () {
        if (last) { URL.revokeObjectURL(last); last = null; }
        var f = inp.files && inp.files[0];
        if (!f) { note.textContent = ''; return; }
        if (f.size > 15 * 1024 * 1024) { note.textContent = hi ? 'फ़ाइल बहुत बड़ी है (15 MB तक)।' : 'File is too large (max 15 MB).'; inp.value = ''; return; }
        last = URL.createObjectURL(f);
        note.innerHTML = '';
        var kb = f.size < 1048576 ? Math.max(1, Math.round(f.size / 1024)) + ' KB' : (f.size / 1048576).toFixed(1) + ' MB';
        var svg = function (d) { return '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>'; };
        var row = document.createElement('div'); row.className = 'fchip';
        row.innerHTML = (/^image\//.test(f.type) ? '<img alt="" src="' + last + '">' : '<span class="fchip-i">' + svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>') + '</span>')
          + '<span class="fchip-n"><b></b><small>' + kb + '</small></span>'
          + '<a class="fchip-b" data-docview target="_blank" rel="noopener" href="' + last + '" aria-label="' + (hi ? 'देखें' : 'View') + '">' + svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>') + '</a>'
          + '<button type="button" class="fchip-b" aria-label="' + (hi ? 'हटाएँ' : 'Remove') + '">' + svg('<path d="M6 6l12 12M18 6L6 18"/>') + '</button>';
        row.querySelector('b').textContent = f.name;
        row.querySelector('a').onclick = function (e) { e.preventDefault(); joinDocView(last, f.name, f.type); };
        row.querySelector('button').onclick = function () { inp.value = ''; inp.dispatchEvent(new Event('change')); };
        note.appendChild(row);
      });
    });
    jf.addEventListener('input', function (e) { sanitizeJoin(e.target); });
    jf.addEventListener('paste', function (e) { setTimeout(function () { sanitizeJoin(e.target); }, 0); });

    var grel = document.getElementById('j_grel'), fw = document.getElementById('j_fatherw');
    if (grel && fw) grel.addEventListener('change', function () { fw.hidden = grel.value === 'father'; });
    [].forEach.call(jf.querySelectorAll('button[data-prior]'), function (bt) {
      bt.addEventListener('click', function () {
        var yes = bt.dataset.prior === 'yes';
        document.getElementById('j_prior').value = yes ? 'yes' : 'no';
        [].forEach.call(jf.querySelectorAll('button[data-prior]'), function (o) { var on = o === bt; o.classList.toggle('primary', on); o.setAttribute('aria-pressed', on ? 'true' : 'false'); });
        document.getElementById('j_priorbox').hidden = !yes;
        var fn = document.getElementById('j_feenote'); if (fn) fn.hidden = yes;
        var pf = document.getElementById('j_pvformbox'); if (pf) pf.hidden = yes;
      });
    });
    var done = document.getElementById('j_pvdone');
    if (done) done.onchange = function () { document.getElementById('j_pvref').hidden = !done.checked; };
    var copy = document.getElementById('j_pvcopy');
    if (copy) copy.onclick = function () {
      var lines = [T.name + ': ' + val('j_name'), T.phone + ': ' + val('j_phone'), T.idNo + ': ' + val('j_idno'),
        T.address + ': ' + val('j_address'), T.guardian + ': ' + val('j_guardian'), T.guardianPhone + ': ' + val('j_gphone'),
        (NAME ? 'Hostel / PG: ' + NAME : '')].filter(function (x) { return x.slice(-2) !== ': '; }).join('\n');
      var msg = document.getElementById('j_pvmsg');
      if (navigator.clipboard) navigator.clipboard.writeText(lines).then(function () { msg.textContent = T.pvCopied; }).catch(function () { msg.textContent = lines; });
      else msg.textContent = lines;
    };

    document.getElementById('jf').onsubmit = function (ev) {
      ev.preventDefault();
      var err = document.getElementById('j_err'), go = document.getElementById('j_go');
      var name = val('j_name');
      var phone = cleanPhone(val('j_phone'));
      if (!name || !phone) { err.textContent = T.need; return; }
      var validName = false;
      try { validName = /^[\p{L}\p{M}\s.\-']{2,80}$/u.test(name); } catch (_) { validName = /^[a-zA-Z\s.\-']{2,80}$/.test(name); }
      if (!validName) {
        err.textContent = hi ? 'कृपया नाम में केवल अक्षर लिखें।' : 'Please enter a valid name (letters and spaces only).';
        return;
      }
      var gphone = val('j_gphone') ? cleanPhone(val('j_gphone')) : '';
      if (!val('j_email') || !val('j_college') || !val('j_idno') || !val('j_address') || !val('j_guardian') || !val('j_gphone')) {
        err.textContent = hi ? 'सभी जानकारी भरना ज़रूरी है (ईमेल, कॉलेज/ऑफिस, आधार, पता, अभिभावक का नाम और मोबाइल)।' : 'Every field is compulsory: email, college / office, Aadhaar, address, guardian name and mobile.';
        return;
      }
      if (val('j_gphone') && !gphone) { err.textContent = T.needG; return; }
      var missingDocs = [].filter.call(document.querySelectorAll('#jf input[type=file]:not(#j_priorcert)'), function (el) { return !(el.files && el.files[0]); }).map(function (el) { return el.dataset.label || 'Document'; });
      if (missingDocs.length) {
        err.textContent = (hi ? 'ये दस्तावेज़ अपलोड करना ज़रूरी है: ' : 'Please upload every document: ') + missingDocs.join(', ');
        return;
      }
      var rawId = val('j_idno');
      if (rawId && rawId.replace(/\D/g, '').length !== 12) {
        err.textContent = hi ? 'आधार नंबर ठीक 12 अंकों का होना चाहिए।' : 'Aadhaar number must be exactly 12 numeric digits.';
        return;
      }
      var email = val('j_email');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        err.textContent = hi ? 'कृपया सही ईमेल पता भरें।' : 'Please enter a valid email address.';
        return;
      }
      var pvForm = null, priorYes = !!(ONB.on && ONB.pv && val('j_prior') === 'yes');
      if (ONB.on && ONB.pv && priorYes) {
        // already verified: only what the registration already has (the team checks the certificate)
        pvForm = { id_type: 'aadhaar', id_ref: val('j_idno').replace(/\D/g, ''), guardian_name: val('j_guardian'), guardian_relation: val('j_grel') || 'father', emergency_name: val('j_guardian'), emergency_phone: gphone || '' };
      } else if (ONB.on && ONB.pv) {
        var rel = val('j_grel') || 'father';
        pvForm = { father_name: rel === 'father' ? val('j_guardian') : val('j_father'), gender: val('j_gender'), dob: val('j_dob'), police_station: val('j_ps'), district: val('j_district'), state: val('j_state'),
          id_type: 'aadhaar', id_ref: val('j_idno').replace(/\D/g, ''), guardian_name: val('j_guardian'), guardian_relation: rel, emergency_name: val('j_guardian'), emergency_relation: rel, emergency_phone: gphone || '' };
        if (!pvForm.father_name || !pvForm.gender || !pvForm.dob || !pvForm.police_station || !pvForm.district || !pvForm.state) { err.textContent = F.need; return; }
      }
      PRIOR = null;
      if (priorYes) {
        var ref = refOk(val('j_priorref'));
        if (!ref) { err.textContent = F.needRef; return; }
        var cf = document.getElementById('j_priorcert');
        if (!(cf.files && cf.files[0])) { err.textContent = F.needCert; return; }
        PRIOR = { ref: ref, file: cf.files[0] };
      }
      var entry = {
        pvForm: pvForm,
        name: name, phone: phone,
        email: email, college: val('j_college'), idNo: val('j_idno'), address: val('j_address'),
        lang: hi ? 'hi' : 'en', guardian: val('j_guardian'), guardianRelation: val('j_grel') || '',
        guardianPhone: gphone,
        note: val('j_note'),
        pvDone: !!(done && done.checked), pvRefNo: val('j_pvrefno'), pvState: PV.state,
      };
      err.textContent = ''; lockForm(true); PROG.start(go);
      var send = CLOUD ? cloudSend(entry, go) : demoSend(entry);
      send.then(function (out) { PROG.done(); setTimeout(function () { finish(entry, out); }, 250); })
        .catch(function (e) { PROG.stop(); lockForm(false); err.textContent = e.message || T.fail; });
    };
  }

  // Sending: the whole form is locked (nothing can be changed half-way) and the button fills as the bytes go up.
  function lockForm(on) {
    var jf = document.getElementById('jf'); if (!jf) return;
    [].forEach.call(jf.querySelectorAll('input, select, textarea, button'), function (el) {
      if (on) { if (!el.disabled) { el.disabled = true; el.setAttribute('data-locked', '1'); } }
      else if (el.getAttribute('data-locked')) { el.disabled = false; el.removeAttribute('data-locked'); }
    });
    jf.style.opacity = on ? '.92' : '';
    jf.setAttribute('aria-busy', on ? 'true' : 'false');
  }
  // The send button as a progress bar: 0-90 % follows the real upload, the last 10 % is the server saving it.
  var PROG = (function () {
    var btn = null, fill = null, label = null, pct = 0, timer = null, labelText = '';
    function paint() { if (fill) fill.style.width = pct.toFixed(1) + '%'; if (label) label.textContent = labelText + ' ' + Math.round(pct) + '%'; }
    return {
      start: function (b) {
        btn = b; pct = 0; labelText = T.sending;
        btn.disabled = true; btn.style.position = 'relative'; btn.style.overflow = 'hidden';
        btn.innerHTML = '<span aria-hidden="true" style="position:absolute;left:0;top:0;bottom:0;width:0;background:rgba(255,255,255,.28);transition:width .35s ease"></span><span style="position:relative"></span>';
        fill = btn.firstChild; label = btn.lastChild; paint();
      },
      set: function (p, text) { if (text) labelText = text; pct = Math.max(pct, Math.min(100, p)); paint(); },
      // waiting for the server: creep towards 98 % so it never looks stuck
      wait: function (text) { if (text) labelText = text; clearInterval(timer); timer = setInterval(function () { if (pct < 98) { pct += (98 - pct) * 0.08; paint(); } }, 200); },
      done: function () { clearInterval(timer); labelText = T.sending; pct = 100; paint(); },
      stop: function () { clearInterval(timer); if (btn) { btn.disabled = false; btn.textContent = T.submit; } btn = fill = label = null; },
    };
  })();
  // PUT with upload progress (fetch cannot report it): resolves true when stored
  function putFile(url, blob, mime, onBytes) {
    return new Promise(function (res) {
      try {
        var x = new XMLHttpRequest();
        x.open('PUT', url, true);
        x.setRequestHeader('Content-Type', mime); x.setRequestHeader('x-upsert', 'false'); x.setRequestHeader('apikey', CFG.SUPABASE_ANON_KEY);
        if (x.upload) x.upload.onprogress = function (e) { if (e.lengthComputable) onBytes(e.loaded); };
        x.onload = function () { onBytes(blob.size); res(x.status >= 200 && x.status < 300); };
        x.onerror = x.ontimeout = function () { res(false); };
        x.timeout = 60000;
        x.send(blob);
      } catch (e) { res(false); }
    });
  }
  // Documents go up first so the application can point at them - all at once (3 at a time), not one after another.
  function cloudSend(entry) {
    var picks = [];
    [].forEach.call(document.querySelectorAll('#jf input[type=file]:not(#j_priorcert)'), function (el) {
      if (el.files && el.files[0]) picks.push({ label: el.dataset.label || 'Document', file: el.files[0] });
    });
    FAILED = [];
    PROG.set(2, picks.length ? T.uploading : T.sending);
    // 1) shrink every photo at the same time (and the certificate)
    var jobs = picks.map(function (p) {
      var sig = p.file.name + '|' + p.file.size + '|' + p.file.lastModified, done = UPLOADED[p.label];
      if (done && done.sig === sig) return Promise.resolve({ p: p, path: done.path });   // same photo, already uploaded
      var isPhoto = /photo|avatar|face/i.test(p.label);
      return compress(p.file, isPhoto ? 360 : 1100, 0.62).then(function (blob) { return { p: p, sig: sig, blob: blob }; }, function () { return { p: p, sig: sig, blob: null }; });
    });
    var certJob = PRIOR ? prepCert(PRIOR.file) : Promise.resolve(null);
    return Promise.all([Promise.all(jobs), certJob]).then(function (ready) {
      var items = ready[0], cert = ready[1];
      var total = 0, sent = {};
      items.forEach(function (it) { if (it.blob) total += it.blob.size; });
      if (cert) total += cert.blob.size;
      var tick = function (key, bytes) { sent[key] = bytes; var n = 0; for (var k in sent) n += sent[k]; PROG.set(total ? 5 + 85 * n / total : 90); };
      PROG.set(5);
      var docs = [], queue = items.slice(), running = 0;
      // 2) upload, 3 at a time
      var uploadOne = function (it, i) {
        if (it.path) { docs.push({ type: it.p.label, path: it.path }); return Promise.resolve(); }
        if (!it.blob) { FAILED.push(it.p.label); return Promise.resolve(); }
        var mime = it.blob.type || 'image/jpeg';
        return api({ action: 'doc', app: APP, label: it.p.label, mime: mime, size: it.blob.size })
          .then(function (s) {
            return putFile(s.url, it.blob, mime, function (b) { tick('d' + i, b); }).then(function (ok) {
              if (ok) { docs.push({ type: it.p.label, path: s.path }); UPLOADED[it.p.label] = { sig: it.sig, path: s.path }; } else FAILED.push(it.p.label);
            });
          })
          .catch(function () { FAILED.push(it.p.label); });
      };
      var pool = new Promise(function (resolve) {
        var idx = 0;
        var next = function () {
          if (idx >= items.length && running === 0) return resolve();
          while (running < 3 && idx < items.length) {
            var i = idx++; running++;
            uploadOne(items[i], i).then(function () { running--; next(); });
          }
        };
        next();
      });
      var certUp = cert ? api({ action: 'doc', kind: 'prior_certificate', app: APP, mime: cert.mime, size: cert.blob.size }).then(function (s) {
        return putFile(s.url, cert.blob, cert.mime, function (b) { tick('cert', b); }).then(function (ok) { if (!ok) throw new Error(F.needCert); return s.path; });
      }) : Promise.resolve(null);
      return Promise.all([pool, certUp]).then(function (r) {
        // documents are compulsory, so one that did not upload stops the submission (no half-registered applicant)
        if (FAILED.length) throw new Error((hi ? 'ये दस्तावेज़ अपलोड नहीं हो सके, दोबारा कोशिश करें: ' : 'These documents could not be uploaded - please try again: ') + FAILED.join(', '));
        // keep the documents in the order of the form
        var order = picks.map(function (p) { return p.label; });
        entry.docs = docs.sort(function (a, b) { return order.indexOf(a.type) - order.indexOf(b.type); });
        if (cert && r[1]) entry.priorPv = { yes: true, refNo: PRIOR.ref, path: r[1], mime: cert.mime };
        PROG.set(90); PROG.wait(T.sending);
        return api({ action: 'submit', app: APP, entry: entry });
      });
    });
  }
  function demoSend(entry) {
    // demo: no server, but the certificate rules are the same (type, real bytes, size)
    if (PRIOR) return prepCert(PRIOR.file).then(function () { entry.pvRefNo = PRIOR.ref; entry.pvDone = true; PRIOR = null; return demoSend(entry); });
    PROG.set(40, T.uploading);
    return new Promise(function (r) { setTimeout(r, 500); }).then(function () { PROG.set(90); return demoSave(entry); });
  }
  function demoSave(entry) {
    try {
      var k = 'hostelos.demo.signups', list = JSON.parse(localStorage.getItem(k) || '[]');
      list.push(Object.assign({ h: H, at: new Date().toISOString() }, entry));
      localStorage.setItem(k, JSON.stringify(list.slice(-50)));
      return Promise.resolve();
    } catch (e) { return Promise.reject(e); }
  }
  var FAILED = [], UPLOADED = {};
  function installCard() { var go = function () { if (window.RmInstall) window.RmInstall.mount(document.querySelector('#box .card')); }; if (window.RmInstall) go(); else setTimeout(go, 1200); }
  function finish(entry, out) {
    var o = out && out.onboarding;
    // already verified: no payment; the application waits for the verification team's approval
    if (o && o.prior) {
      shell('<div class="card" style="text-align:center"><svg viewBox="0 0 24 24" style="width:56px;height:56px;color:#1a8f3c;display:block;margin:0 auto" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '<h3 style="line-height:1.4">' + esc(hi ? 'आपका आवेदन मंज़ूरी के लिए भेज दिया गया है। वेरिफिकेशन टीम आपका सर्टिफिकेट जाँचेगी; मंज़ूरी के बाद हॉस्टल आपका कमरा तय करेगा।' : 'Your application has been sent for approval. The verification team will check your certificate; after approval the hostel will allocate your room.') + '</h3></div>');
      installCard();
      return;
    }
    // Registration form -> payment gateway -> one confirmation after the payment. Nothing in between.
    if (o && o.fee && o.payment_status !== 'paid' && o.id && o.token) {
      location.assign('/pay.html?onb=' + encodeURIComponent(o.id) + '&t=' + encodeURIComponent(o.token) + '&go=1');
      return;
    }
    var warn = FAILED.length ? '<p class="hint" style="color:#b45309;margin-top:8px">' + esc((hi ? 'ये दस्तावेज़ अपलोड नहीं हो सके, कृपया हॉस्टल को दोबारा दें: ' : 'These documents could not be uploaded - please give them to the hostel again: ') + FAILED.join(', ')) + '</p>' : '';
    shell('<div class="card" style="text-align:center"><svg viewBox="0 0 24 24" style="width:56px;height:56px;color:#1a8f3c;display:block;margin:0 auto" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      '<h2 style="margin:6px 0">' + esc(T.done) + '</h2>' + warn +
      '<p><b style="font-size:20px">' + esc(entry.name) + '</b><br><span class="muted">' + esc(entry.phone) + '</span></p>' +
      '<p class="hint" style="margin-top:10px">' + esc(T.doneSub) + '</p>' +
      (o && o.prior ? '<div class="note" style="margin-top:16px">' + esc(F.priorNoFee) + '</div>' : '') +
      (o && o.fee && o.payment_status !== 'paid' ? '<a class="btn primary block" style="margin-top:16px" href="/pay.html?onb=' + encodeURIComponent(o.id) + '&t=' + encodeURIComponent(o.token) + '">' + esc(F.pay.replace('{a}', rupees(o.amount))) + '</a><p class="hint" style="margin-top:8px">' + esc(F.payHint) + '</p>' : '') +
      '</div>');
    installCard();
  }

  if (!/^[0-9a-f-]{36}$/i.test(H) && !/^[\w-]{2,40}$/.test(H)) return fail(T.bad);
  if (!/^[\w-]{12,64}$/.test(K)) return fail(T.bad);
  if (!CLOUD) {
    // No server here, so nothing can be uploaded — but the hostel's own list of required
    // papers is in the demo database, and knowing what to bring is most of the value.
    var demo = null;
    try { demo = JSON.parse(localStorage.getItem('hostelos.demo.v2') || 'null'); } catch (e) { /* ignore */ }
    var dh = demo && (demo.hostels || []).filter(function (x) { return x.id === H; })[0];
    var dset = (dh && dh.settings) || {};
    if (dh) NAME = dh.name;
    PV = { on: false, state: '' };
    try { var dwf = JSON.parse(localStorage.getItem('hostelos.demo.wf.v3') || 'null'), ds = dwf && (dwf.settings || []).filter(function (x) { return !x.hostel_id; })[0]; if (ds && ds.enabled) ONB = { on: true, fee: !!ds.fee_enabled, amount: ds.amount, pv: ds.pv_required !== false }; } catch (e) { /* demo only */ }
    var dreq = (dset.docs || {}).required || ['Aadhaar card', 'Passport photo'], dph = (dset.docs || {}).photos || {}, dl = [];
    dreq.forEach(function (d) { var c = dph[d] || {}, aad = /aadhaar|aadhar/i.test(d), n = +c.count || (aad ? 2 : 1); if (n < 2) { dl.push(d); return; } for (var i = 0; i < Math.min(n, 4); i++) dl.push(d + ' (' + ((c.names || [])[i] || (aad ? ['Front', 'Back'][i] : '') || 'Photo ' + (i + 1)) + ')'); });
    return form({ docs: dl, upload: false });
  }
  api({ action: 'info' }).then(function (d) {
    if (d.name) NAME = d.name;
    PV = { on: false, state: '' };
    ONB = d.onboarding || { on: false };
    form(d);
  }).catch(function (e) { fail(e.noServer ? T.noServer : (e.status === 403 ? T.bad : (e.message || T.fail))); });
})();
