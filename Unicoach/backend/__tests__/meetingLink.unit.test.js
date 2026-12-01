// The creator's own meeting room: what we accept, and what we turn away.
const { cleanMeetingLink, platformOf } = require('../unicoach/services/meetingLink');

test('a real Google Meet link is kept', () => {
  const r = cleanMeetingLink('https://meet.google.com/abc-defg-hij');
  expect(r).toEqual({ link: 'https://meet.google.com/abc-defg-hij', platform: 'GOOGLE_MEET' });
});

test('the invented codes we used to generate are refused', () => {
  // exactly what the old generator produced, and what students could not join
  const r = cleanMeetingLink('https://meet.google.com/f48390-70012fb7-959ef0');
  expect(r.error).toMatch(/code looks wrong/i);
});

test('spacing, a trailing slash and a stray hash do not matter', () => {
  const r = cleanMeetingLink('  https://meet.google.com/abc-defg-hij/#start  ');
  expect(r.link).toBe('https://meet.google.com/abc-defg-hij');
});

test('a named Google Meet room is allowed', () => {
  const r = cleanMeetingLink('https://meet.google.com/lookup/unicoach-calls');
  expect(r.platform).toBe('GOOGLE_MEET');
});

test('Zoom and Teams are fine too', () => {
  expect(cleanMeetingLink('https://us02web.zoom.us/j/8912345678').platform).toBe('ZOOM');
  expect(cleanMeetingLink('https://teams.microsoft.com/l/meetup-join/xyz').platform).toBe('TEAMS');
});

test('a link that is not a meeting room is refused', () => {
  expect(cleanMeetingLink('https://unicoach.com/call').error).toMatch(/Google Meet, Zoom/i);
  expect(cleanMeetingLink('https://calendly.com/sagar/30min').error).toMatch(/Google Meet, Zoom/i);
});

test('http is refused — some email clients will not open it', () => {
  expect(cleanMeetingLink('http://meet.google.com/abc-defg-hij').error).toMatch(/https/i);
});

test('something that is not a link at all is refused', () => {
  expect(cleanMeetingLink('abc-defg-hij').error).toMatch(/does not look like a link/i);
  expect(cleanMeetingLink('meet.google.com/abc-defg-hij').error).toBeDefined();
});

test('an empty value clears the link rather than failing', () => {
  expect(cleanMeetingLink('')).toEqual({ link: '', platform: '' });
  expect(cleanMeetingLink(undefined)).toEqual({ link: '', platform: '' });
  expect(cleanMeetingLink(null)).toEqual({ link: '', platform: '' });
});

test('a stored link reports its platform', () => {
  expect(platformOf('https://meet.google.com/abc-defg-hij')).toBe('GOOGLE_MEET');
  expect(platformOf('https://whereby.com/unicoach')).toBe('CUSTOM');
  expect(platformOf('nonsense')).toBe('CUSTOM');
});
