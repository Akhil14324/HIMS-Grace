import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireUser } from "@/modules/identity/service";
import { atCounter } from "@/modules/pharmacy/components/parts";
import { RegisterTable } from "@/modules/pharmacy/components/register-table";
import { registerDates } from "@/modules/pharmacy/dates";
import { medicineRegister } from "@/modules/pharmacy/service";
import { Paper } from "@/modules/printing/components/paper";
import { letterheadOf } from "@/modules/printing/service";
import { dateText } from "@/modules/stores/policy";

export const metadata: Metadata = { title: "Medicine register" };

export default async function PrintRegisterPage({ searchParams }: PageProps<"/print/pharmacy/register">) {
  await requireUser();
  const { actor, branch, dispenses } = await atCounter();
  if (!dispenses) return <main className="p-6"><AccessDenied title="Medicine register" needs="The register is open to the Pharmacist." /></main>;
  const { from, to, schedule, range } = registerDates(await searchParams, branch.timezone);
  const [rows, letterhead] = await Promise.all([medicineRegister(actor, branch.id, range), letterheadOf(branch.id, "medicine-register")]);
  return (
    <Paper letterhead={letterhead} title={`Schedule ${schedule} register`} back={{ href: `/pharmacy/register?schedule=${schedule}&from=${from}&to=${to}`, label: "Back to register" }}>
      <p>{dateText(new Date(from))} to {dateText(new Date(to))}</p>
      {rows.length ? <RegisterTable rows={rows} zone={branch.timezone} /> : <p>None was given out between these dates.</p>}
      <p className="pt-10 text-right">Pharmacist&apos;s signature</p>
    </Paper>
  );
}
