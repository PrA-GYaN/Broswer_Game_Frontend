import type { JoinTarget } from "@arena/game-client";
import { DISPLAY_NAME_MAX, DISPLAY_NAME_MIN, NameRefusedError, refusalOfJoin, roomCodeSchema, type Player, type Refusal, type SignInProvider } from "@arena/game-client/access";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { access } from "../../lib/player-access";
import { enabledProviders } from "../../lib/sign-in-providers";
import { refusalText } from "./refusals";
import { WAKING_UP, useSlow } from "./useSlow";
import styles from "./play.module.css";

const PROVIDERS = enabledProviders(process.env.NEXT_PUBLIC_SIGN_IN_PROVIDERS);
const PROVIDER_NAMES: Record<SignInProvider, string> = { google: "Google", github: "GitHub" };

/** Before a match: the player's name, and which room to play in (F5-T04, F5-T06, F5-T07). */
export function Lobby({ invitation, onJoin }: { invitation: string; onJoin: (target: JoinTarget) => void }) {
  const [player, setPlayer] = useState<Player | undefined>(() => access.known);
  /** What the player has typed. Undefined or empty: they keep the name they have. */
  const [typedName, setTypedName] = useState<string>();
  const [nameProblem, setNameProblem] = useState<string>();
  const [refusal, setRefusal] = useState<Refusal>();
  const [bots, setBots] = useState(false);
  const [code, setCode] = useState(invitation);
  const [codeProblem, setCodeProblem] = useState(() => (invitation && !roomCodeSchema.safeParse(invitation).success ? CODE_HINT : undefined));
  const [busy, setBusy] = useState(false);
  const slow = useSlow(busy);
  const nameField = useRef<HTMLInputElement>(null);
  const invited = roomCodeSchema.safeParse(invitation);

  useEffect(() => {
    let gone = false;
    const show = (found: Player) => void (gone || setPlayer(found));
    const url = new URL(window.location.href);
    const signIn = url.searchParams.get("signin");
    if (!signIn) {
      // If it fails, joining tries again and shows why.
      access.player().then(show, () => undefined);
    } else {
      // Better Auth adds its error to the address after a failed sign-in.
      const done = signIn === "done" && !url.searchParams.has("error") ? access.completeSignIn() : Promise.reject(new Error("The sign-in was not completed."));
      done
        .then(show, () => {
          if (gone) return;
          setRefusal({ reason: "unauthorized" });
          access.player().then(show, () => undefined);
        })
        .finally(() => {
          if (gone) return;
          for (const name of ["signin", "error", "error_description"]) url.searchParams.delete(name);
          window.history.replaceState(null, "", url);
        });
    }
    return () => void (gone = true);
  }, []);

  /** Runs something that asks the server, and shows what goes wrong. */
  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setNameProblem(undefined);
    setRefusal(undefined);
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
      onJoin(target);
    });

  const joinByCode = () => {
    const parsed = roomCodeSchema.safeParse(code);
    setCodeProblem(parsed.success ? undefined : CODE_HINT);
    if (parsed.success) void join({ kind: "code", code: parsed.data });
  };

  const signIn = (provider: SignInProvider) =>
    attempt(async () => {
      const back = (result: string) => `/play?${new URLSearchParams({ ...(invited.success && { room: invited.data }), signin: result })}`;
      window.location.assign(await access.signInUrl(provider, back("done"), back("failed")));
    });

  const problem = refusal && refusalText(refusal);
  return (
    <main className={styles.lobby} data-status="lobby">
      <div className={styles.lobbyPanel}>
        <h1>{invited.success ? "You’re invited to a private room" : "Play"}</h1>

        {problem && (
          <div className={styles.problem} role="alert">
            <strong>{problem.title}</strong>
            <p>{problem.text}</p>
          </div>
        )}

        <form
          className={styles.section}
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
          <button className="button" disabled={busy}>
            {invited.success ? `Join room ${invited.data}` : "Play now"}
          </button>
          {invited.success && (
            <button type="button" className={styles.quiet} disabled={busy} onClick={() => void join({ kind: "public" })}>
              Play in the public arena instead
            </button>
          )}
          {busy && <p role="status">{slow ? WAKING_UP : "One moment…"}</p>}
        </form>

        {!invited.success && (
          <section className={styles.section} aria-labelledby="private">
            <h2 id="private">Play with friends</h2>
            <label className={styles.check}>
              <input type="checkbox" checked={bots} onChange={(event) => setBots(event.target.checked)} /> Fill the room with bots
            </label>
            <p className={styles.note}>{bots ? "The match starts about 15 seconds after you create the room, so have your friends ready." : "The match starts once a second player has joined."}</p>
            <button className={styles.secondary} disabled={busy} onClick={() => void join({ kind: "host", bots })}>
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
                <button className={styles.secondary} disabled={busy}>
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
          PROVIDERS.length > 0 && (
            <div className={styles.row}>
              {PROVIDERS.map((provider) => (
                <button key={provider} className={styles.secondary} disabled={busy} onClick={() => void signIn(provider)}>
                  Sign in with {PROVIDER_NAMES[provider]}
                </button>
              ))}
            </div>
          )
        )}
        <Link href="/">Home</Link>
      </div>
    </main>
  );
}

const CODE_HINT = "A room code has 6 letters and digits. Check it for typing mistakes.";
