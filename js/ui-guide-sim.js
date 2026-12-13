'use strict';
/* The moving picture of the Setup guide. The little phone runs a PRACTICE COPY of the whole app (sim.html,
 * js/sim-boot.js): the owner's own panel, cut off from their data. A finger works it for real - it opens the
 * menu, fills every box of the real forms, presses the real buttons and follows what happens next. Nothing
 * from the phone is ever saved or sent. */

/* moves:  ['go', page, caption]     bottom bar or menu -> screen      ['set', key, caption]   Settings -> that screen
 *         ['say', caption]          ['tap', selector, caption]        ['maybe', selector, caption]  only if it is there
 *         ['fill', values, caption] every box of the open form, in order (values by field name; others are shown,
 *                                   and a required one that is empty gets an example)
 *         ['type', selector, text, caption]   ['pick', selector, caption]   ['submit', caption]     ['close']
 *         ['show', selector, caption]  point without pressing      ['switches', [[off en, off hi, on en, on hi]]]
 *         ['tabs', selector, captions]  every tab in turn          ['look', caption]  scroll through
 * A caption is a phrase of the app's dictionary, or [English, Hindi]. The words under each box are in ui-guide-notes.js. */
const SAVE = '#page [data-act="savesettings"]', M = a => `#modalRoot [data-act="${a}"]`, PG = a => `#page [data-act="${a}"]`;

