/** The lines of a laboratory report, for screens and paper. */
import type { LabContent } from "../policy";
import { FlagBadge } from "./badges";
import { FLAG } from "../policy";

export function LabTable({ content, paper = false }: { content: LabContent; paper?: boolean }) {
  const cell = `border-b py-1 pr-3 text-left align-top ${paper ? "border-black/30" : ""}`;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" aria-label={`Results of ${content.test}`}>
        <thead><tr>{["Test", "Result", "Unit", "Normal range", "Flag"].map((h) => <th key={h} scope="col" className={`${cell} font-medium`}>{h}</th>)}</tr></thead>
        <tbody>
          {content.lines.map((l) => (
            <tr key={l.parameterId}>
              <th scope="row" className={`${cell} font-normal`}>{l.name}{l.comment && <span className="block text-xs">{l.comment}</span>}</th>
              <td className={`${cell} ${l.flag && l.flag !== "NORMAL" ? "font-bold" : ""}`}>{l.value || "—"}{l.second && <span className="block text-xs font-normal">{l.second}</span>}</td>
              <td className={cell}>{l.unit ?? ""}</td>
              <td className={cell}>{l.range}</td>
              <td className={cell}>{paper ? (l.flag && l.flag !== "NORMAL" ? FLAG[l.flag] : "") : <FlagBadge flag={l.flag} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
