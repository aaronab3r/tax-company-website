export * from "../../../js/validation.js";

export const FILL_MIN_MS = 1500;
export const FILL_MAX_MS = 24 * 60 * 60 * 1000;


export function createSubmissionId(prefix, date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  const rand = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export function createRateLimiter({ limit = 8, windowMs = 15 * 60 * 1000 } = {}) {
  const hits = new Map();
  function consume(key, now = Date.now()) {
    const id = String(key || "unknown");
    const start = now - windowMs;
    const recent = (hits.get(id) || []).filter((ts) => ts > start);
    if (recent.length >= limit) {
      hits.set(id, recent);
      return { ok: false, retryAfterMs: Math.max(0, recent[0] + windowMs - now) };
    }
    recent.push(now);
    hits.set(id, recent);
    return { ok: true, remaining: limit - recent.length };
  }
  consume.reset = () => hits.clear();
  return consume;
}

export const consumeRateLimit = createRateLimiter();

export function checkHoneypot(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Unable to submit the form." };
  }
  const value = body.company_website;
  if (value == null) return { ok: true };
  if (typeof value !== "string") return { ok: false, error: "Unable to submit the form." };
  if (value.trim() !== "") return { ok: false, error: "Unable to submit the form." };
  return { ok: true };
}

export function checkFillTime(startedAt, now = Date.now()) {
  if (!["number", "string"].includes(typeof startedAt)) return { ok: false, error: "Invalid form session." };
  const started = typeof startedAt === "number" ? startedAt : Number(String(startedAt ?? "").trim());
  if (!Number.isSafeInteger(started)) {
    return { ok: false, error: "Please refresh the page and complete the form again." };
  }
  const elapsed = now - started;
  if (elapsed < FILL_MIN_MS) {
    return { ok: false, error: "Please take a moment to complete the form, then send it again." };
  }
  if (elapsed > FILL_MAX_MS) {
    return { ok: false, error: "This form session expired. Please refresh the page and try again." };
  }
  return { ok: true };
}

export function originsMatch(origin, host) {
  if (!origin) return { ok: true, origin: "" };
  let url;
  try {
    url = new URL(origin);
  } catch {
    return { ok: false, error: "Cross-origin request was blocked." };
  }
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.origin !== origin || (url.protocol !== "https:" && !local)) {
    return { ok: false, error: "Cross-origin request was blocked." };
  }
  const originHost = url.host.toLowerCase();
  const requestHost = String(host || "").toLowerCase();
  if (!requestHost) return { ok: false, error: "Cross-origin request was blocked." };
  if (originHost === requestHost) return { ok: true, origin };
  const known = new Set(["ramirezlegacyconsulting.com", "www.ramirezlegacyconsulting.com"]);
  if (known.has(originHost) && known.has(requestHost)) return { ok: true, origin };
  return { ok: false, error: "Cross-origin request was blocked." };
}

export function checkOrigin(request) {
  const origin = request.headers.get("origin");
  const host = new URL(request.url).host;
  return originsMatch(origin, host);
}

export function clientIp(request, context) {
  if (context?.ip) return String(context.ip);
  const header =
    request.headers.get("x-nf-client-connection-ip") ||
    request.headers.get("x-forwarded-for") ||
    "";
  const ip = String(header).split(",")[0].trim();
  if (ip) return ip;
  return "unknown";
}

export function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function readJson(request) {
  let text = "";
  try {
    text = await request.text();
  } catch {
    return { ok: false, error: "The form could not be read." };
  }
  if (!text) return { ok: false, error: "The form was empty." };
  if (text.length > 200000) return { ok: false, error: "The form is too large." };
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, error: "The form could not be read." };
    }
    return { ok: true, body };
  } catch {
    return { ok: false, error: "The form could not be read." };
  }
}

export async function guardPost(request, context = {}, { bucket = "form" } = {}) {
  if (!request || request.method !== "POST") {
    return { errorResponse: jsonResponse(405, { ok: false, error: "Method not allowed." }) };
  }
  const originCheck = checkOrigin(request);
  if (!originCheck.ok) {
    return { errorResponse: jsonResponse(403, { ok: false, error: originCheck.error }) };
  }
  const parsed = await readJson(request);
  if (!parsed.ok) {
    return { errorResponse: jsonResponse(400, { ok: false, error: parsed.error }) };
  }
  const honeypot = checkHoneypot(parsed.body);
  if (!honeypot.ok) {
    return { errorResponse: jsonResponse(400, { ok: false, error: honeypot.error }) };
  }
  const timing = checkFillTime(parsed.body._startedAt);
  if (!timing.ok) {
    return { errorResponse: jsonResponse(400, { ok: false, error: timing.error }) };
  }
  const rate = consumeRateLimit(`${bucket}:${clientIp(request, context)}`);
  if (!rate.ok) {
    return {
      errorResponse: jsonResponse(429, {
        ok: false,
        error: "Too many submissions. Please wait and try again.",
      }),
    };
  }
  return { body: parsed.body, origin: request.headers.get("origin") || "" };
}
