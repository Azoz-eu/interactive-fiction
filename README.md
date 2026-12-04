# interactive-fiction

## Install and run

Windows PowerShell:

```powershell
$env:RUST_LOG = "info"
npm.cmd ci
npm.cmd run setup
npm.cmd start        # http://localhost:3000
```

Setup generates the Prisma client, applies the committed migrations and seeds an empty database.
The CLI and application use `DATABASE_URL`, defaulting to `file:./dev.db`.
The application is a reusable fiction engine: stories, scenes and choices come from the database.
The existing seed is development data; final narrative production and illustrations are a later phase.

For browser acceptance, use the isolated demonstration command after dependencies and the Prisma client
have been installed/generated:

```powershell
npm.cmd run demo    # http://127.0.0.1:3105
# Add the isolated six-scene visual fixture as well:
npm.cmd run demo -- --visual
```

Each launch creates a fresh SQLite database under ignored `node_modules/.cache`, applies the existing
migration and runs the existing seed. It sets DATABASE_URL before importing the seed/app/client and uses
RUST_LOG=info. It binds only to loopback and leaves the demo database available for inspection.
It does not use or reset dev.db. Stop a foreground demo with Ctrl+C; PORT can select a different local port.

## Backend API

| Request | Result | Expected status codes |
| --- | --- | --- |
| GET /api/ping | Server liveness only; no database query | 200 |
| GET /api/stories | Paginated stories by ascending ID, optionally filtered by publication | 200, 400 |
| POST /api/stories | Create a story | 201, 400 |
| GET /api/stories/:id | Read a story with its scenes | 200, 400, 404 |
| PATCH /api/stories/:id | Update title, summary and/or starting scene | 200, 400, 404 |
| DELETE /api/stories/:id | Delete a story unless a playthrough would be removed | 204, 400, 404, 409 |
| POST /api/stories/:id/publish | Validate the stored graph and publish | 200, 400, 404, 409 |
| GET /api/stories/:id/scenes | List that story's scenes by ascending ID | 200, 400, 404 |
| POST /api/stories/:id/scenes | Create a scene belonging to the route's story | 201, 400, 404 |
| GET /api/scenes/:id | Read a scene with outgoing choices ordered by ID | 200, 400, 404 |
| PATCH /api/scenes/:id | Update title, body and/or isEnding | 200, 400, 404 |
| DELETE /api/scenes/:id | Delete a scene unless it is a playthrough's current scene | 204, 400, 404, 409 |

Ordinary responses are JSON records or arrays. Errors use `{"error":"readable message"}`.
The final 404 middleware precedes the error handler, which maps Prisma P2002 to 409 and P2025 to 404.
Unexpected errors return 500 without exposing database details.

Story pagination defaults to `page=1&perPage=10`; `perPage` is limited to 50.
For example, `GET /api/stories?page=2&perPage=5` returns an array of up to five stories.
Malformed, repeated or unsupported query parameters and overflowing offsets return 400.
Optional `published=true` lists published stories; `published=false` lists drafts.
Omitting the filter lists both. Only those two lowercase values are accepted, once per request.
Filtering happens in SQLite before pagination, preserving the JSON array response.
For example, `GET /api/stories?published=true&page=2&perPage=5` returns the second published page.
Search is not implemented.

Story and scene IDs must contain only decimal digits and represent a value from 1 to 2147483647.
Leading zeros are accepted. Signs, spaces, fractions and partially numeric IDs are rejected.

Story PATCH requires a non-empty JSON object containing only `title`, `summary` and/or `startSceneId`.
For example, `{"title":"New title"}` changes only the title.
A supplied title must be non-empty text after trimming. Summary must be text and can be empty.
Fields that are omitted keep their values. Direct changes to published are rejected.
startSceneId must be a JSON integer from 1 to 2147483647, or null to clear the start.
A missing story or selected scene returns 404; selecting another story's scene returns 400 without writing.
For example, `{"startSceneId":2}` assigns scene 2 only if it belongs to the story being updated.

Scene creation requires a non-empty title. Body defaults to empty text; isEnding defaults to false.
Scene PATCH accepts only title, body and isEnding, preserving omitted fields.
Titles are trimmed, body must be text, and isEnding must be a boolean, including false.
Arrays, null, empty updates and unsupported fields are rejected. Clients cannot supply or change storyId.

Example request (IDs are illustrative):

```http
POST /api/stories/1/scenes
Content-Type: application/json

{"title":"Scene A","body":"Test text","isEnding":false}
```

Example 201 JSON response:

```json
{"id":2,"title":"Scene A","body":"Test text","isEnding":false,"storyId":1}
```

