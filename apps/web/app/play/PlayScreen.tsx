"use client";

import type { JoinTarget } from "@arena/game-client";
import { roomCodeSchema, type GameMode } from "@arena/game-client/access";
import { useState } from "react";
import { access } from "../../lib/player-access";
import { rememberedWeapon } from "../../lib/weapons";
import { GameScreen } from "./GameScreen";
import { Lobby } from "./Lobby";

/** What the player has asked for. The mode of a room code is only known once the server has been asked. */
export interface Choice {
  readonly target: JoinTarget;
  readonly mode?: GameMode;
}

/** The lobby, and then the game (PAGE-02). */
export function PlayScreen() {
  const [invitation, setInvitation] = useState(() => new URLSearchParams(window.location.search).get("room") ?? "");
  const [choice, setChoice] = useState<Choice | undefined>(() => {
    // Somebody who already has a name, and a weapon, goes straight into the room of the link (F5 AC4).
    const code = roomCodeSchema.safeParse(invitation);
    const returning = new URLSearchParams(window.location.search).has("signin");
    return code.success && access.known?.named && rememberedWeapon() && !returning ? { target: { kind: "code", code: code.data } } : undefined;
  });

  if (!choice) return <Lobby invitation={invitation} onJoin={setChoice} />;
  return (
    <GameScreen
      choice={choice}
      onLeave={() => {
        // The room of the link has had its match, or doesn't let us in.
        const url = new URL(window.location.href);
        url.searchParams.delete("room");
        window.history.replaceState(null, "", url);
        setInvitation("");
        setChoice(undefined);
      }}
    />
  );
}
