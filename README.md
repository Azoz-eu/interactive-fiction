# Interactive Fiction

Interactive Fiction is a shared team project for EPITA Web Programming 2. It is a small authoring editor and player for branching stories. Scenes are graph nodes and Choices are directed edges between Scenes.

## Stack and scope

- Vanilla JavaScript, ES modules, native DOM APIs and `fetch`.
- Node.js and Express.
- SQLite through Prisma 7 and the committed migration.
- Native `node:test` and `node:assert/strict` HTTP/integration tests.

Authentication, accounts, authorization, persistent honour, image uploads, rich text, deployment and drag-and-drop graph editing are outside the required scope. The author session controls are explicitly labelled demonstrations; the API is intentionally single-author and unprotected.

## Install and run

Windows PowerShell:

```powershell
$env:RUST_LOG = "info"
npm.cmd ci
npm.cmd run setup
npm.cmd start        # http://localhost:3000
```

`npm.cmd run setup` generates Prisma Client, applies the committed migration and seeds an empty database with the small `The Cellar` development story: one starting Scene, two ending Scenes and two Choices. `DATABASE_URL` defaults to `file:./dev.db`; set it to an absolute or project-relative SQLite URL before setup when using another database.

For isolated browser checks, use:

```powershell
npm.cmd run demo    # http://127.0.0.1:3105
```

The demo command creates a fresh ignored SQLite database under `node_modules/.cache`, applies the migration, seeds the development story and binds only to loopback. `npm.cmd run demo -- --visual` additionally creates the clearly labelled six-scene visual fixture. Neither command resets or uses the development database.

## Backend API

All ordinary responses are JSON records or arrays. Errors use `{"error":"readable message"}`; publication errors also include structured `details`.

| Request | Purpose | Statuses |
| --- | --- | --- |
| `GET /api/ping` | Server liveness; no database query | 200 |
| `GET /api/stories?page=1&perPage=10&published=true` | Paginated Story list, optionally filtered by publication | 200, 400 |
| `POST /api/stories` | Create a Story | 201, 400 |
| `GET /api/stories/:id` | Read a Story with its Scenes | 200, 400, 404 |
| `PATCH /api/stories/:id` | Update title, summary and/or start Scene | 200, 400, 404 |
| `DELETE /api/stories/:id` | Delete a Story when no Playthrough would be removed | 204, 400, 404, 409 |
| `POST /api/stories/:id/publish` | Validate and publish the stored graph | 200, 400, 404, 409 |
| `GET /api/stories/:id/scenes` | List a Story's Scenes in ID order | 200, 400, 404 |
| `POST /api/stories/:id/scenes` | Create a Scene owned by the route Story | 201, 400, 404 |
| `PATCH /api/scenes/:id` | Update title, body and/or ending status | 200, 400, 404 |
| `GET /api/scenes/:id` | Read a Scene and outgoing Choices in ID order | 200, 400, 404 |
| `DELETE /api/scenes/:id` | Delete a Scene unless it is a current Playthrough Scene | 204, 400, 404, 409 |
| `POST /api/scenes/:id/choices` | Create an outgoing Choice | 201, 400, 404 |
| `DELETE /api/choices/:id` | Delete a Choice | 204, 400, 404 |
| `POST /api/plays` | Start a Playthrough for a published Story | 201, 400, 404, 409 |
| `GET /api/plays/:id` | Read the persisted Playthrough and current Scene | 200, 400, 404 |
| `POST /api/plays/:id/choices` | Attempt a legal move using a Choice ID | 200, 400, 404, 409 |

Choice update/PATCH is intentionally not implemented in this Level 18 baseline. The editor supports Choice creation and deletion only.

### Status and validation behavior

- `200` is used for successful reads, updates, publication and legal movement.
- `201` is used for Story, Scene, Choice and Playthrough creation.
- `204` is used for successful deletion and has no response body. The frontend API helper returns without attempting to parse JSON.
- `400` means malformed IDs, invalid JSON/body/query fields, invalid values, or a Choice targeting a Scene in another Story.
- `404` means a validly formatted but missing Story, Scene, Choice or Playthrough.
- `409` means an illegal Playthrough move, a draft or unstartable Story being played, an invalid publication graph, or a protected deletion.

IDs are positive decimal Prisma Int values. Story list pagination defaults to `page=1&perPage=10`; `perPage` is bounded to 50. `published=true` and `published=false` filter in SQLite before pagination. Unsupported, repeated, malformed and overflowing query parameters return 400. Search is not implemented.

The shared Fetch helper checks `res.ok`, preserves server error messages and handles 204 responses safely. The final JSON 404 middleware is registered before the four-argument error handler. Prisma P2002 maps to 409 and P2025 maps to 404.

## The three mandatory business rules

1. **Choice remains inside its Story.** Choice creation reads both persisted Scenes and returns 400 when the destination belongs to another Story. The transaction creates nothing and does not change publication state on rejection.
2. **Movement must be legal.** Movement reads `Playthrough.currentSceneId` and the Choice's persisted `fromSceneId`/`toSceneId`. A Choice from another Scene, or any move from an ending Scene, returns 409 and leaves the Playthrough unchanged. A guarded transactional update advances only from the read current Scene.
3. **A published graph must be valid.** Publication reads the stored graph, requires a valid starting Scene, requires every Scene to be reachable and requires every non-ending Scene to have an outgoing Choice. Refusal returns 409 with `details.missingStart`, `details.unreachable` and `details.deadEnds`, including offending IDs and titles.

## Prisma relations and deletion policy

