# Frontend acceptance - Mission 05

Performed on 4 December 2026 on jean-remy. Verified application source is through 648dd80,
including the earlier 81da01c publication filter and e3c92a0 author interfaces.
Codex performed the browser interactions and generated this record; student review remains required.
This document records project behavior, not private classroom source material or a certified grading level.

## Launch and screen URLs

`npm.cmd run demo` runs the existing Express application with a fresh SQLite database under
ignored node_modules/.cache. DATABASE_URL is assigned before seed/application/client imports.
The existing migration and seed are used; there is no reset, new migration or schema change.
The demo binds only to 127.0.0.1, defaults to port 3105 and retains its database for inspection.
The previous command-local preview was unreachable. Launching the same app through a scoped,
approved host execution made it reachable without changing firewall or other security settings.

The acceptance server is at http://127.0.0.1:3105 while that process remains running:

| Screen | Path in this demonstration |
| --- | --- |
| Root/home and author library | / and /index.html |
| Story editor | /story.html?id=1 (seed) or /story.html?id=2 (acceptance fixture) |
| Scene editor | /scene.html?id=1 (seed) or /scene.html?id=4 (acceptance fixture) |
| Health JSON, not a screen | /api/ping |

The root currently serves the author library. A separate cinematic public homepage and player are future work.
A fresh demo starts with the existing seed only. Additional acceptance records below were synthetic fixtures;
their IDs are specific to this run. The real development database was not used for destructive tests.

## Browser walkthrough results

These are actual browser interactions, not inferred passes from source review or the Node test count.
Desktop and narrow/mobile viewport screenshots were captured; this was not a physical phone test.

| Case performed | Observed result |
| --- | --- |
| Root, brand link, library, editor breadcrumbs and New story anchor | Correct screens and navigation |
| Create story with padded title and summary | 201; trimmed title; editor opens the returned ID |
| Edit story metadata and refresh | 200; saved summary persists |
| Whitespace-only story title | 400; server error displayed; entered value retained; Save restored |
| Publish with unsaved story edits | Client instruction to save first; no publication request |
| Scene creation | 201; Scene editor opens; parent returns to draft |
| Scene text/ending edits and refresh | Saved text, line breaks and checkbox state persist |
| Same-story starting-scene selection | Numeric scene ID saved and shown as the starting scene |
| Valid publication and refresh | 200; Published status persists |
| Text-only scene edit on a published story | Publication preserved |
| Ending-status change | Parent becomes Draft; status is re-fetched |
| Publish without a start | 409; instruction to choose and save a starting scene |
| Publish with disconnected non-ending Scene B | 409; named unreachable and dead-end lists with editor links |
| Cancel Scene/Story deletion | Item retained |
| Delete a scene used as the start | 204; redirect; empty scenes, cleared start and Draft status |
| Delete disposable story | 204; return to library without JSON parsing failure |
| Protected Story and current Scene deletion | 409 messages; records remain visible |
| Delete another scene in that same story | 204; current-scene protection does not block unrelated scene deletion |
| Story pagination | 10 records on page 1, 5 on page 2; Previous returns to page 1 |
| Draft filter | 10 drafts; Next reaches an empty page with Previous enabled |
| Published filter | 5 published records; filter changes reset to page 1 |
| Empty initial published catalogue | Empty-state message before the seed was published |
| Delayed Scene save | Saving message and disabled fieldset observed while pending |
| Offline Scene save, then retry online | Error; entered text retained; controls restored; retry succeeds |
| Offline library filter, then retry online | Error and empty list; filter usable; retry succeeds |
| Missing story and malformed Scene ID | Readable errors; editor hidden |
| Literal HTML-like title | Literal text displayed; no em element inserted into the library |
| Reserved Choice container | Present with correct data-scene-id and no Choice action buttons |
| Keyboard interaction | Link navigation and checkbox Space toggling performed |
| Unsaved navigation | Attempted navigation retained the editor and unsaved title in this browser |
| 120-character unbroken story title | Overflow reproduced, fixed and rechecked at 390 x 844 |

Protection fixtures were inserted directly through Prisma in the isolated demo database, as in backend tests.
They do not demonstrate Partner B's unavailable Playthrough API or implement it.

## Network, console and screenshots

The saved local network summary records 94 API requests made during browser interactions, including
200/201 JSON, 400 input errors, 404 missing records, 409 graph/protection errors and empty 204 deletions.
The actual published-page JSON array and structured graph-error JSON were inspected.
There were zero captured console warnings/errors and zero uncaught Runtime exceptions.
Two failed requests were intentionally induced with offline emulation. Network and viewport overrides
were restored after testing. Input automation in touch emulation was inconsistent, so narrow-viewport
interactions also used ordinary browser input; touch behavior on hardware is not claimed verified.

Local review artifacts are under artifacts/mission05 and are not staged with application source:

| JPEGs | Verified pixel dimensions |
| --- | --- |
| desktop-library, desktop-story, desktop-scene, desktop-validation | 1440 x 900 each |
| mobile-library, mobile-story, mobile-scene, mobile-long-title | 390 x 844 each |

network-summary.json contains the sanitized request/response evidence and selected JSON bodies.
These local artifacts contain only seed/synthetic test data; the original classroom documents are not included.

## Code and automated verification

The frontend uses HTML/CSS, vanilla JavaScript ES modules, async/await and native Fetch.
public/api.js checks response.ok, preserves error.details and returns null for HTTP 204.
Author-provided text uses textContent, form values or Option text; it is not inserted as HTML.
The existing Express routes/error middleware and Prisma schema were preserved.
The narrow-layout fix permits containers to shrink and wraps long text; shared font variables supplement
the existing color variables, form controls, focus styling and publication badges for future team reuse.
No framework, dependency, illustration or final narrative was added.

- Complete native Node suite: 151 passed, 0 failed, 0 skipped.
- Syntax: all 15 repository JavaScript files passed node --check.
- Prisma schema validation and git diff --check passed.
- Development DB, schema and package-lock hashes match the pre-mission hashes.

## Review of the three older handover drafts

They remain unchanged and untracked pending human review; none is silently adopted as current documentation.

| Draft | Assessment |
| --- | --- |
| frontend-api-contract.md | Useful endpoint/error reference, but stale: publication filtering and author pages now exist. Refresh those sections before adoption. |
| partner-b-acceptance.md | Useful joint integration checklist. Refresh its old PR-search snapshot; keep proposed B routes explicitly unverified until actual source is available. |
| pull-request-draft.md | Historical proposal only: PR #1 already exists, so its no-PR statement and approval boundary are obsolete. Keep outside current project guidance. |

This review does not authorize publishing private classroom or team source documents.

## Remote review and next mission

PR #1 remains the pushed 18-commit backend milestone at d333820, targeting dev and awaiting Azoz-eu.
No push, merge, squash, rebase or history rewrite was performed in Mission 05.
Recommended review order: finish the focused backend PR first, then review the frontend milestone in a
separate follow-up PR after the approved merge commit. Pushing the complete local jean-remy branch now
would expand PR #1; it requires the owner's explicit approval of that expanded scope.

Partner B still owns Choice CRUD/editor, Playthrough routes and the player. Agree the Choice module's
initialization/refresh interface for #choices and run the joint publication/movement/deletion checklist
against the actual integrated implementation. Existing A tests do not certify B's features.

Next visual-design mission: define public discovery/featured-story layout and reusable neutral image slots,
while keeping the author workspace separate. Use the validated published filter for discovery and agree
shared styling with Partner B. Story selection, narrative and illustration production remain later work.
