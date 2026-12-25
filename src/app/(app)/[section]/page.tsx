import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { navItems } from "@/config/navigation";
import { requireUser } from "@/modules/identity/service";

/** Placeholder for every section that does not have its own route folder yet. */
export const dynamicParams = false;

export function generateStaticParams() {
  return navItems.filter((i) => !["dashboard", "administration", "departments", "patients", "appointments", "opd", "my-work"].includes(i.slug)).map((i) => ({ section: i.slug }));
}

export async function generateMetadata({ params }: PageProps<"/[section]">): Promise<Metadata> {
  const { section } = await params;
  return { title: navItems.find((i) => i.slug === section)?.title };
}

export default async function SectionPage({ params }: PageProps<"/[section]">) {
  await requireUser();
  const { section } = await params;
  const item = navItems.find((i) => i.slug === section);
  if (!item) notFound();
  return <SectionPlaceholder slug={section} title={item.title} />;
}
