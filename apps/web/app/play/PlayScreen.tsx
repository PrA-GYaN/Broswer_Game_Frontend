"use client";

import type { JoinTarget } from "@arena/game-client";
import { roomCodeSchema } from "@arena/game-client/access";
import { useState } from "react";
import { access } from "../../lib/player-access";
import { rememberedWeapon } from "../../lib/weapons";
import { GameScreen } from "./GameScreen";
import { Lobby } from "./Lobby";

/** The lobby, and then the game (PAGE-02). */
export function PlayScreen() {
  const [invitation, setInvitation] = useState(() => new URLSearchParams(window.location.search).get("room") ?? "");
  const [target, setTarget] = useState<JoinTarget | undefined>(() => {
    // Somebody who already has a name, and a weapon, goes straight into the room of the link (F5 AC4).
    const code = roomCodeSchema.safeParse(invitation);
    const returning = new URLSearchParams(window.location.search).has("signin");
    return code.success && access.known?.named && rememberedWeapon() && !returning ? { kind: "code", code: code.data } : undefined;
  });

  if (!target) return <Lobby invitation={invitation} onJoin={setTarget} />;
  return (
    <GameScreen
      target={target}
      onLeave={() => {
        // The room of the link has had its match, or doesn't let us in.
        const url = new URL(window.location.href);
        url.searchParams.delete("room");
        window.history.replaceState(null, "", url);
        setInvitation("");
        setTarget(undefined);
      }}
    />
  );
}
