import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";
import { amount, dateText, itemText, ORDER_LABEL } from "@/modules/stores/policy";
import { getOrder } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Purchase order" };

export default async function PrintOrderPage({ params }: PageProps<"/print/stores/orders/[id]">) {
  await requireUser();
  const actor = await requireActor(), { id } = await params;
  const buys = permits(actor, "stock", "create") || permits(actor, "stock", "approve");
  const order = buys ? await getOrder(actor, id).catch((e) => { if (e instanceof Invalid || e instanceof Refused) return null; throw e; }) : null;
  if (!order) return <main className="p-6"><AccessDenied title="Purchase order" needs="This order does not exist, or your role does not open it." /></main>;
  const [letterhead, copy] = [await letterheadOf(order.store.branchId, "purchase-order"), await countCopy(actor, "purchase-order", id, { branchId: order.store.branchId })];
  const approved = order.status === "APPROVED" || order.status === "RECEIVED";
  return (
    <Paper letterhead={letterhead} title="Purchase order" copy={copy} mark={approved ? undefined : `${ORDER_LABEL[order.status]}, not an order`} back={{ href: `/operations/stores/orders/${id}`, label: "Back to order" }}>
      <div className="flex flex-wrap justify-between gap-4">
        <div><p className="font-semibold">{order.vendor.name}</p>{order.vendor.gstin && <p>GSTIN {order.vendor.gstin}</p>}{order.vendor.drugLicence && <p>Drug licence {order.vendor.drugLicence}</p>}{order.vendor.phone && <p>{order.vendor.phone}</p>}</div>
        <div className="text-right"><p>{order.number}</p><p>{dateTimeIn(order.createdAt, order.store.branch.timezone)}</p>{order.expectedOn && <p>Deliver by {dateText(order.expectedOn)}</p>}<p>Deliver to {order.store.name}</p></div>
      </div>
      <table className="w-full"><thead><tr className="border-b border-black text-left"><th className="py-1">No.</th><th>Item</th><th className="text-right">Quantity</th><th className="text-right">Price</th><th className="text-right">Amount</th></tr></thead>
        <tbody>{order.lines.map((l, i) => <tr key={l.id} className="border-b"><td className="py-1">{i + 1}</td><td>{itemText(l.item)}{l.item.manufacturer && `, ${l.item.manufacturer}`}</td><td className="text-right">{amount(l.quantity)} {l.item.unit}</td><td className="text-right">{rupees(l.price)}</td><td className="text-right">{rupees(l.amount)}</td></tr>)}</tbody>
        <tfoot><tr className="font-semibold"><td colSpan={4} className="py-1 text-right">Total before tax</td><td className="text-right">{rupees(order.total)}</td></tr></tfoot></table>
      <div className="flex justify-between pt-10"><p>Made by {order.by ?? "—"}</p><p>{order.approvedBy ? `Approved by ${order.approvedBy}` : "Not approved"}</p></div>
    </Paper>
  );
}
