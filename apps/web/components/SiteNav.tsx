"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { access } from "../lib/player-access";

const never = () => () => undefined;

/** The links to the other pages. An account also gets the one to its profile. */
export function SiteNav() {
  const username = useSyncExternalStore(never, () => access.known?.username, () => undefined);
  const here = usePathname();
  const links = [["/", "Home"], ["/play", "Play"], ["/leaderboard", "Leaderboard"], ...(username ? [[`/u/${username}`, "Your profile"] as const] : [])] as const;
  return (
    <nav aria-label="Site">
      {links
        // The home page has its Play button.
        .filter(([href]) => href !== here && !(here === "/" && href === "/play"))
        .map(([href, text]) => (
          <Link key={href} href={href}>
            {text}
          </Link>
        ))}
    </nav>
  );
}
