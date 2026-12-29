# Backend setup for Ramirez Legacy Consulting

The site is a static site plus three Netlify Functions. Get in Touch writes a row to Google Sheets and sends email. Remote Filing creates a private Drive folder, lets the browser upload documents straight to Google Drive, then writes a short log row and sends email.

Staff notification emails contain only a notice that a submission arrived, the submission ID, and a link to the restricted Sheet or Drive folder. They do not include Social Security numbers, bank account numbers, routing numbers, dates of birth, or tax details.

Do not commit keys, tokens, or filled-in environment values.

## 1. Google authentication

Use **OAuth2 for Aaron’s personal Gmail My Drive**. Uploads use Aaron’s storage quota. Sharing a My Drive folder with a service account still leaves it unable to own uploads and can cause [storageQuotaExceeded](https://developers.google.com/workspace/drive/api/guides/handle-errors#storageQuotaExceeded).

Both Drive and Sheets use OAuth2 when all three OAuth variables below are nonblank. Otherwise they use the service account. A failed refresh returns an error without switching accounts.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or choose a project for Ramirez Legacy Consulting.
2. Enable the **Google Drive API** and the **Google Sheets API**.
### Recommended for Aaron’s My Drive — OAuth2 refresh token

1. In **Google Auth Platform**, open **Branding** and complete setup with the app name and support email. Choose **External** under **Audience** for Gmail. If testing, add Aaron’s Gmail address as a test user.
2. Under **Data Access**, add `https://www.googleapis.com/auth/drive` and `https://www.googleapis.com/auth/spreadsheets`. These grant broad access to the signed-in account’s files and spreadsheets. Only Aaron should authorize this connection.
3. Before generating the long-term token, move the app to **In production** under **Audience** and complete any required verification. External apps in Testing receive [refresh tokens that expire after seven days](https://developers.google.com/identity/protocols/oauth2#expiration) for these scopes. Repeat steps 5–7 after publishing if you tested first.
4. Under **Clients**, create a **Web application** OAuth client. Add exactly `https://developers.google.com/oauthplayground` as an authorized redirect URI. Save the client ID and secret securely.
5. Open [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/). In the gear menu select **Use your own OAuth credentials**, enter that client ID and secret, and select **Offline** access and **Consent** for the prompt.
6. In Playground Step 1, enter both scope URLs from step 2 separated by a space. Click **Authorize APIs**, sign in as Aaron and approve both permissions. In Playground Step 2, click **Exchange authorization code for tokens**.
7. In Netlify Functions environment variables, set `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` from step 4 and `GOOGLE_OAUTH_REFRESH_TOKEN` to the **Refresh token** from step 6. Keep the short-lived access token out of configuration. Redeploy after completing sections 2–5.

### Alternative for Google Workspace Shared Drives — service account

Leave the OAuth variables unset.

1. Create a service account. Copy its email address (it looks like `something@project-id.iam.gserviceaccount.com`).
2. Create a JSON key for that service account and download it. Store the file in a password manager. Do not put it in git.

You can give Netlify the key in either of these ways:

- `GOOGLE_SERVICE_ACCOUNT_JSON`: the whole JSON file, or the same JSON encoded as base64. Base64 is safer when a host panel wraps lines. Create it with `base64 -w 0 service-account.json`.
- Or set both `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`. If the private key is one line, keep the `\n` sequences in it. The function turns those into real line breaks.

Use one method, not a mix of a broken JSON value and a second key.

## 2. Restricted Google Drive folder

1. For OAuth2, sign in as Aaron and create or select the restricted `Remote Filing` folder in My Drive.
2. For the service account alternative, create the folder in a restricted Workspace Shared Drive and grant the service account permission to create folders and upload files there.
3. Share it only with the staff members who should see client documents. Aaron should confirm that list before launch.
4. Do not turn on "anyone with the link." New submission folders are created inside this folder and inherit its access.
5. Copy the folder ID from the URL. In `https://drive.google.com/drive/folders/FOLDER_ID` the ID is `FOLDER_ID`. Set it as `GOOGLE_DRIVE_REMOTE_FILING_FOLDER_ID`.

Each submission creates a subfolder named `YYYY-MM-DD_TaxpayerName_shortId` and stores:

- `submission-summary.txt`
- `submission-data.json`
- the uploaded documents
- `completion-marker.json` after the submission finishes

The browser uploads each file directly to Google Drive with a resumable session URL. File bytes do not pass through the Netlify Function, so a document can be up to 10 MB even though a Function body is limited to about 6 MB.

Accepted types: PDF, JPG, JPEG, PNG, HEIC, DOC, DOCX, XLS, XLSX, CSV. Maximum 10 MB per file and 10 files per submission. The site does not virus-scan uploads. Open them only on a staff computer you trust.

## 3. Google Sheet

1. Create a spreadsheet for website submissions.
2. Add a tab named exactly `Get in Touch Inquiries`.
3. Add a tab named exactly `Remote Filing Log`.
4. Put these headers in row 1 and freeze that row.

Get in Touch Inquiries, columns A through H:

| A | B | C | D | E | F | G | H |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Submitted at | Submission ID | Name | Email | Phone | Service type | Notes | Source |

Remote Filing Log, columns A through J:

| A | B | C | D | E | F | G | H | I | J |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Submitted at | Submission ID | Referred by | Taxpayer name | Email | Phone | Filing status | Uploaded files | Drive folder | Status |

The Remote Filing log does not store Social Security numbers, dates of birth, bank account numbers, or routing numbers. Those details stay in the restricted Drive folder.

5. Ensure Aaron can edit the spreadsheet for OAuth2. For a Shared Drive deployment using a service account, share the spreadsheet with its email as **Editor**. Do not publish the sheet to the web.
6. Copy the spreadsheet ID from the URL (`https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit`) and set `GOOGLE_SHEETS_ID`.

## 4. Email

Choose one provider.

### Resend

1. Create a Resend account and verify the sender domain.
2. Set `RESEND_API_KEY`.
3. Set `RESEND_FROM` to a verified sender, for example `Ramirez Legacy Consulting <notifications@ramirezlegacyconsulting.com>`.

### SMTP

Set all of these:

- `SMTP_HOST`
- `SMTP_PORT` (usually `587`, or `465` for implicit TLS)
- `SMTP_USER`
- `SMTP_PASS`
- `SMTP_FROM`

If both Resend and SMTP are set, the function uses Resend.

### Safety switches

- `EMAIL_DISABLED`: set to `true` to skip every email and return success for the mail step. Drive and Sheet writes still run. Use this only for a controlled test.
- `TEST_EMAIL_OVERRIDE`: when this is set, every staff notice and every client confirmation is sent to that address instead, and the subject starts with `[PREVIEW TEST]`. Set it on Netlify Deploy Previews and branch deploys so a test never emails `ramirezlegacyconsulting@gmail.com` or a real client. Leave it unset in production.
- `NOTIFICATION_EMAIL`: inbox for staff notices. If unset, notices go to `ramirezlegacyconsulting@gmail.com`.

Client confirmations for Remote Filing use this sentence:

> Thank you. We received your Remote Filing information. We will review it and contact you within 1 to 2 business days. If documents are missing, we will let you know what we still need.

## 5. Netlify environment variables

In the Netlify site, open **Site configuration → Environment variables**. Add the names below. Enter the secret values only in Netlify, never in the repository.

| Name | Required | Purpose |
| --- | --- | --- |
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth2 | Web application client ID |
| `GOOGLE_OAUTH_CLIENT_SECRET` | OAuth2 | Matching client secret |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | OAuth2 | Aaron’s offline refresh token |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Service account key option | Full service-account JSON, or base64 of that JSON |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | With the private key | Service account email, if you are not using the JSON variable |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | With the email | Service account private key |
| `GOOGLE_DRIVE_REMOTE_FILING_FOLDER_ID` | Yes | Restricted Remote Filing parent folder |
| `GOOGLE_SHEETS_ID` | Yes | Spreadsheet that holds both tabs |
| `NOTIFICATION_EMAIL` | No | Staff notice inbox. Defaults to ramirezlegacyconsulting@gmail.com |
| `RESEND_API_KEY` | For Resend | Resend API key |
| `RESEND_FROM` | For Resend | Verified from-address |
| `SMTP_HOST` | For SMTP | SMTP server |
| `SMTP_PORT` | For SMTP | SMTP port |
| `SMTP_USER` | For SMTP | SMTP username |
| `SMTP_PASS` | For SMTP | SMTP password |
| `SMTP_FROM` | For SMTP | From-address |
| `EMAIL_DISABLED` | No | `true` skips sending |
| `TEST_EMAIL_OVERRIDE` | On previews | Redirects every email to this inbox |

Scope `TEST_EMAIL_OVERRIDE` to Deploy Previews. Do not set it on Production.

The functions also rate-limit each IP to 8 submissions per 15 minutes per form, ignore a filled honeypot field named `company_website`, and reject a form that was submitted less than 1.5 seconds after it opened or more than 24 hours later. That limiter lives in function memory, so it resets on a cold start. It is a basic bot control, not a firewall.

## 6. Deploy checks

1. Run `npm test` locally. It checks pages, forbidden content, and the validators. It does not call Google.
2. Deploy to a preview with `TEST_EMAIL_OVERRIDE` set.
3. Send a Get in Touch test. Confirm a row in `Get in Touch Inquiries` and that both emails arrived only at the override inbox.
4. Send a Remote Filing test with one small PDF. Confirm the subfolder, the summary file, the uploaded PDF, a row in `Remote Filing Log`, and the client confirmation sentence.
5. Open the Drive folder in a private browser window where you are not signed in. The folder and the file links should not open.
6. Remove `TEST_EMAIL_OVERRIDE` from Production before announcing the site.

Privacy Policy and Terms pages are marked DRAFT for Aaron and Andrea to review before publishing.