const GUIDE_SCENES = {
  rooms: [
    ['go', 'rooms', 'First your rooms. Open Rooms & Beds'], ['tap', PG('bulkrooms'), 'Bulk setup makes all rooms in one go'],
    ['fill', { floors: 'G, 1', startNo: '101', endNo: '106', beds: '3', rent: '6000' }], ['submit', ['Next: see the list before anything is made', 'अगला: बनने से पहले पूरी list देखें']],
    ['look', ['Every room is listed. Anything can still be changed here', 'हर कमरा यहाँ है। कुछ भी अभी बदल सकते हैं']],
    ['fill', { 'bulk-inp-rent': '6500' }], ['submit', ['Confirm: all rooms are created', 'Confirm करें: सारे कमरे बन जाएँगे']],
    ['look', ['Your rooms and beds, floor by floor', 'आपके कमरे और बेड, floor के हिसाब से']],
    ['tap', PG('bed'), ['Tap an empty bed', 'किसी खाली बेड पर tap करें']], ['say', ['From here you can check someone in, or block the bed for repair', 'यहीं से check-in करें, या मरम्मत के लिए बेड रोक दें']], ['close'],
    ['tap', PG('addroom'), ['Or add one room at a time', 'या एक-एक कमरा जोड़ें']], ['fill', { no: '201', floor: '2', beds: '2', rent: '7000' }], ['submit', ['Save the room', 'कमरा सेव करें']], ['look'],
  ],
  upi: [
    ['set', 'property', 'Open Hostel details & UPI'], ['fill', {}], ['submit', ['Save the details', 'जानकारी सेव करें']],
    ['tap', '#page [data-act="upimode"][data-m="same"]', ['Rent and electricity into one account? Choose “Same UPI ID”', 'किराया और बिजली एक ही खाते में? “Same UPI ID” चुनें']],
    ['type', '#upiIds input[data-upi="one"]', 'sunrisepg@okaxis', ['Now type your UPI ID: rent and bills are paid into it', 'अब अपना UPI ID लिखें: किराया और bill का पैसा इसी में आएगा']],
    ['show', PG('upitest'), ['The QR button shows its QR: scan it once to check the ID is right', 'QR button से इसका QR दिखता है: एक बार scan करके ID जाँच लें']],
    ['tap', PG('upisave'), ['Save the UPI ID', 'UPI ID सेव करें']], ['maybe', M('msubmit'), ['Confirm', 'Confirm करें']], ['look', ['Every bill now carries this QR and pay link', 'अब हर bill पर यही QR और pay link जाएगा']],
  ],
  rent: [['set', 'rent', 'Open Rent & billing'], ['fill', { day: '1', dueDays: '5' }], ['submit', ['Save: bills now follow these rules', 'सेव करें: अब bill इन्हीं नियमों से बनेंगे']], ['look']],
  deposit: [['set', 'deposits_late', 'Open Deposit & late fee'], ['fill', { dep_on: true, late_on: true, late_amount: '50' }], ['submit', ['Save', 'सेव करें']], ['look']],
  elec: [
    ['set', 'elec_utils', 'Open Electricity'], ['fill', { rate: '9' }], ['submit', ['Save', 'सेव करें']],
    ['go', 'electricity', 'Every month you enter the meter readings here'], ['tap', PG('readings'), ['Enter readings', 'Reading डालें']],
    ['fill', { 'm_*': '46' }], ['submit', ['Bills are made for everyone in the room', 'कमरे के सब लोगों का bill बन जाता है']], ['look', ['Units, rate and share, room by room', 'कमरे के हिसाब से unit, rate और हिस्सा']],
  ],
  resident: [
    ['go', 'residents', 'Open Residents'], ['tap', PG('checkin'), 'A new person has arrived: press Check-in'],
    ['fill', { name: 'Rahul Sharma', phone: '9876543210', email: 'rahul@example.com', guardian: 'Suresh Sharma', guardianPhone: '9812345678' }],
    ['submit', ['Check in', 'Check-in करें']], ['say', ['With a police verification fee its QR opens first, and the person is added only after paying. With no fee the bed is filled at once', 'पुलिस वेरिफिकेशन फ़ीस हो तो पहले QR खुलता है, और payment के बाद ही resident जुड़ता है। फ़ीस न हो तो बेड तुरंत भर जाता है']],
    ['maybe', M('onbdemopaid'), ['Practice only: press, as if the money arrived', 'सिर्फ़ practice: पैसा आ गया मानने के लिए दबाएँ']], ['look', ['Paid: the screen says thank you, the bed and first bill are made, the e-mail goes on its own', 'पैसा आया: धन्यवाद screen, बेड और पहला bill बन गया, e-mail खुद चला जाता है']], ['close'],
    ['go', 'residents', 'The new resident is in your list'], ['tap', '#page [data-to^="residents/"]', 'Open the person'], ['look', 'Everything about them is on one page'],
  ],
  qr: [
    ['set', 'qr', 'Open Self-registration'],
    ['switches', [['Off: nobody can send you a form', 'Off: कोई form नहीं भेज सकता', 'On: people fill their own details from the QR', 'On: लोग QR से अपनी जानकारी खुद भरते हैं'],
      ['Off: visitors cannot make their own entry', 'Off: मेहमान खुद entry नहीं कर सकते', 'On: visitors scan and make their own entry', 'On: मेहमान scan करके खुद entry करते हैं']]],
    ['tap', PG('joinqr'), 'Open your Registration QR'], ['say', 'Print this and keep it at the gate'], ['show', M('print'), ['Print it for the gate', 'gate के लिए print करें']],
    ['tap', M('joinqrshare'), 'Or share the link and pick whom to send it to'], ['look'], ['close'],
    ['go', 'inbox', 'Each filled form arrives in Approvals'], ['tap', '#page [data-act="claimview"], #page [data-act="signupview"], #page [data-act="admit"]', 'Open it and check the details'], ['look'],
    ['tap', M('signupok'), ['All correct: admit and give a bed', 'सब सही: admit करें और बेड दें']], ['fill', {}], ['submit', ['Admit', 'Admit करें']], ['look'],
  ],
  payment: [
    ['go', 'payments', 'Open Payments'], ['tap', PG('pay'), 'Money received? Record it'], ['fill', {}], ['submit', 'The receipt is made by itself'],
    ['say', 'Send the receipt from here'], ['close'], ['go', 'payments', 'The dues update by themselves'],
    ['tabs', '#page [data-act="tab"]', [['Dues: who still has to pay', 'बकाया: किसे अभी देना है'], ['UPI claims: “I have paid” from residents, you approve', 'UPI claims: रहने वालों का “मैंने दे दिया”, आप approve करें'], ['Match your bank statement with the claims', 'bank statement से मिलान करें'], ['Every payment ever received', 'अब तक मिली हर payment']]],
  ],
  mess: [
    ['go', 'mess-dishes', ['First your dishes', 'पहले अपनी डिश']], ['tap', PG('dishlib'), ['Pick from the ready library', 'तैयार library से चुनें']], ['tap', `${M('dlcat')}:nth-child(2)`, ['Choose a kind of food', 'खाने का प्रकार चुनें']],
    ['tap', M('dlpick'), ['Pick a dish: its ingredients come filled in', 'डिश चुनें: सामान अपने आप भरा आता है']], ['fill', {}], ['submit', ['Save the dish', 'डिश सेव करें']], ['close'],
    ['go', 'mess-menu', ['Now the week’s menu', 'अब हफ़्ते का menu']], ['tap', PG('menucell'), ['Tap a meal to fill it', 'किसी भी खाने पर tap करें']], ['tap', M('mdtoggle'), ['Pick the dishes', 'डिश चुनें']],
    ['tap', `${M('mdmeal')}:nth-child(2)`, ['Use the same dishes for lunch too', 'यही डिश lunch में भी']], ['tap', `${M('mdmeal')}:nth-child(2)`, ['Tap again to take it off', 'हटाने के लिए फिर tap करें']],
    ['tap', `${M('mdpreset')}[data-p="week"]`, ['Or put it on all weekdays at once', 'या एक साथ सारे weekdays पर']], ['tap', `${M('mdpreset')}[data-p="one"]`, ['Only this day', 'सिर्फ़ इस दिन']],
    ['tap', M('mdsave'), ['Save the menu', 'menu सेव करें']], ['look', 'Residents see it on their phone and can skip a meal'],
  ],
  hk: [
    ['go', 'housekeeping', ['Open Housekeeping', 'Housekeeping खोलें']], ['tap', '#page [data-act="tab"]:nth-child(3)', ['First add who cleans', 'पहले सफ़ाई करने वाले को जोड़ें']], ['tap', PG('addhk')],
    ['fill', { name: 'Sunita Devi', phone: '9812345670', salary: '9000' }], ['submit', ['Save', 'सेव करें']], ['say', ['Send them their login from here', 'यहीं से उनका login भेजें']], ['close'],
    ['go', 'housekeeping', ['Now say which rooms, on which days', 'अब बताएँ कौन से कमरे, किस दिन']], ['tap', '#page [data-act="tab"]:nth-child(2)'], ['tap', PG('hksched'), ['New schedule', 'नया schedule']],
    ['fill', {}], ['tap', '#modalRoot input[data-floor]', ['Tick a floor: all its rooms are picked', 'floor पर tick करें: सारे कमरे चुन जाते हैं']], ['pick', '#modalRoot .hkf-h select', ['Who cleans this floor', 'यह floor कौन साफ़ करेगा']],
    ['tap', '#modalRoot input[name="room"]', ['Untick a single room to leave it out', 'किसी एक कमरे को छोड़ना हो तो untick करें']], ['tap', '#modalRoot input[name="room"]', ['Tick it again', 'वापस tick करें']],
    ['pick', '#modalRoot select[name^="as_"]', ['One room can also have its own cleaner', 'किसी एक कमरे का अलग सफ़ाई वाला भी रख सकते हैं']],
    ['submit', ['Save the schedule', 'schedule सेव करें']], ['tap', '#page [data-act="tab"]:nth-child(1)', ['Today’s rooms appear by themselves', 'आज के कमरे अपने आप दिखते हैं']],
    ['maybe', PG('hkdone'), ['Tick a room when it is cleaned', 'कमरा साफ़ होने पर tick करें']], ['tap', '#page [data-act="tab"]:nth-child(4)', ['Residents say here if it was really cleaned', 'सच में साफ़ हुआ या नहीं, रहने वाले यहाँ बताते हैं']], ['look'],
  ],
  laundry: [['go', 'laundry', ['Open Laundry', 'Laundry खोलें']], ['look']],
  expense: [
    ['go', 'expenses', 'Open Expenses'], ['tap', PG('addexp'), ['Add what you spent', 'जो खर्च हुआ वह जोड़ें']], ['fill', { amount: '1800' }], ['submit', ['Save', 'सेव करें']], ['look', 'Month total and profit update by themselves'],
  ],
  staff: [
    ['go', 'staff', 'Open Staff & Salary'], ['tap', PG('addstaff'), ['Add a worker', 'कर्मचारी जोड़ें']], ['fill', { name: 'Sunita Devi', phone: '9812345670', salary: '9000' }],
    ['submit', ['Save', 'सेव करें']], ['say', 'Send them their login from here'], ['close'], ['maybe', '#page [data-to^="staff/"]', ['Open a worker: salary and advances are here', 'कर्मचारी खोलें: तनख्वाह और advance यहाँ']], ['look'],
  ],
  attend: [
    ['go', 'attendance', 'Open Attendance for the roll call'], ['tap', PG('rcallp'), ['Present: one tap', 'मौजूद: एक tap']], ['maybe', PG('rcallundo'), ['Pressed by mistake? Undo it', 'गलती से दब गया? वापस लें']],
    ['maybe', PG('rcalla'), ['Absent: the other button', 'गैरहाज़िर: दूसरा button']], ['maybe', PG('rcallundo'), ['Undo', 'वापस लें']], ['maybe', PG('rcallp'), ['Mark present', 'मौजूद लगाएँ']], ['look'],
  ],
  gate: [
    ['set', 'gate', 'Open Gate & visitors'],
    ['switches', [['Off: visitors cannot make their own entry', 'Off: मेहमान खुद entry नहीं कर सकते', 'On: visitors scan and make their own entry', 'On: मेहमान scan करके खुद entry करते हैं']]],
    ['tap', PG('gateqr'), 'Show the visitor QR'], ['say', 'Put this QR at the gate; visitors fill their own entry'], ['show', M('print'), ['Print it', 'Print करें']],
    ['close'], ['go', 'gate', 'Every entry is in your register'], ['look'],
  ],
  complaints: [
    ['go', 'complaints', 'What residents report arrives here'], ['tap', PG('addcmp'), ['You can also write one yourself', 'आप खुद भी दर्ज कर सकते हैं']], ['fill', { text: 'Tap is leaking' }], ['submit', ['Save', 'सेव करें']],
    ['tap', PG('cmpdone'), 'Close it when fixed'], ['tabs', '#page [data-act="tab"]', []],
  ],
  notices: [
    ['go', 'notices', 'Open Notices'], ['tap', PG('addnotice'), ['Write a new notice', 'नई सूचना लिखें']], ['fill', {}], ['submit', ['Send it', 'भेजें']], ['look', 'Every resident sees it'],
  ],
  site: [
    ['set', 'site', 'Open Public landing page'], ['say', ['This is your hostel’s own web page. Fill it part by part', 'यह आपके हॉस्टल का अपना web page है। एक-एक हिस्सा भरें']], ['fill', {}],
    ['submit', ['Save', 'सेव करें']],
    ['tap', PG('sitephoto') + '[data-k="hero"]', ['Now the photos. First the big one at the top', 'अब photos। पहले सबसे ऊपर वाली बड़ी photo']], ['fill', { url: () => location.origin + '/icons/icon-512.png' }], ['submit', ['Save the photo link', 'photo का link सेव करें']],
    ['tap', PG('siterte'), ['Add your room types with price', 'कमरों के प्रकार और दाम जोड़ें']], ['fill', { l: 'Double sharing, AC', price: '7000', note: '3 meals, Wi-Fi' }], ['submit', ['Save', 'सेव करें']],
    ['type', '#site_fac', 'Wi-Fi', ['Write a facility', 'कोई सुविधा लिखें']], ['tap', PG('sitefaca'), ['Add it', 'जोड़ें']], ['maybe', PG('sitefacq'), ['Or add a ready one with one tap', 'या तैयार सुविधा एक tap में जोड़ें']],
    ['tap', PG('sitestat'), ['Show a number that builds trust', 'भरोसा बढ़ाने वाला कोई नंबर दिखाएँ']], ['fill', { v: '330+', l: 'Happy residents' }], ['submit', ['Save', 'सेव करें']],
    ['tap', PG('sitefaqe'), ['Answer a question people often ask', 'अक्सर पूछा जाने वाला सवाल और जवाब']], ['fill', { q: 'Is food included?', a: 'Yes, breakfast, lunch and dinner' }], ['submit', ['Save', 'सेव करें']],
    ['maybe', PG('sitepreview'), ['See how visitors will see it', 'देखें आने वालों को कैसा दिखेगा']], ['look'], ['close'],
    ['switches', [['Off: the page stays private', 'Off: page किसी को नहीं दिखता', 'On: the page is live for everyone', 'On: page सबके लिए live']]],
  ],
  multiupi: [
    ['set', 'property', 'Open Hostel details & UPI'],
    ['tap', '#page [data-act="upimode"][data-m="diff"]', ['Rent and electricity into different accounts: choose “Different UPI IDs”', 'किराया और बिजली अलग खातों में: “Different UPI IDs” चुनें']],
    ['type', '#upiIds input[data-upi="rent"][data-i="0"]', 'sunriserent@okaxis', ['Type the UPI ID for rent', 'किराये का UPI ID लिखें']],
    ['type', '#upiIds input[data-upi="elec"][data-i="0"]', 'sunrisebijli@oksbi', ['Type the UPI ID for electricity', 'बिजली का UPI ID लिखें']],
    ['tap', '#page [data-act="upiadd"][data-k="rent"]', ['A second rent account? Press Add', 'किराये का दूसरा खाता? Add दबाएँ']],
    ['type', '#upiIds input[data-upi="rent"][data-i="1"]', 'sunriserent2@okhdfcbank', ['Type the second rent UPI ID', 'किराये का दूसरा UPI ID लिखें']],
    ['tap', PG('upisave'), ['Save: now choose which ID every room uses', 'सेव करें: अब हर कमरे की ID चुनें']],
    ['pick', '#modalRoot .upi-all[data-k="rent"]', ['Set all floors: choose the rent UPI ID', 'सारे floor के लिए किराये की UPI ID चुनें']],
    ['pick', '#modalRoot .upi-all[data-k="elec"]', ['Now the electricity UPI ID', 'अब बिजली की UPI ID']],
    ['submit', ['Next: room by room', 'अगला: कमरा-दर-कमरा']], ['look', ['Every room has its rent and electricity ID', 'हर कमरे की किराया और बिजली ID']],
    ['submit', ['Save', 'सेव करें']], ['look', ['Block-wise setup: check or change any room here', 'Block के हिसाब से setup: यहीं किसी कमरे को बदलें']],
  ],
  backdate: [
    ['go', 'residents', 'Open Residents'], ['tap', PG('checkin'), 'Someone already living here? Check them in with their real date'],
    ['fill', { name: 'Vikas Jain', phone: '9811111111', email: 'vikas@example.com', guardian: 'Anil Jain', guardianPhone: '9822222222', checkIn: () => addDays(today(), -92), prevOn: true }],
    ['maybe', '#modalRoot .pt-tg', ['Each old month: tap to mark paid or unpaid', 'हर पुराना महीना: दिया या बाकी, tap करके लगाएँ']], ['maybe', '#modalRoot .pt-tg', ['Tap again to change back', 'वापस बदलने के लिए फिर tap']],
    ['submit', 'Check in: the old record is in their account'], ['maybe', M('onbdemopaid'), ['Practice only: press, as if the money arrived', 'सिर्फ़ practice: पैसा आ गया मानने के लिए दबाएँ']], ['look'], ['close'],
    ['go', 'residents'], ['tap', '#page [data-to^="residents/"]', 'Open the person'], ['look', 'Their full account, old months included'],
  ],
  stock: [
    ['go', 'kitchen', 'Open Stock & Purchase'], ['tap', PG('additem'), ['Add an item of your store room', 'store का सामान जोड़ें']], ['fill', { name: 'Rice', unit: 'kg', stock: '50', min: '10' }], ['submit', ['Save', 'सेव करें']],
    ['look', 'Cooking reduces it; low stock warns you'], ['maybe', PG('newpr'), ['Running low? Write a purchase list', 'सामान कम है? खरीद की list बनाएँ']], ['look'], ['close'],
  ],
  insights: [['go', 'reports', 'Open Reports'], ['tabs', '#page [data-act="tab"]', []]],
};
/* what has to exist before a step makes sense: those steps are done first, out of sight */
const GUIDE_NEEDS = {
  qr: ['rooms'], resident: ['rooms'], payment: ['rooms', 'resident'], attend: ['rooms', 'resident'], backdate: ['rooms'], complaints: ['rooms', 'resident'],
  hk: ['rooms'], elec: ['rooms', 'resident'], multiupi: ['rooms'], insights: ['rooms', 'resident', 'payment', 'expense'],
};
const GUIDE_SEEDS = { qr: ['signup'] };

