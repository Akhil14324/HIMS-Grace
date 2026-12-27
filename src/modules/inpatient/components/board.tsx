/** Beds by ward. Each bed is a link that opens its panel, so that 200 beds stay light. */
import { Ban, BedDouble, Bookmark, LogOut, Sparkles, UserRound, type LucideIcon } from "lucide-react";
import Link from "next/link";

import { dayNumber, STANDING_LABEL, STANDINGS, type Standing } from "../policy";
import type { BoardBed } from "../service";

/** Word, icon and colour together: never colour alone. */
const LOOK: Record<Standing, { icon: LucideIcon; tone: string; edge: string }> = {
  VACANT: { icon: BedDouble, tone: "text-emerald-700 dark:text-emerald-400", edge: "border-l-emerald-500" },
  OCCUPIED: { icon: UserRound, tone: "text-primary", edge: "border-l-primary" },
  DISCHARGE_PLANNED: { icon: LogOut, tone: "text-violet-700 dark:text-violet-400", edge: "border-l-violet-500" },
  RESERVED: { icon: Bookmark, tone: "text-amber-700 dark:text-amber-400", edge: "border-l-amber-500" },
  CLEANING: { icon: Sparkles, tone: "text-sky-700 dark:text-sky-400", edge: "border-l-sky-500" },
  OUT_OF_USE: { icon: Ban, tone: "text-muted-foreground", edge: "border-l-muted-foreground" },
};

export function StandingMark({ standing }: { standing: Standing }) {
  const { icon: Icon, tone } = LOOK[standing];
  return <span className={`inline-flex items-center gap-1 text-xs font-medium ${tone}`}><Icon aria-hidden className="size-3.5 shrink-0" />{STANDING_LABEL[standing]}</span>;
}

/** A date without a time, such as the expected discharge. */
export const dayIn = (day: Date) => day.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export function Counts({ counts }: { counts: Record<Standing, number> }) {
  return (
    <dl aria-label="Beds by state" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {STANDINGS.map((s) => (
        <div key={s} className={`flex flex-col rounded-lg border border-l-4 bg-card px-3 py-2 ${LOOK[s].edge}`}>
          <dt><StandingMark standing={s} /></dt>
          <dd className="text-xl font-semibold tabular-nums">{counts[s]}</dd>
        </div>
      ))}
    </dl>
  );
}

function Tile({ bed, href, selected, now }: { bed: BoardBed; href: string; selected: boolean; now: Date }) {
  return (
    <li>
      <Link
        href={href} scroll={false} aria-current={selected ? "true" : undefined}
        className={`flex h-full min-h-24 flex-col gap-0.5 rounded-lg border border-l-4 bg-card p-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring ${LOOK[bed.standing].edge} ${selected ? "ring-2 ring-ring" : ""}`}
      >
        <span className="flex items-baseline justify-between gap-2">
          <span className="font-semibold">{bed.code}</span>
          <span className="truncate text-xs text-muted-foreground">{bed.bedType.name}</span>
        </span>
        <StandingMark standing={bed.standing} />
        {bed.stay ? (
          <>
            <span className="truncate font-medium">{bed.stay.patient.name}</span>
            <span className="truncate text-xs text-muted-foreground">{bed.stay.doctor} · day {dayNumber(bed.stay.admittedAt, now)}</span>
            {bed.stay.expectedDischargeOn && <span className="text-xs text-muted-foreground">Expected out {dayIn(bed.stay.expectedDischargeOn)}</span>}
          </>
        ) : bed.occupied && <span className="text-xs text-muted-foreground">Not open to your role</span>}
      </Link>
    </li>
  );
}

export function Board({ beds, now, selected, linkTo }: { beds: BoardBed[]; now: Date; selected?: string; linkTo: (bedId: string) => string }) {
  const wards = [...new Map(beds.map((b) => [b.ward.id, b.ward.name])).entries()];
  return wards.map(([id, name]) => {
    const inWard = beds.filter((b) => b.ward.id === id);
    return (
      <section key={id} aria-label={name} className="flex flex-col gap-2">
        <h2 className="font-semibold">{name} <span className="text-sm font-normal text-muted-foreground">{inWard.filter((b) => b.standing === "VACANT").length} of {inWard.length} vacant</span></h2>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {inWard.map((b) => <Tile key={b.id} bed={b} href={linkTo(b.id)} selected={b.id === selected} now={now} />)}
        </ul>
      </section>
    );
  });
}
