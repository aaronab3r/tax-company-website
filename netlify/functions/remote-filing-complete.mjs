import { guardPost, jsonResponse, validateRemoteComplete } from "./_lib/security.mjs";
import { callAppsScript, fallbackResponse, REMOTE_FILING_CONFIRMATION } from "./_lib/apps-script.mjs";

export default async function remoteFilingComplete(request, context) {
  try {
    const guarded = await guardPost(request, context, { bucket: "remote-complete" });
    if (guarded.errorResponse) return guarded.errorResponse;

    const parsed = validateRemoteComplete(guarded.body);
    if (!parsed.ok) {
      return jsonResponse(400, { ok: false, error: parsed.error, fields: parsed.fields });
    }

    const { submissionId, folderId, uploadedCount } = parsed.value;
    await callAppsScript({ action: "remote_filing_complete", submissionId, folderId, uploadedCount }, request);
    return jsonResponse(200, { ok: true, submissionId, message: REMOTE_FILING_CONFIRMATION });
  } catch (error) {
    return fallbackResponse(error);
  }
}
