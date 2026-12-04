const INVITE_PATH = /^\/*invite\/accept\/?$/;

/** The invite token of a link opened while signed out; kept until the user is in the app. */
let pending: string | null = null;

/** Reads the token of an `invite/accept?token=` path and keeps it; other paths are ignored. */
export function rememberInviteFromPath(path: string): void {
  const [route, query = ''] = path.split('?');
  if (route === undefined || !INVITE_PATH.test(route)) {
    return;
  }
  const token = new URLSearchParams(query.split('#')[0]).get('token');
  if (token !== null && token.trim() !== '') {
    pending = token;
  }
}

export function peekPendingInvite(): string | null {
  return pending;
}

export function clearPendingInvite(): void {
  pending = null;
}
