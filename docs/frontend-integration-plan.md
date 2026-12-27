# Frontend integration plan — Mission 06

Status: visual implementation for review, 4 December 2026. Everything in the proposed sections below
requires Mission 07 authorization and team review. This mission changes no server routes, Prisma models,
migrations or dependencies. The engine remains independent of the demonstration narrative.

## Current compatibility

| Interface feature | Classification | Actual support and remaining work |
| --- | --- | --- |
| Public featured story and library | Already supported | `GET /api/stories?published=true&page=1&perPage=6`; first returned story is featured, ascending ID, not an editorial featured flag. |
| Published/draft author filters | Already supported | `published=true`, `published=false`, or omit; filtering precedes pagination. |
| Pagination | Already supported | JSON array, default page 1/perPage 10, maximum 50. No total count. A full page enables Next; an empty final page permits Previous. |
| Story creation/details/editing | Already supported | POST `/api/stories`; GET/PATCH `/api/stories/:id`. Title, summary and same-story startSceneId/null only. |
| Scene listing/creation | Already supported | GET/POST `/api/stories/:id/scenes`. New scene has title, optional body/isEnding. |
| Scene text/dialogue/ending editor | Already supported | GET/PATCH `/api/scenes/:id`. Dialogue is ordinary body text, rendered with textContent, not rich HTML. |
| Outgoing choice display | Already supported | Scene GET includes `choices` with id, label, fromSceneId and toSceneId. |
| Choice editing/destination changes | Dependent on Partner B | `#choices[data-scene-id]` contains disabled visual controls. No Choice mutation request is made. |
| Starting scene | Already supported | Story PATCH checks ownership of the chosen scene. Changing it returns the story to draft. |
| Publication diagnostics | Already supported | POST `/api/stories/:id/publish` validates stored data. 409 provides missingStart, unreachable and deadEnds. |
| Protected deletion | Already supported | Story/Scene DELETE returns 204, or 409 when an affected playthrough exists. Scene guard applies only to its current-scene references. |
| Cover and scene illustrations | Partially supported | Shared neutral SVG; native File API temporary scene preview, JPEG/PNG/WebP up to 5 MB. No upload or persisted image field. |
| Cinematic reader appearance/fullscreen | Partially supported | `reader.html` is a separate design handoff. Native Fullscreen API with capability detection and error fallback; fullscreen browser acceptance remains incomplete. |
| Start, choose, resume and restart real playthroughs | Dependent on Partner B | Real API scene preview is read-only. Only `?demo=1` advances through a local six-scene fixture. |
| Continue reading and honour indicator | Partially supported | Tab-session fixture progress and sample honour only, never a database value. Real ownership/progression remain missing/B-dependent. |
| Login/register/logout/session expired | Missing | Labelled visual prototypes only. Fixed read-only sample passwords, no auth requests, no real credentials retained. |
| Reader/Author permissions | Missing | Client navigation uses an explicitly simulated sessionStorage role. It is editable by the visitor and provides no security. |
| Access denied | Partially supported | Visual `403.html` exists; static delivery returns HTTP 200. Actual API/page enforcement needs server 401/403 responses. |
| Account-associated progress/image uploads/honour | Missing | Proposed adaptations below; no database change is approved by this document. |

## Existing request and response contracts

| Request | Successful response | Expected failures |
| --- | --- | --- |
| GET `/api/ping` | 200 `{ok:true}`; liveness only | Unexpected server failure |
| GET `/api/stories` | 200 array | 400 invalid/repeated/unsupported query |
| POST `/api/stories` | 201 Story | 400 |
| GET `/api/stories/:id` | 200 Story with scenes | 400, 404 |
| PATCH `/api/stories/:id` | 200 Story | 400, 404 |
| DELETE `/api/stories/:id` | 204, empty body | 400, 404, 409 |
| POST `/api/stories/:id/publish` | 200 Story with published=true | 400, 404, 409 |
| GET `/api/stories/:id/scenes` | 200 Scene array | 400, 404 |
| POST `/api/stories/:id/scenes` | 201 Scene | 400, 404 |
| GET `/api/scenes/:id` | 200 Scene with outgoing choices | 400, 404 |
| PATCH `/api/scenes/:id` | 200 Scene | 400, 404 |
| DELETE `/api/scenes/:id` | 204, empty body | 400, 404, 409 |

