# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

MDKKUQUIZDATABASE is the admin/manager dashboard for MDKKUQUIZ, a medical exam quiz platform for KKU medical students (batch 52). Remote: github.com/panascha/MDKKUQUIZDATABASE.

**No build step, no npm, no bundler.** Plain HTML + vanilla JS + CSS served as static files. Open `index.html` directly in a browser or deploy by pushing to GitHub.

This repo is one of three sibling sub-repos in a parent monorepo (`MDKKUQUIZREAL` student quiz app, `MDKKUQUIZBACKEND` GAS backend). See the parent folder's `CLAUDE.md` for cross-repo context, deployment commands, and the `/deploy`, `/issuelist`, `/parse-elearning` slash commands.

## Deployment

```bash
git add <files>
git commit -m "..."
git push origin main
```

The GAS backend URL is hardcoded in `js/config.js` as `window.APPSCRIPT_URL`. Changing backends/URLs requires editing this file; normal backend updates (via `clasp deploy -i`) keep the same URL and need no change here.

## Architecture

Single `index.html` with sidebar navigation. CSS is split into modular files under `css/`, loaded in this order: `variables.css` → `layout.css` → `components.css` → `tables.css` → `modals.css` → `modal-report.css` → `modal-vote.css` → `structure.css` → `converter.css` → `responsive.css`.

**JS modules use regular `const`/`let`/`function` declarations — they are NOT on `window.*`** (unlike MDKKUQUIZREAL). Cross-file sharing relies on script load order in `index.html`; functions are not globally accessible by name from the browser console.

| File | Role & Key Functions |
|------|----------------------|
| `js/purify.min.js`, `js/safe-html.js` | HTML filter, loaded first. DOMPurify 3.5.2 (vendored, do not edit) + `cleanHtml`, `cleanDeep`, `escHtml`, `escJs`, `safeUrl`, `parseExplain`, `renderMarkdownSafe`. **`safe-html.js`, `purify.min.js`, `tools/check.cjs` and `tools/safe-html-test.cjs` are byte-identical in REAL and DATABASE: change both.** |
| `js/config.js` | `window.APPSCRIPT_URL`, `window.globalData`, admin session vars, `window.sessionToken` + `window.GOOGLE_CLIENT_ID` + `window.SHARED_TOKEN_KEY` (Google SSO) |
| `js/auth-google.js` | Google SSO shared with MDKKUQUIZREAL — `resumeSharedGoogleSession()` (auto-login from shared `localStorage['mdkku_session_token']`, same origin on GitHub Pages), `handleGoogleCredentialDb()` (checkGoogleAuth → role-aware welcome), `applyGoogleSessionDb()`; GIS button rendered into login modal on `shown.bs.modal` |
| `js/db.js` | IndexedDB admin cache (same pattern as REAL) |
| `js/api.js` | `sendWithRetry()` — data fetching from GAS (questions, structure, votes, reports, logs); missing `redirect:'follow'` at line ~8 — harmless in-browser since `fetch` follows redirects by default, add only for consistency |
| `js/app.js` | `initApp()`, `finalizeDataLoading()` (called twice by design — once for stale-cache display, once after fresh fetch — not a bug), idle timer, paste handler for image upload |
| `js/ui.js` | Section switching, auth UI update |
| `js/tables.js` | DataTables rendering for questions, reports, votes, logs; bulk bar actions `bulkAddCategoryToSelected`, `bulkSetCategoryOfSelected` (replace categories), `bulkDeleteSelected` (DEVELOPER-only, moves to `Questions_Trash`, restore manual in sheet) |
| `js/bulk-select.js` | Row multi-select (`dbBulk`) + `sendBulkChunks()` chunked POST helper (merges `finalCategories` from `bulkSetQuestionCategories` responses) |
| `js/question.js` | Add/edit question CRUD via GAS |
| `js/structure.js` | Subject/category tree management |
| `js/vote.js` | Vote approval/rejection |
| `js/report.js` | Report review and resolution |
| `js/splitter.js` | PDF batch-split logic — splits large PDFs into page-range batches before sending to Gemini (configurable `batch-limit`, prompts user via SweetAlert2 if PDF exceeds limit) |
| `js/gemini.js` | Gemini AI PDF→questions conversion — sends raw PDF pages as `inline_data` to Gemini REST API; parses JSON response into question objects; `GEMINI_API_BASE` + user-supplied key stored in `sessionStorage` |
| `js/converter-core.js` | Pure converter helpers moved out of `gemini.js` (loaded before it): `buildConverterPrompt`, `buildClinicalBlock`, `parseGeminiResponse(raw, onWarn)`, `validateCategoryFormat(qs, onWarn)`, `strip*`/`sanitizeAnswer`. No DOM/Swal/`globalData`; `gemini.js` passes `dbConverterWarn` as `onWarn`. Harness: `tools/converter-core-harness.cjs` |
| `js/extractor.js` | PDF image extraction via pdf.js — pulls embedded image objects (`paintImageXObject`/`paintJpegXObject`) from each page; falls back to full-page canvas render; deduplicates via 8×8 fingerprint hash |
| `js/queue.js` | Concurrent image upload queue — uploads extracted base64 images to GAS `uploadImage` action with concurrency=2, retry×3, exponential backoff; tracks status per `imgAssignments` entry |
| `js/converter.js` | Legacy data import/conversion tools; orchestrates the full PDF→Gemini→upload→save pipeline |
| `js/announcements.js` | Dynamic banner CRUD UI — add/edit/delete rows against the `Announcements` sheet via `addAnnouncement`/`editAnnouncement`/`deleteAnnouncement` GAS actions; consumed by REAL's `window.renderAnnouncementsUI()` |
| `js/admin-tools.js` | Admin Tools panel — `renderAiGeneratePanel()`, `aiGenSubjectCounts()` — triggers `run*BatchManual` maintenance actions against the backend |
| `js/categorizer.js` | AI-assisted bulk re-categorization — `renderCatAiPanel()`, `scanCatAiTargets()`, `renderCatAiReview()` — batches questions to Gemini (`CAT_AI_GEMINI_CHUNK`=30) and applies category updates in chunks (`CAT_AI_APPLY_CHUNK`=40, backend cap 100) |
| `js/pending-exams.js` | Student-submitted exam review (sidebar "ข้อสอบรออนุมัติ", `#sec-pending-exams`) — `loadPendingExams()`, `pePreview/peApprove/peReject` → GAS `listPendingExams`/`approvePendingExam`/`rejectPendingExam` (Admin + DEVELOPER) |
| `js/feedback-admin.js` | Admin view for in-app feature/bug reports submitted via REAL's `js/app-feedback.js` — `renderFeedbackRows()` |

