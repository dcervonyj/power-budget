import { HttpError } from '../../../../../../../shared-app/src/infrastructure/api-client/HttpError.js';

export interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly body?: unknown;
}

/** The HttpClient the real CategoriesApi runs on in the screen tests: records, then answers from a queue. */
export const requests: RecordedRequest[] = [];
const answers: Array<() => unknown> = [];

export function answerWith(body: unknown): void {
  answers.push(() => body);
}

/** An answer the test releases by hand, to make two requests overlap. */
export function answerLater(): (body: unknown) => void {
  let release: (body: unknown) => void = () => undefined;
  const gate = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  answers.push(() => gate);

  return release;
}

/** A refusal the test releases by hand, to make a failing request overlap a later one. */
export function failLater(status: number, data: unknown): () => void {
  let refuse: () => void = () => undefined;
  const gate = new Promise<never>((_, reject) => {
    refuse = () => {
      reject(
        new HttpError(
          'Request failed',
          'ERR_BAD_REQUEST',
          { url: '', method: '' },
          { status, data },
        ),
      );
    };
  });
  answers.push(() => gate);

  return refuse;
}

export function failWith(status: number, data: unknown): void {
  answers.push(() => {
    throw new HttpError(
      'Request failed',
      'ERR_BAD_REQUEST',
      { url: '', method: '' },
      { status, data },
    );
  });
}

/** A dropped connection: no response at all. */
export function failOffline(): void {
  answers.push(() => {
    throw new HttpError('Network Error', 'ERR_NETWORK', { url: '', method: '' });
  });
}

export function reset(): void {
  requests.length = 0;
  answers.length = 0;
}

async function next(
  request: RecordedRequest,
): Promise<{ data: unknown; status: number; headers: object }> {
  requests.push(request);
  const answer = answers.shift();
  if (answer === undefined) {
    throw new Error(`no answer queued for ${request.method} ${request.url}`);
  }

  return { data: await answer(), status: 200, headers: {} };
}

export const http = {
  get: async (url: string) => next({ method: 'GET', url }),
  post: async (url: string, body: unknown) => next({ method: 'POST', url, body }),
  put: async (url: string, body: unknown) => next({ method: 'PUT', url, body }),
  patch: async (url: string, body: unknown) => next({ method: 'PATCH', url, body }),
};
