"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { access } from "../lib/player-access";

const never = () => () => undefined;

/** The name of the game and the links to its pages. An account also gets the one to its profile. */
export function SiteHeader() {
  const username = useSyncExternalStore(never, () => access.known?.username, () => undefined);
  const here = usePathname();
  const links = [["/play", "Play"], ["/leaderboard", "Leaderboard"], ...(username ? [[`/u/${username}`, "Your profile"] as const] : [])] as const;
  return (
    <header className="siteHeader">
      <Link href="/" className="brand" aria-label="Home">
        <Mark />
        Project Arena
      </Link>
      <nav aria-label="Site">
        {links.map(([href, text]) => (
          <Link key={href} href={href} aria-current={href === here ? "page" : undefined}>
            {text}
          </Link>
        ))}
      </nav>
    </header>
  );
}

/** A gate with battlements, as in app/icon.svg. */
function Mark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#c5431f" />
      <path d="M6 25V11h4v3h3v-3h6v3h3v-3h4v14h-7v-4a3 3 0 0 0-6 0v4z" fill="#f6efe2" />
    </svg>
  );
}

export function SiteFooter() {
  return (
    <footer className="siteFooter">
      <p>Project Arena runs in your browser, with nothing to install.</p>
    </footer>
  );
}