/* ---------- the player ---------- */
const sim = { id: '', run: 0, paused: false, manual: false, speed: 1, errors: [] };
const SIM_W = 390, SIM_H = 760;
// what the practice copy starts from: this hostel's own panel (name, plan, modules, settings), never its records
// It starts as a new PG would: every module open (so every step can be seen on any plan) and no UPI ID yet.
window.gdWorld = () => {
  const h = Store.hostel(), pay = (h.settings || {}).pay || {}, open = Object.fromEntries(MODULES.map(m => [m.k, true]));
  // switches that are not part of a plan stay as they really are, so the practice menu matches the owner's own
  for (const k of OPT_IN_MODULES) open[k] = !!(h.modules && h.modules[k] === true);
  return {
    lang: LANG, theme: LS.get('hostelos.theme', 'light'), plans: planCfg(), appName: CFG.APP_NAME, base: CFG.PUBLIC_SITE_BASE,
    org: { ...Store.org(), modules: open },
    hostel: { ...h, plan: null, plan_until: null, modules: open, settings: { ...h.settings, pay: { payee: pay.payee || h.name, phone: pay.phone || '', provider: 'direct_upi' } } },
    // the other PGs' names only: with several, the bottom bar shows the PG name instead of "More"
    others: hasManyHostels() ? contexts().filter(c => c.hostelId && c.hostelId !== h.id).map(c => (Store.hostels.find(x => x.id === c.hostelId) || {}).name || 'PG') : [],
    user: { full_name: Store.me.full_name, phone: Store.me.phone },
  };
};

