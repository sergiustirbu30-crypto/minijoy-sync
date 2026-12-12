// Obține tokenul de acces WordPress.com folosit de sincronizare. Se rulează o singură dată, pe calculatorul tău:
//   node --use-system-ca obtine-token.mjs   (--use-system-ca: folosește certificatele Windows, necesar dacă antivirusul verifică HTTPS)
// Nu afișează nicio cheie pe ecran: Client Secret-ul îl citește din clipboard, iar tokenul îl pune în clipboard
// și deschide pagina GitHub unde trebuie lipit. Aprobarea în browser și copierea secretului se pot face în orice ordine.

import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';

const SITE = 'minijoy8.wordpress.com';
const CLIENT_ID = '155535';
const PORT = 8765;
const REDIRECT = `http://localhost:${PORT}/callback`;
const GITHUB_SECRET_PAGE = 'https://github.com/sergiustirbu30-crypto/minijoy-sync/settings/secrets/actions/new';
const AUTH_URL = `https://public-api.wordpress.com/oauth2/authorize?client_id=${CLIENT_ID}`
  + `&redirect_uri=${encodeURIComponent(REDIRECT)}&response_type=code&blog=${SITE}`;

function openBrowser(url) {
  if (process.env.MJ_NO_BROWSER === '1') return; // pagina e deschisă de altcineva (de ex. de Claude, în Chrome)
  const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref();
}

function readClipboard() {
  if (process.platform === 'win32') return spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8' }).stdout || '';
  if (process.platform === 'darwin') return spawnSync('pbpaste', { encoding: 'utf8' }).stdout || '';
  return spawnSync('xclip', ['-o', '-selection', 'clipboard'], { encoding: 'utf8' }).stdout || '';
}

function writeClipboard(text) {
  if (process.platform === 'win32') return spawnSync('clip.exe', { input: text }).status === 0;
  if (process.platform === 'darwin') return spawnSync('pbcopy', { input: text }).status === 0;
  return spawnSync('xclip', ['-selection', 'clipboard'], { input: text }).status === 0;
}

const fail = message => { console.error(`✖ ${message}`); process.exit(1); };

// 1. Serverul local care primește codul după „Approve” (pornește primul, ca ordinea pașilor să nu conteze).
let receivedCode = null;
let receivedError = null;
let notify = () => {};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, REDIRECT);
  if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }
  receivedCode = url.searchParams.get('code');
  if (!receivedCode) receivedError = url.searchParams.get('error_description') || url.searchParams.get('error') || 'autorizare refuzată';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(receivedCode ? '<h2>✔ Aprobat! Te poți întoarce în terminal.</h2>' : '<h2>Autorizarea nu a reușit. Încearcă din nou.</h2>');
  if (receivedCode) server.close();
  notify();
});
await new Promise((resolve) => {
  server.on('error', e => fail(e.code === 'EADDRINUSE' ? `portul ${PORT} e ocupat – închide celelalte ferestre în care rulează scriptul și încearcă din nou` : e.message));
  server.listen(PORT, resolve);
});
console.log('✔ Aștept aprobarea de la WordPress.com.');
console.log('  Dacă pagina de aprobare nu e deja deschisă, copiază adresa asta în browser:');
console.log(`  ${AUTH_URL}\n`);
openBrowser(AUTH_URL);

// 2. Client Secret-ul: îl preia singur din clipboard imediat ce e copiat (nu trebuie apăsat nimic în terminal).
console.log('Pe pagina aplicației „MiniJoy sync” selectează valoarea de la „Client Secret” și copiaz-o (Ctrl+C).');
console.log('Îl preiau singur din clipboard, nu trebuie să apeși nimic aici…');
let clientSecret = '';
while (!/^[A-Za-z0-9]{40,128}$/.test(clientSecret)) {
  await new Promise(r => setTimeout(r, 1000));
  clientSecret = readClipboard().trim();
}
console.log('✔ Am citit Client Secret-ul din clipboard (nu îl afișez).');

// 3. Așteaptă aprobarea, dacă nu a venit deja.
if (!receivedCode && !receivedError) {
  console.log('Acum apasă „Approve” pe pagina WordPress.com…');
  await new Promise(resolve => { notify = () => { if (receivedCode || receivedError) resolve(); }; });
}
if (!receivedCode) fail(`WordPress.com nu a aprobat accesul: ${receivedError}`);
console.log('✔ Accesul a fost aprobat.');

// 4. Schimbă codul pe token, verifică accesul și pune tokenul în clipboard.
const res = await fetch('https://public-api.wordpress.com/oauth2/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: clientSecret, redirect_uri: REDIRECT, code: receivedCode, grant_type: 'authorization_code' }),
});
const data = await res.json().catch(() => ({}));
if (!data.access_token) fail(`Nu am primit tokenul: ${data.error_description || data.error || `HTTP ${res.status}`}`);

const test = await fetch(`https://public-api.wordpress.com/wp/v2/sites/${SITE}/feedback?per_page=1&_fields=id`, {
  headers: { Authorization: `Bearer ${data.access_token}` },
});
if (!test.ok) fail(`Tokenul a fost creat, dar nu poate citi cererile (HTTP ${test.status}). Spune-i lui Claude acest cod.`);
if (!writeClipboard(data.access_token)) fail('Nu am putut pune tokenul în clipboard. Spune-i lui Claude.');

console.log('✔ Tokenul funcționează și e copiat în clipboard (nu îl afișez).');
console.log('\nUltimul pas, pe pagina GitHub: la „Name” scrie WPCOM_TOKEN, la „Secret” apasă Ctrl+V, apoi „Add secret”.');
openBrowser(GITHUB_SECRET_PAGE);
