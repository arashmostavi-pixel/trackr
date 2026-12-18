/** Romanian identifiers and places, as RO e-Factura expects them. */

/** "RO 12345674", "ro12345674" or "12345674" -> "12345674". Null when it is not a CUI shape. */
export function cuiDigits(raw: string | null | undefined): string | null {
  const s = (raw ?? "").replace(/\s+/g, "").toUpperCase().replace(/^RO/, "");
  return /^\d{2,10}$/.test(s) ? s : null;
}

/**
 * The CUI/CIF control digit: the first digits, right-aligned against the key 753217532, are
 * multiplied and summed; times 10 modulo 11 (10 becomes 0) is the last digit.
 */
export function isValidCui(raw: string | null | undefined): boolean {
  const s = cuiDigits(raw);
  if (!s) return false;
  const key = "753217532";
  const body = s.slice(0, -1).padStart(9, "0");
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(body[i]) * Number(key[i]);
  const check = ((sum * 10) % 11) % 10;
  return check === Number(s[s.length - 1]);
}

/** ISO 3166-2:RO subdivision codes (BR-RO-110) with the names people write. */
export const COUNTIES: { code: string; names: string[] }[] = [
  { code: "RO-AB", names: ["Alba"] }, { code: "RO-AR", names: ["Arad"] }, { code: "RO-AG", names: ["Arges", "Argeș"] },
  { code: "RO-BC", names: ["Bacau", "Bacău"] }, { code: "RO-BH", names: ["Bihor"] }, { code: "RO-BN", names: ["Bistrita-Nasaud", "Bistrița-Năsăud"] },
  { code: "RO-BT", names: ["Botosani", "Botoșani"] }, { code: "RO-BV", names: ["Brasov", "Brașov"] }, { code: "RO-BR", names: ["Braila", "Brăila"] },
  { code: "RO-B", names: ["Bucuresti", "București", "Bucharest", "Municipiul Bucuresti"] }, { code: "RO-BZ", names: ["Buzau", "Buzău"] },
  { code: "RO-CS", names: ["Caras-Severin", "Caraș-Severin"] }, { code: "RO-CL", names: ["Calarasi", "Călărași"] }, { code: "RO-CJ", names: ["Cluj"] },
  { code: "RO-CT", names: ["Constanta", "Constanța"] }, { code: "RO-CV", names: ["Covasna"] }, { code: "RO-DB", names: ["Dambovita", "Dâmbovița"] },
  { code: "RO-DJ", names: ["Dolj"] }, { code: "RO-GL", names: ["Galati", "Galați"] }, { code: "RO-GR", names: ["Giurgiu"] },
  { code: "RO-GJ", names: ["Gorj"] }, { code: "RO-HR", names: ["Harghita"] }, { code: "RO-HD", names: ["Hunedoara"] },
  { code: "RO-IL", names: ["Ialomita", "Ialomița"] }, { code: "RO-IS", names: ["Iasi", "Iași"] }, { code: "RO-IF", names: ["Ilfov"] },
  { code: "RO-MM", names: ["Maramures", "Maramureș"] }, { code: "RO-MH", names: ["Mehedinti", "Mehedinți"] }, { code: "RO-MS", names: ["Mures", "Mureș"] },
  { code: "RO-NT", names: ["Neamt", "Neamț"] }, { code: "RO-OT", names: ["Olt"] }, { code: "RO-PH", names: ["Prahova"] },
  { code: "RO-SM", names: ["Satu Mare"] }, { code: "RO-SJ", names: ["Salaj", "Sălaj"] }, { code: "RO-SB", names: ["Sibiu"] },
  { code: "RO-SV", names: ["Suceava"] }, { code: "RO-TR", names: ["Teleorman"] }, { code: "RO-TM", names: ["Timis", "Timiș"] },
  { code: "RO-TL", names: ["Tulcea"] }, { code: "RO-VS", names: ["Vaslui"] }, { code: "RO-VL", names: ["Valcea", "Vâlcea"] },
  { code: "RO-VN", names: ["Vrancea"] },
];

/** County seats and large towns, so a city alone is enough to find the county. */
const TOWN_COUNTY: Record<string, string> = {
  "cluj-napoca": "RO-CJ", timisoara: "RO-TM", iasi: "RO-IS", constanta: "RO-CT", craiova: "RO-DJ", brasov: "RO-BV", galati: "RO-GL",
  ploiesti: "RO-PH", oradea: "RO-BH", braila: "RO-BR", arad: "RO-AR", pitesti: "RO-AG", sibiu: "RO-SB", bacau: "RO-BC",
  "targu mures": "RO-MS", "targu-mures": "RO-MS", "baia mare": "RO-MM", buzau: "RO-BZ", botosani: "RO-BT", "satu mare": "RO-SM",
  "ramnicu valcea": "RO-VL", suceava: "RO-SV", "piatra neamt": "RO-NT", "drobeta-turnu severin": "RO-MH", "targu jiu": "RO-GJ",
  "targoviste": "RO-DB", focsani: "RO-VN", "bistrita": "RO-BN", tulcea: "RO-TL", resita: "RO-CS", slatina: "RO-OT",
  calarasi: "RO-CL", giurgiu: "RO-GR", deva: "RO-HD", "alba iulia": "RO-AB", zalau: "RO-SJ", "sfantu gheorghe": "RO-CV",
  "miercurea ciuc": "RO-HR", vaslui: "RO-VS", slobozia: "RO-IL", alexandria: "RO-TR", voluntari: "RO-IF", otopeni: "RO-IF",
  pipera: "RO-IF", "popesti-leordeni": "RO-IF", chiajna: "RO-IF", bragadiru: "RO-IF", mogosoaia: "RO-IF", corbeanca: "RO-IF",
};

export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** The ISO 3166-2:RO code for a county or town name; null when unknown. */
export function countyCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = fold(text);
  if (/^ro-[a-z]{1,2}$/.test(t)) return COUNTIES.find((c) => c.code.toLowerCase() === t)?.code ?? null;
  if (/\bbucure[s]?ti\b|\bbucharest\b|\bsector(ul)?\s*[1-6]\b/.test(t)) return "RO-B";
  for (const c of COUNTIES) if (c.names.some((n) => t === fold(n) || t.includes(`jud ${fold(n)}`) || t.includes(`judetul ${fold(n)}`) || t.includes(`jud. ${fold(n)}`))) return c.code;
  for (const [town, code] of Object.entries(TOWN_COUNTY)) if (t === town || new RegExp(`\\b${town.replace(/[-]/g, "[- ]")}\\b`).test(t)) return code;
  for (const c of COUNTIES) if (c.names.some((n) => new RegExp(`\\b${fold(n)}\\b`).test(t))) return c.code;
  return null;
}

/** "Sector 2", "sectorul 2", "S2" in a Bucharest address -> "SECTOR2" (BR-RO-100). Null when absent. */
export function bucharestSector(text: string | null | undefined): string | null {
  const t = fold(text ?? "");
  const m = t.match(/\bsector(?:ul)?\s*([1-6])\b/) ?? t.match(/\bs\s?([1-6])\b/);
  return m ? `SECTOR${m[1]}` : null;
}

/** The first digit of a Bucharest postal code is 0 and the second is the sector. */
export function sectorFromPostal(postal: string | null | undefined): string | null {
  const m = (postal ?? "").match(/^0([1-6])\d{4}$/);
  return m ? `SECTOR${m[1]}` : null;
}

/** Natural persons with no tax code are invoiced with 13 zeros (OUG 120/2021, B2C). Trackr never stores a CNP. */
export const NO_CNP = "0000000000000";
