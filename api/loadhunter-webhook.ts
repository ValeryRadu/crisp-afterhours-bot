import { waitUntil } from "@vercel/functions";
import { config } from "../src/config";
import { parsePayload } from "../src/loadhunter/payload";
import { processLoadhunter } from "../src/loadhunter/process";
import { verifySignature } from "../src/loadhunter/signature";

const MAX_BODY_BYTES = 1_000_000;

export async function POST(request: Request): Promise<Response> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return new Response("payload too large", { status: 413 });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return new Response("payload too large", { status: 413 });
  const secret = config.loadhunter.secret;
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!secret || !verifySignature(secret, request.headers.get("x-lh-signature"), raw, nowSeconds)) {
    return new Response("unauthorized", { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const payload = parsePayload(body);
  if (!payload) return new Response("bad request", { status: 400 });

  waitUntil(processLoadhunter(payload));
  return new Response("ok");
}
