# interactive-fiction

## Install and run
    npm install
    npm run setup
    npm start        # http://localhost:3000
    npm test

## Story API (Mission 01)

| Request | Result | Expected status codes |
| --- | --- | --- |
| GET /api/stories | List stories by ascending ID | 200 |
| POST /api/stories | Create a story | 201, 400 |
| GET /api/stories/:id | Read a story with its scenes | 200, 400, 404 |
| PATCH /api/stories/:id | Update title and/or summary | 200, 400, 404 |

Story IDs must contain only decimal digits and represent a value from 1 to 2147483647.
Leading zeros are accepted. Signs, spaces, fractions and partially numeric IDs are rejected.

PATCH requires a non-empty JSON object containing only `title` and/or `summary`.
For example, `{"title":"New title"}` changes only the title.
A supplied title must be non-empty text after trimming. Summary must be text and can be empty.
Fields that are omitted keep their values. Publication and start-scene changes are rejected.

Story deletion is deferred until the course requirements clarify deletion of published stories
and stories with active playthroughs. The existing database cascade relationships are unchanged.

## Backend tests

On Windows PowerShell, run `npm.cmd test`.
Before running setup or manual Prisma commands, set `$env:RUST_LOG = "info"`.
The tests use `node:test`, `node:assert/strict` and native `fetch`.
They create a temporary SQLite database, set `DATABASE_URL` before importing the application,
and apply the existing migrations with `prisma migrate deploy`. The test database is removed
after the run; the development database is not used. Prisma subprocesses use `RUST_LOG=info`.
The existing initial migration must be present locally for the tests to run.
It remains uncommitted pending teammate approval.

## Who did what
- Partner A (name): Abdulaziz
- Partner B (name):

## Level reached, and why

## Decisions
- Start scene:
- Named relations:
- Illegal move is 409, not 400:
- onDelete on each relation:
- Editing a published story:

## What does not work

## AI assistance (Mission 01)

Codex (OpenAI) generated the Mission 01 story details and update routes, validation, automated
tests, SQLite ignore-rule additions and this documentation, and executed local checks.
The existing schema and initial migration were reviewed and preserved.
Student review is pending. The course-specific AI policy and required attribution format
were not available and still need to be verified before submission.

Course: Web programming 2 (JavaScript). Semester: S3 - EPITA Bachelor in Computer Science
