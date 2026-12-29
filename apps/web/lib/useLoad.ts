import { refusalOfJoin, type Refusal } from "@arena/game-client/access";
import { useEffect, useRef, useState } from "react";

export type Loaded<T> = { readonly status: "loading" } | { readonly status: "failed"; readonly refusal: Refusal } | { readonly status: "loaded"; readonly data: T };

const LOADING = { status: "loading" } as const;

/** Loads something when the page opens, again when `key` changes, and on `retry`. */
export function useLoad<T>(key: string, load: () => Promise<T>): { readonly result: Loaded<T>; readonly retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ readonly of: string; readonly result: Loaded<T> }>();
  const latest = useRef(load);
  useEffect(() => void (latest.current = load));
  const wanted = `${attempt} ${key}`;

  useEffect(() => {
    let outdated = false;
    const settle = (result: Loaded<T>) => void (outdated || setSettled({ of: wanted, result }));
    latest.current().then(
      (data) => settle({ status: "loaded", data }),
      (error: unknown) => settle({ status: "failed", refusal: refusalOfJoin(error) }),
    );
    return () => void (outdated = true);
  }, [wanted]);

  return { result: settled?.of === wanted ? settled.result : LOADING, retry: () => setAttempt((n) => n + 1) };
}
