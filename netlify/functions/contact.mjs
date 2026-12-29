import {
  createSubmissionId,
  guardPost,
  jsonResponse,
  validateContact,
} from "./_lib/security.mjs";
import { appendSheetRow } from "./_lib/google.mjs";
import {
  CONTACT_CONFIRMATION,
  buildContactClientEmail,
  buildNotification,
  notificationRecipient,
  sendEmail,
} from "./_lib/email.mjs";

export default async function contact(request, context) {
  try {
    const guarded = await guardPost(request, context, { bucket: "contact" });
    if (guarded.errorResponse) return guarded.errorResponse;

    const parsed = validateContact(guarded.body);
    if (!parsed.ok) {
      return jsonResponse(400, { ok: false, error: parsed.error, fields: parsed.fields });
    }

    const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
    if (!spreadsheetId) {
      return jsonResponse(500, { ok: false, error: "The form is not configured yet. Please call us." });
    }

    const submissionId = createSubmissionId("GT");
    const submittedAt = new Date().toISOString();
    await appendSheetRow(spreadsheetId, "'Get in Touch Inquiries'!A:H", [
      submittedAt,
      submissionId,
      parsed.value.name,
      parsed.value.email,
      parsed.value.phone,
      parsed.value.serviceType,
      parsed.value.notes,
      "Website",
    ]);

    const link = `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
    const notice = buildNotification({ submissionId, link });
    await sendEmail({ to: notificationRecipient(), subject: notice.subject, text: notice.text });
    const client = buildContactClientEmail();
    await sendEmail({ to: parsed.value.email, subject: client.subject, text: client.text });

    return jsonResponse(200, { ok: true, submissionId, message: CONTACT_CONFIRMATION });
  } catch {
    console.error("contact submission failed");
    return jsonResponse(500, {
      ok: false,
      error: "We could not send your message. Please call us or try again.",
    });
  }
}
