import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config';

/**
 * Are we taking counselling calls right now?
 *
 * Switched from admin -> Consultations. When it is off, every "book a call"
 * button on the site has to go: sending someone to a booking page that turns
 * them away is worse than not offering it at all.
 *
 * The answer is fetched once per page load and shared, so the dozens of CTAs
 * on a page do not each ask the server.
 */
const API = API_BASE_URL.replace(/\/$/, '');

let cached;          // true / false once we know
let inFlight;        // the one request everyone waits on
const listeners = new Set();

const ask = () => {
  if (cached !== undefined) return Promise.resolve(cached);
  if (!inFlight) {
    inFlight = fetch(`${API}/consultations/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        // Can't tell? Leave the buttons alone rather than hiding the whole site's CTAs.
        cached = d ? !d.paused : true;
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
 * @returns {boolean} true while we are taking calls, and while we don't know yet.
 *   A CTA that flashed and vanished would be worse than one that waits a moment.
 */
export const useBookingsOpen = () => {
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

export default useBookingsOpen;
