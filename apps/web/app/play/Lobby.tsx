import type { JoinTarget } from "@arena/game-client";
import { DISPLAY_NAME_MAX, DISPLAY_NAME_MIN, FPS_MODE, NameRefusedError, refusalOfJoin, roomCodeSchema, type GameMode, type Map3dId, type Refusal, type SignInProvider } from "@arena/game-client/access";
import { MAPS } from "@arena/game-client/guide";
import { useEffect, useRef, useState } from "react";
import { CAN_SIGN_IN, SignInButtons } from "../../components/SignInButtons";
import { SiteHeader } from "../../components/SiteHeader";
import { chosenMode, modeName, rememberMode } from "../../lib/modes";
import { access } from "../../lib/player-access";
import { startSignIn, usePlayer } from "../../lib/sign-in";
import { chosenWeapon, rememberWeapon, weaponsOf } from "../../lib/weapons";
import { ModePicker } from "./ModePicker";
import type { Choice } from "./PlayScreen";
import { WeaponPicker } from "./WeaponPicker";
import { refusalText } from "./refusals";
import { WAKING_UP, useSlow } from "../../lib/useSlow";
import styles from "./play.module.css";

/** Before a match: the player's name, and which room to play in (F5-T04, F5-T06, F5-T07). */
export function Lobby({ invitation, onJoin }: { invitation: string; onJoin: (choice: Choice) => void }) {
  const { player, setPlayer, signInFailed } = usePlayer(() => access.known);
  /** What the player has typed. Undefined or empty: they keep the name they have. */
  const [typedName, setTypedName] = useState<string>();
  const [nameProblem, setNameProblem] = useState<string>();
  /** Undefined: nothing has been tried since the player came here. */
  const [refusal, setRefusal] = useState<Refusal | "none">();
  const [mode, setMode] = useState(chosenMode);
  /** Of the private room they are invited to, once the server has said so. */
  const [invitedMode, setInvitedMode] = useState<GameMode>();
  const [weapon, setWeapon] = useState(() => chosenWeapon(mode));
  const [bots, setBots] = useState(false);
  /** Of a private room in 3D. Undefined: the server draws one. */
  const [map, setMap] = useState<Map3dId>();
  const [code, setCode] = useState(invitation);
  const [codeProblem, setCodeProblem] = useState(() => (invitation && !roomCodeSchema.safeParse(invitation).success ? CODE_HINT : undefined));
  const [busy, setBusy] = useState(false);
  const slow = useSlow(busy);
  const nameField = useRef<HTMLInputElement>(null);
  const invited = roomCodeSchema.safeParse(invitation);
  const invitedCode = invited.data;

  /** A weapon that the new mode doesn't have is replaced. */
  const armFor = (next: GameMode) => setWeapon((held) => (weaponsOf(next).includes(held) ? held : chosenWeapon(next)));
  const pickMode = (next: GameMode) => {
    setMode(next);
    armFor(next);
  };

  // Which weapons there are depends on the room. If it can't be asked now, joining will say why.
  useEffect(() => {
    if (!invitedCode) return;
    let gone = false;
    access.findRoom(invitedCode).then(
      (room) => {
        if (gone) return;
        setInvitedMode(room.mode);
        armFor(room.mode);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [invitedCode]);

  /** Runs something that asks the server, and shows what goes wrong. */
  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setNameProblem(undefined);
    setRefusal("none");
    try {
      await action();
    } catch (error) {
      if (error instanceof NameRefusedError) {
        setNameProblem(error.message);
        nameField.current?.focus();
      } else setRefusal(refusalOfJoin(error));
    } finally {
      setBusy(false);
    }
  }

  const join = (target: JoinTarget) =>
    attempt(async () => {
      await access.setName(typedName || (await access.player()).name);
      rememberWeapon(weapon);
      if (target.kind !== "code") rememberMode(mode);
      if (target.kind !== "code") onJoin({ target, mode });
      else onJoin(invitedMode && target.code === invitedCode ? { target, mode: invitedMode } : { target });
    });

  const joinByCode = () => {
    const parsed = roomCodeSchema.safeParse(code);
    setCodeProblem(parsed.success ? undefined : CODE_HINT);
    if (parsed.success) void join({ kind: "code", code: parsed.data });
  };

  const signIn = (provider: SignInProvider) =>
    attempt(() => startSignIn(provider));

  const shown = refusal ?? (signInFailed ? ({ reason: "unauthorized" } as const) : "none");
  const problem = shown === "none" ? undefined : refusalText(shown);
  return (
    <div className={styles.lobby}>
      <SiteHeader />
      <main className={styles.lobbyMain} data-status="lobby">
        <h1>{invited.success ? "You’re invited to a private room" : "Get ready to play"}</h1>

        {problem && (
          <div className={styles.problem} role="alert">
            <strong>{problem.title}</strong>
            <p>{problem.text}</p>
          </div>
        )}

        <div className={styles.lobbyGrid}>
          <div className={styles.loadout}>
            {invitedCode ? invitedMode && <p className={styles.roomMode}>This room plays {modeName(invitedMode)}.</p> : <ModePicker value={mode} onPick={pickMode} />}
            <WeaponPicker mode={invitedCode ? (invitedMode ?? mode) : mode} value={weapon} onPick={setWeapon} />
          </div>

          <div className={styles.side}>
            <form
              className={styles.card}
              onSubmit={(event) => {
                event.preventDefault();
                void join(invited.success ? { kind: "code", code: invited.data } : { kind: "public" });
              }}
            >
              <label htmlFor="name">Your name</label>
              <input
                id="name"
                ref={nameField}
                className={styles.field}
                value={typedName ?? player?.name ?? ""}
                placeholder="Guest"
                autoComplete="nickname"
                spellCheck={false}
                aria-invalid={nameProblem !== undefined}
                aria-describedby="name-note"
                // From here on the field is theirs: a guest name that arrives late must not end up in what they type.
                onFocus={(event) => setTypedName(event.target.value)}
                onBlur={(event) => event.target.value === "" && setTypedName(undefined)}
                onChange={(event) => setTypedName(event.target.value)}
              />
              <p id="name-note" className={nameProblem ? styles.warning : styles.note} role={nameProblem ? "alert" : undefined}>
                {nameProblem ?? `${DISPLAY_NAME_MIN} to ${DISPLAY_NAME_MAX} letters, digits, spaces, _ or -`}
              </p>
              <button className="button large" disabled={busy}>
                {invited.success ? `Join room ${invited.data}` : "Play now"}
              </button>
              {invited.success && (
                <button type="button" className={styles.quiet} disabled={busy} onClick={() => void join({ kind: "public" })}>
                  Play in the public arena instead
                </button>
              )}
              {busy && (
                <div role="status" className={styles.busy}>
                  <div className="busyLine" />
                  {slow ? WAKING_UP : "One moment…"}
                </div>
              )}
            </form>

            {!invited.success && (
              <section className={styles.card} aria-labelledby="private">
                <h2 id="private">Play with friends</h2>
                <label className={styles.check}>
                  <input type="checkbox" checked={bots} onChange={(event) => setBots(event.target.checked)} /> Fill the room with bots
                </label>
                <p className={styles.note}>{bots ? "The match starts about 15 seconds after you create the room, so have your friends ready." : "The match starts once a second player has joined."}</p>
                {mode === FPS_MODE && (
                  <label className={styles.mapChoice}>
                    Map
                    <img src={`/art/${map === "citadel-01" ? "citadel" : map ? "arena" : "maps"}.webp`} alt="" width={1120} height={630} />
                    <select className={styles.field} value={map ?? ""} onChange={(event) => setMap(MAPS.find(({ id }) => id === event.target.value)?.id)}>
                      <option value="">Any</option>
                      {MAPS.map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button className="button outline" disabled={busy} onClick={() => void join({ kind: "host", bots, map: mode === FPS_MODE ? map : undefined })}>
                  Create a private room
                </button>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    joinByCode();
                  }}
                >
                  <label htmlFor="code">Have a room code?</label>
                  <div className={styles.row}>
                    <input
                      id="code"
                      className={styles.field}
                      value={code}
                      placeholder="ABC234"
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      aria-invalid={codeProblem !== undefined}
                      aria-describedby={codeProblem ? "code-note" : undefined}
                      onChange={(event) => setCode(event.target.value)}
                    />
                    <button className="button outline" disabled={busy}>
                      Join
                    </button>
                  </div>
                  {codeProblem && (
                    <p id="code-note" className={styles.warning} role="alert">
                      {codeProblem}
                    </p>
                  )}
                </form>
              </section>
            )}

            {player?.account ? (
              <button
                className={styles.quiet}
                disabled={busy}
                onClick={() =>
                  void attempt(async () => {
                    await access.signOut();
                    setTypedName(undefined);
                    setPlayer(await access.player());
                  })
                }
              >
                Sign out
              </button>
            ) : (
              CAN_SIGN_IN && (
                <section className={styles.card} aria-label="Account">
                  <p className={styles.note}>Sign in to keep your matches and rating, and to appear on the leaderboard.</p>
                  <SignInButtons disabled={busy} onSignIn={(provider) => void signIn(provider)} />
                </section>
              )
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

const CODE_HINT = "A room code has 6 letters and digits. Check it for typing mistakes.";
