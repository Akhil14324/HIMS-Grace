/** A doctor's own signature on paper, when one was uploaded. */
export function Signature({ id }: { id?: string | null }) {
  // Served by the application for this person only, so the image optimiser cannot fetch it.
  // eslint-disable-next-line @next/next/no-img-element
  return id ? <img src={`/api/images/${id}`} alt="Signature" className="ml-auto h-14 max-w-48 object-contain" /> : null;
}
