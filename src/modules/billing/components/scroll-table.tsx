import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { rupees } from "../money";
import { MODE_LABEL } from "../policy";
import type { Scroll } from "../views";

/** Money of a period, with other money in and out, down to one total. */
export function ScrollTable({ scroll }: { scroll: Scroll }) {
  const rows = [
    ...scroll.byMode.map((m) => ({ name: MODE_LABEL[m.name as keyof typeof MODE_LABEL], in: m.received, out: m.refunded, net: m.net })),
    ...scroll.other.map((o) => ({ name: `Other money: ${o.category}`, in: o.isIncome ? o.amount : null, out: o.isIncome ? null : o.amount, net: o.isIncome ? o.amount : o.amount.negated() })),
  ];
  return (
    <Table aria-label="Collections">
      <TableHeader><TableRow><TableHead>Kind</TableHead><TableHead className="text-right">In</TableHead><TableHead className="text-right">Out</TableHead><TableHead className="text-right">Net</TableHead></TableRow></TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={i}>
            <TableCell className="whitespace-normal">{r.name}</TableCell>
            <TableCell className="text-right tabular-nums">{r.in ? rupees(r.in) : "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{r.out && !r.out.isZero() ? rupees(r.out) : "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{rupees(r.net)}</TableCell>
          </TableRow>
        ))}
        {!rows.length && <TableRow><TableCell colSpan={4} className="text-muted-foreground">No money has come in or gone out.</TableCell></TableRow>}
      </TableBody>
      {!!rows.length && <TableFooter><TableRow><TableCell colSpan={3}>Total</TableCell><TableCell className="text-right tabular-nums">{rupees(scroll.net)}</TableCell></TableRow></TableFooter>}
    </Table>
  );
}
