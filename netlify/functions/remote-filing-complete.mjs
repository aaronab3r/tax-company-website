import { guardPost, jsonResponse, validateRemoteComplete } from "./_lib/security.mjs";
import {
  appendSheetRow,
  listSubmissionFiles,
  readSubmissionRecord,
  getDriveFile,
  uploadDriveTextFile,
} from "./_lib/google.mjs";
import {
  REMOTE_FILING_CONFIRMATION,
  buildNotification,
  buildRemoteClientEmail,
  notificationRecipient,
  sendEmail,
} from "./_lib/email.mjs";

export default async function remoteFilingComplete(request, context) {
  try {
    const guarded = await guardPost(request, context, { bucket: "remote-complete" });
    if (guarded.errorResponse) return guarded.errorResponse;

    const parsed = validateRemoteComplete(guarded.body);
    if (!parsed.ok) {
      return jsonResponse(400, { ok: false, error: parsed.error, fields: parsed.fields });
    }

    const parentId = process.env.GOOGLE_DRIVE_REMOTE_FILING_FOLDER_ID;
    const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
    if (!parentId || !spreadsheetId) {
      return jsonResponse(500, { ok: false, error: "Remote filing is not configured yet. Please call us." });
    }

    const folder = await getDriveFile(parsed.value.folderId);
    const shortId = parsed.value.submissionId.split("-").pop();
    const parents = Array.isArray(folder.parents) ? folder.parents : [];
    if (
      folder.trashed ||
      folder.mimeType !== "application/vnd.google-apps.folder" ||
      !parents.includes(parentId) ||
      !String(folder.name || "").endsWith(`_${shortId}`)
    ) {
      return jsonResponse(400, { ok: false, error: "Folder reference is invalid." });
    }

    const files = await listSubmissionFiles(parsed.value.folderId);
    const recordFile = files.find((file) => file.name === "submission-data.json");
    if (!recordFile) return jsonResponse(409, { ok: false, error: "Submission record unavailable. Please retry." });
    const record = await readSubmissionRecord(recordFile.id);
    const keys = ["submissionId", "taxpayerName", "email", "phoneCell", "filingStatus", "referredBy"];
    if (keys.some((key) => record[key] !== parsed.value[key]) ||
        record.files.length !== parsed.value.uploadedCount) {
      return jsonResponse(400, { ok: false, error: "Submission details do not match." });
    }

    if (files.some((file) => file.name === "completion-marker.json")) {
      return jsonResponse(200, {
        ok: true,
        submissionId: parsed.value.submissionId,
        message: REMOTE_FILING_CONFIRMATION,
      });
    }

    // Consume each match once, even when two sanitized names are identical.
    for (const expected of record.files) {
      const index = files.findIndex((file) => file.name === expected.name &&
        Number(file.size) === expected.size && file.mimeType === expected.contentType);
      if (index < 0) {
        return jsonResponse(409, { ok: false, error: "Waiting for your documents. Please retry in a moment." });
      }
      files.splice(index, 1);
    }

    const submittedAt = new Date().toISOString();
    await appendSheetRow(spreadsheetId, "'Remote Filing Log'!A:J", [
      submittedAt,
      parsed.value.submissionId,
      parsed.value.referredBy,
      parsed.value.taxpayerName,
      parsed.value.email,
      parsed.value.phoneCell,
      parsed.value.filingStatus,
      parsed.value.uploadedCount,
      parsed.value.folderUrl,
      "Received",
    ]);

    const notice = buildNotification({
      submissionId: parsed.value.submissionId,
      link: parsed.value.folderUrl,
    });
    await sendEmail({ to: notificationRecipient(), subject: notice.subject, text: notice.text });
    const client = buildRemoteClientEmail();
    await sendEmail({ to: parsed.value.email, subject: client.subject, text: client.text });

    await uploadDriveTextFile(
      parsed.value.folderId,
      "completion-marker.json",
      JSON.stringify(
        {
          submissionId: parsed.value.submissionId,
          completedAt: submittedAt,
          uploadedCount: parsed.value.uploadedCount,
        },
        null,
        2,
      ),
      "application/json",
    );

    return jsonResponse(200, {
      ok: true,
      submissionId: parsed.value.submissionId,
      message: REMOTE_FILING_CONFIRMATION,
    });
  } catch {
    console.error("remote filing complete failed");
    return jsonResponse(500, {
      ok: false,
      error: "We could not finish your Remote Filing submission. Please call us and we will look it up.",
    });
  }
}
