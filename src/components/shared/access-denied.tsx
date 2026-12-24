import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

/**
 * Shown when a role does not allow a page. It must say nothing about any record: pages decide
 * this from the role alone, or answer the same for a missing record and a closed one.
 */
export function AccessDenied({ title, needs, children }: { title: string; needs: string; children?: React.ReactNode }) {
  return (
    <>
      <PageHeader title={title} description="Your account cannot open this page.">
        <Badge variant="outline">Access denied</Badge>
      </PageHeader>
      <Card>
        <CardContent className="flex flex-col gap-2 text-sm">
          <p>{needs}</p>
          {children}
          <Link className="underline" href="/dashboard">Go to the dashboard</Link>
        </CardContent>
      </Card>
    </>
  );
}
