// Vercel serverless function: receives the contact form and sends it via Resend.
// Env vars (Vercel → Settings → Environment Variables):
//   RESEND_API_KEY  (required)
//   MAIL_TO         (optional, comma-separated; default below)
//   MAIL_FROM       (optional; default info@everboxitalia.com — domain must be verified in Resend)

const esc = (s = '') =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SITE = 'https://www.everboxitalia.com';

// Confirmation mail to the customer. Off: bots used it to mail strangers. Turn on only together with a captcha.
const SEND_AUTO_REPLY = false;

// Max length per field
const LIMITS = { nome: 60, cognome: 60, email: 254, telefono: 30, modello: 80, messaggio: 3000 };

const CYRILLIC = /\p{Script=Cyrillic}/u;
const ADDRESS = /[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}(?![\/\w])/gi;
// Full URLs, www., and bare domains. Endings that are also words (io, me, su…) count only when a path
// follows, so a missing space after a full stop ("in giardino.Io vorrei") still passes.
const LINK = new RegExp([
  '[a-z]:\\/\\/',
  'www\\.',
  "[a-z0-9-]\\.(?:com|net|org|it|eu|ru|de|fr|ch|uk|biz|xyz|shop|site|store|google)(?![\\p{L}\\p{N}'’])",
  '[a-z0-9-]\\.(?:io|me|su|info|top|online|link|click|live|pro|app|gl|ly|gg|to|cc|co|la)\\/\\S',
].join('|'), 'iu');

const isSpam = f =>
  Object.keys(LIMITS).some(k => f[k].length > LIMITS[k] || CYRILLIC.test(f[k])) ||
  // An email address written in the message is not a link
  ['nome', 'cognome', 'telefono', 'modello', 'messaggio'].some(k => LINK.test(f[k].replace(ADDRESS, ' ')));

const REFUSED = '<p>Non è stato possibile inviare la richiesta. Scrivici su WhatsApp: <a href="https://wa.me/393286191755">+39 328 619 1755</a>.</p>';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method not allowed');

  // Accept both urlencoded form posts and JSON
  const b = typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : (req.body || {});

  // Honeypot: bots fill this hidden field → pretend success
  if (b.website) return res.redirect(303, `${SITE}/?success=true#contatti`);

  const f = Object.fromEntries(Object.keys(LIMITS).map(k => [k, String(b[k] || '').trim()]));
  const nome = f.nome.replace(/\s+/g, ' ');
  const cognome = f.cognome.replace(/\s+/g, ' ');
  const email = f.email;
  if (!nome || !cognome || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).send('Dati non validi');
  }

  // Spam signs → no mail at all; a real customer is pointed to WhatsApp
  if (isSpam(f)) return res.status(400).send(REFUSED);

  const key = process.env.RESEND_API_KEY;
  if (!key) return res.status(500).send('Server non configurato');

  const from = process.env.MAIL_FROM || 'Everbox Italia <info@everboxitalia.com>';
  const to = (process.env.MAIL_TO || 'europe@everbox.co.il,yoel@everbox.co.il').split(',').map(s => s.trim());

  const rows = [
    ['Nome', `${nome} ${cognome}`],
    ['Email', email],
    ['Telefono', f.telefono],
    ['Modello', f.modello],
    ['Messaggio', f.messaggio],
  ].filter(r => r[1]);

  const html = `<h2>🏠 Nuova richiesta Everbox Italia</h2><table cellpadding="6">` +
    rows.map(([k, v]) => `<tr><td><b>${k}</b></td><td>${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('') +
    `</table>`;

  const send = body => fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  try {
    // 1) Notification to the team (reply goes straight to the customer)
    const r = await send({
      from, to, reply_to: email,
      subject: `🏠 Nuova richiesta Everbox Italia – ${nome} ${cognome}`,
      html,
    });
    if (!r.ok) {
      console.error('Resend error', r.status, await r.text());
      return res.status(502).send('Invio non riuscito, riprova o scrivici su WhatsApp.');
    }

    // 2) Auto-reply to the customer (best effort)
    if (SEND_AUTO_REPLY) {
      await send({
        from, to: [email], reply_to: to[0],
        subject: 'Everbox Italia – abbiamo ricevuto la tua richiesta',
        html: `<p>Ciao ${esc(nome)},</p><p>grazie per averci contattato! Abbiamo ricevuto la tua richiesta e ti risponderemo al più presto.</p><p>Se preferisci, scrivici su WhatsApp: <a href="https://wa.me/393286191755">+39 328 619 1755</a>.</p><p>— Il team Everbox Italia</p>`,
      }).catch(() => {});
    }
  } catch (e) {
    console.error(e);
    return res.status(502).send('Errore di rete');
  }

  return res.redirect(303, `${SITE}/?success=true#contatti`);
}
