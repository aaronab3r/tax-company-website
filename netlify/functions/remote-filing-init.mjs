import {
  createSubmissionId,
  guardPost,
  jsonResponse,
  validateRemoteFiling,
} from "./_lib/security.mjs";
import {
  buildFolderName,
  createDriveFolder,
  createDriveResumableUploadUrl,
  driveFolderUrl,
  uploadDriveTextFile,
} from "./_lib/google.mjs";

function line(label, value) {
  const text = value == null || value === "" ? "—" : String(value);
  return `${label}: ${text}`;
}

export function formatSubmissionSummary(value, submissionId, submittedAt) {
  const dependents = value.dependents.length
    ? value.dependents
        .map((dep, index) =>
          [
            `Dependent ${index + 1}`,
            line("Name", dep.name),
            line("Date of birth", dep.dateOfBirth),
            line("Last 4 of SSN", dep.ssnLast4),
            line("Relationship", dep.relationship),
            line("Months in home", dep.monthsLived),
          ].join("\n"),
        )
        .join("\n\n")
    : "None listed";

  return [
    "Ramirez Legacy Consulting LLC — Remote Filing submission",
    "Restricted to authorized staff. Do not forward this file by email.",
    line("Submission ID", submissionId),
    line("Submitted at", submittedAt),
    "",
    line("Referred by", value.referredBy),
    line("Taxpayer name", value.taxpayerName),
    line("Last 4 of SSN", value.ssnLast4),
    line("Date of birth", value.dateOfBirth),
    line("Spouse name", value.spouseName),
    line("Spouse date of birth", value.spouseDateOfBirth),
    line("Spouse last 4 of SSN", value.spouseSsnLast4),
    line("Address", value.address),
    line("City", value.city),
    line("State", value.state),
    line("ZIP", value.zip),
    line("Phone (cell)", value.phoneCell),
    line("Phone (work)", value.phoneWork),
    line("Email", value.email),
    line("Filing status", value.filingStatus),
    "",
    line("Delinquent on child support, student loans, IRS, or other federal loans", value.delinquent),
    line("Marketplace insurance (Form 1095-A required if yes)", value.marketplaceInsurance),
    "",
    "Dependents (youngest first)",
    dependents,
    "",
    line("Form 8332 or similar statement", value.form8332),
    line("Childcare provider", value.childcare.providerName),
    line("Provider SSN/EIN", value.childcare.providerTaxId),
    line("Provider address", value.childcare.providerAddress),
    line("Amount paid to provider", value.childcare.amountPaid),
    "",
    line("Direct deposit requested", value.refundDeposit),
    line("Routing number", value.routingNumber),
    line("Account number", value.accountNumber),
    line("Bank name", value.bankName),
    line("Certification", value.certification),
    line("Files", value.files.map((file) => file.name).join(", ")),
  ].join("\n");
}

export default async function remoteFilingInit(request, context) {
  try {
    const guarded = await guardPost(request, context, { bucket: "remote-init" });
    if (guarded.errorResponse) return guarded.errorResponse;

    const parsed = validateRemoteFiling(guarded.body);
    if (!parsed.ok) {
      return jsonResponse(400, { ok: false, error: parsed.error, fields: parsed.fields });
    }

    const parentId = process.env.GOOGLE_DRIVE_REMOTE_FILING_FOLDER_ID;
    if (!parentId || !process.env.GOOGLE_SHEETS_ID) {
      return jsonResponse(500, { ok: false, error: "Remote filing is not configured yet. Please call us." });
    }

    const submissionId = createSubmissionId("RF");
    const submittedAt = new Date().toISOString();
    const folderName = buildFolderName(parsed.value.taxpayerName, submissionId);
    const folder = await createDriveFolder(parentId, folderName);
    const summary = formatSubmissionSummary(parsed.value, submissionId, submittedAt);
    const record = { submissionId, submittedAt, ...parsed.value };
    await uploadDriveTextFile(folder.id, "submission-summary.txt", summary, "text/plain");
    await uploadDriveTextFile(
      folder.id,
      "submission-data.json",
      JSON.stringify(record, null, 2),
      "application/json",
    );

    const origin = guarded.origin || "https://ramirezlegacyconsulting.com";
    const uploads = await Promise.all(parsed.value.files.map(async (file) => {
      const uploadUrl = await createDriveResumableUploadUrl({
        folderId: folder.id,
        filename: file.name,
        mimeType: file.contentType,
        fileSize: file.size,
        origin,
      });
      return {
        index: file.index,
        name: file.name,
        uploadUrl,
        contentType: file.contentType,
        size: file.size,
      };
    }));

    return jsonResponse(200, {
      ok: true,
      submissionId,
      folderId: folder.id,
      folderUrl: driveFolderUrl(folder.id),
      uploads,
    });
  } catch {
    console.error("remote filing init failed");
    return jsonResponse(500, {
      ok: false,
      error: "We could not start your Remote Filing submission. Please call us or try again.",
    });
  }
}
