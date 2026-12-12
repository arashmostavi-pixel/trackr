/** Map positions. Pure and deterministic: no geocoding service is called. */

export interface LatLng { lat: number; lng: number }

const ok = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
const pair = (a: string | undefined, b: string | undefined): LatLng | null => {
  const lat = Number(a), lng = Number(b);
  return a != null && b != null && ok(lat, lng) ? { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 } : null;
};
const N = "(-?\\d{1,3}(?:\\.\\d+)?)";

/**
 * Reads a position from what a person can paste: "44.4268, 26.1025", or a Google Maps link.
 * In a link the dropped pin (!3d..!4d.. or q=) wins over the centre of the view (@lat,lng).
 */
export function parseCoordinates(input: string): LatLng | null {
  const s = decodeURIComponent(input.trim().replace(/\+/g, " "));
  if (!s) return null;
  const tries = [
    new RegExp(`!3d${N}!4d${N}`),
    new RegExp(`[?&](?:q|query|ll|destination|center)=(?:loc:)?${N}\\s*,\\s*${N}`),
    new RegExp(`@${N},${N}`),
    new RegExp(`^\\(?\\s*${N}\\s*[,; ]\\s*${N}\\s*\\)?$`),
  ];
  for (const re of tries) {
    const m = re.exec(s);
    const hit = m && pair(m[1], m[2]);
    if (hit) return hit;
  }
  return null;
}

/** City centres used when a property has no position of its own. Romania first; more countries can be added. */
const CENTRES: Record<string, [number, number]> = {
  bucuresti: [44.4268, 26.1025], bucharest: [44.4268, 26.1025], "cluj-napoca": [46.7712, 23.6236], cluj: [46.7712, 23.6236],
  timisoara: [45.7489, 21.2087], iasi: [47.1585, 27.6014], constanta: [44.1598, 28.6348], craiova: [44.3302, 23.7949],
  brasov: [45.6427, 25.5887], galati: [45.4353, 28.008], ploiesti: [44.9367, 26.0129], oradea: [47.0465, 21.9189],
  braila: [45.2692, 27.9575], arad: [46.1866, 21.3123], pitesti: [44.8565, 24.8692], sibiu: [45.7983, 24.1256],
  bacau: [46.567, 26.9146], "targu mures": [46.5386, 24.5514], "baia mare": [47.6567, 23.585], buzau: [45.15, 26.8333],
  botosani: [47.7487, 26.6694], "satu mare": [47.79, 22.885], "ramnicu valcea": [45.0997, 24.3693],
  "drobeta-turnu severin": [44.6369, 22.6597], suceava: [47.6514, 26.2556], "piatra neamt": [46.9275, 26.3708],
  "targu jiu": [45.0378, 23.2742], targoviste: [44.9254, 25.4567], focsani: [45.6965, 27.1865], bistrita: [47.1325, 24.5001],
  tulcea: [45.1787, 28.805], resita: [45.3008, 21.8892], slatina: [44.43, 24.364], calarasi: [44.2025, 27.33],
  "alba iulia": [46.0733, 23.5805], giurgiu: [43.9037, 25.9699], deva: [45.8789, 22.9145], hunedoara: [45.75, 22.9],
  zalau: [47.1911, 23.0572], "sfantu gheorghe": [45.8667, 25.7833], vaslui: [46.6407, 27.7276], slobozia: [44.5647, 27.3633],
  alexandria: [43.9686, 25.3333], "miercurea ciuc": [46.3594, 25.8017], voluntari: [44.49, 26.17], otopeni: [44.55, 26.07],
  "popesti-leordeni": [44.38, 26.17], chiajna: [44.46, 25.98], bragadiru: [44.3711, 25.9753], medias: [46.1667, 24.35],
  turda: [46.5667, 23.7833], mangalia: [43.8167, 28.5833], navodari: [44.3167, 28.6167], sinaia: [45.35, 25.55],
  floresti: [46.7475, 23.4908],
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\bmunicipiul\b|\bsector(ul)?\s*\d\b/g, "").replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();

export function cityCentre(city: string | null | undefined): LatLng | null {
  if (!city) return null;
  const c = CENTRES[norm(city)] ?? CENTRES[norm(city).replace(/ /g, "-")];
  return c ? { lat: c[0], lng: c[1] } : null;
}

export interface Place extends LatLng {
  /** True when the pin stands at the city centre because the property has no position of its own. */
  approximate: boolean;
}

/** Where to draw a property: its own position, else the centre of its city, else nowhere. */
export function placeOf(p: { latitude: number | string | null; longitude: number | string | null; city: string | null }): Place | null {
  const own = p.latitude != null && p.longitude != null ? pair(String(p.latitude), String(p.longitude)) : null;
  if (own) return { ...own, approximate: false };
  const c = cityCentre(p.city);
  return c ? { ...c, approximate: true } : null;
}
