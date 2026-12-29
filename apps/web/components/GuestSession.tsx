"use client";

import { useEffect } from "react";

/** Makes a new visitor a guest as soon as they open the site, so that they don't wait for it later (F5-T03). */
export function GuestSession() {
  useEffect(() => {
    void import("../lib/player-access")
      .then(({ access }) => access.player())
      // Not needed yet. /play tries again, and says what is wrong.
      .catch(() => undefined);
  }, []);
  return null;
}