`PATCH /api/scenes/2` with `{"isEnding":true}` returns 200 with the updated scene record.
It preserves the title, body and storyId. Invalid input returns 400; a missing valid ID returns 404.

## Story graph validation

`src/story-validation.js` exports a pure `validateStoryGraph(story)` function.
It expects scenes with their outgoing choices and returns missingStart, unreachable and deadEnds.
The latter two lists identify scenes by id and title. A graph passes when missingStart is false
and both lists are empty. Iterative depth-first search visits each reachable scene once and handles cycles.
The work is O(scenes + choices). This function reads data without publishing or modifying it.
Unit tests and isolated SQLite/HTTP integration tests cover the validator and publication endpoint.
POST /api/stories/:id/publish reads the graph from the database, not the request body.
A valid graph returns 200 with published=true. Invalid publication returns 409 and leaves the story unchanged:

```json
{"error":"this story cannot be published","details":{"missingStart":false,"unreachable":[{"id":3,"title":"Scene C"}],"deadEnds":[{"id":2,"title":"Scene B"}]}}
```

## Approved shared contracts and integration status

The owner confirmed teammate approval of all six contracts during Mission 03:

- Scene details include outgoing choices; Choice CRUD remains Partner B's responsibility.
- Story deletion returns 409 if a playthrough belongs to that story or references one of its scenes.
  Scene deletion returns 409 only if a playthrough currently references that scene. Plays at other scenes
  in the same story do not block scene deletion. Successful deletion returns 204 with no body.
- Story PATCH allows a same-story starting scene or null.
- Ordinary PATCH cannot write published.
- Creating/deleting a scene, changing isEnding, or changing the starting scene returns the story to draft.
  Text-only edits and assigning an unchanged start/isEnding value preserve publication.
- Only successful validation through the dedicated publication endpoint sets published=true.

Related checks and writes use Prisma transactions so that a failed operation does not leave a partial update.
Existing database relationships are unchanged: story deletion cascades to scenes and playthroughs;
scene deletion cascades to related choices and current playthroughs and sets a removed startSceneId to null.
The API playthrough guards run before deletion, preventing those playthrough cascades.

Partner B still needs to apply the agreed return-to-draft behavior to structural Choice mutations,
including adding, removing or repointing a choice, in the same transaction as the mutation.
This mission does not implement or modify Choice/Playthrough APIs. Cross-feature publication integrity
is not considered complete until both partners' operations are integrated and tested together.

## Backend tests

On Windows PowerShell, run `npm.cmd test`.
Before running setup or manual Prisma commands, set `$env:RUST_LOG = "info"`.
The tests use `node:test`, `node:assert/strict` and native `fetch`.
They create a temporary SQLite database, set `DATABASE_URL` before importing the application,
and apply the existing migrations with `prisma migrate deploy`. The test database is removed
after the run; the development database is not used. Prisma subprocesses use `RUST_LOG=info`.
The committed initial migration is required for the tests and clean-checkout setup.

## Who did what

- Partner A: Jean Remy Iradukunda owns Story, Scene, their editors and publication graph validation.
  The current Mission 01/02/03 backend work used Codex assistance as described below; student review is pending.
- Partner B: Azoz-eu (branch abdulaziz) owns Choice, Playthrough, the choice editor and player.
  This mission did not implement those features or verify the teammate's completion status.

## Level reached, and why

Partner A's Story/Scene CRUD, starting-scene validation, publication and structural invalidation are implemented.
Backend work targets Level 18. A complete grading level is not claimed: Partner B integration and tests,
author/player frontend flows and final delivery checks remain.

## What does not work

Partner B's Choice/Playthrough APIs and their publication invalidation have not been integrated here.
The production Choice editor and player remain integration work. Authentication, server authorization,
image storage and persistent honour are not implemented. Mission 06 provides labelled visual prototypes.

## Author frontend

Open `/` for the public published-story homepage and library. Use `/demo.html` to explicitly open a
simulated Author session, then `/author.html` for publication filters, pagination and story creation.
This client-side session changes navigation only; the server does not enforce account permissions yet.
Each story opens `/story.html?id=ID` for details, same-story starting-scene selection, scene creation,
publication diagnostics and protected deletion. `/scene.html?id=ID` edits scene text and ending status,
and supports protected deletion. Failed requests keep form values; saves disable action controls while pending.
Unsaved story/scene changes trigger the browser's navigation warning. Publication requires saving story changes first.