**External CDN dependencies**: jQuery, Bootstrap 5.3, Font Awesome 6.4, DataTables 1.13, pdf.js 3.11 (loaded in `<head>` for extractor).

**PDF-to-questions workflow** (converter section): user uploads a PDF → `splitter.js` decides batch ranges → `gemini.js` sends each batch to Gemini API → parsed questions displayed → `extractor.js` pulls images per question → `queue.js` uploads images to Drive → `converter.js` saves finalized questions to GAS.

## Data Format

Questions use `///` as a multi-value separator:
- `q.img` — multiple image URLs joined by `///`
- `q.choices` — choice texts joined by `///`
- `q.category` — array of categoryIds

Image URLs from Google Drive are transformed via `window.transformUrl()` to use the direct download format.

## Key Invariants

- **Functions here are NOT on `window.*`** — the opposite convention from REAL. Don't assume cross-file access works the same way; check script load order in `index.html` when wiring new modules.
- **`///` is the data delimiter** for multi-value fields — never use commas or pipes inside question data.
- **Session token / Google SSO**: `sendWithRetry` auto-attaches `window.sessionToken` to every POST payload when set (the only login; username+password was removed). Token lives in the **shared** `localStorage['mdkku_session_token']` — same key and same origin as MDKKUQUIZREAL, so login/logout on one app affects the other. Google login with a non-whitelist KKU account yields `role:'Student'` (no `username`, no admin UI — `updateAuthUI`/`checkAuthBeforeAction` have Student branches).
- **Expired login**: `noteSessionExpired(res, usedToken)` (`api.js`) drops the dead token and shows `#session-expired-bar`; it never closes a window or resets the page. `sendWithRetry` calls it; a direct `fetch(APPSCRIPT_URL)` that sends `sessionToken` must call it too (`tools/page-test.cjs` checks). `confirmAdmin()` then refuses writes until the next login. `forbidden` is not an expiry.
- **Refused changes**: an action that changes `globalData` before the server answers goes in `LOCAL_CHANGES` (`api.js`), which returns its own undo. `sendAdminAction` runs the undo when the server refused and when the reply was lost, then `syncOrLoad(true)` fetches the small slices again and the question delta, which brings the change back if the server did save it. The delta reports a deleted question only once, so `deletedOnServer` (`app.js`) keeps the undo from putting back a row the server already deleted.
- **Supabase egress**: `fetchData()` downloads the whole bank (about 65 MB raw). Outside `app.js`, call `syncOrLoad()`: it uses the delta when the browser already has a baseline (`tools/egress-test.cjs` fails otherwise).
- **Drive pictures** removed in the edit window only go into `removedImageUrls`; `deleteRemovedImages` (`question.js`) sends `deleteImage` after `editQuestion` succeeded. Never delete before the save.
- **Supabase down, no questions in the browser**: `fetchData` loads everything from GAS once (`loadFullDuringOutage`, `getAllData`: 62 MB, about 45 s), never from the auto-poll. It asks by GET first (the only way the current backend answers) and by POST when GET says `forbidden` (the next backend).
- **Supabase down**: `setQuestionsStale(true)` (`app.js`) keeps the cached questions and the old cursor, shows `.questions-stale-note`, and blocks clearing the cache. `syncData` still stores the GAS slices, and retries the question delta on `NOT_MODIFIED` until it succeeds, then for 20 more minutes (`questionsLoaded`): the backend sweep sends edits made during the outage late, without a new GAS version.
- **HTML safety**: everything read from GAS, Supabase or the IndexedDB cache goes through `cleanDeep` (in `api.js`/`db.js`), so stored HTML/SVG can be rendered. A new data source must call it too. `cleanHtml` returns the same string only when every tag is plain formatting HTML; anything else is DOMPurify's output, and a `<` that opens no real tag (`pH <pKa`, `<P10`) becomes `&lt;`. Never go back to "return the original if DOMPurify removed nothing dangerous": its `removed` list is incomplete. `cleanDeep` does not protect attributes: values in `title="..."`, `data-x="..."` need `escHtml()`, values inside an inline handler string (`onclick="f('...')"`) need `escJs()`, URLs need `safeUrl()`/`transformUrl()`.
- **CDN tags** carry a full version, `integrity` and `crossorigin`. When upgrading, recompute the hash (`openssl dgst -sha384 -binary FILE | openssl base64 -A`); a wrong hash blocks the file.
- **CSP** is a `<meta>` tag in `index.html`. A new `fetch`/script/iframe host must be added there or the browser blocks it. `'unsafe-eval'` is there for `converter.js` (`new Function` on a file the user picks), `'unsafe-inline'` for inline `onclick`.
- Converter pipeline state (batch assignments, image dedup hashes, upload queue status) lives across `splitter.js`/`extractor.js`/`queue.js`/`converter.js` — changes to one often require checking the others for consistency.

## Checks

`node tools/check.cjs` (syntax, missing files, SRI) needs nothing installed. `tools/clinic-ids-harness.cjs` and `tools/converter-core-harness.cjs` test the converter helpers. `tools/safe-html-test.cjs` (filter bypasses + fuzz), `tools/page-test.cjs` (real page functions in jsdom) and `tools/egress-test.cjs` (sync against fake GAS/Supabase) need jsdom/jquery, see their headers. GitHub Actions (`.github/workflows/check.yml`) runs all of them on every push; it does not block the Pages deploy.

`getAllData` is POST-only with a session in the next backend (branch `delete-backup`), still a public GET in the deployed one; `admins` / `logs` come from the DEVELOPER-only actions `getAdminList`, `getLogsPage` via `fetchDeveloperSlice`.

## Known Open Issues (this repo)

- 🟡 `js/api.js` missing `redirect:'follow'` — cosmetic only, `fetch` follows redirects by default.

Full cross-repo issue list: parent `Idea/active/code-review-2026-06-14.md` or `/issuelist`. Converter-specific planning docs: parent `Idea/DATABASE/combined-converter-plan.md`.
