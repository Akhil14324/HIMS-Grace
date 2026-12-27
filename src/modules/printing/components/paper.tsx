import Link from "next/link";

import { PrintButton } from "@/modules/patients/components/print-button";

import type { Letterhead } from "../service";

/** The page every printed document sits on: letterhead, Duplicate mark, content, footer. */
export function Paper({ letterhead, title, copy = 1, mark, back, wide = false, children }: {
  letterhead: Letterhead;
  title: string;
  copy?: number;
  /** Provisional, Interim or Corrected. */
  mark?: string;
  back: { href: string; label: string };
  /** Sideways, for a table with many columns. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  const stamp = [mark, copy > 1 ? "Duplicate" : null].filter(Boolean).join(" · ");
  return (
    <main className="min-h-screen bg-white p-6 text-black print:min-h-0 print:p-0">
      <div className="mb-6 flex flex-wrap items-center gap-4 text-sm print:hidden">
        <PrintButton />
        <Link className="underline" href={back.href}>{back.label}</Link>
        <span>To save a file, choose &quot;Save as PDF&quot; as the printer. Fictional data only.</span>
      </div>
      {wide && <style>{"@page { size: A4 landscape; margin: 10mm; }"}</style>}
      <article aria-label={title} className={`relative mx-auto space-y-4 text-sm ${wide ? "max-w-[277mm]" : "max-w-[190mm]"}`}>
        <header className="border-b border-black pb-3 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- served to this person only */}
          {letterhead.logoId && <img src={`/api/images/${letterhead.logoId}`} alt="" className="mx-auto mb-1 h-16 max-w-60 object-contain" />}
          <p className="text-lg font-semibold">{letterhead.hospital}</p>
          <p>{[letterhead.branch, letterhead.address, letterhead.phone].filter(Boolean).join(" · ")}</p>
          {letterhead.gstin && <p>GSTIN {letterhead.gstin}</p>}
          {letterhead.header && <p className="whitespace-pre-wrap">{letterhead.header}</p>}
          <h1 className="mt-2 font-semibold uppercase tracking-wide">{title}</h1>
          {stamp && <p className="font-semibold uppercase">{stamp}</p>}
        </header>
        {children}
        {letterhead.footer && <footer className="whitespace-pre-wrap border-t border-black pt-2 text-xs">{letterhead.footer}</footer>}
      </article>
    </main>
  );
}
