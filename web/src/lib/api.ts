/* The server over HTTP. Every refusal of it is `{detail: {code, reason, fix}}`. */
import { config } from './config';

export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    reason: string,
    readonly fix?: string | null,
    /** The problems of a refusal that lists them (422): each with where it is. */
    readonly problems: { where: string; message: string; code?: string }[] = [],
    /** The sites a refusal asks the person about (`watch.site`). */
    readonly sites: string[] = [],
  ) {
    super(reason);
  }
}

export interface Ask {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

const isProblem = (p: unknown): p is { where?: unknown; code?: unknown; message: string } =>
  !!p && typeof p === 'object' && typeof (p as { message?: unknown }).message === 'string';

let signedOut = () => {};
/** Called when the server no longer knows who asks. */
export const onSignedOut = (tell: () => void) => void (signedOut = tell);

/** One request; a refusal is thrown in the server's own words. */
export async function send(path: string, { method, json, body, headers, signal }: Ask = {}): Promise<Response> {
  let answer: Response;
  try {
    answer = await fetch(config().server + path, {
      method: method ?? (json !== undefined || body ? 'POST' : 'GET'),
      headers: { ...(json !== undefined && { 'content-type': 'application/json' }), ...headers },
      body: json === undefined ? body : JSON.stringify(json),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Refused(0, 'offline', 'The server can’t be reached right now.');
  }
  if (answer.ok) return answer;
  if (answer.status === 401 && path !== '/me') signedOut();
  const said: { code?: unknown; reason?: unknown; fix?: unknown; problems?: unknown; sites?: unknown } | undefined = (await answer.json().catch(() => null))?.detail;
  throw new Refused(
    answer.status,
    typeof said?.code === 'string' ? said.code : 'http',
    typeof said?.reason === 'string' ? said.reason : `The server answered with an error (${answer.status}).`,
    typeof said?.fix === 'string' ? said.fix : null,
    Array.isArray(said?.problems) ? said.problems.filter(isProblem).map(p => ({ where: String(p.where ?? ''), message: p.message, ...(typeof p.code === 'string' && { code: p.code })})) : [],
    Array.isArray(said?.sites) ? said.sites.filter((s): s is string => typeof s === 'string') : [],
  );
}

export async function call<T>(path: string, ask?: Ask): Promise<T> {
  const answer = await send(path, ask);
  return (answer.status === 204 ? undefined : await answer.json()) as T;
}

/** Why something did not work, for a person. */
export const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
