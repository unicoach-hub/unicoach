const crypto = require('crypto');
const mongoose = require('mongoose');
const Consultation = require('../models/Consultation');
const ConsultationAvailability = require('../models/ConsultationAvailability');
const {
  GROUPS, PRICE_INR, DURATION_MIN, SERVICES, SLOT_TIMES, DEFAULT_WEEKLY, BOOK_AHEAD_DAYS, PENDING_HOLD_MIN, istToDate,
} = require('../config/consultations');
const { createRazorpayOrder, verifyRazorpayPayment } = require('../unicoach/services/paymentService');
const { sendEmail } = require('../utils/email');
const escapeHtml = require('../utils/escapeHtml');
const { buildInvite } = require('../utils/ics');
const { sendTeamAlert, teamInbox } = require('../utils/teamAlert');

const BLOCKING = ['confirmed', 'completed', 'no_show'];

// Shown to anyone who tries to book while calls are switched off in admin
const PAUSED_MESSAGE = 'Our counselling calls are paused for now. Please check back soon.';

// On startup: give bookings made before the slot lock existed their flag, then make sure the
// one-booking-per-slot index is built (a failure here is logged loudly, not swallowed)
if (typeof Consultation.init === 'function' && mongoose.connection) {
  Promise.resolve()
    .then(() => Consultation.updateMany({ active: { $exists: false } }, [{ $set: { active: { $not: [{ $in: ['$status', ['cancelled', 'payment_conflict']] }] } } }]))
    .then(() => Consultation.init())
    .catch((e) => console.error('❌ [Consultation] Could not build the one-booking-per-slot index:', e.message));
}
const holdCutoff = () => new Date(Date.now() - PENDING_HOLD_MIN * 60 * 1000);
// Slots taken by a paid booking, or held by someone who is paying right now
const takenFilter = (extra = {}) => ({
  ...extra,
  active: { $ne: false },
  $or: [{ status: { $in: BLOCKING } }, { status: 'payment_pending', createdAt: { $gte: holdCutoff() } }],
});
// A payment hold older than PENDING_HOLD_MIN gives its slot back
const releaseExpiredHolds = (match = {}) => Consultation.updateMany(
  { ...match, status: 'payment_pending', active: true, createdAt: { $lt: holdCutoff() } },
  { $set: { active: false } },
);
const isDuplicate = (err) => err && (err.code === 11000 || /E11000/.test(String(err.message)));

const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (ymd, n) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const prettyWhen = (date, time) => istToDate(date, time).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
});

const TIME_RX = /^([01]\d|2[0-3]):[0-5]\d$/;
const cleanTimes = (arr) => [...new Set((Array.isArray(arr) ? arr : []).filter((t) => TIME_RX.test(t)))].sort();

// The team's hours: saved in admin, or the defaults until someone sets them
const loadAvailability = async () => {
  const doc = await ConsultationAvailability.findOne({ key: 'default' }).lean();
  return {
    weekly: doc?.weekly && Object.keys(doc.weekly).length ? doc.weekly : DEFAULT_WEEKLY,
    overrides: doc?.overrides || [],
    paused: Boolean(doc?.paused),
  };
};
// Start times offered on one IST date: a date override wins over the weekly hours
const slotsForDate = (avail, date) => {
  const o = avail.overrides.find((x) => x.date === date);
  if (o) return o.closed ? [] : cleanTimes(o.slots);
  const dow = new Date(`${date}T12:00:00+05:30`).getUTCDay();
  return cleanTimes(avail.weekly[String(dow)]);
};

// Open start times for today and the next `ahead` days: team hours minus booked slots, at least an hour from now
const openDays = async (ahead = BOOK_AHEAD_DAYS) => {
  const from = istToday();
  const to = addDays(from, ahead);
  const taken = await Consultation.find(takenFilter({ date: { $gte: from, $lte: to } })).select('date time').lean();
  const takenSet = new Set(taken.map((t) => `${t.date} ${t.time}`));
  const avail = await loadAvailability();
  const earliest = Date.now() + 60 * 60 * 1000;
  const days = [];
  for (let i = 0; i <= ahead; i += 1) {
    const date = addDays(from, i);
    const slots = slotsForDate(avail, date).filter((t) => istToDate(date, t).getTime() > earliest && !takenSet.has(`${date} ${t}`));
    days.push({ date, slots });
  }
  return days;
};
exports.openDays = openDays;

