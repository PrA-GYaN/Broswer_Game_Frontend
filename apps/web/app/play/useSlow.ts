import { useEffect, useState } from "react";

export const WAKING_UP = "The game server may be waking up. That can take up to a minute.";

/** True once `waiting` has been true for 5 s. */
export function useSlow(waiting = true): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting]);
  return slow;
}
