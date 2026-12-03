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
The existing seed is development data; the final demonstration story and frontend are a later phase.

## Backend API

| Request | Result | Expected status codes |
| --- | --- | --- |
| GET /api/ping | Server liveness only; no database query | 200 |
| GET /api/stories | Paginated stories by ascending ID | 200, 400 |
| POST /api/stories | Create a story | 201, 400 |
| GET /api/stories/:id | Read a story with its scenes | 200, 400, 404 |
| PATCH /api/stories/:id | Update title and/or summary | 200, 400, 404 |
| GET /api/stories/:id/scenes | List that story's scenes by ascending ID | 200, 400, 404 |
| POST /api/stories/:id/scenes | Create a scene belonging to the route's story | 201, 400, 404 |
| PATCH /api/scenes/:id | Update title, body and/or isEnding | 200, 400, 404 |

Ordinary responses are JSON records or arrays. Errors use `{"error":"readable message"}`.
The final 404 middleware precedes the error handler, which maps Prisma P2002 to 409 and P2025 to 404.
Unexpected errors return 500 without exposing database details.

Story pagination defaults to `page=1&perPage=10`; `perPage` is limited to 50.
For example, `GET /api/stories?page=2&perPage=5` returns an array of up to five stories.
Malformed, repeated or unsupported query parameters and overflowing offsets return 400.
Search and publication filters are not implemented.

Story and scene IDs must contain only decimal digits and represent a value from 1 to 2147483647.
Leading zeros are accepted. Signs, spaces, fractions and partially numeric IDs are rejected.

Story PATCH requires a non-empty JSON object containing only `title` and/or `summary`.
For example, `{"title":"New title"}` changes only the title.
A supplied title must be non-empty text after trimming. Summary must be text and can be empty.
Fields that are omitted keep their values. Publication and start-scene changes are rejected.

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
Unit tests and an isolated SQLite integration test cover it. Publication API wiring is still deferred.

## Shared decisions awaiting teammate agreement

The following are the project owner's proposals, not confirmed team decisions:

- GET /api/scenes/:id returns scene fields with outgoing choices. This endpoint is deferred pending agreement.
- Story/scene deletion returns 409 if an existing playthrough would be affected; otherwise preserve cascades and SetNull.
- Story PATCH accepts a same-story startSceneId or null; cross-story assignment is rejected.
- Ordinary PATCH cannot write published. Structural graph edits return published stories to draft,
  coordinated with Partner B's Choice API and the publication endpoint.

Deletion, start-scene assignment, automatic return to draft and HTTP publication are not implemented yet.
Current scene creation and updates do not change the story's published flag.
Existing database relationships are unchanged: story deletion cascades to scenes and playthroughs;
scene deletion cascades to related choices and current playthroughs and sets a removed startSceneId to null.
These database actions are not exposed through DELETE endpoints while the policy is pending.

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
  The current Mission 01/02 backend work used Codex assistance as described below; student review is pending.
- Partner B: Azoz-eu (branch abdulaziz) owns Choice, Playthrough, the choice editor and player.
  This mission did not implement those features or verify the teammate's completion status.

## Level reached, and why

Backend work targets Level 18. A complete grading level is not claimed: shared operations above,
publication integration, Partner B's features, author/player frontend flows and final delivery checks remain.

## What does not work

The pending operations listed above are unavailable. The frontend remains the original simple story list.

## AI assistance (Missions 01 and 02)

Codex (OpenAI) generated the story details/updates, ping, pagination, scene listing/creation/updates,
graph validator, associated automated tests, SQLite ignore-rule additions and this documentation.
It executed local checks and reviewed the existing schema and migration. The unchanged migration
was committed after the owner confirmed teammate approval. The students must review and understand
the implementation before presenting it; this text does not claim that they manually authored generated code.
The private classroom knowledge base was consulted during Mission 02. The original assignment PDF
and exact source of some classroom archives remained inaccessible; full course compliance is not certified.

Course: Web programming 2 (JavaScript). Semester: S3 - EPITA Bachelor in Computer Science
