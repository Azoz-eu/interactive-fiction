import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateStoryGraph } from "../src/story-validation.js";
import { api } from "../public/api.js";

const projectDirectory = fileURLToPath(new URL("../", import.meta.url));
const prismaCli = join(projectDirectory, "node_modules/prisma/build/index.js");
const previousDatabaseUrl = process.env.DATABASE_URL;
const previousMediaDirectory = process.env.MEDIA_DIR;
let testDirectory;
let mediaDirectory;
let server;
let prisma;
let app;

function multipartFile(bytes, contentType, filename) {
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: contentType }), filename);
  return form;
}
let baseUrl;

before(async () => {
  testDirectory = await mkdtemp(join(tmpdir(), "interactive-fiction-test-"));
  process.env.DATABASE_URL = `file:${join(testDirectory, "test.db").replaceAll("\\", "/")}`;
  mediaDirectory = join(testDirectory, "media");
  process.env.MEDIA_DIR = mediaDirectory;

  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: projectDirectory,
    env: { ...process.env, RUST_LOG: "info" },
    stdio: "pipe",
    timeout: 30000,
  });

  // Set DATABASE_URL before importing either the app or the database module.
  ({ prisma } = await import("../src/db.js"));
  ({ app } = await import("../src/app.js"));
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.on("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
  if (prisma) await prisma.$disconnect();
  // This directory was created above solely for this test run.
  if (testDirectory) await rm(testDirectory, { recursive: true, force: true });
  if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousDatabaseUrl;
  if (previousMediaDirectory === undefined) delete process.env.MEDIA_DIR;
  else process.env.MEDIA_DIR = previousMediaDirectory;
});

test("GET /api/ping returns server liveness JSON", async () => {
  const response = await fetch(`${baseUrl}/api/ping`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /application\/json/);
  assert.deepEqual(await response.json(), { ok: true });
});

test("the public homepage and author library remain separate static interfaces", async () => {
  const homepage = await fetch(baseUrl + "/");
  assert.equal(homepage.status, 200);
  const homeHtml = await homepage.text();
  assert.match(homeHtml, /id="featured-title"/);
  assert.doesNotMatch(homeHtml, /id="create"/);
  const author = await fetch(baseUrl + "/author.html");
  assert.equal(author.status, 200);
  const authorHtml = await author.text();
  assert.match(authorHtml, /id="create"/);
  assert.doesNotMatch(authorHtml, /demo|session/i);
  for (const path of ["/reader.html", "/theme.css", "/studio.css"]) {
    const response = await fetch(baseUrl + path);
    assert.equal(response.status, 200, path);
    await response.text();
  }
});

test("the frontend Fetch helper supports saving records, HTTP errors and empty deletion responses", async () => {
  const story = await api(`${baseUrl}/api/stories`, { method: "POST", body: { title: "Frontend fixture" } });
  const saved = await api(`${baseUrl}/api/stories/${story.id}`, { method: "PATCH", body: { summary: "Saved through Fetch" } });
  assert.equal(saved.summary, "Saved through Fetch");
  assert.equal(saved.title, story.title);
  const details = await api(`${baseUrl}/api/stories/${story.id}`);
  assert.deepEqual(details, { ...saved, scenes: [] });
  assert.equal(await api(`${baseUrl}/api/stories/${story.id}`, { method: "DELETE" }), null);
  await assert.rejects(api(`${baseUrl}/api/stories/${story.id}`), { message: "record not found" });
});

test("the frontend Fetch helper preserves structured publication diagnostics", async () => {
  const story = await prisma.story.create({ data: { title: "Frontend validation fixture" } });
  await assert.rejects(api(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" }), (error) => {
    assert.equal(error.message, "this story cannot be published");
    assert.deepEqual(error.details, { missingStart: true, unreachable: [], deadEnds: [] });
    return true;
  });
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);
});

test("the migrated test database matches the Prisma schema", () => {
  const result = execFileSync(process.execPath, [
    prismaCli, "migrate", "diff",
    "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code",
  ], {
    cwd: projectDirectory,
    env: { ...process.env, RUST_LOG: "info" },
    encoding: "utf8",
    stdio: "pipe",
    timeout: 30000,
  });
  assert.match(result, /No difference detected/);
});

test("GET /api/stories lists stories in ascending ID order", async () => {
  const first = await prisma.story.create({ data: { title: "First story" } });
  const second = await prisma.story.create({ data: { title: "Second story" } });

  const response = await fetch(`${baseUrl}/api/stories`);
  assert.equal(response.status, 200);
  const stories = await response.json();
  assert.ok(stories.some((story) => story.id === first.id));
  assert.ok(stories.some((story) => story.id === second.id));
  assert.deepEqual(stories.map((story) => story.id), stories.map((story) => story.id).sort((a, b) => a - b));
});

test("POST /api/stories trims the title and persists the story", async () => {
  const response = await fetch(`${baseUrl}/api/stories`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "  Created story  ", summary: "A summary" }),
  });
  assert.equal(response.status, 201);
  const story = await response.json();
  assert.equal(story.title, "Created story");
  assert.equal(story.summary, "A summary");
  assert.equal(story.published, false);
  assert.equal(story.startSceneId, null);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
});

test("POST /api/stories defaults the summary to empty text", async () => {
  const response = await fetch(`${baseUrl}/api/stories`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "No summary" }),
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).summary, "");
});

test("POST /api/stories rejects invalid titles and summaries without writing", async () => {
  const count = await prisma.story.count();
  for (const body of [null, [], {}, { title: "" }, { title: "   " }, { title: 12 }, { title: "Title", summary: null }]) {
    const response = await fetch(`${baseUrl}/api/stories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(await prisma.story.count(), count);
});

test("GET /api/stories/:id returns a story and only its own scenes", async () => {
  const story = await prisma.story.create({ data: { title: "Story with scenes", summary: "Details" } });
  const otherStory = await prisma.story.create({ data: { title: "Other story" } });
  const first = await prisma.scene.create({ data: { title: "Beginning", body: "Start here", storyId: story.id } });
  const second = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  await prisma.scene.create({ data: { title: "Unrelated scene", storyId: otherStory.id } });

  const response = await fetch(`${baseUrl}/api/stories/${story.id}`);
  assert.equal(response.status, 200);
  const details = await response.json();
  assert.equal(details.id, story.id);
  assert.equal(details.title, story.title);
  assert.equal(details.summary, story.summary);
  assert.deepEqual(details.scenes.sort((a, b) => a.id - b.id), [first, second]);
});

test("GET /api/stories/:id returns an empty scene list and accepts decimal leading zeros", async () => {
  const story = await prisma.story.create({ data: { title: "Empty story" } });
  const response = await fetch(`${baseUrl}/api/stories/00${story.id}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...story, scenes: [] });
});

test("GET /api/stories/:id returns 404 for a missing ID within the Prisma Int range", async () => {
  const response = await fetch(`${baseUrl}/api/stories/2147483647`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

const invalidIds = [
  "0", "000", "-1", "+1", "1.5", "1abc", "1e2", "0x10", "NaN", "Infinity",
  "2147483648", "9007199254740993", "9999999999999999999999999999999999999999",
  " 1", "1 ", "1\n", "1\r", "1\t", "١", "１",
];

for (const id of invalidIds) {
  test(`GET /api/stories/:id rejects malformed ID ${JSON.stringify(id)}`, async () => {
    const response = await fetch(`${baseUrl}/api/stories/${encodeURIComponent(id)}`);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid story id" });
  });
}

test("the existing 404 middleware returns JSON for unknown routes", async () => {
  const response = await fetch(`${baseUrl}/api/unknown`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not found" });
});

test("the existing error middleware returns JSON for malformed JSON", async () => {
  const response = await fetch(`${baseUrl}/api/stories`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"title":',
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid JSON" });
});

test("PATCH /api/stories/:id updates both fields and persists the changes", async () => {
  const story = await prisma.story.create({ data: { title: "Original", summary: "Old summary" } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "  Updated title  ", summary: "  Updated summary  " }),
  });
  assert.equal(response.status, 200);
  const updated = await response.json();
  assert.deepEqual(updated, { ...story, title: "Updated title", summary: "  Updated summary  " });
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), updated);
});

test("PATCH /api/stories/:id changes only title and preserves other fields", async () => {
  const story = await prisma.story.create({ data: { title: "Original", summary: "Keep this", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Beginning", storyId: story.id } });
  const original = await prisma.story.update({ where: { id: story.id }, data: { startSceneId: scene.id } });

  const response = await fetch(`${baseUrl}/api/stories/00${story.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "  New title  " }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...original, title: "New title" });
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: scene.id } }), scene);
});

test("PATCH /api/stories/:id can clear summary without changing title", async () => {
  const story = await prisma.story.create({ data: { title: "Keep this", summary: "Clear this" } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summary: "" }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...story, summary: "" });
});

test("PATCH /api/stories/:id uses the existing P2025 handler for missing records", async () => {
  const response = await fetch(`${baseUrl}/api/stories/2147483647`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Missing story" }),
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

for (const id of invalidIds) {
  test(`PATCH /api/stories/:id rejects malformed ID ${JSON.stringify(id)}`, async () => {
    const response = await fetch(`${baseUrl}/api/stories/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Updated" }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid story id" });
  });
}

const invalidUpdates = [
  null, [], ["title"], "text", 12, true, {},
  { title: "" }, { title: " \n\t " }, { title: null }, { title: 12 }, { title: [] }, { title: {} },
  { summary: null }, { summary: 12 }, { summary: [] }, { summary: {} },
  { published: true }, { startSceneId: "1" }, { id: 1 }, { scenes: [] }, { unknown: "value" },
  { title: "Valid", published: false }, { summary: "Valid", startSceneId: "invalid" },
  { title: "Changed", summary: 12 }, { title: "Changed", extra: "value" }, { constructor: "value" },
];

for (const body of invalidUpdates) {
  test(`PATCH /api/stories/:id rejects invalid update ${JSON.stringify(body)} without writing`, async () => {
    const story = await prisma.story.create({ data: { title: "Original", summary: "Keep this" } });
    const count = await prisma.story.count();
    const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).error, "string");
    assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
    assert.equal(await prisma.story.count(), count);
  });
}

