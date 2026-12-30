import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "../components/SiteHeader";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="page">
        <h1>There’s nothing here</h1>
        <p className="lead">This page doesn’t exist, or it has moved. Check the address for typing mistakes.</p>
        <Link className="button" href="/">
          Go to the home page
        </Link>
      </main>
      <SiteFooter />
    </>
  );
}
