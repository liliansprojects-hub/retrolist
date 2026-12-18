// the account + sync backend: one Netlify function (netlify/functions/account.js) on the same site as the app.
// every call resolves to the server's JSON body — { error } when something is wrong. a reply that isn't proper
// JSON, or no reply at all, is `unreachable` and must never be read as "account doesn't exist".
//
// build for the app wrapper / anywhere not served from the Netlify site: set VITE_API_BASE to the site's address.
const FALLBACK = 'https://retrolist.netlify.app';
const BASE = import.meta.env.VITE_API_BASE
  || (typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? '' : FALLBACK);

export const API_URL = BASE + '/.netlify/functions/account';

export async function callApi(action, payload) {
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...(payload || {}) }),
    });
  } catch (e) {
    return { error: 'couldn’t reach the account server (' + ((e && e.message) || 'network error') + ')', unreachable: true, status: 0 };
  }
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!data || typeof data !== 'object') {
    return { error: 'the account server isn’t answering properly (HTTP ' + res.status + ') — the site may need to be redeployed', unreachable: true, status: res.status };
  }
  return data;
}
