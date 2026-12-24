import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { navItems } from "@/config/navigation";
import { moduleRegistry } from "@/modules/registry";

/** Placeholder for every section that does not have its own route folder yet. */
export const dynamicParams = false;

export function generateStaticParams() {
  return navItems.filter((i) => i.slug !== "dashboard").map((i) => ({ section: i.slug }));
}

export async function generateMetadata({ params }: PageProps<"/[section]">): Promise<Metadata> {
  const { section } = await params;
  return { title: navItems.find((i) => i.slug === section)?.title };
}

export default async function SectionPage({ params }: PageProps<"/[section]">) {
  const { section } = await params;
  const item = navItems.find((i) => i.slug === section);
  if (!item) notFound();
  const modules = moduleRegistry.filter((m) => m.section === section);

  return (
    <>
      <PageHeader title={item.title} description="Placeholder page. Nothing here is functional yet.">
        <Badge variant="outline">Not implemented</Badge>
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>Planned modules</CardTitle>
          <CardDescription>Proposed in docs/MODULE_REGISTRY.md</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {modules.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>{m.name}</span>
                <span className="shrink-0 text-muted-foreground">Phase {m.phase}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
