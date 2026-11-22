// Adresa pe care o cheamă Vercel Cron o dată pe zi (vercel.json → "crons").
// Vercel trimite singur antetul Authorization: Bearer <CRON_SECRET>.
// Lucrul se face ÎNAINTE de răspuns (nu în fundal): cron-ul așteaptă, iar în jurnalul Vercel se vede rezultatul.
import { timingSafeEqual } from "node:crypto";
import { config } from "../src/config";
import { runDailyReview } from "../src/kb/daily";

// Compară cheia în timp constant (nu se poate ghici literă cu literă)
function authorized(header: string | null): boolean {
  const expected = config.cronSecret;
  if (!expected || !header) return false; // fără CRON_SECRET în setări: refuzăm tot
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${expected}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request): Promise<Response> {
  if (!authorized(request.headers.get("authorization"))) return new Response("unauthorized", { status: 401 });
  const result = await runDailyReview();
  // 500 la eroare → apare roșu în Vercel → Cron Jobs (alerta în Telegram e trimisă deja)
  return Response.json(result, { status: result.status === "error" ? 500 : 200 });
}