test("PATCH /api/stories/:id rejects a missing body", async () => {
  const story = await prisma.story.create({ data: { title: "Original" } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, { method: "PATCH" });
  assert.equal(response.status, 400);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
});

test("PATCH /api/stories/:id rejects malformed JSON through the existing error middleware", async () => {
  const story = await prisma.story.create({ data: { title: "Original" } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: '{"title":',
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid JSON" });
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
});

test("story creation and updates persist after the Prisma client reconnects", async () => {
  const createdResponse = await fetch(`${baseUrl}/api/stories`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Persistent story", summary: "Original summary" }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();

  const updatedResponse = await fetch(`${baseUrl}/api/stories/${created.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summary: "Saved summary" }),
  });
  assert.equal(updatedResponse.status, 200);
  await updatedResponse.json();
  await prisma.$disconnect();

  const response = await fetch(`${baseUrl}/api/stories/${created.id}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...created, summary: "Saved summary", scenes: [] });
});

test("GET /api/stories bounds page size and selects deterministic pages without changing the array response", async () => {
  const countBefore = await prisma.story.count();
  const created = [];
  for (let index = 0; index < 55; index++) {
    created.push(await prisma.story.create({ data: { title: `Pagination story ${index}` } }));
  }

  const defaultResponse = await fetch(`${baseUrl}/api/stories`);
  assert.equal(defaultResponse.status, 200);
  const defaultPage = await defaultResponse.json();
  assert.ok(Array.isArray(defaultPage));
  assert.equal(defaultPage.length, 10);

  const largestResponse = await fetch(`${baseUrl}/api/stories?perPage=50`);
  assert.equal(largestResponse.status, 200);
  assert.equal((await largestResponse.json()).length, 50);

  for (let index = 0; index < 2; index++) {
    const response = await fetch(`${baseUrl}/api/stories?page=${countBefore + index + 1}&perPage=1`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [created[index]]);
  }

  const emptyResponse = await fetch(`${baseUrl}/api/stories?page=2147483647&perPage=1`);
  assert.equal(emptyResponse.status, 200);
  assert.deepEqual(await emptyResponse.json(), []);
});

test("GET /api/stories rejects malformed, repeated, unsupported and overflowing query parameters", async () => {
  const queries = [
    "page=0", "page=-1", "page=1.5", "page=1abc", "page=1e2", "page=", "page=%201", "page=1%0A",
    "page=2147483648", "page=2147483647&perPage=50",
    "perPage=0", "perPage=-1", "perPage=1.5", "perPage=", "perPage=51", "perPage=999",
    "page=1&page=2", "perPage=1&perPage=2", "page[]=1", "unknown=value",
  ];
  for (const query of queries) {
    const response = await fetch(`${baseUrl}/api/stories?${query}`);
    assert.equal(response.status, 400, query);
    assert.equal(typeof (await response.json()).error, "string");
  }
});

test("GET /api/stories filters both publication states before applying pagination", async () => {
  const counts = {
    true: await prisma.story.count({ where: { published: true } }),
    false: await prisma.story.count({ where: { published: false } }),
  };
  const created = [];
  for (const published of [false, true, false, true]) {
    created.push(await prisma.story.create({ data: { title: "Publication filter fixture", published } }));
  }

  for (const published of [false, true]) {
    const expected = created.filter((story) => story.published === published);
    for (let index = 0; index < expected.length; index++) {
      const response = await fetch(`${baseUrl}/api/stories?published=${published}&page=${counts[published] + index + 1}&perPage=1`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), [expected[index]]);
    }
    const response = await fetch(`${baseUrl}/api/stories?published=${published}`);
    assert.equal(response.status, 200);
    const stories = await response.json();
    assert.ok(Array.isArray(stories));
    assert.ok(stories.length > 0 && stories.length <= 10);
    assert.ok(stories.every((story) => story.published === published));
    assert.deepEqual(stories.map((story) => story.id), stories.map((story) => story.id).sort((a, b) => a - b));
  }

  const response = await fetch(`${baseUrl}/api/stories?published=true&page=2147483647&perPage=1`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
});

test("GET /api/stories preserves the unfiltered list and page bounds with publication filtering", async () => {
  const expected = await prisma.story.findMany({ orderBy: { id: "asc" }, take: 10 });
  const response = await fetch(`${baseUrl}/api/stories`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), expected);

  for (const query of ["published=false&perPage=51", "published=true&page=0", "published=true&page=2147483647&perPage=50"]) {
    const invalid = await fetch(`${baseUrl}/api/stories?${query}`);
    assert.equal(invalid.status, 400, query);
    await invalid.json();
  }
});

test("GET /api/stories rejects malformed, repeated and nested publication filters without writing", async () => {
  const count = await prisma.story.count();
  for (const query of [
    "published=", "published=True", "published=FALSE", "published=1", "published=0", "published=null",
    "published=%20true", "published=false%0A", "published=true&published=false", "published=true&published=true",
    "published[]=true", "published[value]=true", "published=true&unknown=value",
  ]) {
    const response = await fetch(`${baseUrl}/api/stories?${query}`);
    assert.equal(response.status, 400, query);
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(await prisma.story.count(), count);
});

test("GET /api/stories/:id/scenes returns only the parent's scenes in ID order", async () => {
  const story = await prisma.story.create({ data: { title: "Scene list story" } });
  const otherStory = await prisma.story.create({ data: { title: "Unrelated story" } });
  const first = await prisma.scene.create({ data: { title: "First scene", storyId: story.id } });
  const second = await prisma.scene.create({ data: { title: "Second scene", storyId: story.id } });
  await prisma.scene.create({ data: { title: "Unrelated scene", storyId: otherStory.id } });

  const response = await fetch(`${baseUrl}/api/stories/00${story.id}/scenes`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [first, second]);
});

test("GET /api/stories/:id/scenes returns an empty array for an existing story without scenes", async () => {
  const story = await prisma.story.create({ data: { title: "No scenes" } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
});

test("GET /api/stories/:id/scenes returns 404 for a missing parent story", async () => {
  const response = await fetch(`${baseUrl}/api/stories/2147483647/scenes`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

test("GET /api/stories/:id/scenes rejects malformed parent IDs", async () => {
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/stories/${encodeURIComponent(id)}/scenes`);
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid story id" });
  }
});

test("POST /api/stories/:id/scenes creates and persists a scene owned by the route's story", async () => {
  const story = await prisma.story.create({ data: { title: "Create scene parent" } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "  The exit  ", body: "  You made it.  ", isEnding: true }),
  });
  assert.equal(response.status, 201);
  const scene = await response.json();
  assert.deepEqual(scene, { id: scene.id, title: "The exit", body: "  You made it.  ", isEnding: true, imagePath: null, videoPath: null, storyId: story.id });
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: scene.id } }), scene);
  const listResponse = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`);
  assert.equal(listResponse.status, 200);
  assert.deepEqual(await listResponse.json(), [scene]);
});

test("POST /api/stories/:id/scenes defaults body and isEnding", async () => {
  const story = await prisma.story.create({ data: { title: "Default scene parent" } });
  const response = await fetch(`${baseUrl}/api/stories/00${story.id}/scenes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Beginning" }),
  });
  assert.equal(response.status, 201);
  const scene = await response.json();
  assert.equal(scene.body, "");
  assert.equal(scene.isEnding, false);
  assert.equal(scene.storyId, story.id);
});

test("POST /api/stories/:id/scenes rejects invalid bodies and client-supplied ownership without writing", async () => {
  const story = await prisma.story.create({ data: { title: "Validation parent" } });
  const count = await prisma.scene.count();
  const bodies = [
    undefined, null, [], "text", 12, true, {},
    { title: "" }, { title: " \n\t " }, { title: null }, { title: 12 }, { title: [] },
    { title: "Scene", body: null }, { title: "Scene", body: 12 }, { title: "Scene", body: [] },
    { title: "Scene", isEnding: "false" }, { title: "Scene", isEnding: 0 }, { title: "Scene", isEnding: null },
    { title: "Scene", storyId: story.id }, { title: "Scene", id: 1 }, { title: "Scene", choices: [] },
    { title: "Scene", unknown: true },
  ];
  for (const body of bodies) {
    const response = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(await prisma.scene.count(), count);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
});

test("POST /api/stories/:id/scenes rejects malformed parent IDs without writing", async () => {
  const count = await prisma.scene.count();
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/stories/${encodeURIComponent(id)}/scenes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Scene" }),
    });
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid story id" });
  }
  assert.equal(await prisma.scene.count(), count);
});

test("POST /api/stories/:id/scenes returns 404 for a missing parent", async () => {
  const count = await prisma.scene.count();
  const response = await fetch(`${baseUrl}/api/stories/2147483647/scenes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Scene" }),
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
  assert.equal(await prisma.scene.count(), count);
});

test("POST /api/stories/:id/scenes sends malformed JSON to the existing error middleware", async () => {
  const story = await prisma.story.create({ data: { title: "Malformed JSON parent" } });
  const count = await prisma.scene.count();
  const response = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"title":',
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid JSON" });
  assert.equal(await prisma.scene.count(), count);
});

test("PATCH /api/scenes/:id updates all editable fields and preserves ownership", async () => {
  const story = await prisma.story.create({ data: { title: "Update scene parent" } });
  const scene = await prisma.scene.create({ data: { title: "Original", storyId: story.id } });
  const response = await fetch(`${baseUrl}/api/scenes/${scene.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "  Updated  ", body: "  New text  ", isEnding: true }),
  });
  assert.equal(response.status, 200);
  const updated = await response.json();
  assert.deepEqual(updated, { ...scene, title: "Updated", body: "  New text  ", isEnding: true });
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: scene.id } }), updated);
});

test("PATCH /api/scenes/:id trims title while preserving omitted fields", async () => {
  const story = await prisma.story.create({ data: { title: "Partial scene parent" } });
  const scene = await prisma.scene.create({ data: { title: "Original", body: "Keep this", isEnding: true, storyId: story.id } });
  const response = await fetch(`${baseUrl}/api/scenes/00${scene.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "  New title  " }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...scene, title: "New title" });
});

test("PATCH /api/scenes/:id accepts empty body text and false isEnding in partial updates", async () => {
  const story = await prisma.story.create({ data: { title: "False and empty values" } });
  const scene = await prisma.scene.create({ data: { title: "Ending", body: "Clear this", isEnding: true, storyId: story.id } });
  let expected = scene;
  for (const body of [{ body: "" }, { isEnding: false }]) {
    const response = await fetch(`${baseUrl}/api/scenes/${scene.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expected = { ...expected, ...body };
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), expected);
  }
});

test("PATCH /api/scenes/:id rejects invalid bodies, empty updates and scene reassignment without writing", async () => {
  const story = await prisma.story.create({ data: { title: "Scene validation parent" } });
  const scene = await prisma.scene.create({ data: { title: "Original", storyId: story.id } });
  const bodies = [
    undefined, null, [], "text", 12, true, {},
    { title: "" }, { title: " \n\t " }, { title: null }, { title: 12 }, { title: [] },
    { body: null }, { body: 12 }, { body: [] }, { body: {} },
    { isEnding: "false" }, { isEnding: 0 }, { isEnding: null }, { isEnding: [] },
    { storyId: story.id }, { id: scene.id }, { choices: [] }, { unknown: true },
    { title: "Changed", body: 12 }, { title: "Changed", isEnding: "true" }, { title: "Changed", storyId: 2147483647 },
  ];
  for (const body of bodies) {
    const response = await fetch(`${baseUrl}/api/scenes/${scene.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(typeof (await response.json()).error, "string");
    assert.deepEqual(await prisma.scene.findUnique({ where: { id: scene.id } }), scene);
  }
});

test("PATCH /api/scenes/:id rejects malformed IDs", async () => {
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/scenes/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Changed" }),
    });
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid scene id" });
  }
});

test("PATCH /api/scenes/:id returns 404 through the existing Prisma error mapping", async () => {
  const response = await fetch(`${baseUrl}/api/scenes/2147483647`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Missing" }),
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

test("PATCH /api/scenes/:id rejects malformed JSON without changing the scene", async () => {
  const story = await prisma.story.create({ data: { title: "Scene JSON error parent" } });
  const scene = await prisma.scene.create({ data: { title: "Original", storyId: story.id } });
  const response = await fetch(`${baseUrl}/api/scenes/${scene.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: '{"title":',
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid JSON" });
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: scene.id } }), scene);
});

test("scene creation and updates persist after reconnecting to SQLite", async () => {
  const story = await prisma.story.create({ data: { title: "Persistent scene parent" } });
  const createdResponse = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Persistent scene" }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  const updatedResponse = await fetch(`${baseUrl}/api/scenes/${created.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body: "Saved text", isEnding: true }),
  });
  assert.equal(updatedResponse.status, 200);
  const updated = await updatedResponse.json();
  await prisma.$disconnect();

  const response = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [updated]);
});

test("scene image uploads validate, replace, persist across server restart and delete", async () => {
  const story = await prisma.story.create({ data: { title: "Scene media parent", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Illustrated scene", storyId: story.id } });
  const invalid = await fetch(`${baseUrl}/api/scenes/${scene.id}/image`, {
    method: "POST", body: multipartFile(Buffer.from("not an image"), "image/png", "fake.png"),
  });
  assert.equal(invalid.status, 400);
  assert.equal((await prisma.scene.findUnique({ where: { id: scene.id } })).imagePath, null);

  const oversized = await fetch(`${baseUrl}/api/scenes/${scene.id}/image`, {
    method: "POST", body: multipartFile(Buffer.alloc(5 * 1024 * 1024 + 1), "image/png", "large.png"),
  });
  assert.equal(oversized.status, 400);

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const uploaded = await fetch(`${baseUrl}/api/scenes/${scene.id}/image`, {
    method: "POST", body: multipartFile(png, "image/png", "scene.png"),
  });
  assert.equal(uploaded.status, 200);
  const saved = await uploaded.json();
  assert.match(saved.imagePath, /^scene-images\/[a-f0-9-]+\.png$/);
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);
  const firstMedia = await fetch(`${baseUrl}/media/${saved.imagePath}`);
  assert.equal(firstMedia.status, 200);
  assert.match(firstMedia.headers.get("content-type"), /^image\/png/);
  assert.deepEqual(Buffer.from(await firstMedia.arrayBuffer()), png);

  const webp = Buffer.from("RIFF0000WEBP", "ascii");
  const replaced = await fetch(`${baseUrl}/api/scenes/${scene.id}/image`, {
    method: "POST", body: multipartFile(webp, "image/webp", "scene.webp"),
  });
  assert.equal(replaced.status, 200);
  const replacedScene = await replaced.json();
  assert.match(replacedScene.imagePath, /\.webp$/);
  assert.equal((await fetch(`${baseUrl}/media/${saved.imagePath}`)).status, 404);

  await prisma.$disconnect();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.on("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const afterRestart = await fetch(`${baseUrl}/api/scenes/${scene.id}`);
  assert.equal(afterRestart.status, 200);
  assert.equal((await afterRestart.json()).imagePath, replacedScene.imagePath);
  assert.equal((await fetch(`${baseUrl}/media/${replacedScene.imagePath}`)).status, 200);

  const removed = await fetch(`${baseUrl}/api/scenes/${scene.id}/image`, { method: "DELETE" });
  assert.equal(removed.status, 204);
  assert.equal(await removed.text(), "");
  assert.equal((await prisma.scene.findUnique({ where: { id: scene.id } })).imagePath, null);
  assert.equal((await fetch(`${baseUrl}/media/${replacedScene.imagePath}`)).status, 404);
});

test("scene video uploads support replacement, persistence, range serving and deletion", async () => {
  const story = await prisma.story.create({ data: { title: "Scene video parent", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Video scene", storyId: story.id } });
  const invalid = await fetch(`${baseUrl}/api/scenes/${scene.id}/video`, {
    method: "POST", body: multipartFile(Buffer.from("not a video"), "video/mp4", "fake.mp4"),
  });
  assert.equal(invalid.status, 400);
  assert.equal((await prisma.scene.findUnique({ where: { id: scene.id } })).videoPath, null);

  const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00]);
  const uploaded = await fetch(`${baseUrl}/api/scenes/${scene.id}/video`, {
    method: "POST", body: multipartFile(mp4, "video/mp4", "scene.mp4"),
  });
  assert.equal(uploaded.status, 200);
  const saved = await uploaded.json();
  assert.match(saved.videoPath, /^story-videos\/[a-f0-9-]+\.mp4$/);
  const range = await fetch(`${baseUrl}/media/${saved.videoPath}`, { headers: { Range: "bytes=0-7" } });
  assert.equal(range.status, 206);
  assert.match(range.headers.get("content-type"), /^video\/mp4/);
  assert.equal(range.headers.get("content-range"), `bytes 0-7/${mp4.length}`);
  assert.equal((await range.arrayBuffer()).byteLength, 8);
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);

  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01]);
  const replaced = await fetch(`${baseUrl}/api/scenes/${scene.id}/video`, {
    method: "POST", body: multipartFile(webm, "video/webm", "scene.webm"),
  });
  assert.equal(replaced.status, 200);
  const replacedScene = await replaced.json();
  assert.match(replacedScene.videoPath, /\.webm$/);
  assert.equal((await fetch(`${baseUrl}/media/${saved.videoPath}`)).status, 404);

  await prisma.$disconnect();
  const persisted = await fetch(`${baseUrl}/api/scenes/${scene.id}`);
  assert.equal(persisted.status, 200);
  assert.equal((await persisted.json()).videoPath, replacedScene.videoPath);
  const removed = await fetch(`${baseUrl}/api/scenes/${scene.id}/video`, { method: "DELETE" });
  assert.equal(removed.status, 204);
  assert.equal(await removed.text(), "");
  assert.equal((await prisma.scene.findUnique({ where: { id: scene.id } })).videoPath, null);
  assert.equal((await fetch(`${baseUrl}/media/${replacedScene.videoPath}`)).status, 404);
});

test("story introduction video uploads support range serving, replacement, persistence and deletion", async () => {
  const story = await prisma.story.create({ data: { title: "Story video parent", published: true } });
  const invalid = await fetch(`${baseUrl}/api/stories/${story.id}/intro-video`, {
    method: "POST", body: multipartFile(Buffer.from("not a video"), "video/mp4", "fake.mp4"),
  });
  assert.equal(invalid.status, 400);

  const mp4 = Buffer.alloc(18 * 1024 * 1024);
  mp4.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const uploaded = await fetch(`${baseUrl}/api/stories/${story.id}/intro-video`, {
    method: "POST", body: multipartFile(mp4, "video/mp4", "intro.mp4"),
  });
  assert.equal(uploaded.status, 200);
  const saved = await uploaded.json();
  assert.match(saved.introVideoPath, /^story-videos\/[a-f0-9-]+\.mp4$/);
  const oversized = await fetch(`${baseUrl}/api/stories/${story.id}/intro-video`, {
    method: "POST", body: multipartFile(Buffer.alloc(30 * 1024 * 1024 + 1), "video/mp4", "too-large.mp4"),
  });
  assert.equal(oversized.status, 400);
  assert.match((await oversized.json()).error, /30 MB/);
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).introVideoPath, saved.introVideoPath);
  const range = await fetch(`${baseUrl}/media/${saved.introVideoPath}`, { headers: { Range: "bytes=0-7" } });
  assert.equal(range.status, 206);
  assert.match(range.headers.get("content-type"), /^video\/mp4/);
  assert.equal(range.headers.get("content-range"), `bytes 0-7/${mp4.length}`);
  assert.equal((await range.arrayBuffer()).byteLength, 8);

  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01]);
  const replaced = await fetch(`${baseUrl}/api/stories/${story.id}/intro-video`, {
    method: "POST", body: multipartFile(webm, "video/webm", "intro.webm"),
  });
  assert.equal(replaced.status, 200);
  const replacedStory = await replaced.json();
  assert.match(replacedStory.introVideoPath, /\.webm$/);
  assert.equal((await fetch(`${baseUrl}/media/${saved.introVideoPath}`)).status, 404);

  await prisma.$disconnect();
  const persisted = await fetch(`${baseUrl}/api/stories/${story.id}`);
  assert.equal(persisted.status, 200);
  assert.equal((await persisted.json()).introVideoPath, replacedStory.introVideoPath);
  const removed = await fetch(`${baseUrl}/api/stories/${story.id}/intro-video`, { method: "DELETE" });
  assert.equal(removed.status, 204);
  assert.equal(await removed.text(), "");
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).introVideoPath, null);
  assert.equal((await fetch(`${baseUrl}/media/${replacedStory.introVideoPath}`)).status, 404);
});

test("graph validation uses persisted scenes and outgoing choices without publishing the story", async () => {
  const story = await prisma.story.create({ data: { title: "Graph fixture" } });
  const start = await prisma.scene.create({ data: { title: "Start", storyId: story.id } });
  const ending = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: start.id } });

  const disconnected = await prisma.story.findUnique({
    where: { id: story.id },
    include: { scenes: { include: { choices: true }, orderBy: { id: "asc" } } },
  });
  assert.deepEqual(validateStoryGraph(disconnected), {
    missingStart: false,
    unreachable: [{ id: ending.id, title: ending.title }],
    deadEnds: [{ id: start.id, title: start.title }],
  });

  // Choice records here are test fixtures, not a Choice API implementation.
  await prisma.choice.create({ data: { label: "Continue", fromSceneId: start.id, toSceneId: ending.id } });
  const connected = await prisma.story.findUnique({
    where: { id: story.id },
    include: { scenes: { include: { choices: true }, orderBy: { id: "asc" } } },
  });
  assert.deepEqual(validateStoryGraph(connected), { missingStart: false, unreachable: [], deadEnds: [] });
  assert.equal(connected.published, false);
});

