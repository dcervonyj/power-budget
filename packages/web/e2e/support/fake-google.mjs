// Stand-in for Google's signing keys in the e2e stack (SEC-001).
//
// The backend verifies Google ID tokens against the key set at GOOGLE_JWKS_URL (set to this
// server by scripts/e2e-backend.sh). The key pair is made at start-up:
//
//   GET /jwks                 the public key as a JWK set (what the backend fetches)
//   GET /__e2e/id-token?...   an RS256 ID token signed with the private key; query: aud, nonce, email, sub
//   GET /health               readiness probe for Playwright's webServer
import { createServer } from 'node:http';
import { createSign, generateKeyPairSync } from 'node:crypto';

const port = Number(process.env['FAKE_GOOGLE_PORT'] ?? 3902);
const KID = 'e2e-google-key';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };

function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function idToken(params) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: 'RS256', typ: 'JWT', kid: KID });
  const payload = encode({
    iss: 'https://accounts.google.com',
    aud: params.get('aud'),
    sub: params.get('sub') ?? 'e2e-google-subject',
    email: params.get('email'),
    email_verified: true,
    nonce: params.get('nonce'),
    iat: now,
    exp: now + 600,
  });
  const signature = createSign('RSA-SHA256')
    .update(`${header}.${payload}`)
    .sign(privateKey)
    .toString('base64url');

  return `${header}.${payload}.${signature}`;
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (req.method === 'GET' && url.pathname === '/health') {
    reply(res, 200, { ok: true });
  } else if (req.method === 'GET' && url.pathname === '/jwks') {
    reply(res, 200, { keys: [jwk] });
  } else if (req.method === 'GET' && url.pathname === '/__e2e/id-token') {
    reply(res, 200, { idToken: idToken(url.searchParams) });
  } else {
    reply(res, 404, { name: 'not_found', message: `${req.method} ${url.pathname}` });
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`fake Google keys listening on ${port}`);
});
