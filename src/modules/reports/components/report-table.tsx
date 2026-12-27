import Link from "next/link";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import type { Column, Row } from "../define";
import { shown } from "../format";

const right = (column: Column) => (column.type === "money" || column.type === "number" ? "text-right tabular-nums" : "");

/** Figures first, so that the answer is read before the lines. */
export function Totals({ count, totals, timeZone }: { count: number; totals: (Column & { value: unknown })[]; timeZone: string }) {
  return (
    <dl aria-label="Totals" className="flex flex-wrap gap-x-8 gap-y-3">
      {[{ key: "_count", label: count === 1 ? "Line" : "Lines", type: "number" as const, value: count }, ...totals].map((t) => (
        <div key={t.key}>
          <dt className="text-xs text-muted-foreground">{t.label}</dt>
          <dd className="text-lg font-semibold tabular-nums">{shown(t.value, t.type, timeZone)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ReportTable({ title, columns, rows, timeZone, linkOf }: {
  title: string;
  columns: Column[];
  rows: Row[];
  timeZone: string;
  linkOf?: (column: Column, row: Row) => string | null;
}) {
  return (
    <Table aria-label={title}>
      <TableHeader>
        <TableRow>{columns.map((c) => <TableHead key={c.key} scope="col" className={right(c)}>{c.label}</TableHead>)}</TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={String(row._row)}>
            {columns.map((c) => {
              const value = shown(row[c.key], c.type, timeZone);
              const href = linkOf?.(c, row);
              return (
                <TableCell key={c.key} className={c.type === "text" ? "min-w-24 whitespace-normal" : right(c)}>
                  {href && value !== "—" ? <Link className="underline underline-offset-4" href={href}>{value}</Link> : value}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
