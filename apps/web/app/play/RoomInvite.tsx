import { roomSharePath } from "@arena/game-client/access";
import { useState } from "react";
import styles from "./play.module.css";

/** The link that lets friends into a private room, until its match starts (F5-T07). */
export function RoomInvite({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}${roomSharePath(code)}`;
  return (
    <section className={styles.invite} aria-label="Invite friends">
      <p>
        Room code <strong data-testid="room-code">{code}</strong>
      </p>
      <div className={styles.row}>
        <input className={styles.field} readOnly value={link} aria-label="Link to this room" onFocus={(event) => event.target.select()} />
        <button
          className="button"
          onClick={() =>
            // Without the permission, the link can still be selected and copied by hand.
            void navigator.clipboard.writeText(link).then(
              () => setCopied(true),
              () => undefined,
            )
          }
        >
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
    </section>
  );
}
