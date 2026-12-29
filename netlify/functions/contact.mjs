import {
  createSubmissionId,
  guardPost,
  jsonResponse,
  validateContact,
} from "./_lib/security.mjs";
import { callAppsScript, fallbackResponse, CONTACT_CONFIRMATION } from "./_lib/apps-script.mjs";

export default async function contact(request, context) {
  try {
    const guarded = await guardPost(request, context, { bucket: "contact" });
    if (guarded.errorResponse) return guarded.errorResponse;

    const parsed = validateContact(guarded.body);
    if (!parsed.ok) {
      return jsonResponse(400, { ok: false, error: parsed.error, fields: parsed.fields });
    }

    const submissionId = createSubmissionId("GT");
    await callAppsScript({ action: "contact", submissionId, ...parsed.value }, request);
    return jsonResponse(200, { ok: true, submissionId, message: CONTACT_CONFIRMATION });
  } catch {
    return fallbackResponse();
  }
}