test("GET /api/scenes/:id includes only that scene's outgoing choices in ID order", async () => {
  const story = await prisma.story.create({ data: { title: "Scene details fixture" } });
  const first = await prisma.scene.create({ data: { title: "First", storyId: story.id } });
  const second = await prisma.scene.create({ data: { title: "Second", storyId: story.id } });
  const third = await prisma.scene.create({ data: { title: "Third", isEnding: true, storyId: story.id } });
  const outgoingA = await prisma.choice.create({ data: { label: "A", fromSceneId: first.id, toSceneId: second.id } });
  const outgoingB = await prisma.choice.create({ data: { label: "B", fromSceneId: first.id, toSceneId: third.id } });
  await prisma.choice.create({ data: { label: "Incoming", fromSceneId: second.id, toSceneId: first.id } });

  const response = await fetch(`${baseUrl}/api/scenes/00${first.id}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...first, choices: [outgoingA, outgoingB] });
});

test("GET /api/scenes/:id returns an empty choices array when no choices leave the scene", async () => {
  const story = await prisma.story.create({ data: { title: "Empty choices fixture" } });
  const scene = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  const response = await fetch(`${baseUrl}/api/scenes/${scene.id}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...scene, choices: [] });
});

test("GET /api/scenes/:id returns 404 for a missing scene", async () => {
  const response = await fetch(`${baseUrl}/api/scenes/2147483647`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

test("GET /api/scenes/:id rejects malformed IDs", async () => {
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/scenes/${encodeURIComponent(id)}`);
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid scene id" });
  }
});

test("POST /api/scenes/:id/choices creates and persists a Choice", async () => {
  const story = await prisma.story.create({ data: { title: "Choice creation parent" } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const response = await fetch(`${baseUrl}/api/scenes/00${source.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "  Continue  ", toSceneId: destination.id }),
  });
  assert.equal(response.status, 201);
  const choice = await response.json();
  assert.deepEqual(choice, {
    id: choice.id,
    label: "Continue",
    fromSceneId: source.id,
    toSceneId: destination.id,
  });
  assert.deepEqual(await prisma.choice.findUnique({ where: { id: choice.id } }), choice);
});

