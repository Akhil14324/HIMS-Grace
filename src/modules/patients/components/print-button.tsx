"use client";

import { Button } from "@/components/ui/button";

/** Both choices are in the browser's print dialog: pick a printer, or "Save as PDF". */
export function PrintButton() {
  return <Button type="button" onClick={() => window.print()}>Print or save as PDF</Button>;
}
