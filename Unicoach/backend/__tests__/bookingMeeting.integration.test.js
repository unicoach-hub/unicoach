// A booking must save — and so send its confirmation email — whatever state the
// creator's meeting room is in. Two students booked and heard nothing because an
// empty platform failed validation and took the email down with it.
jest.setTimeout(120000);

const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongo;
let UnicoachBooking;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  UnicoachBooking = require('../unicoach/models/UnicoachBooking');
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

let n = 0;
const booking = (meeting) => new UnicoachBooking({
  bookingRef: `UM-TEST-${n++}`,
  mentorId: new mongoose.Types.ObjectId(),
  serviceId: new mongoose.Types.ObjectId(),
  studentName: 'Rajat', studentEmail: 'rajat@example.com', studentPhone: '+91 9000000000',
  idempotencyKey: `key-${n}`,
  ...(meeting ? { meeting } : {}),
});

test('a booking with no meeting link at all still saves', async () => {
  const b = booking();
  await expect(b.save()).resolves.toBeTruthy();
  expect(b.meeting.joinUrl).toBe('');
});

test('every platform a creator can paste is allowed', async () => {
  for (const platform of ['GOOGLE_MEET', 'ZOOM', 'TEAMS', 'CUSTOM']) {
    const b = booking({ platform, joinUrl: 'https://example.com/room', meetingId: '' });
    await expect(b.save()).resolves.toBeTruthy();
  }
});

test('an empty platform is still refused — nothing should ever write one', () => {
  const b = booking({ platform: '', joinUrl: '', meetingId: '' });
  expect(b.validateSync()?.errors['meeting.platform']).toBeDefined();
});

describe('what the booking is given when payment settles', () => {
  const { meetingFor } = require('../unicoach/services/bookingPaymentService');

  test('a creator with a room hands it to the booking', () => {
    expect(meetingFor({ meetingLink: 'https://meet.google.com/abc-defg-hij' })).toEqual({
      platform: 'GOOGLE_MEET', joinUrl: 'https://meet.google.com/abc-defg-hij', meetingId: '',
    });
  });

  test('a creator without one changes nothing on the booking', () => {
    expect(meetingFor({ meetingLink: '' })).toBeNull();
    expect(meetingFor({})).toBeNull();
    expect(meetingFor(null)).toBeNull();
  });

  test('a Teams room is passed through as Teams', () => {
    expect(meetingFor({ meetingLink: 'https://teams.microsoft.com/l/meetup-join/x' }).platform).toBe('TEAMS');
  });
});
