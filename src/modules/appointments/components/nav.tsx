import Link from "next/link";

import { permits, type Actor } from "@/modules/access/service";

/** The screens of the appointment area that the role can open. */
export function AppointmentsNav({ actor }: { actor: Actor }) {
  const links = [
    permits(actor, "appointment", "read") && ["/appointments", "Appointments"],
    permits(actor, "appointment", "create") && ["/appointments/new", "Book appointment"],
    permits(actor, "visit", "create") && ["/appointments/walk-in", "Walk-in"],
    permits(actor, "visit", "read") && ["/appointments/queue", "Queue"],
    (permits(actor, "appointment", "update") || permits(actor, "queue", "update") || permits(actor, "encounter", "update"))
      && ["/appointments/earlier", "Earlier days"],
    permits(actor, "organisation", "update") && ["/appointments/availability", "Doctor availability"],
  ].filter((l): l is string[] => !!l);
  return (
    <nav aria-label="Appointment screens" className="flex flex-wrap gap-4 text-sm">
      {links.map(([href, label]) => <Link key={href} className="underline" href={href}>{label}</Link>)}
    </nav>
  );
}
