/** The words of a radiology report, for screens and paper. */
import type { RadiologyContent } from "../policy";

export function ReportText({ content }: { content: RadiologyContent }) {
  const parts = [["Clinical history", content.history], ["Technique", content.technique], ["Findings", content.findings], ["Impression", content.impression]];
  return (
    <div className="space-y-3 text-sm">
      {parts.filter(([, text]) => text).map(([label, text]) => (
        <section key={label}>
          <h3 className="font-semibold">{label}</h3>
          <p className={`whitespace-pre-wrap ${label === "Impression" ? "font-medium" : ""}`}>{text}</p>
        </section>
      ))}
    </div>
  );
}
