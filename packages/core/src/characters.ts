// Canonical speaker names as they appear in the transcripts, with the other
// ways people (and the transcripts) refer to them.
const ALIASES: Record<string, string[]> = {
  JERRY: ["JERRY SEINFELD", "SEINFELD"],
  GEORGE: ["GEORGE COSTANZA", "COSTANZA", "GEORGIE"],
  ELAINE: ["ELAINE BENES", "BENES"],
  KRAMER: ["COSMO KRAMER", "COSMO"],
  NEWMAN: [],
  FRANK: ["FRANK COSTANZA"],
  ESTELLE: ["ESTELLE COSTANZA"],
  MORTY: ["MORTY SEINFELD"],
  HELEN: ["HELEN SEINFELD"],
  "UNCLE LEO": ["LEO"],
  SUSAN: ["SUSAN ROSS"],
  PETERMAN: ["MR. PETERMAN", "MR PETERMAN", "J. PETERMAN", "J PETERMAN", "JACOPO PETERMAN"],
  PUDDY: ["DAVID PUDDY"],
  BANIA: ["KENNY BANIA"],
  STEINBRENNER: ["GEORGE STEINBRENNER", "MR. STEINBRENNER"],
  WILHELM: ["MR. WILHELM", "MR WILHELM"],
  LIPPMAN: ["MR. LIPPMAN", "MR LIPPMAN"],
  JACKIE: ["JACKIE CHILES"],
  MICKEY: ["MICKEY ABBOTT"],
  PITT: ["MR. PITT", "MR PITT"],
  "SOUP NAZI": ["YEV KASSEM"],
  BABU: ["BABU BHATT"],
  JUSTIN: ["JUSTIN PITT"],
  NANA: [],
};

const lookup = new Map<string, string>();
for (const [canonical, aliases] of Object.entries(ALIASES)) {
  lookup.set(canonical, canonical);
  for (const alias of aliases) lookup.set(alias, canonical);
}

export function normalizeName(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\s*\(.*?\)\s*/g, " ") // "JERRY (V.O.)" -> "JERRY"
    .replace(/[^A-Z0-9.' -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Map one name to its canonical speaker name (unknown names pass through normalized). */
export function canonicalName(raw: string): string {
  const name = normalizeName(raw);
  return lookup.get(name) ?? lookup.get(name.replace(/\./g, "")) ?? name;
}

/** Split a transcript speaker label like "JERRY & ELAINE" into canonical names. */
export function splitSpeakers(raw: string): string[] {
  const label = raw.trim();
  // Stage directions and scene headers are not speakers.
  if (!label || /^[\[(%]/.test(label)) return [];
  const parts = label
    .split(/\s*(?:&|,|\/|\bAND\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return [...new Set(parts.map(canonicalName).filter((n) => n.length > 0 && n.length <= 40))];
}