function simShell() {
  let el = document.getElementById('gdPlay');
  if (el) return el;
  el = document.createElement('div'); el.id = 'gdPlay'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  document.body.appendChild(el); document.body.style.overflow = 'hidden';
  return el;
}
function simClose() {
  sim.run++; sim.id = '';
  const el = document.getElementById('gdPlay'); if (el) { el.remove(); document.body.style.overflow = ''; }
}
function simFit() {
  const box = document.querySelector('#gdPlay .gp-stage'), phone = box && box.querySelector('.gp-phone'); if (!phone) return;
  const k = Math.min(box.clientWidth / (SIM_W + 18), box.clientHeight / (SIM_H + 18), 1);
  phone.style.transform = `translate(-50%,-50%) scale(${k > 0 ? k : 1})`;
}

function simOpen(id) {
  const list = guideList(), i = list.findIndex(s => s.id === id), s = list[i]; if (!s || !GUIDE_SCENES[id]) return;
  sim.id = id; sim.paused = false; sim.errors = [];
  const el = simShell();
  el.innerHTML = `<div class="gp-card">
    <header>${guideBar(list, id)}<div class="gp-title"><span><small>${esc(t('Step {i} of {n}', { i: i + 1, n: list.length }))} · ${esc(t('Practice copy, nothing is saved'))}</small><b>${esc(t(s.title))}</b></span>
      <button type="button" class="ibtn" data-act="gdx" aria-label="${esc(t('Close'))}">${ico('x', 'sm')}</button></div></header>
    <div class="gp-mode"><button type="button" class="${sim.manual ? '' : 'on'}" data-act="gdmode" data-m="">${esc(t('Watch'))}</button><button type="button" class="${sim.manual ? 'on' : ''}" data-act="gdmode" data-m="1">${esc(t('I will tap'))}</button></div>
    <div class="gp-stage"><div class="gp-phone"><iframe title="${esc(t(s.title))}" tabindex="-1" style="pointer-events:${sim.manual ? 'auto' : 'none'}" src="/sim.html"></iframe><div class="gp-wait"><div class="spin"></div><span>${esc(t('Getting your practice copy ready…'))}</span></div></div></div>
    <p class="gp-cap" aria-live="polite">${esc(t(s.line))}</p>
    <div class="gp-nav">
      <button type="button" class="gp-ic" data-act="gdstep" data-d="-1" ${i ? '' : 'disabled'} aria-label="${esc(t('Previous step'))}">‹</button>
      <button type="button" class="gp-ic" data-act="gdpause" aria-label="${esc(t('Pause'))}">❚❚</button>
      <button type="button" class="gp-ic" data-act="gdreplay" aria-label="${esc(t('Play again'))}">↻</button>
      <button type="button" class="gp-ic gp-speed" data-act="gdspeed" aria-label="${esc(t('Speed'))}">${sim.speed}×</button>
      <button type="button" class="gp-ic" data-act="gdstep" data-d="1" ${i < list.length - 1 ? '' : 'disabled'} aria-label="${esc(t('Next step'))}">›</button>
    </div>
    <button type="button" class="btn primary gp-do" ${s.own ? `data-act="gdgo" data-id="${id}"` : 'data-act="go" data-to="pricing"'}><span>${esc(t(s.own ? 'Do it in my app' : 'See the plans'))}</span></button>
    <div class="gp-acts">${s.state === 'done' ? `<span class="gp-ok">${ico('check', 'sm')} ${esc(t('Done'))}</span>` : `${btn('Skip this step', 'gdskip', `data-id="${id}"`, 'ghost sm')}${btn('Already done', 'gddone', `data-id="${id}"`, 'ghost sm', 'check')}`}</div>
  </div>`;
  simFit();
  const run = ++sim.run;
  simStart(id, run, el.querySelector('iframe')).catch(e => { sim.errors.push(String((e && e.message) || e)); console.warn('[guide]', e && e.message); });
}

