import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectDirectory = fileURLToPath(new URL("../", import.meta.url));
const prismaCli = join(projectDirectory, "node_modules/prisma/build/index.js");
const previousDatabaseUrl = process.env.DATABASE_URL;
let testDirectory;
let server;
let prisma;
let baseUrl;

before(async () => {
  testDirectory = await mkdtemp(join(tmpdir(), "interactive-fiction-test-"));
  process.env.DATABASE_URL = `file:${join(testDirectory, "test.db").replaceAll("\\", "/")}`;

  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: projectDirectory,
    env: { ...process.env, RUST_LOG: "info" },
    stdio: "pipe",
    timeout: 30000,
  });

  // Set DATABASE_URL before importing either the app or the database module.
  ({ prisma } = await import("../src/db.js"));
  const { app } = await import("../src/app.js");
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
