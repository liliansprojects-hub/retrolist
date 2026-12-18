// Accounts + cloud sync endpoint: POST /.netlify/functions/account  { action, ... }
// All logic (and the list of actions) lives in netlify/lib/accountCore.js, which is tested without a network.
// Storage: Netlify Blobs. Password-reset email: Gmail via nodemailer — set GMAIL_USER and GMAIL_APP_PASSWORD
// in the Netlify site's environment variables (only needed for "forgot password").
import { getStore } from '@netlify/blobs';
import nodemailer from 'nodemailer';
import { handle, blobStore } from '../lib/accountCore.js';

async function sendMail(to, subject, text) {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return { error: 'email not configured' };
  try {
    const t = nodemailer.createTransport({ service: 'gmail', auth: { user, pass } });
    await t.sendMail({ from: 'Retrolist <' + user + '>', to, subject, text });
    return { sent: true };
  } catch (e) {
    return { error: (e && e.message) || 'send failed' };
  }
}

const reply = (status, json) => new Response(JSON.stringify(json), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export default async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'POST only' });
  let body = null;
  try { body = await req.json(); } catch { return reply(400, { error: 'bad request' }); }
  const store = blobStore(getStore({ name: 'retrolist-accounts', consistency: 'strong' }));
  const out = await handle(body, { store, sendMail });
  return reply(out.status, out.json);
};
