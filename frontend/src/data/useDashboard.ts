import { useEffect, useState } from 'react';

const REFRESH_MS = 15_000;

type LoadState<T> =
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'error' }
  | { kind: 'ready'; data: T; stale: boolean };

type Loader<T> = (signal: AbortSignal) => Promise<T | null>;

export function useDashboard<T>(load: Loader<T> | undefined, refresh = true) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ load: Loader<T>; state: LoadState<T> }>();

  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll(loader: Loader<T>) {
      try {
        const data = await loader(controller.signal);
        if (!controller.signal.aborted) {
          setResult({ load: loader, state: data === null ? { kind: 'empty' } : { kind: 'ready', data, stale: false } });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResult((previous) => ({
            load: loader,
            state: previous?.load === loader && previous.state.kind === 'ready'
              ? { ...previous.state, stale: true }
              : { kind: 'error' },
          }));
        }
      } finally {
        if (refresh && !controller.signal.aborted) timer = setTimeout(() => void poll(loader), REFRESH_MS);
      }
    }

    void poll(load);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, attempt, refresh]);

  const state: LoadState<T> = result && result.load === load ? result.state : { kind: 'loading' };
  return { state, retry: () => setAttempt((current) => current + 1) };
}