test("POST /api/scenes/:id/choices rejects invalid labels without writing", async () => {
  const story = await prisma.story.create({ data: { title: "Choice label validation" } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const count = await prisma.choice.count();
  for (const label of [undefined, null, "", " \n\t ", 12, []]) {
    const response = await fetch(`${baseUrl}/api/scenes/${source.id}/choices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label, toSceneId: destination.id }),
    });
    assert.equal(response.status, 400, JSON.stringify(label));
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(await prisma.choice.count(), count);
});

test("POST /api/scenes/:id/choices rejects invalid destination IDs without writing", async () => {
  const story = await prisma.story.create({ data: { title: "Choice destination validation" } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const count = await prisma.choice.count();
  for (const toSceneId of [undefined, null, "1", 0, -1, 1.5, true, [], {}]) {
    const response = await fetch(`${baseUrl}/api/scenes/${source.id}/choices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Continue", toSceneId }),
    });
    assert.equal(response.status, 400, JSON.stringify(toSceneId));
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(await prisma.choice.count(), count);
});

test("POST /api/scenes/:id/choices rejects a malformed source ID without writing", async () => {
  const count = await prisma.choice.count();
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/scenes/${encodeURIComponent(id)}/choices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Continue", toSceneId: 1 }),
    });
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid scene id" });
  }
  assert.equal(await prisma.choice.count(), count);
});

