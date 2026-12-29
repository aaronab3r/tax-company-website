import { FALLBACK_MESSAGE, jsonResponse } from "./security.mjs";

export { FALLBACK_MESSAGE };

export function fallbackResponse(error) {
  const response = jsonResponse(503, { ok: false, fallback: true, error: FALLBACK_MESSAGE });
  if (error?.expired) response.headers.set("X-Upload-Expired", "true");
  return response;
}

export function isAppsScriptConfigured() {
  const secret = process.env.APPS_SCRIPT_SHARED_SECRET;
  return Boolean(process.env.APPS_SCRIPT_URL?.trim() && secret?.trim() && secret !== "__REPLACE_WITH_SHARED_SECRET__");
}

export async function callAppsScript(payload, request) {
  if (!isAppsScriptConfigured()) throw new Error(FALLBACK_MESSAGE);
  const testMode = Boolean(process.env.TEST_EMAIL_OVERRIDE) || request?.headers.get("X-Test-Mode") === "true";
  const response = await fetch(process.env.APPS_SCRIPT_URL, {
    method: "POST",
    redirect: "follow",
    signal: AbortSignal.timeout(23000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...payload,
      sharedSecret: process.env.APPS_SCRIPT_SHARED_SECRET,
      testMode,
      testEmailOverride: testMode ? "aaronthegoat192@gmail.com" : undefined,
    }),
  });
  if (!response.ok) throw new Error(FALLBACK_MESSAGE);
  const data = await response.json();
  if (data?.expired === true) throw Object.assign(new Error(FALLBACK_MESSAGE), { expired: true });
  if (data?.ok !== true || data.submissionId !== payload.submissionId) throw new Error(FALLBACK_MESSAGE);
  return data;
}

export const REMOTE_FILING_CONFIRMATION =
  "Thank you. We received your Remote Filing information. We will review it and contact you within 1 to 2 business days. If documents are missing, we will let you know what we still need.";

export const CONTACT_CONFIRMATION = "Thank you. We received your message and will contact you.";
