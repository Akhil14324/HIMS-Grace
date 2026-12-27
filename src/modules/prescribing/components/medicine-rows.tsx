"use client";

import { useEffect, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { checkLines, findMedicines } from "../actions";
import {
  emptyLine, FOOD_LABEL, PATTERNS, quantityFor, readTiming, TIMES_OF_DAY, timesOf, type MedicineLine, type Pattern, type Warning,
} from "../policy";
import type { MedicineHit, PrescribingPlace } from "../service";

export interface MedicineChoices {
  routes: string[];
  units: string[];
}

const REASONS = ["Continuing the same medicine", "The benefit outweighs the risk", "Taken before without a problem", "The other medicine is being stopped"];
const box = "h-9 rounded-md border border-input bg-background px-2 text-sm font-normal";

/** Finds a medicine from the second letter. Arrow keys and Enter choose; a name not found can be typed in. */
function MedicineSearch({ onChoose }: { onChoose: (line: MedicineLine) => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<MedicineHit[]>([]);
  const [asked, setAsked] = useState("");
  const [at, setAt] = useState(0);
  const typed = query.trim();
  useEffect(() => {
    if (typed.length < 2) return;
    let old = false;
    const timer = setTimeout(async () => {
      const found = await findMedicines(typed);
      if (old) return;
      setHits(found);
      setAsked(typed);
      setAt(0);
    }, 200);
    return () => { old = true; clearTimeout(timer); };
  }, [typed]);
  const open = typed.length >= 2 && asked !== "";
  const choose = (hit: MedicineHit | null) => {
    if (hit && !hit.allowed) return;
    const form = hit?.form?.toLowerCase();
    onChoose(emptyLine(hit ? {
      itemId: hit.id, medicineName: hit.name, genericName: hit.genericName ?? "", route: hit.defaultRoute ?? (form === "tablet" || form === "capsule" ? "Oral" : ""),
      doseUnit: hit.defaultDoseUnit ?? hit.unit, stockUnit: hit.unit, strength: hit.strength ?? undefined,
    } : { medicineName: typed, genericName: "", route: "Oral", doseUnit: "tablet" }));
    setQuery("");
    setHits([]);
    setAsked("");
  };
  const options = [...hits, null];
  return (
    <div className="relative">
      <label className="flex flex-col gap-1 text-sm font-medium">
        Add a medicine
        <Input
          value={query} maxLength={80} autoComplete="off" role="combobox" aria-expanded={open} aria-controls="medicine-hits" aria-activedescendant={open ? `medicine-hit-${at}` : undefined}
          placeholder="Name, generic name or strength" className="max-w-xl"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // Never submits the form around it.
              e.preventDefault();
              if (open && asked === typed) choose(options[at]);
            } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setAt((at + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
            } else if (e.key === "Escape") setQuery("");
          }}
        />
      </label>
      {open && (
        <ul id="medicine-hits" role="listbox" aria-label="Medicines found" className="absolute z-20 mt-1 max-h-72 w-full max-w-xl overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md">
          {options.map((hit, i) => (
            <li
              key={hit?.id ?? "typed"} id={`medicine-hit-${i}`} role="option" aria-selected={i === at} aria-disabled={hit ? !hit.allowed : undefined}
              className={`cursor-pointer rounded px-2 py-1.5 ${i === at ? "bg-muted" : ""} ${hit && !hit.allowed ? "opacity-60" : ""}`}
              onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); choose(hit); }}
            >
              {hit ? (
                <>
                  <span className="font-medium">{hit.name}</span>{" "}
                  <span className="text-muted-foreground">{[hit.genericName, hit.strength, hit.form].filter(Boolean).join(" · ")}</span>
                  {hit.isHighRisk && <Badge variant="destructive" className="ml-1">High risk</Badge>}
                  {hit.isLookAlike && <Badge variant="outline" className="ml-1">Look-alike name</Badge>}
                  {hit.isRestricted && <Badge variant="outline" className="ml-1">{hit.allowed ? "Restricted" : "Restricted: not open to you"}</Badge>}
                </>
              ) : <>Write &quot;{typed}&quot; as a medicine that is not stocked</>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The amounts follow the pattern and the dose, and the quantity follows them, until typed by hand. */
function worked(line: MedicineLine): MedicineLine {
  const filled = PATTERNS[line.pattern].times ? { ...line, ...timesOf(line.pattern, line.dose) } : line;
  if (filled.quantityTyped) return filled;
  const read = readTiming({ ...filled, route: filled.route || "-" });
  const quantity = "timing" in read ? quantityFor(read.timing, filled.itemId ? { unit: filled.stockUnit, strength: filled.strength } : undefined) : null;
  return { ...filled, quantity: quantity === null ? "" : String(quantity) };
}

/**
 * The medicines of a prescription. The parent holds the rows, so that it can fill, copy and save
 * them; `onWarnings` tells it what the checks found. Works for a consultation and for a ward.
 */
export function MedicineRows({ place, value, onChange, choices, warnings, onWarnings, replacing }: {
  place: PrescribingPlace;
  value: MedicineLine[];
  onChange: (lines: MedicineLine[]) => void;
  choices: MedicineChoices;
  warnings: Warning[];
  onWarnings: (warnings: Warning[]) => void;
  /** The issued prescription these rows will replace. */
  replacing?: string;
}) {
  const [problem, setProblem] = useState("");
  const rows = useRef<HTMLOListElement>(null);
  const add = useRef(false);
  // Only the names decide the warnings, so other typing asks nothing.
  const names = JSON.stringify(value.map((l) => [l.itemId, l.medicineName, l.genericName]));
  const where = JSON.stringify([place, replacing]);
  const latest = useRef({ value, onWarnings });
  useEffect(() => { latest.current = { value, onWarnings }; });
  useEffect(() => {
    let old = false;
    const timer = setTimeout(async () => {
      const { value: lines, onWarnings: tell } = latest.current;
      const [at, issued] = JSON.parse(where) as [PrescribingPlace, string | undefined];
      if (!lines.length) return tell([]);
      const found = await checkLines(at, lines, issued);
      if (old) return;
      setProblem(found.error ?? "");
      latest.current.onWarnings(found.warnings);
    }, 300);
    return () => { old = true; clearTimeout(timer); };
  }, [names, where]);
  useEffect(() => {
    if (!add.current) return;
    add.current = false;
    // Straight on to the dose of the medicine just added.
    const last = rows.current?.lastElementChild?.querySelector<HTMLInputElement>("[data-dose]");
    last?.focus();
    last?.select();
  }, [value.length]);

  const change = (i: number, over: Partial<MedicineLine>) => onChange(value.map((l, j) => (j === i ? worked({ ...l, ...over }) : l)));
  return (
    <div className="flex flex-col gap-3">
      {!!value.length && (
        <ol ref={rows} className="flex flex-col divide-y rounded-lg border" aria-label="Medicines">
          {value.map((l, i) => (
            <Row
              key={i} line={l} number={i + 1} choices={choices} warnings={warnings.filter((w) => w.line === i)}
              onChange={(over) => change(i, over)} onRemove={() => onChange(value.filter((_, j) => j !== i))}
            />
          ))}
        </ol>
      )}
      <MedicineSearch onChoose={(line) => { add.current = true; onChange([...value, worked(line)]); }} />
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    </div>
  );
}

const WORD = { BLOCK: "Not allowed", REASON: "Warning", CHECK: "High risk", NOTE: "Note" } as const;

function Row({ line, number, choices, warnings, onChange, onRemove }: {
  line: MedicineLine;
  number: number;
  choices: MedicineChoices;
  warnings: Warning[];
  onChange: (over: Partial<MedicineLine>) => void;
  onRemove: () => void;
}) {
  const field = (label: string, name: keyof MedicineLine, className: string, props: React.ComponentProps<typeof Input> = {}) => (
    <label className="flex flex-col gap-1 text-xs font-medium">
      {label}
      <Input value={line[name] as string} autoComplete="off" onChange={(e) => onChange({ [name]: e.target.value })} className={className}
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} {...props} />
    </label>
  );
  const select = (label: string, value: string, options: [string, string][], change: (v: string) => void) => (
    <label className="flex flex-col gap-1 text-xs font-medium">
      {label}
      <select className={box} value={value} onChange={(e) => change(e.target.value)}>
        {!options.some(([v]) => v === value) && <option value={value}>{value || "Choose…"}</option>}
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
  const byTime = !!PATTERNS[line.pattern].times || line.pattern === "TIMES";
  const units = [...new Set([...choices.units, ...(line.stockUnit ? [line.stockUnit] : [])])];
  return (
    <li className={`flex flex-col gap-2 p-3 ${line.copiedFrom ? "bg-muted/60" : ""}`} aria-label={`Medicine ${number}: ${line.medicineName}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{number}. {line.medicineName}</span>
        {line.genericName && <span className="text-xs text-muted-foreground">{line.genericName}</span>}
        {!line.itemId && <Badge variant="outline">Not stocked</Badge>}
        {line.copiedFrom && (
          <>
            <Badge variant="secondary">From {line.copiedFrom}</Badge>
            <Button type="button" size="sm" onClick={() => onChange({ copiedFrom: undefined })}>Accept</Button>
          </>
        )}
        <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={onRemove} aria-label={`Remove ${line.medicineName}`}>Remove</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {!line.itemId && field("Generic name", "genericName", "w-40", { maxLength: 120 })}
        {field("Dose", "dose", "w-20", { inputMode: "decimal", maxLength: 9, ...{ "data-dose": true } })}
        {select("Unit", line.doseUnit, units.map((u) => [u, u]), (v) => onChange({ doseUnit: v }))}
        {select("How often", line.pattern, (Object.keys(PATTERNS) as Pattern[]).map((p) => [p, PATTERNS[p].label]), (v) => onChange({
          pattern: v as Pattern, ...(v === "NEEDED" && line.pattern !== "NEEDED" ? { days: "", everyHours: "" } : {}),
        }))}
        {byTime && TIMES_OF_DAY.map((t) => (
          <label key={t} className="flex flex-col gap-1 text-xs font-medium capitalize">
            {t}
            <Input value={line[t]} inputMode="decimal" maxLength={7} className="w-16" placeholder="0" autoComplete="off" onChange={(e) => onChange({ pattern: "TIMES", [t]: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
          </label>
        ))}
        {line.pattern === "HOURS" && field("Hours between", "everyHours", "w-20", { inputMode: "numeric", maxLength: 3 })}
        {line.pattern === "NEEDED" && field("Least hours between", "everyHours", "w-20", { inputMode: "numeric", maxLength: 3 })}
        {field(line.pattern === "NEEDED" ? "Days (optional)" : "Days", "days", "w-20", { inputMode: "numeric", maxLength: 3 })}
        {select("Route", line.route, choices.routes.map((r) => [r, r]), (v) => onChange({ route: v }))}
        {select("Food", line.food, Object.entries(FOOD_LABEL), (v) => onChange({ food: v as MedicineLine["food"] }))}
        <label className="flex flex-col gap-1 text-xs font-medium">
          Quantity{line.stockUnit && ` (${line.stockUnit})`}
          <Input value={line.quantity} inputMode="decimal" maxLength={9} className="w-24" autoComplete="off" onChange={(e) => onChange({ quantity: e.target.value, quantityTyped: e.target.value !== "" })}
            onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
        </label>
        {field("Instructions", "instructions", "w-52 max-w-full", { maxLength: 200 })}
      </div>
      {!!warnings.length && (
        <ul className="flex flex-col gap-1 text-sm" aria-label={`Warnings for ${line.medicineName}`}>
          {warnings.map((w, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <Badge variant={w.weight === "NOTE" ? "outline" : "destructive"}>{WORD[w.weight]}</Badge><span>{w.text}</span>
            </li>
          ))}
        </ul>
      )}
      {warnings.some((w) => w.weight === "CHECK") && (
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={line.acknowledged} onChange={(e) => onChange({ acknowledged: e.target.checked })} /> I have checked the dose</label>
      )}
      {(line.overrideReason || warnings.some((w) => w.weight === "REASON")) && (
        <label className="flex flex-col gap-1 text-xs font-medium">
          Reason for going on
          <Input value={line.overrideReason} list={`override-reasons-${number}`} maxLength={250} className="max-w-xl" onChange={(e) => onChange({ overrideReason: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
          <datalist id={`override-reasons-${number}`}>{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
        </label>
      )}
    </li>
  );
}
