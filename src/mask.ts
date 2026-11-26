// Ascunde datele personale înainte să ajungă în jurnal.
// Regula proiectului: emailurile și telefoanele nu se scriu niciodată în loguri.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Carduri: 13–19 cifre, eventual cu spații sau liniuțe
const CARD = /\b(?:\d[ -]?){13,19}\b/g;
// Telefoane: 7+ cifre, cu +, spații, liniuțe, puncte sau paranteze între ele
const PHONE = /(?<![\w])\+?\(?\d[\d\s().-]{6,}\d(?![\w])/g;

// 22.11: adresele companiei nu sunt date personale → rămân (ex. support@loadhunter.io în răspunsul omului)
const COMPANY_DOMAINS = ["loadhunter.io", "loadhunt.ai"];
const isCompany = (domain: string) =>
  COMPANY_DOMAINS.some((d) => domain.toLowerCase() === d || domain.toLowerCase().endsWith(`.${d}`));

export function maskText(text: string): string {
  return text
    .replace(EMAIL, (m) => {
      const [user, domain] = m.split("@");
      return isCompany(domain) ? m : `${user[0]}***@${domain}`;
    })
    .replace(CARD, "[card ascuns]")
    .replace(PHONE, (m) => {
      const digits = m.replace(/\D/g, "");
      // Sub 7 cifre nu e telefon (ex: un număr de load sau o sumă) — îl lăsăm
      return digits.length >= 7 ? `[telefon ***${digits.slice(-2)}]` : m;
    });
}

// Maschează recursiv orice text dintr-un obiect (pentru câmpul payload)
export function maskDeep<T>(value: T): T {
  if (typeof value === "string") return maskText(value) as T;
  if (Array.isArray(value)) return value.map(maskDeep) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, maskDeep(v)]),
    ) as T;
  }
  return value;
}