test("POST /api/scenes/:id/choices returns 404 for a missing source scene", async () => {
  const story = await prisma.story.create({ data: { title: "Missing choice source" } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const count = await prisma.choice.count();
  const response = await fetch(`${baseUrl}/api/scenes/2147483647/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Continue", toSceneId: destination.id }),
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
  assert.equal(await prisma.choice.count(), count);
});

test("POST /api/scenes/:id/choices returns 404 for a missing destination scene", async () => {
  const story = await prisma.story.create({ data: { title: "Missing choice destination" } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const count = await prisma.choice.count();
  const response = await fetch(`${baseUrl}/api/scenes/${source.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Continue", toSceneId: 2147483647 }),
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
  assert.equal(await prisma.choice.count(), count);
});

test("POST /api/scenes/:id/choices rejects a cross-story destination without writing", async () => {
  const story = await prisma.story.create({ data: { title: "Choice source story", published: true } });
  const otherStory = await prisma.story.create({ data: { title: "Choice destination story" } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Foreign destination", storyId: otherStory.id } });
  const count = await prisma.choice.count();
  const response = await fetch(`${baseUrl}/api/scenes/${source.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Cross story", toSceneId: destination.id }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "destination scene must belong to this story" });
  assert.equal(await prisma.choice.count(), count);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
});

test("POST /api/scenes/:id/choices returns a published story to draft atomically", async () => {
  const story = await prisma.story.create({ data: { title: "Published Choice parent", published: true } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const response = await fetch(`${baseUrl}/api/scenes/${source.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Continue", toSceneId: destination.id }),
  });
  assert.equal(response.status, 201);
  const choice = await response.json();
  assert.deepEqual(await prisma.choice.findUnique({ where: { id: choice.id } }), choice);
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);
});

test("DELETE /api/choices/:id deletes an existing Choice with an empty 204 response", async () => {
  const story = await prisma.story.create({ data: { title: "Delete Choice parent" } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Continue", fromSceneId: source.id, toSceneId: destination.id } });
  const response = await fetch(`${baseUrl}/api/choices/00${choice.id}`, { method: "DELETE" });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
  assert.equal(await prisma.choice.findUnique({ where: { id: choice.id } }), null);
  const sceneResponse = await fetch(`${baseUrl}/api/scenes/${source.id}`);
  assert.equal(sceneResponse.status, 200);
  assert.deepEqual((await sceneResponse.json()).choices, []);
});

test("DELETE /api/choices/:id rejects invalid IDs without writing", async () => {
  const count = await prisma.choice.count();
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/choices/${encodeURIComponent(id)}`, { method: "DELETE" });
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid choice id" });
  }
  assert.equal(await prisma.choice.count(), count);
});

test("DELETE /api/choices/:id returns 404 for a missing Choice without writing", async () => {
  const story = await prisma.story.create({ data: { title: "Missing Choice parent", published: true } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const count = await prisma.choice.count();
  const response = await fetch(`${baseUrl}/api/choices/2147483647`, { method: "DELETE" });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
  assert.equal(await prisma.choice.count(), count);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: source.id } }), source);
});

test("DELETE /api/choices/:id returns a published Story to draft", async () => {
  const story = await prisma.story.create({ data: { title: "Published Choice deletion", published: true } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Continue", fromSceneId: source.id, toSceneId: destination.id } });
  const response = await fetch(`${baseUrl}/api/choices/${choice.id}`, { method: "DELETE" });
  assert.equal(response.status, 204);
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);
});

test("DELETE /api/choices/:id keeps a draft Story in draft", async () => {
  const story = await prisma.story.create({ data: { title: "Draft Choice deletion", published: false } });
  const source = await prisma.scene.create({ data: { title: "Source", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Continue", fromSceneId: source.id, toSceneId: destination.id } });
  const response = await fetch(`${baseUrl}/api/choices/${choice.id}`, { method: "DELETE" });
  assert.equal(response.status, 204);
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);
});

test("POST /api/plays starts a persisted Playthrough at the published Story start", async () => {
  const story = await prisma.story.create({ data: { title: "Published play parent", published: true } });
  const start = await prisma.scene.create({ data: { title: "Start", body: "Begin here.", storyId: story.id } });
  const ending = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Continue", fromSceneId: start.id, toSceneId: ending.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: start.id } });

  const response = await fetch(`${baseUrl}/api/plays`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ storyId: story.id }),
  });
  assert.equal(response.status, 201);
  const playthrough = await response.json();
  assert.equal(playthrough.storyId, story.id);
  assert.equal(playthrough.currentSceneId, start.id);
  assert.deepEqual(playthrough.currentScene, { ...start, choices: [choice] });
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: playthrough.id } }), {
    id: playthrough.id,
    storyId: story.id,
    currentSceneId: start.id,
  });
});

test("POST /api/plays persists the Playthrough after reconnecting to SQLite", async () => {
  const story = await prisma.story.create({ data: { title: "Reconnect play parent", published: true } });
  const start = await prisma.scene.create({ data: { title: "Start", isEnding: true, storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: start.id } });

  const response = await fetch(`${baseUrl}/api/plays`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ storyId: story.id }),
  });
  assert.equal(response.status, 201);
  const playthrough = await response.json();
  await prisma.$disconnect();
  const persisted = await prisma.playthrough.findUnique({ where: { id: playthrough.id } });
  assert.deepEqual(persisted, {
    id: playthrough.id,
    storyId: story.id,
    currentSceneId: start.id,
  });
});

test("POST /api/plays rejects draft Stories without creating a Playthrough", async () => {
  const story = await prisma.story.create({ data: { title: "Draft play parent" } });
  const start = await prisma.scene.create({ data: { title: "Start", isEnding: true, storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: start.id } });
  const count = await prisma.playthrough.count();
  const response = await fetch(`${baseUrl}/api/plays`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ storyId: story.id }),
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "story is not published" });
  assert.equal(await prisma.playthrough.count(), count);
});

test("POST /api/plays rejects a published Story without a valid start", async () => {
  const story = await prisma.story.create({ data: { title: "No start play parent", published: true } });
  const count = await prisma.playthrough.count();
  const response = await fetch(`${baseUrl}/api/plays`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ storyId: story.id }),
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "story has no valid starting scene" });
  assert.equal(await prisma.playthrough.count(), count);
});

test("POST /api/plays returns 404 for a missing Story", async () => {
  const count = await prisma.playthrough.count();
  const response = await fetch(`${baseUrl}/api/plays`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ storyId: 2147483647 }),
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
  assert.equal(await prisma.playthrough.count(), count);
});

test("POST /api/plays rejects invalid and unsupported bodies without creating a Playthrough", async () => {
  const count = await prisma.playthrough.count();
  const bodies = [
    undefined, null, [], "text", 12, true, {},
    { storyId: null }, { storyId: "1" }, { storyId: 0 }, { storyId: -1 }, { storyId: 1.5 },
    { storyId: true }, { storyId: [] }, { storyId: {} }, { storyId: 1, currentSceneId: 2 },
    { currentSceneId: 2 }, { unknown: 1 },
  ];
  for (const body of bodies) {
    const response = await fetch(`${baseUrl}/api/plays`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(await prisma.playthrough.count(), count);
});

test("GET /api/plays/:id retrieves a persisted Playthrough and current Scene", async () => {
  const story = await prisma.story.create({ data: { title: "Retrieve play parent", published: true } });
  const current = await prisma.scene.create({ data: { title: "Current", body: "Current text", storyId: story.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: current.id } });
  const response = await fetch(`${baseUrl}/api/plays/00${playthrough.id}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...playthrough, currentScene: { ...current, choices: [] } });
});

test("GET /api/plays/:id reads the persisted current scene and returns its ending state", async () => {
  const story = await prisma.story.create({ data: { title: "Ending play parent", published: true } });
  const start = await prisma.scene.create({ data: { title: "Start", storyId: story.id } });
  const ending = await prisma.scene.create({ data: { title: "Ending", body: "The end.", isEnding: true, storyId: story.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: ending.id } });
  const response = await fetch(`${baseUrl}/api/plays/${playthrough.id}`);
  assert.equal(response.status, 200);
  const retrieved = await response.json();
  assert.equal(retrieved.currentSceneId, ending.id);
  assert.equal(retrieved.currentScene.title, ending.title);
  assert.equal(retrieved.currentScene.body, ending.body);
  assert.equal(retrieved.currentScene.isEnding, true);
  assert.notEqual(retrieved.currentSceneId, start.id);
});

test("GET /api/plays/:id returns outgoing Choices ordered by ID", async () => {
  const story = await prisma.story.create({ data: { title: "Choice retrieval play parent", published: true } });
  const current = await prisma.scene.create({ data: { title: "Current", storyId: story.id } });
  const firstTarget = await prisma.scene.create({ data: { title: "First target", storyId: story.id } });
  const secondTarget = await prisma.scene.create({ data: { title: "Second target", storyId: story.id } });
  const first = await prisma.choice.create({ data: { label: "First", fromSceneId: current.id, toSceneId: firstTarget.id } });
  const second = await prisma.choice.create({ data: { label: "Second", fromSceneId: current.id, toSceneId: secondTarget.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: current.id } });
  const response = await fetch(`${baseUrl}/api/plays/${playthrough.id}`);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).currentScene.choices, [first, second]);
});

test("GET /api/plays/:id rejects invalid IDs", async () => {
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/plays/${encodeURIComponent(id)}`);
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid playthrough id" });
  }
});

test("GET /api/plays/:id returns 404 for a missing Playthrough", async () => {
  const response = await fetch(`${baseUrl}/api/plays/2147483647`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

test("GET /api/plays/:id reads the Playthrough after reconnecting to SQLite", async () => {
  const story = await prisma.story.create({ data: { title: "Reconnect retrieval parent", published: true } });
  const current = await prisma.scene.create({ data: { title: "Current", isEnding: true, storyId: story.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: current.id } });
  await prisma.$disconnect();
  const response = await fetch(`${baseUrl}/api/plays/${playthrough.id}`);
  assert.equal(response.status, 200);
  const retrieved = await response.json();
  assert.equal(retrieved.id, playthrough.id);
  assert.equal(retrieved.currentSceneId, current.id);
  assert.equal(retrieved.currentScene.title, current.title);
});

test("POST /api/plays/:id/choices legally moves to the destination and returns its choices", async () => {
  const story = await prisma.story.create({ data: { title: "Legal move parent", published: true } });
  const current = await prisma.scene.create({ data: { title: "Current", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", body: "Next text", storyId: story.id } });
  const ending = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  const nextChoice = await prisma.choice.create({ data: { label: "Finish", fromSceneId: destination.id, toSceneId: ending.id } });
  const choice = await prisma.choice.create({ data: { label: "Continue", fromSceneId: current.id, toSceneId: destination.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: current.id } });

  const response = await fetch(`${baseUrl}/api/plays/00${playthrough.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choiceId: choice.id }),
  });
  assert.equal(response.status, 200);
  const moved = await response.json();
  assert.equal(moved.id, playthrough.id);
  assert.equal(moved.storyId, story.id);
  assert.equal(moved.currentSceneId, destination.id);
  assert.deepEqual(moved.currentScene, { ...destination, choices: [nextChoice] });
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: playthrough.id } }), {
    ...playthrough,
    currentSceneId: destination.id,
  });
});