/** GET /api/consultations/config: services, price and the open slots for the next weeks */
exports.getConfig = async (req, res) => {
  try {
    const { paused } = await loadAvailability();
    // Paused: no open times at all, and the page says why rather than showing an empty calendar
    const days = paused ? [] : await openDays();
    return res.json({ price: PRICE_INR, durationMin: DURATION_MIN, groups: GROUPS, services: SERVICES, days, paused });
  } catch (err) {
    console.error('Consultation config error:', err);
    return res.status(500).json({ message: 'Could not load open slots' });
  }
};

/** POST /api/consultations: hold the slot and open a Razorpay order */
exports.create = async (req, res) => {
  try {
    const { service, date, time, name, email, phone, notes, source } = req.body || {};
    const svc = SERVICES.find((s) => s.key === service);
    if (!svc) return res.status(400).json({ message: 'Please pick a service' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || !TIME_RX.test(String(time))) {
      return res.status(400).json({ message: 'Please pick a day and a time' });
    }
    const availability = await loadAvailability();
    if (availability.paused) {
      return res.status(503).json({ message: PAUSED_MESSAGE, paused: true });
    }
    if (!slotsForDate(availability, date).includes(time)) {
      return res.status(400).json({ message: 'That time is not open. Please pick another slot.' });
    }
    if (!String(name || '').trim() || !/^\S+@\S+\.\S+$/.test(String(email || '')) || String(phone || '').replace(/\D/g, '').length < 10) {
      return res.status(400).json({ message: 'Please add your name, a valid email and phone number' });
    }
    const startsAt = istToDate(date, time);
    if (startsAt.getTime() < Date.now() + 60 * 60 * 1000 || date > addDays(istToday(), BOOK_AHEAD_DAYS)) {
      return res.status(400).json({ message: 'That time is no longer available' });
    }
    const TAKEN = 'Someone just booked this slot. Please pick another time.';
    await releaseExpiredHolds({ date, time });
    if (await Consultation.exists(takenFilter({ date, time }))) {
      return res.status(409).json({ message: TAKEN });
    }

    const ref = `CONS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const free = PRICE_INR === 0;
    // Free calls skip Razorpay and are confirmed as soon as the slot is saved
    const order = free ? null : await createRazorpayOrder({
      amountINR: PRICE_INR,
      bookingRef: ref,
      notes: { type: 'consultation', service: svc.key, slot: `${date} ${time}` },
    });

    let booking;
    try {
      booking = await Consultation.create({
      ref,
      service: svc.key,
      serviceLabel: svc.label,
      date,
      time,
      startsAt,
      durationMin: DURATION_MIN,
      name: String(name).trim().slice(0, 120),
      email: String(email).trim().toLowerCase().slice(0, 160),
      phone: String(phone).trim().slice(0, 30),
      notes: String(notes || '').trim().slice(0, 1500),
      amountINR: PRICE_INR,
      status: free ? 'confirmed' : 'payment_pending',
      payment: free ? {} : { orderId: order.orderId, simulated: Boolean(order.simulated) },
      source: String(source || '').slice(0, 80),
      });
    } catch (e) {
      // Two people pressed pay for the same slot at the same moment: the database lets only one through
      if (isDuplicate(e)) return res.status(409).json({ message: TAKEN });
      throw e;
    }
    if (free) {
      sendConfirmation(booking);
      return res.status(201).json({ ref, free: true });
    }
    return res.status(201).json({
      ref,
      order: { orderId: order.orderId, amount: order.amount, currency: order.currency, keyId: order.keyId },
      prefill: { name, email, contact: phone },
    });
  } catch (err) {
    console.error('Consultation create error:', err);
    return res.status(500).json({ message: err.message || 'Could not start the booking' });
  }
};

exports.prettyWhen = prettyWhen;

// Never throws: a bad email or invite must not undo a confirmed booking
const sendConfirmation = (c) => { try {
  const when = prettyWhen(c.date, c.time);
  sendTeamAlert({
    subject: `Call booked on website: ${c.name}, ${when}`,
    heading: 'Website se naya counsellor call book hua',
    details: {
      Kab: `${when} (India time), ${c.durationMin} min`, Naam: c.name, Phone: c.phone, Email: c.email,
      Service: c.serviceLabel, Notes: c.notes, Ref: c.ref, Paid: c.amountINR > 0 ? `₹${c.amountINR}` : 'Free',
    },
    adminPath: '/crm/consultations',
    replyTo: c.email,
  });
  return sendEmail({
    to: c.email,
    subject: `Your UniCoach consultation is booked: ${when}`,
    html: `<p>Hi ${escapeHtml(c.name)},</p>
<p>Your <b>${escapeHtml(c.serviceLabel)}</b> call with the UniCoach team is confirmed for <b>${when} (India time)</b>, ${c.durationMin} minutes.</p>
<p>Our counsellor will call you on <b>${escapeHtml(c.phone)}</b> at that time. The calendar invite is attached, and we will remind you a day before and an hour before the call.</p>
<p>Booking reference: <b>${c.ref}</b>.${c.amountINR > 0 ? ` Amount paid: ₹${c.amountINR}.` : ''}</p>
<p>Need to change the time? Just reply to this email.</p>
<p>Team UniCoach</p>`,
    attachments: [{
      filename: 'invite.ics',
      contentType: 'text/calendar; charset=utf-8; method=REQUEST',
      content: buildInvite({
        uid: `${c.ref}@unicoach.com`,
        start: c.startsAt,
        durationMin: c.durationMin,
        summary: 'UniCoach counsellor call',
        description: `Our counsellor will call you on ${c.phone}. Booking ${c.ref}. To change the time, reply to the confirmation email.`,
        organizer: { name: 'UniCoach', email: teamInbox().split(',')[0].trim() },
        attendees: [{ name: c.name, email: c.email }],
      }),
    }],
    kind: 'counselling',
  }).catch((e) => console.error('Consultation email failed:', e.message));
} catch (e) { console.error('Consultation email failed:', e.message); } };

/* ───────────── Booked by Nitya on an AI call (services/bolnaCalls → recordExecution) ───────────── */

const CALL_SERVICE = SERVICES.find((s) => s.key === 'counselling') || SERVICES[0];
const istParts = (d) => {
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString();
  return { date: ist.slice(0, 10), time: ist.slice(11, 16) };
};
// The time Nitya agreed, as ISO with +05:30. A year in the past (the model guessed the year) moves to next year.
const readCallTime = (when) => {
  let at = new Date(String(when || '').trim());
  if (Number.isNaN(at.getTime())) return null;
  if (at.getTime() < Date.now() - 12 * 3600 * 1000) {
    const next = new Date(at);
    next.setUTCFullYear(next.getUTCFullYear() + 1);
    at = next;
  }
  return at;
};

const teamEmail = async () => process.env.CONSULTATION_TEAM_EMAIL || teamInbox();

// Student: confirmation + invite (if we have their email). Team: the same invite, plus who to call and the call summary.
const sendCallBookingEmails = async (c, summary) => {
  const team = await teamEmail();
  const when = prettyWhen(c.date, c.time);
  const invite = (description, attendee) => [{
    filename: 'invite.ics',
    contentType: 'text/calendar; charset=utf-8; method=REQUEST',
    content: buildInvite({
      uid: `${c.ref}@unicoach.com`,
      start: c.startsAt,
      durationMin: c.durationMin,
      summary: attendee.team ? `Counsellor call: ${c.name} (${c.phone})` : 'UniCoach counsellor call',
      description,
      organizer: { name: 'UniCoach', email: team },
      attendees: [{ name: attendee.name, email: attendee.email }],
    }),
  }];
  const jobs = [];
  if (c.email) {
    jobs.push(sendEmail({
      to: c.email,
      subject: `Your free UniCoach counsellor call: ${when}`,
      html: `<p>Hi ${escapeHtml(c.name)},</p>
<p>As discussed on the phone with Nitya, your free counsellor call with UniCoach is booked for <b>${when} (India time)</b>.</p>
<p>Our counsellor will call you on <b>${escapeHtml(c.phone)}</b>. The calendar invite is attached, so you can add it to your calendar.</p>
<p>Need a different time? Just reply to this email. Booking reference: <b>${c.ref}</b>.</p>
<p>Team UniCoach</p>`,
      attachments: invite(`Our counsellor will call you on ${c.phone}. Booking ${c.ref}. To change the time, reply to the confirmation email.`, { name: c.name, email: c.email }),
      kind: 'transactional',
    }));
  }
  const admin = (process.env.ADMIN_URL || 'https://admin.unicoach.com').replace(/\/$/, '');
  jobs.push(sendEmail({
    to: team,
    subject: `Counsellor call booked by Nitya: ${c.name}, ${when}`,
    html: `<p>Nitya booked a free counsellor call on an AI call.</p>
<p><b>${escapeHtml(c.name)}</b> · ${escapeHtml(c.phone)}${c.email ? ` · ${escapeHtml(c.email)}` : ' · no email (the student got no confirmation email)'}<br>
<b>${when}</b> (India time), ${c.durationMin} minutes · ${c.ref}</p>
${summary ? `<p><b>Call summary:</b> ${escapeHtml(summary)}</p>` : ''}
<p><a href="${admin}/crm/consultations">Open Consultation Calls</a></p>`,
    attachments: invite(`Call ${c.name} on ${c.phone}. ${summary || ''}`.trim(), { name: 'UniCoach team', email: team, team: true }),
    kind: 'transactional',
  }));
  await Promise.all(jobs.map((j) => j.catch((e) => console.error('Call booking email failed:', e.message))));
};

/**
 * A student agreed to a counsellor call with Nitya: put it on the team's consultation calendar and email the invite.
 * Books only a time that is open in the team's hours. Never throws.
 * @returns {Promise<{ booking?: object, reason?: string, already?: boolean }>}
 */
exports.bookFromCall = async ({ lead, call, when }) => {
  try {
    if (!call?.executionId) return { reason: 'no call' };
    const existing = await Consultation.findOne({ aiCallId: call.executionId }).lean();
    if (existing) return { booking: existing, already: true };
    const at = readCallTime(when);
    if (!at) return { reason: `the time "${when}" could not be read` };
    const { date, time } = istParts(at);
    if (at.getTime() < Date.now() + 30 * 60 * 1000) return { reason: `${prettyWhen(date, time)} has already passed` };
    if (!slotsForDate(await loadAvailability(), date).includes(time)) return { reason: `${prettyWhen(date, time)} is not one of the team's open slots` };
    await releaseExpiredHolds({ date, time });
    if (await Consultation.exists(takenFilter({ date, time }))) return { reason: `${prettyWhen(date, time)} was already booked by someone else` };

    const email = String(lead?.email || '').trim().toLowerCase();
    let booking;
    try {
      booking = await Consultation.create({
        ref: `CONS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        service: CALL_SERVICE.key,
        serviceLabel: CALL_SERVICE.label,
        date,
        time,
        startsAt: istToDate(date, time),
        durationMin: DURATION_MIN,
        name: String(lead?.name || call.name || 'Student').trim().slice(0, 120),
        email: /^\S+@\S+\.\S+$/.test(email) ? email : '',
        phone: String(call.phone || lead?.phone || '').slice(0, 30),
        notes: String(call.summary || '').trim().slice(0, 1500),
        amountINR: 0,
        status: 'confirmed',
        source: 'AI call',
        aiCallId: call.executionId,
        leadId: lead?._id,
      });
    } catch (e) {
      if (isDuplicate(e)) return { reason: `${prettyWhen(date, time)} was already booked by someone else` };
      throw e;
    }
    await sendCallBookingEmails(booking, call.summary);
    return { booking };
  } catch (err) {
    console.error('[Consultation] booking from AI call failed:', err);
    return { reason: 'a server error' };
  }
};

// Mark a held booking as paid. Used by the browser (verify) and the Razorpay webhook (tab closed).
// Returns 'confirmed' | 'already' | 'conflict' | 'not_payable'.
const confirmPaid = async (c, paymentId) => {
  if (['confirmed', 'completed', 'no_show'].includes(c.status)) return 'already';
  if (c.status !== 'payment_pending') return 'not_payable';
  c.payment.paymentId = paymentId;
  c.payment.paidAt = new Date();
  c.status = 'confirmed';
  if (!c.active) {
    // The hold had run out. Take the slot back if it is still free; if not, flag it for a refund.
    c.active = true;
    try {
      await c.save();
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      await Consultation.updateOne({ _id: c._id }, { $set: { status: 'payment_conflict', active: false, 'payment.paymentId': paymentId, 'payment.paidAt': new Date() } });
      console.error(`[Consultation] ${c.ref}: paid after the hold expired and the slot was taken. Refund ${paymentId}.`);
      return 'conflict';
    }
  } else {
    await c.save();
  }
  sendConfirmation(c);
  return 'confirmed';
};

/** POST /api/consultations/:ref/verify: check the payment and confirm the call */
exports.verify = async (req, res) => {
  try {
    const c = await Consultation.findOne({ ref: req.params.ref });
    if (!c) return res.status(404).json({ message: 'Booking not found' });
    if (['confirmed', 'completed', 'no_show'].includes(c.status)) return res.json({ ok: true, ref: c.ref });
    if (c.status !== 'payment_pending') return res.status(400).json({ message: 'This booking can no longer be paid' });

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (razorpay_order_id && razorpay_order_id !== c.payment.orderId) {
      return res.status(400).json({ message: 'Payment does not match this booking' });
    }
    const v = await verifyRazorpayPayment({
      orderId: c.payment.orderId,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      expectedAmountINR: c.amountINR,
    });
    if (!v.verified) return res.status(400).json({ message: v.error || 'Payment could not be verified' });

    const result = await confirmPaid(c, v.simulated ? `pay_sim_${Date.now()}` : razorpay_payment_id);
    if (result === 'conflict') {
      return res.status(409).json({ message: 'Your payment went through, but this slot was taken while you were paying. We will refund you in full within 2 working days, or call you to pick a new time.' });
    }
    return res.json({ ok: true, ref: c.ref });
  } catch (err) {
    console.error('Consultation verify error:', err);
    return res.status(500).json({ message: 'Could not confirm the payment' });
  }
};

/** Razorpay webhook fallback (student closed the tab after paying). Returns a status string or null. */
exports.confirmFromWebhook = async (payment) => {
  const ref = payment?.notes?.bookingRef;
  const c = await Consultation.findOne(ref && /^CONS-/.test(ref) ? { ref } : { 'payment.orderId': payment?.order_id });
  if (!c) return null;
  if (c.payment.orderId && payment.order_id && c.payment.orderId !== payment.order_id) return 'consultation_order_mismatch';
  if (Number(payment.amount) !== Math.round(c.amountINR * 100)) return 'consultation_amount_mismatch';
  const result = await confirmPaid(c, payment.id);
  return `consultation_${result}`;
};

/** GET /api/admin/consultations: every call plus the numbers for the analytics strip */
exports.adminList = async (req, res) => {
  try {
    const { status, service, from, to, q } = req.query;
    const filter = {};
    if (status) filter.status = status;
    else filter.status = { $ne: 'payment_pending' };
    if (service) filter.service = service;
    if (from || to) filter.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
    if (q) {
      const rx = new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { ref: rx }];
    }
    const [items, all] = await Promise.all([
      Consultation.find(filter).sort({ startsAt: -1 }).limit(1000).lean(),
      Consultation.find({}).select('status service time date amountINR createdAt').lean(),
    ]);

    const paid = all.filter((c) => c.status !== 'payment_pending' && c.status !== 'cancelled');
    const today = istToday();
    const count = (arr, key) => arr.reduce((m, c) => ({ ...m, [c[key]]: (m[c[key]] || 0) + 1 }), {});
    const last30 = [];
    for (let i = 29; i >= 0; i -= 1) {
      const d = addDays(today, -i);
      last30.push({ date: d, calls: paid.filter((c) => c.date === d).length });
    }
    const stats = {
      totalPaid: paid.length,
      revenueINR: paid.reduce((s, c) => s + (c.amountINR || 0), 0),
      upcoming: all.filter((c) => c.status === 'confirmed' && c.date >= today).length,
      today: all.filter((c) => c.status === 'confirmed' && c.date === today).length,
      completed: all.filter((c) => c.status === 'completed').length,
      noShow: all.filter((c) => c.status === 'no_show').length,
      cancelled: all.filter((c) => c.status === 'cancelled').length,
      needsRefund: all.filter((c) => c.status === 'payment_conflict').length,
      abandoned: all.filter((c) => c.status === 'payment_pending' && new Date(c.createdAt) < holdCutoff()).length,
      byService: SERVICES.map((s) => ({ key: s.key, label: s.label, count: paid.filter((c) => c.service === s.key).length })),
      bySlot: [...new Set([...SLOT_TIMES, ...paid.map((c) => c.time)])].sort().map((t) => ({ time: t, count: count(paid, 'time')[t] || 0 })),
      last30,
    };
    return res.json({ items, stats, services: SERVICES });
  } catch (err) {
    console.error('Admin consultations error:', err);
    return res.status(500).json({ message: 'Could not load consultations' });
  }
};

/** PATCH /api/admin/consultations/:id: status, counsellor and team notes */
const sendCancelledEmail = (c) => { try {
  const site = (process.env.FRONTEND_URL || 'https://www.unicoach.com').replace(/\/+$/, '');
  sendEmail({
    to: c.email,
    subject: `Your UniCoach call on ${prettyWhen(c.date, c.time)} is cancelled`,
    html: `<p>Hi ${escapeHtml(c.name)},</p>
<p>Your <b>${escapeHtml(c.serviceLabel)}</b> call with UniCoach on <b>${prettyWhen(c.date, c.time)} (India time)</b> has been cancelled. Booking reference: <b>${c.ref}</b>.</p>
<p>You can pick a new time here: <a href="${site}/book-consultation">${site.replace(/^https?:\/\//, '')}/book-consultation</a>. Or just reply to this email and we will find a time that works for you.</p>
<p>Team UniCoach</p>`,
    attachments: [{
      filename: 'cancel.ics',
      contentType: 'text/calendar; charset=utf-8; method=CANCEL',
      content: buildInvite({
        uid: `${c.ref}@unicoach.com`,
        start: c.startsAt,
        durationMin: c.durationMin,
        summary: 'UniCoach counsellor call (cancelled)',
        description: `Booking ${c.ref} was cancelled.`,
        organizer: { name: 'UniCoach', email: teamInbox().split(',')[0].trim() },
        attendees: [{ name: c.name, email: c.email }],
        method: 'CANCEL',
      }),
    }],
    kind: 'counselling',
  }).catch((e) => console.error('Consultation cancel email failed:', e.message));
} catch (e) { console.error('Consultation cancel email failed:', e.message); } };

exports.adminUpdate = async (req, res) => {
  try {
    const update = {};
    const { status, counsellor, teamNotes } = req.body || {};
    if (status) {
      if (!['confirmed', 'completed', 'no_show', 'cancelled'].includes(status)) return res.status(400).json({ message: 'Unknown status' });
      update.status = status;
    }
    if (counsellor !== undefined) update.counsellor = String(counsellor).slice(0, 80);
    if (teamNotes !== undefined) update.teamNotes = String(teamNotes).slice(0, 3000);
    // Cancelling frees the slot; bringing a call back takes the slot again (if nobody else has it)
    if (status) update.active = status !== 'cancelled';
    const before = status ? await Consultation.findById(req.params.id).select('status').lean() : null;
    let c;
    try {
      c = await Consultation.findByIdAndUpdate(req.params.id, update, { new: true }).lean();
    } catch (e) {
      if (isDuplicate(e)) return res.status(409).json({ message: 'Another student has booked this slot since. Pick a different time for this call.' });
      throw e;
    }
    if (!c) return res.status(404).json({ message: 'Not found' });
    if (status === 'cancelled' && before && before.status !== 'cancelled' && c.email && new Date(c.startsAt) > new Date()) {
      sendCancelledEmail(c);
    }
    return res.json(c);
  } catch (err) {
    console.error('Admin consultation update error:', err);
    return res.status(500).json({ message: 'Could not update' });
  }
};

/** GET /api/admin/consultations/availability: weekly hours and date overrides */
exports.adminGetAvailability = async (req, res) => {
  try {
    return res.json({ ...(await loadAvailability()), durationMin: DURATION_MIN });
  } catch (err) {
    console.error('Availability load error:', err);
    return res.status(500).json({ message: 'Could not load availability' });
  }
};

/** PUT /api/admin/consultations/availability: replace weekly hours and date overrides */
exports.adminSaveAvailability = async (req, res) => {
  try {
    const { weekly = {}, overrides = [], paused = false } = req.body || {};
    const cleanWeekly = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), cleanTimes(weekly[String(d)])]));
    const seen = new Set();
    const cleanOverrides = (Array.isArray(overrides) ? overrides : [])
      .filter((o) => /^\d{4}-\d{2}-\d{2}$/.test(String(o?.date)) && !seen.has(o.date) && seen.add(o.date))
      .map((o) => ({ date: o.date, closed: Boolean(o.closed), slots: o.closed ? [] : cleanTimes(o.slots) }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 400);
    const doc = await ConsultationAvailability.findOneAndUpdate(
      { key: 'default' },
      { weekly: cleanWeekly, overrides: cleanOverrides, paused: Boolean(paused) },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
    return res.json({ weekly: doc.weekly, overrides: doc.overrides, paused: Boolean(doc.paused), durationMin: DURATION_MIN });
  } catch (err) {
    console.error('Availability save error:', err);
    return res.status(500).json({ message: 'Could not save availability' });
  }
};
