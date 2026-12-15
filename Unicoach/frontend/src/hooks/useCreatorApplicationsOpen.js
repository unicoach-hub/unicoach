import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config';

/**
 * Are we taking new creator applications right now?
 *
 * Switched from admin -> UniCoach. When it is off, every "become a creator"
 * button has to go: sending someone through a long application form that the
 * server will refuse at the end is worse than not offering it at all.
 *
 * Creators already on the platform are untouched — this is only the front door.
 *
 * Fetched once per page load and shared, so the many CTAs on a page do not
 * each ask the server.
 */
const API = API_BASE_URL.replace(/\/$/, '');

let cached;          // true / false once we know
let inFlight;        // the one request everyone waits on
const listeners = new Set();

const ask = () => {
  if (cached !== undefined) return Promise.resolve(cached);
  if (!inFlight) {
    inFlight = fetch(`${API}/unicoach/platform-status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        // Can't tell? Leave the buttons alone rather than hiding them by accident.
        cached = d ? d.applicationsOpen !== false : true;
        listeners.forEach((fn) => fn(cached));
        return cached;
      })
      .catch(() => {
        cached = true;
        listeners.forEach((fn) => fn(cached));
        return cached;
      });
  }
  return inFlight;
};

/**
 * @returns {boolean} true while we are taking applications, and while we don't
 *   know yet. A CTA that flashed and vanished would look broken.
 */
export const useCreatorApplicationsOpen = () => {
  const [open, setOpen] = useState(cached === undefined ? true : cached);
  useEffect(() => {
    if (cached !== undefined) { setOpen(cached); return undefined; }
    const fn = (v) => setOpen(v);
    listeners.add(fn);
    ask();
    return () => listeners.delete(fn);
  }, []);
  return open;
};

export default useCreatorApplicationsOpen;