`Choice` has two relations to `Scene`, so the schema uses the explicit relation names `ChoicesFrom` and `ChoicesTo`: one identifies the source Scene and the other identifies the destination Scene. `StoryScenes` separates a Story's owned Scenes from the `StartScene` relation that points to its optional starting Scene.

The schema's `onDelete` behavior is deliberate:

| Relation | Behavior | Rationale |
| --- | --- | --- |
| `Story.startScene` → `Scene` | `SetNull` | Removing the starting Scene leaves the Story editable without a dangling start reference. |
| `Story.scenes` → `Scene` | `Cascade` | A Story owns its Scenes. |
| `Story.plays` → `Playthrough` | `Cascade` | Playthroughs belong to their Story at the database level. The API protects Stories with existing Playthroughs first. |
| `Scene.story` → `Story` | `Cascade` | Removing a Story removes its owned Scenes. |
| `Scene.choices` / `Choice.fromScene` | `Cascade` | Removing a source Scene removes outgoing edges. |
| `Scene.incoming` / `Choice.toScene` | `Cascade` | Removing a destination Scene removes incoming edges. |
| `Scene.plays` / `Playthrough.currentScene` | `Cascade` | The database cannot retain a Playthrough at a removed Scene. The API rejects deletion of a currently used Scene first. |
| `Playthrough.story` → `Story` | `Cascade` | This is the database fallback for owned play data; the API refuses a Story deletion that would remove an existing Playthrough. |

Related mutation checks and publication invalidation run in Prisma transactions. Adding or deleting a Choice, creating/deleting a Scene, changing a Scene's ending flag, or changing the starting Scene returns the owning Story to draft. Text-only Scene edits preserve publication; only the dedicated publication endpoint sets `published=true`.

## Frontend

The public library in `/` requests published Stories and links each Play action to `reader.html?story=ID`. The author workspace uses `/demo.html` to enter an explicitly simulated Author session, then `/author.html`, `/story.html?id=ID` and `/scene.html?id=ID` for real Story/Scene API operations. The session is navigation-only; it does not provide authentication or server authorization.

The Scene editor loads `/api/scenes/:id` and `/api/stories/:storyId`, displays outgoing Choices, filters destination options to the same Story, creates with `POST /api/scenes/:id/choices` and deletes with `DELETE /api/choices/:id`. It exposes loading, pending, empty, success and error states and renders server text with safe DOM APIs.

The real reader uses a published Story ID to call `POST /api/plays`, replaces the URL with `?play=ID`, loads `GET /api/plays/:id` on refresh, renders the persisted Scene and choices, and moves with `POST /api/plays/:id/choices`. Buttons are disabled while a move is pending, 409 errors preserve the current Scene, and ending Scenes show an explicit ending state.

`reader.html?demo=1` remains a separate, clearly labelled six-scene visual demonstration. Its progress and honour value are simulated in `sessionStorage` only. No simulated honour or account/session value is presented as server functionality. Images are neutral placeholders or temporary local previews and are not uploaded or persisted.

## Tests and verification

The repository uses native Node tests and native `fetch` against temporary SQLite databases. The current `dev` baseline was clean-installed and verified with:

- `npm.cmd ci`: exit 0.
- `npm.cmd run setup` against an isolated SQLite file: exit 0.
- `npx.cmd --no-install prisma validate`: exit 0.
- `npm.cmd test`: **184 passed, 0 failed, 0 skipped**.
- `npm.cmd audit`: **0 vulnerabilities**, exit 0.
- `node --check` on all 20 JavaScript files: 0 failures.
- `git diff --check`: exit 0.

The native suite covers CRUD, persistence after reconnecting to SQLite, status/error behavior, pagination/filtering, Choice creation/deletion, Playthrough start/retrieval/movement, all three business rules, cycles, unreachable Scenes, dead ends and publication refusal.

## Known limitations and submission requirements

- There is no `PATCH /api/choices/:id`; Choice labels and destinations cannot be edited after creation. This is intentionally outside the current implementation scope and must not be described as implemented.
- The app has no authentication, accounts, permissions, persistent honour, uploads or drag-and-drop editor; these are outside the required Level 18 stack.
- Browser acceptance is a manual walkthrough, not an automated browser test suite.
- The seed is a small three-Scene development story. For the final demonstration, create a five-Scene text-only Story with one start, two branches and two endings, then show create → invalid publication → repair → publish → play to an ending.
- The final submission still needs the team's required demonstration/video and a human review confirming that both partners understand the code and the contribution record.

## Contributions and AI assistance

The project is a shared team project. The intended ownership split assigns Story/Scene/editor/publication work to Partner A and Choice/Playthrough/choice-editor/player work to Partner B. The current Git history on `dev` attributes the visible implementation commits, including the Choice/Playthrough and reader commits, to Jean Remy Iradukunda; it does not provide source/history evidence that a teammate authored those commits. The final contribution record must therefore be confirmed by the team rather than inferred from the role split.

Codex was used as an engineering assistant for implementation drafts, tests, documentation and verification. Students remain responsible for reviewing, understanding and being able to explain the code, API contracts, Prisma relations, business rules and test evidence. No AI feature is part of the application.

## Important files

- `src/app.js` — Express routes, validation, transactions and error middleware.
- `src/story-validation.js` — pure publication graph validation.
- `prisma/schema.prisma` and `prisma/migrations/` — relational schema and committed migration.
- `prisma/seed.js` — small development story.
- `public/api.js` — shared Fetch/error/204 helper.
- `public/studio.js`, `public/scene.js` — author Scene and Choice editor.
- `public/reader-preview.js` — demo and persisted reader paths.
- `test/stories.test.js`, `test/story-validation.test.js` — native HTTP and unit tests.