The architecture uses static HTML pages with ES modules (`home.js`, `list.js`, `story.js`, `scene.js`).
`api.js` centralizes Fetch and JSON error handling; `ui.js` contains small shared DOM helpers;
`theme.css` provides shared palette, typography, focus and control styles; `studio.css`, `home.css`,
`auth.css` and `reader.css` provide page layouts. `styles.css` remains as the earlier stylesheet.
Author text is rendered with textContent, not HTML.
No framework, build step, additional dependency or external font is required.
Filtered pagination uses the existing array length: a full page permits Next; an empty final page permits Previous.
The API does not provide total counts, and changing the filter returns to page 1.

The Scene page reserves `#choices` with `data-scene-id`. Partner B's module initialization and refresh contract
still need agreement before that container is wired. Disabled Choice controls are visual handoff examples.
It currently has no Choice or Playthrough operations.
These are author interfaces; published filtering is discovery support, not access control.

Mission 05 exercised the author workflows in a real browser at 1440 x 900 and 390 x 844, including
pagination/filtering, publication diagnostics, protected deletion, persistence and failed-request recovery.
A long unbroken story title exposed narrow-screen overflow; text wrapping and shrinkable containers fix it.
Shared color variables and --font-body/--font-heading allow Partner B to reuse the typography and controls.
The player layout and Choice module remain Partner B's work.

The complete native suite passed 151 tests. All 15 JavaScript files passed syntax checks, and Prisma validation
passed. Browser acceptance is a performed walkthrough, not an automated DOM test suite or physical-device test.
See [frontend acceptance](docs/frontend-acceptance.md) for the actual cases, evidence and integration limits.

## Mission 06 visual previews

| URL | Behavior |
| --- | --- |
| `/` or `/index.html` | Dynamic published-story discovery, featured first record, pagination and retry |
| `/author.html` | Real Story CRUD library inside an explicitly simulated Author session |
| `/story.html?id=ID` | Real Story configuration, starting scene and publication diagnostics |
| `/scene.html?id=ID` | Real Scene editing, temporary local image preview, read-only Choice handoff |
| `/reader.html?demo=1` | Isolated branching visual demo with six scenes and two endings |
| `/reader.html?story=ID` or `?scene=ID` | Read-only real API preview; no real player movement |
| `/login.html`, `/register.html` | Mock forms with fixed sample passwords; no real authentication |
| `/login.html?expired=1`, `/403.html`, `/demo.html` | Session-expiry/permission prototypes and explicit test controls |

Demo progress/roles use sessionStorage for this tab only. Honour is a sample visual value. File previews
use object URLs and disappear on reload; images are not uploaded or saved. The six-scene fixture is generic
development content, not the final story. No Red Dead Redemption assets are included.

Mission 06 reran the native suite: **153 passed, 0 failed, 0 skipped**. All 23 JavaScript files passed
syntax checks; Prisma validation and git diff --check passed. Desktop walkthroughs and responsive geometry
checks ran in a real browser. Browser capture/input failures left mobile screenshots, complete keyboard
acceptance and reliable fullscreen entry/exit verification incomplete. This is not a full acceptance pass.
See [Mission 06 acceptance](docs/mission06-acceptance.md), [design QA](design-qa.md) and
[frontend integration plan](docs/frontend-integration-plan.md) before approving the milestone.

## AI assistance (Missions 01–06)

Codex (OpenAI) generated story details/updates/deletion, ping, pagination, scene CRUD, starting-scene
assignment, graph validation/publication, structural invalidation, associated automated tests,
SQLite ignore-rule additions and this documentation.
Codex also generated validated publication filtering and its focused integration tests.
It generated the responsive author library, Story/Scene editor pages and their vanilla JavaScript modules.
During Mission 05 it performed the browser walkthrough, added the isolated demo command, fixed the observed
mobile overflow and recorded acceptance results. Screenshots contain only seed/synthetic demonstration data.
During Mission 06 Codex generated the shared cinematic styles, public homepage, revised Studio, mock auth
screens, isolated reader design demonstration, neutral geometric placeholder and integration documentation.
It added two native regression tests and executed browser interactions. Remaining browser verification
limits are recorded explicitly; student review and explanation remain required. This is not a claim that
the students manually authored generated code or that Partner B's production features were implemented.
It executed local checks and reviewed the existing schema and migration. The unchanged migration
was committed after the owner confirmed teammate approval. The students must review and understand
the implementation before presenting it; this text does not claim that they manually authored generated code.
The private classroom knowledge base was consulted during Mission 02. The original assignment PDF
and exact source of some classroom archives remained inaccessible; full course compliance is not certified.

Course: Web programming 2 (JavaScript). Semester: S3 - EPITA Bachelor in Computer Science