// wait for the practice copy to come up, do the earlier steps quietly, then show this one
async function simStart(id, run, frame) {
  const alive = () => run === sim.run && frame.isConnected;
  const root = document.getElementById('gdPlay'), cover = root.querySelector('.gp-wait');
  for (let i = 0; i < 400 && alive(); i++) {
    const w = frame.contentWindow; if (w && w.gdReady) break;
    if (i === 399 || (w && w.gdFailed)) { cover.innerHTML = `<span>${esc(t('This did not load. Press ↻ to try again.'))}</span>`; return; }
    await new Promise(r => setTimeout(r, 50));
  }
  if (!alive()) return;
  const player = simPlayer(run, frame, root);
  for (const before of GUIDE_NEEDS[id] || []) { player.fast = true; await player.play(GUIDE_SCENES[before]); await player.settle(); }
  if (!alive()) return;
  for (const seed of GUIDE_SEEDS[id] || []) frame.contentWindow.gdSeed(seed);
  player.fast = false; await player.home();
  cover.remove();
  if (!await player.wait(700)) return;
  await player.play(GUIDE_SCENES[id]);
  if (!alive()) return;
  player.rest();
  await player.say('That is it. Now do it in your own app, or watch the next step.');
  const list = guideList(), next = list[list.findIndex(s => s.id === sim.id) + 1];
  if (sim.manual || sim.hold || !next) return;
  if (!await player.wait(3500)) return;
  gd.view = next.id; simOpen(next.id);
}