test("POST /api/plays/:id/choices rejects a Choice from another scene with 409 and preserves the play", async () => {
  const story = await prisma.story.create({ data: { title: "Illegal move parent", published: true } });
  const current = await prisma.scene.create({ data: { title: "Current", storyId: story.id } });
  const other = await prisma.scene.create({ data: { title: "Other", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Wrong source", fromSceneId: other.id, toSceneId: destination.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: current.id } });

  const response = await fetch(`${baseUrl}/api/plays/${playthrough.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choiceId: choice.id }),
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "choice is not available from the current scene" });
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: playthrough.id } }), playthrough);
});

test("POST /api/plays/:id/choices rejects movement from an ending scene with 409", async () => {
  const story = await prisma.story.create({ data: { title: "Ending move parent", published: true } });
  const ending = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Leave ending", fromSceneId: ending.id, toSceneId: destination.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: ending.id } });

  const response = await fetch(`${baseUrl}/api/plays/${playthrough.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choiceId: choice.id }),
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "current scene is an ending" });
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: playthrough.id } }), playthrough);
});

test("POST /api/plays/:id/choices returns 404 for a missing Choice without changing the play", async () => {
  const story = await prisma.story.create({ data: { title: "Missing move Choice parent", published: true } });
  const current = await prisma.scene.create({ data: { title: "Current", storyId: story.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: current.id } });
  const response = await fetch(`${baseUrl}/api/plays/${playthrough.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choiceId: 2147483647 }),
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: playthrough.id } }), playthrough);
});

test("POST /api/plays/:id/choices rejects invalid IDs and bodies without changing the database", async () => {
  const story = await prisma.story.create({ data: { title: "Invalid move input parent", published: true } });
  const current = await prisma.scene.create({ data: { title: "Current", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Continue", fromSceneId: current.id, toSceneId: destination.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: current.id } });
  const bodies = [undefined, null, [], "text", 12, true, {}, { choiceId: null }, { choiceId: "1" },
    { choiceId: 0 }, { choiceId: -1 }, { choiceId: 1.5 }, { choiceId: true }, { choiceId: [] },
    { choiceId: {} }, { choiceId: choice.id, currentSceneId: destination.id }, { currentSceneId: current.id }];
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/plays/${encodeURIComponent(id)}/choices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ choiceId: choice.id }),
    });
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid playthrough id" });
  }
  for (const body of bodies) {
    const response = await fetch(`${baseUrl}/api/plays/${playthrough.id}/choices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: playthrough.id } }), playthrough);
  assert.deepEqual(await prisma.choice.findUnique({ where: { id: choice.id } }), choice);
});

