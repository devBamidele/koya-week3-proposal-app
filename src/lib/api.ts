// Calls to our own /api functions, with the signed-in user's token. Every failure comes back as
// { message, action, step } so the screen can say what failed and what to do.
import { supabase } from './supabase';

export interface ApiFailure {
  message: string;
  action: string;
  step: string;
  status: number;
  logged?: boolean | null;
  /** Set when the server refused a duplicate: the proposal that already exists. */
  existing?: { id: string; ref: string; status: string };
}

export class ApiError extends Error {
  constructor(public failure: ApiFailure) {
    super(failure.message);
  }
}

/** Failure drills only: sessionStorage 'koya-fault' (e.g. "pdf" or "send") is sent as a header; the server ignores it unless drills are switched on. */
function faultHeader(): Record<string, string> {
  const f = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('koya-fault') : null;
  return f ? { 'X-Koya-Fault': f } : {};
}

export async function api<T = Record<string, unknown>>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const { data } = supabase ? await supabase.auth.getSession() : { data: { session: null } };
  const token = data.session?.access_token;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...faultHeader() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError({ message: 'Could not reach the server.', action: 'Check your connection and try again.', step: 'network', status: 0 });
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    /* empty or non-JSON body, handled below */
  }
  if (!res.ok) {
    const e = (json as { error?: Partial<ApiFailure> } | null)?.error;
    throw new ApiError({
      message: e?.message ?? (res.status === 504 ? 'The server took too long to answer.' : `The server answered ${res.status}.`),
      action: e?.action ?? 'Try again. Nothing was changed unless the page says so.',
      step: e?.step ?? 'server',
      status: res.status,
      logged: e?.logged,
      existing: e?.existing,
    });
  }
  return json as T;
}
