import { useCallback, useEffect, useRef, useState } from 'react';

export type Mode = 'real' | 'demo';

export class ApiError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** GET without a body, POST with one. `path` is relative to /api/. */
export async function request<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError('The app is not answering. Check that it is still running.', 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    if (res.status === 401 && path !== 'login') window.dispatchEvent(new Event('signed-out'));
    throw new ApiError(data.error ?? 'Something went wrong.', res.status, data.code ?? null);
  }
  return data as T;
}

/** Loads a GET path and keeps the last result on screen while a new one loads. Pass null to wait. */
export function useLoad<T>(path: string | null, version = 0) {
  const [state, set] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const turn = useRef(0);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (path === null) return;
    const mine = ++turn.current;
    set((s) => ({ ...s, loading: true }));
    request<T>(path).then(
      (data) => mine === turn.current && set({ data, error: null, loading: false }),
      (e: Error) => mine === turn.current && set((s) => ({ ...s, error: e.message, loading: false })),
    );
  }, [path, version, again]);
  return { ...state, reload: useCallback(() => setAgain((n) => n + 1), []) };
}
