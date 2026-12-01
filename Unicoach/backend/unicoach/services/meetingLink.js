/**
 * One place that decides whether a creator's meeting link is real.
 *
 * We used to invent a Google Meet code for every booking. Those links looked
 * right but opened to "invalid meeting code", so students turned up to nothing.
 * Now the creator pastes their own room link, and we check it is one we can
 * actually send a student to.
 */

// Google Meet room codes are three letters, four letters, three letters.
const GOOGLE_MEET_CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;

const HOSTS = [
  { match: (h) => h === 'meet.google.com', platform: 'GOOGLE_MEET' },
  { match: (h) => h === 'zoom.us' || h.endsWith('.zoom.us'), platform: 'ZOOM' },
  { match: (h) => h === 'teams.microsoft.com' || h.endsWith('.teams.microsoft.com') || h === 'teams.live.com', platform: 'TEAMS' },
  { match: (h) => h === 'whereby.com' || h.endsWith('.whereby.com'), platform: 'CUSTOM' },
];

/**
 * @param {string} raw whatever the creator typed
 * @returns {{ link: string, platform: string } | { error: string }}
 *          an empty string clears the link
 */
const cleanMeetingLink = (raw) => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { link: '', platform: '' };

  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { error: 'That does not look like a link. Paste the full address, starting with https://' };
  }

  if (url.protocol !== 'https:') {
    return { error: 'The meeting link must start with https://' };
  }

  const host = url.hostname.toLowerCase();
  const known = HOSTS.find((h) => h.match(host));
  if (!known) {
    return { error: 'Use a Google Meet, Zoom, Teams or Whereby link so students can join from any device.' };
  }

  if (known.platform === 'GOOGLE_MEET') {
    const code = url.pathname.replace(/^\/+|\/+$/g, '');
    // meet.google.com/abc-defg-hij, or a named room at /lookup/<name>
    const isRoom = GOOGLE_MEET_CODE.test(code);
    const isLookup = /^lookup\/[a-z0-9-]+$/i.test(code);
    if (!isRoom && !isLookup) {
      return {
        error: 'That Google Meet code looks wrong. Open meet.google.com, start a meeting, and copy the link — it reads like https://meet.google.com/abc-defg-hij',
      };
    }
  }

  // keep the address itself, drop anything tacked on the end
  const link = `${url.origin}${url.pathname.replace(/\/+$/, '')}${url.search || ''}`;
  return { link, platform: known.platform };
};

/** The platform name for a link we have already stored. */
const platformOf = (link) => {
  const result = cleanMeetingLink(link);
  return result.error ? 'CUSTOM' : result.platform || 'CUSTOM';
};

module.exports = { cleanMeetingLink, platformOf, GOOGLE_MEET_CODE };
