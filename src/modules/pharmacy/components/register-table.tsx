import { dateTimeIn } from "@/modules/appointments/policy";
import { amount } from "@/modules/stores/policy";

import type { medicineRegister } from "../service";

export const RegisterTable = ({ rows, zone }: { rows: Awaited<ReturnType<typeof medicineRegister>>; zone: string }) => (
  <table className="w-full text-sm" aria-label="Register">
    <thead><tr className="border-b text-left"><th className="p-1">When</th><th className="p-1">Sale</th><th className="p-1">Patient</th><th className="p-1">Prescribed by</th><th className="p-1">Medicine</th><th className="p-1">Batch</th><th className="p-1 text-right">Given</th><th className="p-1 text-right">Came back</th></tr></thead>
    <tbody>{rows.map((r) => <tr key={r.id} className="border-b align-top"><td className="p-1 whitespace-nowrap">{dateTimeIn(r.at, zone)}</td><td className="p-1 whitespace-nowrap">{r.number}</td><td className="p-1">{r.patient}</td><td className="p-1">{r.prescriber}</td><td className="p-1">{r.medicine}</td><td className="p-1">{r.batch}</td><td className="p-1 text-right">{amount(r.quantity)} {r.unit}</td><td className="p-1 text-right">{amount(r.returned)}</td></tr>)}</tbody>
  </table>
);
