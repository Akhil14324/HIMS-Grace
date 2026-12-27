/**
 * Families of medicines that can cause the same allergy. Pure. A hospital changes the list under
 * Settings ("clinical.allergyGroups"); these starting rows hold well-known families only, and a senior
 * doctor must check them. One row a family: "penicillin: amoxicillin; ampicillin".
 */
export const ALLERGY_GROUPS = [
  "penicillin: amoxicillin; ampicillin; amoxycillin; benzylpenicillin; phenoxymethylpenicillin; benzathine; cloxacillin; dicloxacillin; flucloxacillin; piperacillin; ticarcillin; co-amoxiclav; augmentin",
  "cephalosporin: cefalexin; cephalexin; cefadroxil; cefazolin; cefuroxime; cefaclor; cefixime; cefpodoxime; cefdinir; ceftriaxone; cefotaxime; ceftazidime; cefoperazone; cefepime",
  "sulfa: sulfamethoxazole; co-trimoxazole; cotrimoxazole; sulfadiazine; sulfadoxine; sulfasalazine; sulphonamide; sulfonamide",
  "nsaid: aspirin; acetylsalicylic acid; ibuprofen; diclofenac; aceclofenac; naproxen; ketorolac; ketoprofen; piroxicam; indomethacin; mefenamic acid; nimesulide; etoricoxib; celecoxib",
  "macrolide: erythromycin; azithromycin; clarithromycin; roxithromycin",
  "quinolone: ciprofloxacin; levofloxacin; ofloxacin; norfloxacin; moxifloxacin; fluoroquinolone",
  "tetracycline: doxycycline; minocycline; tigecycline",
  "aminoglycoside: gentamicin; amikacin; tobramycin; streptomycin; neomycin",
];

export interface AllergyGroup { name: string; members: string[] }

/** Rows that do not read as "family: medicine; medicine" are left out. */
export const allergyGroups = (rows: readonly string[]): AllergyGroup[] => rows.flatMap((row) => {
  const [name, members] = [row.slice(0, row.indexOf(":")), row.slice(row.indexOf(":") + 1)].map((p) => p.trim().toLowerCase());
  const list = members.split(";").map((m) => m.trim()).filter((m) => m.length > 2);
  return row.includes(":") && name.length > 2 && list.length ? [{ name, members: list }] : [];
});

/** Whole words, so that "sulfa" is not found in "morphine sulfate". */
const names = (text: string, group: AllergyGroup) => [group.name, ...group.members]
  .some((word) => new RegExp(`(^|[^a-z])${word.replace(/[^a-z0-9 ]/g, "\\$&")}s?($|[^a-z])`).test(text));

/** The family through which an allergy also concerns a medicine that has another name, or null. */
export function sharedGroup(allergy: (string | null | undefined)[], medicine: (string | null | undefined)[], groups: AllergyGroup[]): string | null {
  const [a, m] = [allergy, medicine].map((texts) => texts.filter(Boolean).join(" ").toLowerCase());
  return groups.find((g) => names(a, g) && names(m, g))?.name ?? null;
}
