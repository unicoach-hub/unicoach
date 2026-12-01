const UnicoachBooking = require('../models/UnicoachBooking');
const { platformOf } = require('./meetingLink');

/**
 * Point every booking that has not happened yet at the creator's current room,
 * and tell those students their link changed.
 *
 * A student only ever has the link we emailed them, so changing it quietly
 * would leave them knocking on an old door.
 */
const retargetUpcomingBookings = async (mentor, { notify = true } = {}) => {
  const link = (mentor.meetingLink || '').trim();
  if (!link) return { updated: 0, emailed: 0 };

  const bookings = await UnicoachBooking.find({
    mentorId: mentor._id,
    state: 'CONFIRMED',
    startUtc: { $gte: new Date() },
  }).populate('serviceId');

  const platform = platformOf(link);
  let updated = 0;
  let emailed = 0;

  for (const booking of bookings) {
    if ((booking.meeting?.joinUrl || '') === link) continue;
    booking.meeting = { platform, joinUrl: link, meetingId: booking.meeting?.meetingId || '' };
    await booking.save();
    updated += 1;

    if (!notify || !booking.studentEmail) continue;
    try {
      const { sendBookingConfirmationEmail } = require('./notificationService');
      const result = await sendBookingConfirmationEmail(booking, mentor, booking.serviceId);
      if (result?.success) emailed += 1;
    } catch (err) {
      // a booking that could not be emailed still points at the right room
      console.error(`Could not resend the meeting link for ${booking.bookingRef}:`, err.message);
    }
  }

  return { updated, emailed };
};

module.exports = { retargetUpcomingBookings };