Ordinary errors are `{error:"message"}`; publication errors also contain
`details:{missingStart:boolean,unreachable:[{id,title}],deadEnds:[{id,title}]}`.
`api.js` checks response.ok, preserves those details and returns null for HTTP 204 without parsing JSON.
Unexpected errors use the existing centralized 500 response. New security status codes are proposals,
not part of the current API. No search, page totals, auth, Choice or Playthrough endpoints are invented here.

Story fields: id, title, summary, published, startSceneId. Scene fields: id, title, body, isEnding, storyId.
Choice fields: id, label, fromSceneId, toSceneId. Playthrough fields: id, storyId, currentSceneId.
IDs are positive decimal integers within 1..2147483647; zero, signs, partial numbers and overflow fail.
PATCH preserves omitted fields and refuses unsupported fields. Ordinary Story PATCH cannot set published.

Creating/deleting scenes, changing isEnding or changing the start returns a published story to draft.
Text edits preserve publication. B's structural Choice changes must invalidate publication in the same
transaction. Existing cascade/SetNull relations and playthrough deletion guards must remain intact.

## Proposed schema adaptations — not approved or implemented

| Proposal | Purpose and migration considerations |
| --- | --- |
| User | Numeric ID, bounded username, unique normalized email, passwordHash, role default READER. Decide normalization/uniqueness before migrating. Never retain plaintext passwords. |
| Session / approved session mechanism | Prefer opaque random session tokens in cookies and server-side session records with userId and expiresAt; consider storing only token hashes. Agree mechanism, cleanup and invalidation first. |
| User role | Only READER and AUTHOR. Registrations always READER; reject client-supplied role fields. Confirm Prisma/SQLite representation in class materials. |
| Story.coverImage | Optional server-controlled asset reference; nullable initial migration for existing stories. No filesystem paths supplied by clients. |
| Scene.imageUrl | Optional validated stored asset reference. Existing scenes retain placeholders when null. |
| Choice.honorDelta | Proposed bounded integer, default 0. Team agrees spelling, bounds, effects and whether label-only edits affect publication. B owns writes. |
| Playthrough.honor | Proposed integer default 0, updated with movement atomically; agree clamping and restart policy. B owns progression. |
| Playthrough.userId | Ownership relation. Decide how existing anonymous plays are retained/backfilled before making it mandatory. Do not silently attach them to a new account. |

Do not regenerate the initial migration. Any approved change needs a separate reviewed migration,
an isolated upgrade test with existing records and a documented backup/rollout procedure. Preserve Story,
Scene, Choice and Playthrough relationships. Story ownership is an additional open decision: two trusted
authors editing a shared library is simpler; per-author story ownership requires a separately agreed field
and permission rules. Neither model is silently assumed here.

## Proposed authentication API

| Endpoint | Proposed contract |
| --- | --- |
| POST `/api/auth/register` | Bounded username, email and password; no role input. 201 safe user fields with READER, 400 validation, 409 uniqueness under an agreed account-enumeration policy. |
| POST `/api/auth/login` | Email/password, generic invalid-credentials response, establish/rotate server session; 200 safe user, 400 invalid body, 401 bad credentials, 429 throttled. |
| POST `/api/auth/logout` | Invalidate server session and expire cookie; 204 empty response. Protect this state-changing request against CSRF. |
| GET `/api/auth/me` | 200 safe user/role/session metadata; 401 missing/expired session. Never return password hashes or session tokens. |

Exact schemas, error text and whether registration also starts a session need team/course approval.
Frontend sample fields are deliberately not a production login form. Replace the mock module only after
real endpoints and enforcement are tested together.

Trusted authors should be provisioned by a protected local setup command run by the project owners,
with an explicit existing user ID/email and audit output. No public role-change endpoint or Author
registration option. Never commit setup credentials or hardcoded author passwords. The command itself
belongs to Mission 07 and requires review.

