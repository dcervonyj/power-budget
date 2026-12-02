const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const PEM_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi;
const AUTHORIZATION_PATTERN = /(authorization["']?\s*[:=]\s*)["']?[^\s,"'}]+(?:\s+[^\s,"'}]+)?/gi;
const REDACTED = '[REDACTED]';

/** Strips JWTs, PEM private keys and Authorization values from text before it is logged. */
export function redactSecrets(text: string): string {
  return text
    .replace(PEM_PATTERN, REDACTED)
    .replace(JWT_PATTERN, REDACTED)
    .replace(BEARER_PATTERN, `Bearer ${REDACTED}`)
    .replace(AUTHORIZATION_PATTERN, `$1${REDACTED}`);
}
