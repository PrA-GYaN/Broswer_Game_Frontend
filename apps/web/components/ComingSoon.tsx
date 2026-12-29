import Link from "next/link";

/** A route whose content needs accounts and stored results (Sprint F6). */
export function ComingSoon({ title, children }: { title: string; children: string }) {
  return (
    <main className="page">
      <h1>{title}</h1>
      <p className="lead">{children}</p>
      <nav>
        <Link href="/play">Play</Link>
        <Link href="/">Home</Link>
      </nav>
    </main>
  );
}