## Security implementation requirements for Mission 07

- Use a slow, salted password hash. Evaluate Node's native crypto.scrypt against course constraints;
  benchmark the approved parameters and use a constant-time comparison. Do not substitute a fast hash,
  encryption or reversible storage. Argon2id is another option only if its dependency is separately approved.
  [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
- Use random session identifiers, rotate on login, expire both server records and cookies, invalidate on
  logout, and define idle/absolute expiry. Production cookies need HttpOnly, Secure over HTTPS and an
  appropriate SameSite policy. Never put real session tokens in localStorage/sessionStorage. Agree a
  safe local HTTP development configuration separately.
  [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
- Authentication middleware resolves the server session; unauthenticated API requests receive 401.
  Authorization middleware checks the server-side role on every protected request; an authenticated
  Reader receives 403 for author operations. Hiding links is only presentation. Deny by default, including
  direct API calls and attempts to submit a different role.
  [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).
- Protect cookie-authenticated mutations with reviewed CSRF tokens/Origin checks. SameSite alone is not
  the complete strategy. Keep GET requests free of mutations. Apply rate limits to login/registration and
  agree trusted-proxy settings before using request IPs.
  [OWASP CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
- Restrict unpublished Story/Scene reads on the server. Current GET detail routes allow them by ID,
  and GET list without a publication filter lists drafts. The homepage filter is not access control.
  Decide whether protected HTML pages return 403 or redirect, while APIs retain JSON 401/403.
- Enforce Playthrough ownership, same-story choice destinations and legal movement server-side. B's
  progression transaction must check the expected current scene, apply the legal choice, update honour
  and move the scene together. Reject stale/replayed submissions without applying honour twice.
- Upload handling must validate byte size, allowed type and decoded image content; choose generated
  filenames, prevent traversal, reject executable/SVG content unless safely handled, and define storage,
  authorization, cleanup and response URLs. Browser MIME/size checks are previews, not upload security.

Required future tests include 401/403, default Reader registration, role escalation attempts, expired and
revoked sessions, password/session fields absent from JSON, CSRF failures, throttling, draft privacy,
play ownership, cross-story/stale choices, atomic honour updates, upload rejection, existing-row migration,
protected deletion and the complete Author/Reader workflows. Use isolated databases and synthetic users.

## Partner B handoff and acceptance

`reader.html`, `reader.css` and `reader-preview.js` are visual references, not the production player.
B should integrate his player in his branch and agree routes before this preview's real story links are
redirected. No B implementation was available on the fetched abdulaziz branch during this mission.

- Reuse theme.css palette, fonts, focus rings, button sizing and reduced-motion behavior.
- Keep `#choices[data-scene-id]` as the Choice integration boundary. Replace its read-only content only
  after agreeing initialization, save/error callbacks and parent-story refresh behavior.
- Choice mutations must validate same-story destinations and return the story to draft atomically.
- Player operations must use the actual Playthrough API; remove sample storage/honour calculations
  from production flow. Real scene GET previews cannot advance in this mission.
- Jointly verify valid/invalid movements, endings/restart/resume, refresh persistence, draft rejection,
  deletions protected by active current-scene references and publication after Choice changes.
- Preserve readable overlays on light/dark images, keyboard focus after transitions, large choice targets,
  fullscreen fallback and mobile scrolling for long text. Native fullscreen is user-initiated and optional;
  [MDN Fullscreen API](https://developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API).

## Boundaries and verification

`npm.cmd run demo -- --visual` applies the existing migration to a fresh ignored database, seeds The Cellar
and adds the six-scene fixture. It never writes dev.db. The browser fixture has two endings and a valid
graph; its in-memory IDs are remapped when inserting into the demonstration database.

See [Mission 06 acceptance](mission06-acceptance.md) and [design QA](../design-qa.md) for performed checks
and remaining screenshot/fullscreen limitations. The original assignment PDF was inaccessible; exact
grading criteria and all archived classroom patterns cannot be certified. No private course material is
reproduced here. Authentication, author provisioning, uploads and honour remain proposals, not verified
assignment requirements or implemented security.
