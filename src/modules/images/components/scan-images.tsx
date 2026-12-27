/** Pictures of a scan; each opens full size in its own tab. */
export function ScanImages({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Pictures of the scan">
      {ids.map((id, i) => (
        <li key={id}>
          <a href={`/api/images/${id}`} target="_blank" rel="noopener">
            {/* eslint-disable-next-line @next/next/no-img-element -- served to this person only */}
            <img src={`/api/images/${id}`} alt={`Picture ${i + 1}`} loading="lazy" className="size-28 rounded-md border bg-black object-contain" />
          </a>
        </li>
      ))}
    </ul>
  );
}
