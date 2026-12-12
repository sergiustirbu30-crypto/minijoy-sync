// Obține tokenul de acces WordPress.com folosit de sincronizare. Se rulează o singură dată, pe calculatorul tău:
//   node obtine-token.mjs
// Îți cere Client ID și Client Secret (de la aplicația creată pe developer.wordpress.com/apps),
// deschide browserul ca să aprobi accesul la site, apoi afișează tokenul pe care îl pui în GitHub.

import http from 'node:http';
import readline from 'node:readline/promises';
import { spawn } from 'node:child_process';

const SITE = 'minijoy8.wordpress.com';
const PORT = 8765;
const REDIRECT = `http://localhost:${PORT}/callback`;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const clientId = (await rl.question('Client ID: ')).trim();
const clientSecret = (await rl.question('Client Secret: ')).trim();
rl.close();

const authUrl = `https://public-api.wordpress.com/oauth2/authorize?client_id=${encodeURIComponent(clientId)}`
  + `&redirect_uri=${encodeURIComponent(REDIRECT)}&response_type=code&blog=${SITE}`;

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref();
}

const code = await new Promise((resolve, reject) => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, REDIRECT);
    if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }
    const c = url.searchParams.get('code');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(c ? '<h2>Gata! Te poți întoarce în terminal.</h2>' : '<h2>Autorizarea nu a reușit. Încearcă din nou.</h2>');
    server.close();
    if (c) resolve(c); else reject(new Error(url.searchParams.get('error_description') || 'autorizare refuzată'));
  });
  server.listen(PORT, () => {
    console.log('\nSe deschide browserul. Aprobă accesul pentru site-ul MiniJoy.');
    console.log(`Dacă nu se deschide singur, copiază adresa asta în browser:\n${authUrl}\n`);
    openBrowser(authUrl);
  });
});

const res = await fetch('https://public-api.wordpress.com/oauth2/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, redirect_uri: REDIRECT, code, grant_type: 'authorization_code' }),
});
const data = await res.json();
if (!data.access_token) {
  console.error(`Nu am primit tokenul: ${data.error_description || data.error || `HTTP ${res.status}`}`);
  process.exit(1);
}

const test = await fetch(`https://public-api.wordpress.com/wp/v2/sites/${SITE}/feedback?per_page=1&_fields=id`, {
  headers: { Authorization: `Bearer ${data.access_token}` },
});
console.log(test.ok
  ? '\n✔ Tokenul funcționează și poate citi cererile din Jetpack.'
  : `\n✖ Tokenul a fost creat, dar nu poate citi cererile (HTTP ${test.status}). Spune-i lui Claude.`);
console.log('\nPune valoarea de mai jos în GitHub, ca secret cu numele WPCOM_TOKEN (nu o trimite nimănui):\n');
console.log(data.access_token);
