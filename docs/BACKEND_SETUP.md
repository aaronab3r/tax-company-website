# Website submissions

Netlify Functions validate both forms, check the honeypot and timing, and limit requests per IP within each running instance. They send only validated fields and file metadata to Google Apps Script. If configuration is missing or Google fails, the form keeps its values and shows the setup message. A failed response can occur after storage or mail delivery. Check Drive before asking someone to resubmit.

## Client setup

1. Sign in as ramirezlegacyconsulting@gmail.com and create a standalone Apps Script project. Copy apps-script/Code.gs into the editor. Replace only the SHARED_SECRET declaration's placeholder in that private copy with a long random secret. Keep the deployed source and secret out of Git and the public site.
2. Run setupStorage and authorize Drive, Sheets and mail. The first authenticated submission can also initialize storage. Verify the Website Submissions folder, Remote Filing Submissions subfolder and inquiries spreadsheet are restricted to the owner. Keep the three storage IDs in Script Properties. Do not enable link sharing.
3. Deploy as a web app with **Execute as Me** and **Who has access Anyone**. Copy the deployed /exec URL. Opening it should show the service name and ok true. Update the deployment version after script changes.
4. Set these Netlify environment variables for Functions and redeploy.

| Variable | Value |
| --- | --- |
| APPS_SCRIPT_URL | The exact deployed /exec URL |
| APPS_SCRIPT_SHARED_SECRET | Same secret as in the private script |
| TEST_EMAIL_OVERRIDE | Set to aaronthegoat192@gmail.com on previews. Leave unset in production. |

Any nonempty override or the X-Test-Mode header set to true sends both messages only to aaronthegoat192@gmail.com with the [TEST MODE] prefix. Test mode still writes to Drive and Sheets. Use synthetic information. Test both forms, including a 10 MB file, and verify the restricted links, rows and inbox before going live.

## Remote Filing

Initialization saves the summary and JSON in a private submission folder. The browser posts one base64 file at a time directly to the deployed script as text/plain, avoiding a CORS preflight and Netlify's roughly 6 MB Function body limit. A 10 MB file expands to about 13.3 MB in base64. Up to ten files are accepted.

Only Netlify and the script know APPS_SCRIPT_SHARED_SECRET. The browser receives a temporary uploadToken bound to the submission ID, folder and approved file list. Treat it as confidential. Each index can create one file. Script cache entries expire after 30 minutes and may be evicted earlier. Completion through Netlify checks the stored files, logs contact information and a count, sends notifications and invalidates the token. A private marker makes completed requests safe to repeat. Review incomplete folders manually.

The on-screen and emailed confirmation reads

> Thank you. We received your Remote Filing information. We will review it and contact you within 1 to 2 business days. If documents are missing, we will let you know what we still need.
