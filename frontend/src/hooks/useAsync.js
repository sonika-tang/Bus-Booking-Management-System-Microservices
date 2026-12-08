import { useCallback, useEffect, useEffectEvent, useState } from 'react';

export function useAsync(loader, deps) {
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([...deps, attempt]);
  const [result, setResult] = useState({ key: null, data: undefined, error: null });
  const load = useEffectEvent(() => loader());

  useEffect(() => {
    let active = true;
    load().then(
      (data) => active && setResult({ key, data, error: null }),
      (error) => active && setResult({ key, data: undefined, error }),
    );
    return () => {
      active = false;
    };
  }, [key]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const setData = useCallback((data) => setResult((previous) => ({ ...previous, data, error: null })), []);

  const current = result.key === key;
  return {
    data: current ? result.data : undefined,
    error: current ? result.error : null,
    loading: !current,
    reload,
    setData,
  };
}
