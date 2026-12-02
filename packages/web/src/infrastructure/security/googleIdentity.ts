/**
 * Google Identity Services (GIS) loader and a narrow typed view of `window.google`
 * (REQ-001). The script is loaded only when the API reports Google sign-in as on.
 */
export const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

export interface GoogleCredentialResponse {
  readonly credential?: string;
}

export interface GoogleIdInitOptions {
  readonly client_id: string;
  readonly nonce: string;
  readonly callback: (response: GoogleCredentialResponse) => void;
  readonly auto_select: false;
}

export interface GoogleButtonOptions {
  readonly type: 'standard';
  readonly theme: 'outline';
  readonly size: 'large';
  readonly text: 'continue_with';
  readonly locale: string;
  readonly width: number;
}

export interface GoogleIdApi {
  initialize(options: GoogleIdInitOptions): void;
  renderButton(parent: HTMLElement, options: GoogleButtonOptions): void;
}

function isGoogleIdApi(value: unknown): value is GoogleIdApi {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'initialize') === 'function' &&
    typeof Reflect.get(value, 'renderButton') === 'function'
  );
}

/** `window.google.accounts.id`, or null while GIS is not loaded. */
export function readGoogleIdApi(): GoogleIdApi | null {
  const google: unknown = Reflect.get(window, 'google');
  const accounts: unknown =
    typeof google === 'object' && google !== null ? Reflect.get(google, 'accounts') : null;
  const id: unknown =
    typeof accounts === 'object' && accounts !== null ? Reflect.get(accounts, 'id') : null;

  return isGoogleIdApi(id) ? id : null;
}

let pending: Promise<GoogleIdApi> | null = null;

/** Adds the GIS script once and resolves with its API; rejects when the script fails to load. */
export function loadGoogleIdentity(): Promise<GoogleIdApi> {
  const ready = readGoogleIdApi();
  if (ready !== null) {
    return Promise.resolve(ready);
  }
  if (pending === null) {
    pending = injectScript();
  }

  return pending;
}

function injectScript(): Promise<GoogleIdApi> {
  return new Promise<GoogleIdApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.onload = (): void => {
      const api = readGoogleIdApi();
      if (api === null) {
        pending = null;
        reject(new Error('Google Identity Services did not initialise'));

        return;
      }
      resolve(api);
    };
    script.onerror = (): void => {
      pending = null;
      script.remove();
      reject(new Error('Google Identity Services failed to load'));
    };
    document.head.appendChild(script);
  });
}