test("POST /api/plays/:id/choices persists movement after reconnecting to SQLite", async () => {
  const story = await prisma.story.create({ data: { title: "Reconnect move parent", published: true } });
  const current = await prisma.scene.create({ data: { title: "Current", storyId: story.id } });
  const destination = await prisma.scene.create({ data: { title: "Destination", isEnding: true, storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Continue", fromSceneId: current.id, toSceneId: destination.id } });
  const playthrough = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: current.id } });
  const response = await fetch(`${baseUrl}/api/plays/${playthrough.id}/choices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choiceId: choice.id }),
  });
  assert.equal(response.status, 200);
  await response.json();
  await prisma.$disconnect();
  const retrieved = await fetch(`${baseUrl}/api/plays/${playthrough.id}`);
  assert.equal(retrieved.status, 200);
  const saved = await retrieved.json();
  assert.equal(saved.currentSceneId, destination.id);
  assert.equal(saved.currentScene.title, destination.title);
});

test("DELETE /api/stories/:id returns empty 204 and cascades only its related data", async () => {
  const story = await prisma.story.create({ data: { title: "Delete fixture", published: true } });
  const first = await prisma.scene.create({ data: { title: "First", storyId: story.id } });
  const second = await prisma.scene.create({ data: { title: "Second", isEnding: true, storyId: story.id } });
  const choice = await prisma.choice.create({ data: { label: "Continue", fromSceneId: first.id, toSceneId: second.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: first.id } });
  const otherStory = await prisma.story.create({ data: { title: "Keep fixture" } });
  const otherScene = await prisma.scene.create({ data: { title: "Keep", storyId: otherStory.id } });
  const otherPlay = await prisma.playthrough.create({ data: { storyId: otherStory.id, currentSceneId: otherScene.id } });

  const response = await fetch(`${baseUrl}/api/stories/00${story.id}`, { method: "DELETE" });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
  assert.equal(await prisma.story.findUnique({ where: { id: story.id } }), null);
  assert.deepEqual(await prisma.scene.findMany({ where: { storyId: story.id } }), []);
  assert.equal(await prisma.choice.findUnique({ where: { id: choice.id } }), null);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: otherStory.id } }), otherStory);
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: otherPlay.id } }), otherPlay);
  assert.equal((await fetch(`${baseUrl}/api/stories/${story.id}`)).status, 404);
});

test("DELETE /api/stories/:id returns 409 and preserves a story with an existing playthrough", async () => {
  const story = await prisma.story.create({ data: { title: "Protected fixture", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Current", storyId: story.id } });
  const play = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: scene.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, { method: "DELETE" });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "story has an existing playthrough" });
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: scene.id } }), scene);
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: play.id } }), play);
});

test("DELETE /api/stories/:id also protects playthroughs directly referencing one of its scenes", async () => {
  const story = await prisma.story.create({ data: { title: "Scene owner" } });
  const otherStory = await prisma.story.create({ data: { title: "Play owner" } });
  const scene = await prisma.scene.create({ data: { title: "Referenced", storyId: story.id } });
  // The schema permits this inconsistent fixture; deletion must not cascade away its playthrough.
  const play = await prisma.playthrough.create({ data: { storyId: otherStory.id, currentSceneId: scene.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, { method: "DELETE" });
  assert.equal(response.status, 409);
  await response.json();
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: play.id } }), play);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
});

test("DELETE /api/stories/:id rejects malformed IDs", async () => {
  const count = await prisma.story.count();
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/stories/${encodeURIComponent(id)}`, { method: "DELETE" });
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid story id" });
  }
  assert.equal(await prisma.story.count(), count);
});

test("DELETE /api/stories/:id maps a missing story to 404", async () => {
  const response = await fetch(`${baseUrl}/api/stories/2147483647`, { method: "DELETE" });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

test("DELETE /api/scenes/:id preserves cascades and SetNull while allowing plays at other scenes", async () => {
  const story = await prisma.story.create({ data: { title: "Scene deletion fixture", published: true } });
  const removed = await prisma.scene.create({ data: { title: "Remove", storyId: story.id } });
  const kept = await prisma.scene.create({ data: { title: "Keep", isEnding: true, storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: removed.id } });
  const outgoing = await prisma.choice.create({ data: { label: "Outgoing", fromSceneId: removed.id, toSceneId: kept.id } });
  const incoming = await prisma.choice.create({ data: { label: "Incoming", fromSceneId: kept.id, toSceneId: removed.id } });
  const loop = await prisma.choice.create({ data: { label: "Loop", fromSceneId: removed.id, toSceneId: removed.id } });
  const keptChoice = await prisma.choice.create({ data: { label: "Keep", fromSceneId: kept.id, toSceneId: kept.id } });
  const play = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: kept.id } });

  const response = await fetch(`${baseUrl}/api/scenes/00${removed.id}`, { method: "DELETE" });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
  assert.equal(await prisma.scene.findUnique({ where: { id: removed.id } }), null);
  for (const choice of [outgoing, incoming, loop]) {
    assert.equal(await prisma.choice.findUnique({ where: { id: choice.id } }), null);
  }
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: kept.id } }), kept);
  assert.deepEqual(await prisma.choice.findUnique({ where: { id: keptChoice.id } }), keptChoice);
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: play.id } }), play);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), { ...story, published: false });
  assert.equal((await fetch(`${baseUrl}/api/scenes/${removed.id}`)).status, 404);
});

test("DELETE /api/scenes/:id returns 409 without deleting relations or changing publication when it is a current scene", async () => {
  const story = await prisma.story.create({ data: { title: "Protected scene fixture", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Current", storyId: story.id } });
  const original = await prisma.story.update({ where: { id: story.id }, data: { startSceneId: scene.id } });
  const choice = await prisma.choice.create({ data: { label: "Loop", fromSceneId: scene.id, toSceneId: scene.id } });
  const play = await prisma.playthrough.create({ data: { storyId: story.id, currentSceneId: scene.id } });
  const response = await fetch(`${baseUrl}/api/scenes/${scene.id}`, { method: "DELETE" });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "scene is used by an existing playthrough" });
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), original);
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: scene.id } }), scene);
  assert.deepEqual(await prisma.choice.findUnique({ where: { id: choice.id } }), choice);
  assert.deepEqual(await prisma.playthrough.findUnique({ where: { id: play.id } }), play);
});

test("DELETE /api/scenes/:id keeps a different starting scene and returns the story to draft", async () => {
  const story = await prisma.story.create({ data: { title: "Non-start deletion", published: true } });
  const start = await prisma.scene.create({ data: { title: "Start", isEnding: true, storyId: story.id } });
  const removed = await prisma.scene.create({ data: { title: "Remove", storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: start.id } });
  const response = await fetch(`${baseUrl}/api/scenes/${removed.id}`, { method: "DELETE" });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), { ...story, startSceneId: start.id, published: false });
});

test("DELETE /api/scenes/:id rejects malformed IDs", async () => {
  const count = await prisma.scene.count();
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/scenes/${encodeURIComponent(id)}`, { method: "DELETE" });
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid scene id" });
  }
  assert.equal(await prisma.scene.count(), count);
});

test("DELETE /api/scenes/:id maps a missing scene to 404", async () => {
  const response = await fetch(`${baseUrl}/api/scenes/2147483647`, { method: "DELETE" });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

test("Story PATCH assigns a same-story start, preserves metadata and returns the story to draft", async () => {
  const story = await prisma.story.create({ data: { title: "Start assignment", summary: "Keep", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Start", storyId: story.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ startSceneId: scene.id }),
  });
  assert.equal(response.status, 200);
  const expected = { ...story, startSceneId: scene.id, published: false };
  assert.deepEqual(await response.json(), expected);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), expected);
});

test("Story PATCH can clear the start without deleting the scene", async () => {
  const story = await prisma.story.create({ data: { title: "Clear start", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Start", storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: scene.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startSceneId: null }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...story, published: false });
  assert.deepEqual(await prisma.scene.findUnique({ where: { id: scene.id } }), scene);
});

test("Story PATCH preserves publication when the start ID is unchanged", async () => {
  const story = await prisma.story.create({ data: { title: "Unchanged start", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Start", storyId: story.id } });
  const original = await prisma.story.update({ where: { id: story.id }, data: { startSceneId: scene.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startSceneId: scene.id }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), original);
});

test("Story PATCH rejects cross-story starts without partially updating metadata or publication", async () => {
  const story = await prisma.story.create({ data: { title: "Protected metadata", published: true } });
  const other = await prisma.story.create({ data: { title: "Foreign scene owner" } });
  const scene = await prisma.scene.create({ data: { title: "Foreign", storyId: other.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Must not save", startSceneId: scene.id }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "starting scene must belong to this story" });
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
});

test("Story PATCH returns 404 for a missing selected scene without changing the story", async () => {
  const story = await prisma.story.create({ data: { title: "Missing selected scene", published: true } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startSceneId: 2147483647 }),
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
});

test("Story PATCH rejects malformed JSON start IDs and direct publication changes", async () => {
  const story = await prisma.story.create({ data: { title: "Start validation" } });
  const bodies = [
    ...[0, -1, 1.5, "1", true, [], {}, 2147483648, 9007199254740991].map((startSceneId) => ({ startSceneId })),
    { startSceneId: null, published: true }, { startSceneId: null, published: false },
  ];
  for (const body of bodies) {
    const response = await fetch(`${baseUrl}/api/stories/${story.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(typeof (await response.json()).error, "string");
    assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
  }
});

