// Programul suportului: când lucrează oamenii (atunci botul tace).
// Regulile proprietarului (12.11.2026): luni–vineri 14:00–22:00, ora Moldovei;
// weekend și sărbătorile federale SUA = suportul nu lucrează (sărbătoarea exact în ziua ei, ora Moldovei).
import { config } from "./config";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface Range {
  days: number[]; // 0 = duminică ... 6 = sâmbătă
  start: number; // minute de la miezul nopții, ex. 14:00 = 840
  end: number;
}

// "Mon-Fri=14:00-22:00" (mai multe grupuri, separate cu ";") → listă de intervale
export function parseHours(text: string): Range[] {
  return text.split(";").map((part) => {
    const m = part.trim().match(/^(\w{3})(?:-(\w{3}))?=(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
    if (!m) throw new Error(`SUPPORT_HOURS greșit: "${part}" (exemplu corect: Mon-Fri=14:00-22:00)`);
    const from = DAYS.indexOf(m[1]);
    const to = DAYS.indexOf(m[2] ?? m[1]);
    if (from < 0 || to < 0 || from > to) throw new Error(`SUPPORT_HOURS: zile greșite în "${part}"`);
    const start = Number(m[3]) * 60 + Number(m[4]);
    const end = Number(m[5]) * 60 + Number(m[6]);
    if (start >= end || end > 24 * 60) throw new Error(`SUPPORT_HOURS: ore greșite în "${part}"`);
    const days = [];
    for (let d = from; d <= to; d++) days.push(d);
    return { days, start, end };
  });
}

// Data și ora într-un fus orar (ține cont singur de ora de vară/iarnă)
// Data și ora într-un fus orar (ține cont singur de ora de vară/iarnă).
// Formatul se creează o singură dată pe fus orar: e lent de creat, rapid de folosit.
const formatters = new Map<string, Intl.DateTimeFormat>();
export function localTime(now: Date, timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    formatters.set(timeZone, f);
  }
  const parts = f.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return {
    year: Number(get("year")),
    monthDay: `${get("month")}-${get("day")}`, // "12-25"
    weekday: DAYS.indexOf(get("weekday")),
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

// A n-a zi de un anumit fel din lună (n = -1: ultima). month: 1–12, weekday: 0 = duminică
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  let day: number;
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    day = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  } else {
    const lastDate = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const last = new Date(Date.UTC(year, month - 1, lastDate)).getUTCDay();
    day = lastDate - ((last - weekday + 7) % 7);
  }
  return `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Sărbătorile federale SUA dintr-un an, ca "LL-ZZ" (lista proprietarului)
export function usHolidays(year: number): Set<string> {
  return new Set([
    "01-01", // Anul Nou
    nthWeekday(year, 1, 1, 3), // Martin Luther King: a treia luni din ianuarie
    nthWeekday(year, 2, 1, 3), // Ziua Președinților: a treia luni din februarie
    nthWeekday(year, 5, 1, -1), // Memorial Day: ultima luni din mai
    "06-19", // Juneteenth
    "07-04", // Ziua Independenței
    nthWeekday(year, 9, 1, 1), // Labor Day: prima luni din septembrie
    nthWeekday(year, 10, 1, 2), // Ziua lui Columb: a doua luni din octombrie
    "11-11", // Ziua Veteranilor
    nthWeekday(year, 11, 4, 4), // Thanksgiving: a patra joi din noiembrie
    "12-25", // Crăciunul
  ]);
}

const RANGES = parseHours(config.support.hours); // greșit în setări → aplicația nu pornește

// Lucrează suportul în acest moment? (true = botul tace)
export function isSupportWorking(now: Date = new Date()): boolean {
  const t = localTime(now, config.support.timezone);
  if (usHolidays(t.year).has(t.monthDay)) return false;
  return RANGES.some((r) => r.days.includes(t.weekday) && t.minutes >= r.start && t.minutes < r.end);
}


// Când a început „noaptea asta”: momentul în care suportul a terminat ultima dată lucrul.
// Ex.: joi 23:00 → joi 22:00; sâmbătă 10:00 → vineri 22:00. Ziua (suportul lucrează) → null.
export function offHoursStart(now: Date = new Date()): Date | null {
  if (isSupportWorking(now)) return null;
  const MINUTE = 60_000;
  let t = new Date(Math.floor(now.getTime() / MINUTE) * MINUTE); // la minut fix
  for (let i = 0; i < 14 * 24 * 60; i++) {
    const prev = new Date(t.getTime() - MINUTE);
    if (isSupportWorking(prev)) return t; // minutul de dinainte era program → aici a început noaptea
    t = prev;
  }
  return t; // 14 zile fără program (nu ar trebui să se întâmple)
}