/* the finger: every move is made on the practice copy's own screen, with its own buttons */
function simPlayer(run, frame, root) {
  const win = frame.contentWindow, doc = frame.contentDocument, cap = root.querySelector('.gp-cap');
  const finger = doc.createElement('div'); finger.className = 'm-finger'; doc.body.appendChild(finger);
  const p = { fast: false };
  let allowed = null, readUntil = 0;
  // in "I will tap" only the glowing spot answers the owner's finger; a script's tap never opens the file window
  doc.addEventListener('click', e => {
    if (e.target.type === 'file' || (e.isTrusted && !(allowed && allowed.contains(e.target)))) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  const alive = () => run === sim.run && frame.isConnected;
  const nap = ms => new Promise(r => setTimeout(r, ms));
  p.wait = async ms => { for (let left = p.fast ? Math.min(ms, 40) : ms; left > 0 && alive(); left -= p.fast ? 40 : 40 * sim.speed) { await nap(40); if (sim.paused && !p.fast) left += 40 * sim.speed; } return alive(); };
  const words = s => (Array.isArray(s) ? s[LANG === 'hi' ? 1 : 0] : t(s));
  // what is said under the phone stays long enough to be read
  const show = (head, body) => {
    cap.innerHTML = `<b>${esc(head)}</b>${body ? `<span>${esc(body)}</span>` : ''}`;
    cap.classList.remove('in'); void cap.offsetWidth; cap.classList.add('in');
    readUntil = Date.now() + Math.min(4200, 900 + (head.length + (body || '').length) * 28) / sim.speed;
  };
  p.read = async () => { if (!p.fast && readUntil > Date.now()) await p.wait((readUntil - Date.now()) * sim.speed); };
  const tell = async (head, body) => { if (p.fast || !head) return; await p.read(); show(head, body); };
  p.say = async s => { if (s) await tell(words(s)); };
  p.rest = () => { finger.classList.remove('show'); };
  const shown = el => !!el && el.getClientRects().length > 0;
  const one = sel => [...doc.querySelectorAll(sel)].find(shown) || null;
  const find = async (sel, ms = 2500) => { for (let left = ms; left > 0 && alive(); left -= 60) { const el = one(sel); if (el) return el; await nap(60); } return null; };
  const modal = () => doc.querySelector('#modalRoot .modal');
  const miss = what => { sim.errors.push(`${sim.id}: ${what}`); };
  // wait until the app has finished what the last press started (saving, redrawing, a toast)
  p.settle = async () => { await nap(p.fast ? 120 : 350); };

  /* scrolling: every box around the target is moved, outermost first, in a way the eye can follow */
  const slide = async (box, prop, to) => {
    const from = box[prop], gap = to - from; if (Math.abs(gap) < 2) return;
    box.style.scrollBehavior = 'auto';
    for (let i = 1; i <= 12 && !p.fast && alive(); i++) { box[prop] = from + gap * (1 - (1 - i / 12) ** 3); await nap(20); }
    box[prop] = to;
  };
  const reveal = async el => {
    const chain = [];
    for (let n = el.parentElement; n && n !== doc.body && n !== doc.documentElement; n = n.parentElement) {
      const s = win.getComputedStyle(n);
      if ((/auto|scroll/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 2) || (/auto|scroll/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 2)) chain.unshift(n);
    }
    if (el.closest('#page')) chain.unshift(doc.scrollingElement);
    for (const box of chain) {
      const page = box === doc.scrollingElement, top = one('.top'), bar = one('.bnav');
      const view = page ? { top: (top ? top.getBoundingClientRect().bottom : 0) + 6, bottom: (bar ? bar.getBoundingClientRect().top : win.innerHeight) - 6, left: 0, right: win.innerWidth } : box.getBoundingClientRect();
      const r = el.getBoundingClientRect(), bottom = Math.min(view.bottom, win.innerHeight), head = Math.max(view.top, 0);
      if (r.top < head + 4 || r.bottom > bottom - 4) await slide(box, 'scrollTop', Math.max(0, box.scrollTop + r.top - (head + Math.max(8, (bottom - head - r.height) / 2))));
      const now = el.getBoundingClientRect();
      if (!page && box.scrollWidth > box.clientWidth + 2 && (now.left < view.left || now.right > view.right)) await slide(box, 'scrollLeft', Math.max(0, box.scrollLeft + now.left - view.left - 12));
    }
  };
  // a pop-up or the menu slides in: the finger waits until the target has stopped moving
  const still = async el => {
    let last = '';
    for (let i = 0; i < 25 && alive(); i++) { const r = el.getBoundingClientRect(), now = `${Math.round(r.left)},${Math.round(r.top)}`; if (now === last) return; last = now; await nap(60); }
  };
  const aim = el => { const r = el.getBoundingClientRect(); finger.style.left = `${r.left + r.width / 2}px`; finger.style.top = `${r.top + r.height / 2}px`; };
  const point = async el => {
    if (p.fast) return true;
    await still(el); await reveal(el); await still(el);
    finger.classList.add('show'); aim(el);
    return p.wait(480);
  };
  const tap = async (target, quietly) => {
    let el = typeof target === 'string' ? await find(target, quietly ? 600 : 2500) : target;
    if (!el) { if (!quietly) miss(target); return false; }
    if (el.matches('input[type="checkbox"], input[type="radio"]')) el = el.closest('label') || el;
    if (!await point(el)) return false;
    if (sim.manual && !p.fast) {
      const hint = cap.innerHTML; cap.insertAdjacentHTML('beforeend', `<span class="gp-hint">${esc(t('tap the glowing spot'))}</span>`);
      el.classList.add('m-wait'); finger.classList.add('bob'); allowed = el;
      await new Promise(done => {
        const stop = () => { clearInterval(timer); el.removeEventListener('click', hit, true); done(); };
        const hit = e => { if (e.isTrusted) setTimeout(stop, 0); };
        const timer = setInterval(() => { if (!alive() || !sim.manual) stop(); else aim(el); }, 200);
        el.addEventListener('click', hit, true);
      });
      allowed = null; el.classList.remove('m-wait'); finger.classList.remove('bob'); cap.innerHTML = hint;
    } else {
      if (!p.fast) aim(el);
      finger.classList.remove('tap'); void finger.offsetWidth; finger.classList.add('tap'); el.classList.add('m-press');
      if (!await p.wait(220)) return false;
      el.classList.remove('m-press'); el.click();
    }
    if (!await p.wait(320)) return false;
    if (!shown(el)) p.rest();   // what was pressed is gone: the finger must not hang over something else
    return true;
  };
  const emit = (el, type_) => el.dispatchEvent(new win.Event(type_, { bubbles: true }));
  const type = async (el, value) => {
    if (!await tap(el)) return;
    const text = String(value);
    if (/^(date|month|time|number)$/.test(el.type) || p.fast || text.length > 40 || /^https?:/.test(text)) el.value = text;   // a half-typed link would be fetched
    else { el.classList.add('m-typing'); for (let n = 1; n <= text.length; n++) { el.value = text.slice(0, n); emit(el, 'input'); if (!await p.wait(40)) return; } el.classList.remove('m-typing'); }
    emit(el, 'input'); emit(el, 'change');
    await p.wait(260);
  };
  // a date box opens the app's own calendar: walk to the month and press the day
  const pickDate = async (el, value) => {
    if (!await tap(el)) return;
    if (!await find('.dp-root .dp', 900)) { el.value = value; emit(el, 'input'); emit(el, 'change'); return; }
    await p.wait(600);
    const months = (a, b) => (+a.slice(0, 4) - +b.slice(0, 4)) * 12 + (+a.slice(5, 7) - +b.slice(5, 7));
    // a date of birth is years away: it is filled in, not walked to month by month
    const near = () => { const seen = one('.dp-d:not(.out)'); return !!seen && Math.abs(months(value, seen.dataset.k)) <= 6; };
    if (!near()) { el.value = value; emit(el, 'input'); emit(el, 'change'); }
    for (let i = 0; i < 8 && alive() && near(); i++) {
      const day = one(`.dp-d[data-k="${value}"]:not(.out)`);
      if (day) { await tap(day); break; }
      const seen = one('.dp-d:not(.out)'), arrow = seen && one(`.dp-root [data-dp="${value < seen.dataset.k ? 'prev' : 'next'}"]`);
      if (!arrow) break;
      await tap(arrow);
    }
    await p.wait(300);
    const shut = one('.dp-root .dp-scrim'); if (shut) shut.click();
    await p.wait(200);
  };
  const choose = async (el, value) => {
    const button = el.closest('.pk') && el.closest('.pk').querySelector('.pk-btn');
    const want = value === undefined ? [...el.options].find(o => o.value && !o.disabled) : [...el.options].find(o => o.value === String(value));
    if (!button || !want) return;
    if (!await tap(button)) return;
    if (!await p.wait(900)) return;
    const option = [...doc.querySelectorAll('.pk-pop .pk-opt')].find(b => b.dataset.v === want.value);
    if (option) await tap(option);
  };
  // a photo box: a drawn sample picture is put in, without opening the phone's file window
  const attach = async el => {
    await point(el.closest('[data-fw]') || el);
    const c = doc.createElement('canvas'); c.width = 640; c.height = 400; const g = c.getContext('2d');
    g.fillStyle = '#e8eefc'; g.fillRect(0, 0, 640, 400); g.fillStyle = '#334'; g.font = 'bold 40px sans-serif'; g.fillText(t('Sample document'), 40, 210);
    const blob = await new Promise(done => c.toBlob(done, 'image/jpeg', 0.8));
    const bag = new win.DataTransfer(); bag.items.add(new win.File([blob], 'sample.jpg', { type: 'image/jpeg' })); el.files = bag.files; emit(el, 'change');
    await p.wait(450);
  };

  /* ---------- the boxes of a form ---------- */
  const holder = el => (el.type === 'file' ? el.closest('[data-fw]') || el : el.closest('.pk') || el.closest('label') || el);
  const nameOf = el => el.getAttribute('name') || (el.dataset.upi ? 'upi' : el.dataset.tp ? `tp:${el.dataset.tp}` : [...el.classList].find(c => /^(bulk-inp|pt-)/.test(c)) || '');
  const keyOf = el => {
    const n = nameOf(el);
    if (el.dataset.upi) return `upi:${el.dataset.upi}:${el.dataset.i}`;
    if ((el.type === 'checkbox' || el.type === 'radio') && el.closest('.mchk')) return `${n}:${el.value}`;
    return n;
  };
  // repeated rows are shown once: the first ingredient, the first room of a table, the first old month
  const usable = el => {
    if (/^(hidden|search|radio|submit|button)$/.test(el.type) || el.disabled || (el.readOnly && el.type !== 'date') || el.closest('[hidden]')) return false;
    const n = nameOf(el); if (!n) return false;
    if (/^(ing|qty|unit)_[1-9]/.test(n) || /^as_/.test(n) || (n === 'room' && el.type === 'checkbox')) return false;
    const row = el.closest('tbody tr, .pt-card'); if (row && row !== row.parentElement.firstElementChild) return false;
    return shown(holder(el));
  };
  const area = () => (modal() ? modal().querySelector('.mbody') : doc.querySelector('#page'));
  const boxes = () => (area() ? [...area().querySelectorAll('input, select, textarea')].filter(usable) : []);
  const labelEl = el => {
    const wrap = el.closest('[data-fw]');
    return (wrap && wrap.querySelector('label.f, .fchk span')) || el.closest('label') || (el.id && doc.querySelector(`label[for="${el.id}"]`)) || null;
  };
  const clean = node => { const copy = node.cloneNode(true); copy.querySelectorAll('button, input, select, .pk, .ib-tx, small, .hint').forEach(x => x.remove()); return copy.textContent.replace(/\s*\*\s*$/, '').replace(/\s+/g, ' ').trim(); };
  const labelOf = el => {
    const cell = el.closest('td');
    if (cell) { const th = cell.closest('table').querySelectorAll('thead th')[cell.cellIndex]; if (th) return clean(th); }
    const lab = labelEl(el); return (lab && clean(lab)) || el.getAttribute('aria-label') || el.placeholder || '';
  };
  const lookup = (book, el) => { const n = nameOf(el).replace(/^pt-/, 'pt_'); return book[`${sim.id}.${n}`] || book[n] || (/^m_/.test(n) ? book['m_*'] : null); };
  const noteOf = el => {
    const note = lookup(GUIDE_NOTES, el); if (note) return words(note);
    const wrap = el.closest('[data-fw]') || labelEl(el), own = wrap && wrap.querySelector('.ib-tx');
    return own ? own.textContent.replace(/\s+/g, ' ').trim().slice(0, 150) : '';
  };
  const sample = el => {
    const n = nameOf(el).replace(/^pt-/, 'pt_');
    if (GUIDE_SAMPLES[n]) return GUIDE_SAMPLES[n];
    if (/guardian.*(phone|mobile)/i.test(n)) return '9812345678';
    if (/phone|mobile/i.test(n)) return '9876543210';
    if (/guardian/i.test(n)) return 'Suresh Sharma';
    if (/name/i.test(n)) return 'Rahul Sharma';
    if (/upi/i.test(n) || el.dataset.upi) return 'sunrisepg@okaxis';
    if (el.type === 'number') return String(el.min > 0 ? el.min : 1);
    return 'Sample';
  };
  const given = (values, el) => {
    const n = nameOf(el), v = values[n] !== undefined ? values[n] : /^m_/.test(n) ? values['m_*'] : undefined;
    return typeof v === 'function' ? v() : v;
  };
  const needed = el => { const lab = labelEl(el); return !!lab && /\*/.test(lab.textContent); };
  const birthOrToday = el => (/dob/.test(nameOf(el)) ? '2004-06-15' : today());

  // one switch: say what it is, turn it, say what that means; if it must end as it was, turn it back
  const flip = async (el, values, seen, wanted) => {
    const own = lookup(GUIDE_SWITCHES, el), before = el.checked, label = labelOf(el);
    const means = on => (own ? own[(on ? 0 : 2) + (LANG === 'hi' ? 1 : 0)] : noteOf(el));
    const state = on => `${label}: ${on ? 'ON' : 'OFF'}`;
    await tell(state(before), means(before));
    const known = new Set(boxes().map(keyOf));
    if (!await tap(el)) return;
    await tell(state(el.checked), means(el.checked));
    const end = wanted === undefined ? before : !!wanted;
    if (el.checked !== end) {
      // while it is this way other boxes may have appeared: go through them before turning it back
      await fill(values, seen, new Set(boxes().map(keyOf).filter(k => !known.has(k))));
      await p.read(); await tap(el); await tell(state(el.checked), means(el.checked));
    }
  };
  // only the lists that change the rest of the form are walked through choice by choice
  const WALK = new Set(['cycle', 'model', 'dep_mode', 'late_mode', 'pricing', 'sharing', 'allocation', 'freeMode', 'prevType', 'freq']);
  const select = async (el, values, seen) => {
    const value = given(values, el), label = labelOf(el), note = noteOf(el);
    const options = [...el.options].filter(o => o.value !== '' && !o.disabled);
    const end = value !== undefined ? String(value) : el.value || (options[0] || {}).value;
    const text = v => ((options.find(o => o.value === v) || {}).textContent || '').replace(/\s+/g, ' ').trim();
    await tell(label, note);
    if (WALK.has(nameOf(el)) && options.length >= 2 && options.length <= 4) {
      for (const o of options.filter(x => x.value !== end)) {
        if (!alive()) return;
        const known = new Set(boxes().map(keyOf));
        await choose(el, o.value); await tell(label, text(o.value));
        await fill(values, seen, new Set(boxes().map(keyOf).filter(k => !known.has(k))));
        await p.read();
      }
      await choose(el, end); await tell(label, text(end));
    } else await choose(el, end);
  };
  // every box of the open form, top to bottom; with "only", just the boxes that have just appeared
  const fill = async (values, seen = new Set(), only = null) => {
    for (let guard = 0; guard < 90 && alive(); guard++) {
      const el = boxes().find(x => !seen.has(keyOf(x)) && (!only || only.has(keyOf(x))));
      if (!el) return;
      seen.add(keyOf(el));
      const v = given(values, el);
      if (p.fast) {   // the earlier steps, done out of sight: only what is asked for or required
        if (el.type === 'checkbox') { if (v !== undefined && el.checked !== !!v) el.click(); }
        else if (el.tagName === 'SELECT') { if (v !== undefined || (needed(el) && !el.value)) await choose(el, v); }
        else if (el.type === 'file') { if (needed(el)) await attach(el); }
        else if (v !== undefined || ((needed(el) || el.dataset.upi) && !el.value)) { el.value = v !== undefined ? v : el.type === 'date' ? birthOrToday(el) : sample(el); emit(el, 'input'); emit(el, 'change'); }
      } else if (el.type === 'checkbox' && el.closest('.mchk')) {
        // the days of the week: tick one more, the rest are already there
        boxes().filter(x => nameOf(x) === nameOf(el)).forEach(x => seen.add(keyOf(x)));
        const last = [...el.closest('.mchk').querySelectorAll('input')].pop();
        await tell(labelOf(el) || words(['Days', 'दिन']), noteOf(el)); await tap(last);
      } else if (el.type === 'checkbox') await flip(el, values, seen, v);
      else if (el.tagName === 'SELECT') await select(el, values, seen);
      else if (el.type === 'file') { await tell(labelOf(el), noteOf(el)); await attach(el); }
      else if (el.type === 'date') { await tell(labelOf(el), noteOf(el)); await pickDate(el, v || el.value || birthOrToday(el)); }
      else { await tell(labelOf(el), noteOf(el)); await type(el, v !== undefined ? v : el.value || sample(el)); }
    }
  };
  // parts of a page that are folded away are opened first
  const unfold = async () => {
    for (const b of [...(area() ? area().querySelectorAll('[data-act="foldgrp"]') : [])]) {
      if (p.fast || !shown(b) || (b.previousElementSibling && b.previousElementSibling.classList.contains('unfolded'))) continue;
      await tap(b);
    }
  };
  const submit = async () => {
    const inModal = !!modal(), button = inModal ? M('msubmit') : SAVE, head = () => (modal() && modal().querySelector('h3') || {}).textContent || '';
    const before = head();
    if (!await tap(button)) return;
    // the next pop-up, a closed pop-up, or a complaint about a box: wait for whichever comes
    for (const end = Date.now() + 6000; Date.now() < end && alive();) {
      const err = doc.querySelector('#mferr');
      if (err && err.textContent.trim()) { miss(`${button}: ${err.textContent.trim()}`); return; }
      if (!inModal || !modal() || head() !== before) break;
      await nap(80);
    }
    await p.wait(900); await p.settle();
  };
  const close = async () => { if (modal()) await tap(M('close')); await p.wait(300); };
  // the whole screen is scrolled through, a screenful at a time, and back to the top
  const look = async () => {
    finger.classList.remove('show');
    const sc = modal() ? modal().querySelector('.mbody') : doc.scrollingElement; if (!sc || p.fast) return;
    if (!await p.wait(800)) return;
    const end = sc.scrollHeight - sc.clientHeight, step = Math.max(200, sc.clientHeight - 160);
    if (end > 40) {
      for (let y = step, i = 0; i < 6 && alive(); i++, y += step) { await slide(sc, 'scrollTop', Math.min(end, y)); await p.wait(900); if (y >= end) break; }
      await slide(sc, 'scrollTop', 0);
    }
    await p.wait(700);
  };
  // the way the owner would get there: the bottom bar if it has it, else "More" and the menu
  const goTo = async (page, caption) => {
    for (let i = 0; i < 4 && modal(); i++) await close();
    const bar = one(`.bnav [data-to="${page}"]`);
    if (bar) { await p.say(caption); await tap(bar); }
    else {
      await tell(words(['Open the menu', 'menu खोलें']), words(one('.bnav [data-to="more"]') ? ['“More” at the bottom has every screen', 'नीचे “More” में हर screen मिलती है'] : ['The ☰ button at the top has every screen', 'ऊपर ☰ button में हर screen मिलती है']));
      if (!await tap(one('.bnav [data-to="more"]') || '.menu-btn')) return;
      await p.wait(400);
      await p.say(caption);
      await tap(`.side a[href="/${page}"]`);
    }
    await p.wait(700);
  };
  p.home = async () => {
    for (let i = 0; i < 4 && modal(); i++) { const x = one(M('close')); if (!x) break; x.click(); await p.settle(); }
    doc.querySelectorAll('.toast').forEach(x => x.remove()); win.go('home'); win.scrollTo(0, 0); await p.settle();
  };
  // every switch on the screen is turned off and on (or on and off), ending as it was
  const switches = async list => {
    const sw = i => [...doc.querySelectorAll('#page input[type="checkbox"]')].filter(x => shown(x.closest('label') || x))[i];
    for (let i = 0; i < list.length && sw(i) && alive(); i++) {
      const [offEn, offHi, onEn, onHi] = list[i];
      for (let turn = 0; turn < 2 && sw(i) && alive(); turn++) {
        await p.say(sw(i).checked ? ['Turn this switch off to stop it', 'बंद करने के लिए switch Off करें'] : ['Turn this switch on to start it', 'चालू करने के लिए switch On करें']);
        await tap(sw(i)); await p.wait(500);
        if (modal()) await tap(M('msubmit'), true);
        await p.wait(500);
        if (sw(i)) await tell(sw(i).checked ? 'ON' : 'OFF', words(sw(i).checked ? [onEn, onHi] : [offEn, offHi]));
        await p.read();
      }
    }
  };
  const tabs = async (sel, captions) => {
    const all = () => [...doc.querySelectorAll(sel)].filter(shown);
    for (let i = 0, n = all().length; i < n && alive(); i++) {
      const el = all()[i]; if (!el) break;
      const name = el.textContent.replace(/\s+/g, ' ').trim();
      await p.say((captions && captions[i]) || [`${name}: what this tab shows`, `${name}: इस tab में यह दिखता है`]);
      await tap(el); await p.wait(400); await look();
    }
  };

  p.play = async scene => {
    for (const [op, a, b, c] of scene) {
      if (!alive()) return;
      if (op === 'go') await goTo(a, b);
      else if (op === 'set') { await goTo('settings', b); await tap(`#page [data-to="settings/${a}"]`); await p.wait(600); }
      else if (op === 'say') { await p.say(a); await p.read(); }
      else if (op === 'tap') { await p.say(b); await tap(a); await p.wait(400); }
      else if (op === 'maybe') { if (one(a)) { await p.say(b); await tap(a, true); await p.wait(500); } }
      else if (op === 'show') { const el = one(a); if (el && !p.fast) { await p.say(b); await point(el); await p.read(); } }
      else if (op === 'fill') { await unfold(); await fill(a || {}); }
      else if (op === 'type') { await p.say(c); const el = await find(a); if (el) await type(el, b); else miss(a); }
      else if (op === 'pick') { await p.say(b); const el = doc.querySelector(a); if (el) await choose(el); else miss(a); }
      else if (op === 'submit') { await p.say(a); await submit(); }
      else if (op === 'close') await close();
      else if (op === 'look') { await p.say(a); await p.read(); await look(); }
      else if (op === 'switches') await switches(a);
      else if (op === 'tabs') await tabs(a, b);
    }
  };
  return p;
}

A.gdplay = el => { gd.view = el.dataset.id; simOpen(el.dataset.id); };
A.gdtour = () => { const s = guideList()[0]; if (s) { sim.manual = false; simOpen(s.id); } };
A.gdx = () => { simClose(); render(); };
A.gdreplay = () => simOpen(sim.id);
A.gdspeed = el => { sim.speed = sim.speed === 1 ? 2 : 1; el.textContent = `${sim.speed}×`; };
A.gdmode = el => { sim.manual = !!el.dataset.m; simOpen(sim.id); };
A.gdpause = el => { sim.paused = !sim.paused; el.textContent = sim.paused ? '▶' : '❚❚'; const p = document.getElementById('gdPlay'); if (p) p.classList.toggle('paused', sim.paused); };
A.gdstep = el => { const list = guideList(), s = list[list.findIndex(x => x.id === sim.id) + Number(el.dataset.d)]; if (s) { gd.view = s.id; simOpen(s.id); } };
window.addEventListener('resize', simFit);