test("POST /api/stories/:id/publish validates a stored graph and persists publication across reconnects", async () => {
  const story = await prisma.story.create({ data: { title: "Valid publication fixture", summary: "Keep" } });
  const start = await prisma.scene.create({ data: { title: "Start", storyId: story.id } });
  const ending = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: start.id } });
  await prisma.choice.create({ data: { label: "Continue", fromSceneId: start.id, toSceneId: ending.id } });

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(`${baseUrl}/api/stories/00${story.id}/publish`, { method: "POST" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ...story, startSceneId: start.id, published: true });
  }
  await prisma.$disconnect();
  const response = await fetch(`${baseUrl}/api/stories/${story.id}`);
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.published, true);
  assert.equal(saved.startSceneId, start.id);
  assert.equal(saved.scenes.length, 2);
});

test("POST /api/stories/:id/publish accepts reachable cycles without requiring an invented ending rule", async () => {
  const story = await prisma.story.create({ data: { title: "Cycle publication fixture" } });
  const first = await prisma.scene.create({ data: { title: "First", storyId: story.id } });
  const second = await prisma.scene.create({ data: { title: "Second", storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: first.id } });
  await prisma.choice.createMany({ data: [
    { label: "Forward", fromSceneId: first.id, toSceneId: second.id },
    { label: "Back", fromSceneId: second.id, toSceneId: first.id },
  ] });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).published, true);
});

test("POST /api/stories/:id/publish accepts a starting scene that is itself an ending", async () => {
  const story = await prisma.story.create({ data: { title: "Single scene publication" } });
  const scene = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: scene.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).published, true);
});

test("POST /api/stories/:id/publish returns structured unreachable and dead-end details without writing", async () => {
  const story = await prisma.story.create({ data: { title: "Invalid graph publication" } });
  const start = await prisma.scene.create({ data: { title: "Unmarked dead end", storyId: story.id } });
  const orphan = await prisma.scene.create({ data: { title: "Disconnected ending", isEnding: true, storyId: story.id } });
  const original = await prisma.story.update({ where: { id: story.id }, data: { startSceneId: start.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "this story cannot be published",
    details: {
      missingStart: false,
      unreachable: [{ id: orphan.id, title: orphan.title }],
      deadEnds: [{ id: start.id, title: start.title }],
    },
  });
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), original);
});

test("POST /api/stories/:id/publish validates server data and preserves either publication state on failure", async () => {
  for (const published of [false, true]) {
    const story = await prisma.story.create({ data: { title: "Missing start fixture", published } });
    const response = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ published: true, startSceneId: 1, scenes: [{ id: 1, isEnding: true }] }),
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: "this story cannot be published", details: { missingStart: true, unreachable: [], deadEnds: [] },
    });
    assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), story);
  }
});

test("POST /api/stories/:id/publish refuses a starting scene outside the story", async () => {
  const story = await prisma.story.create({ data: { title: "Foreign start fixture" } });
  const own = await prisma.scene.create({ data: { title: "Own ending", isEnding: true, storyId: story.id } });
  const other = await prisma.story.create({ data: { title: "Other owner" } });
  const foreign = await prisma.scene.create({ data: { title: "Foreign ending", isEnding: true, storyId: other.id } });
  const original = await prisma.story.update({ where: { id: story.id }, data: { startSceneId: foreign.id } });
  const response = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "this story cannot be published",
    details: { missingStart: true, unreachable: [{ id: own.id, title: own.title }], deadEnds: [] },
  });
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), original);
});

test("POST /api/stories/:id/publish rejects malformed IDs and returns 404 for a missing story", async () => {
  for (const id of invalidIds) {
    const response = await fetch(`${baseUrl}/api/stories/${encodeURIComponent(id)}/publish`, { method: "POST" });
    assert.equal(response.status, 400, JSON.stringify(id));
    assert.deepEqual(await response.json(), { error: "invalid story id" });
  }
  const response = await fetch(`${baseUrl}/api/stories/2147483647/publish`, { method: "POST" });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "record not found" });
});

test("scene creation returns only its parent story to draft", async () => {
  const story = await prisma.story.create({ data: { title: "Creation invalidation" } });
  const start = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: start.id } });
  const publishedResponse = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" });
  assert.equal(publishedResponse.status, 200);
  await publishedResponse.json();
  const other = await prisma.story.create({ data: { title: "Unrelated publication", published: true } });

  const response = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "New ending", isEnding: true }),
  });
  assert.equal(response.status, 201);
  await response.json();
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);
  assert.deepEqual(await prisma.story.findUnique({ where: { id: other.id } }), other);
});

test("scene text and unchanged ending status preserve publication; either ending-status change drafts the story", async () => {
  const story = await prisma.story.create({ data: { title: "Ending invalidation", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: scene.id } });
  await prisma.choice.create({ data: { label: "Loop fixture", fromSceneId: scene.id, toSceneId: scene.id } });
  for (const body of [{ title: "Renamed", body: "Updated text" }, { isEnding: true }, { isEnding: false }]) {
    const response = await fetch(`${baseUrl}/api/scenes/${scene.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    await response.json();
    const saved = await prisma.story.findUnique({ where: { id: story.id } });
    assert.equal(saved.published, body.isEnding !== false);
  }
  const publishedResponse = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" });
  assert.equal(publishedResponse.status, 200);
  await publishedResponse.json();
  const response = await fetch(`${baseUrl}/api/scenes/${scene.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isEnding: true }),
  });
  assert.equal(response.status, 200);
  await response.json();
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);
});

test("invalid scene mutations leave a published story and its graph unchanged", async () => {
  const story = await prisma.story.create({ data: { title: "Invalidation guard", published: true } });
  const scene = await prisma.scene.create({ data: { title: "Ending", isEnding: true, storyId: story.id } });
  const original = await prisma.story.update({ where: { id: story.id }, data: { startSceneId: scene.id } });
  for (const [path, method, body] of [
    [`/api/stories/${story.id}/scenes`, "POST", { title: " " }],
    [`/api/scenes/${scene.id}`, "PATCH", { isEnding: "false" }],
  ]) {
    const response = await fetch(`${baseUrl}${path}`, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 400);
    await response.json();
  }
  assert.deepEqual(await prisma.story.findUnique({ where: { id: story.id } }), original);
  assert.deepEqual(await prisma.scene.findMany({ where: { storyId: story.id } }), [scene]);
});

test("Story and Scene APIs support a complete create, publish, edit and delete workflow", async () => {
  const createdResponse = await fetch(`${baseUrl}/api/stories`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Workflow fixture" }),
  });
  assert.equal(createdResponse.status, 201);
  const story = await createdResponse.json();
  const sceneResponse = await fetch(`${baseUrl}/api/stories/${story.id}/scenes`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Ending", isEnding: true }),
  });
  assert.equal(sceneResponse.status, 201);
  const scene = await sceneResponse.json();
  const assignedResponse = await fetch(`${baseUrl}/api/stories/${story.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startSceneId: scene.id }),
  });
  assert.equal(assignedResponse.status, 200);
  await assignedResponse.json();
  const detailsResponse = await fetch(`${baseUrl}/api/scenes/${scene.id}`);
  assert.equal(detailsResponse.status, 200);
  assert.deepEqual(await detailsResponse.json(), { ...scene, choices: [] });
  const publishedResponse = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" });
  assert.equal(publishedResponse.status, 200);
  assert.equal((await publishedResponse.json()).published, true);
  const editedResponse = await fetch(`${baseUrl}/api/scenes/${scene.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isEnding: false }),
  });
  assert.equal(editedResponse.status, 200);
  await editedResponse.json();
  const invalidResponse = await fetch(`${baseUrl}/api/stories/${story.id}/publish`, { method: "POST" });
  assert.equal(invalidResponse.status, 409);
  assert.deepEqual((await invalidResponse.json()).details.deadEnds, [{ id: scene.id, title: scene.title }]);
  assert.equal((await prisma.story.findUnique({ where: { id: story.id } })).published, false);
  const deletedSceneResponse = await fetch(`${baseUrl}/api/scenes/${scene.id}`, { method: "DELETE" });
  assert.equal(deletedSceneResponse.status, 204);
  assert.equal(await deletedSceneResponse.text(), "");
  const finalDetailsResponse = await fetch(`${baseUrl}/api/stories/${story.id}`);
  assert.equal(finalDetailsResponse.status, 200);
  assert.deepEqual(await finalDetailsResponse.json(), { ...story, scenes: [] });
  const deletedStoryResponse = await fetch(`${baseUrl}/api/stories/${story.id}`, { method: "DELETE" });
  assert.equal(deletedStoryResponse.status, 204);
  assert.equal(await deletedStoryResponse.text(), "");
  assert.equal((await fetch(`${baseUrl}/api/stories/${story.id}`)).status, 404);
});
