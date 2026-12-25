import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

/** A figure from the database, or "Not available" when it cannot be worked out or is not open to the role. */
export function MetricCard({ label, icon: Icon, value, note }: { label: string; icon: LucideIcon; value?: number; note?: string }) {
  return (
    <Card size="sm">
      <CardContent className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          {value === undefined ? (
            <>
              <p className="text-2xl font-semibold text-muted-foreground" aria-hidden>—</p>
              <p className="text-xs text-muted-foreground">Not available</p>
            </>
          ) : (
            <>
              <p className="text-2xl font-semibold">{value}</p>
              <p className="text-xs text-muted-foreground">{note}</p>
            </>
          )}
        </div>
        <Icon aria-hidden className="size-5 shrink-0 text-primary" />
      </CardContent>
    </Card>
  );
}
