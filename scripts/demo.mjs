import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectDirectory = fileURLToPath(new URL("../", import.meta.url));
const cacheDirectory = join(projectDirectory, "node_modules", ".cache");
await mkdir(cacheDirectory, { recursive: true });
const directory = await mkdtemp(join(cacheDirectory, "interactive-fiction-demo-"));

// Set the URL before importing the seed, application or Prisma client.
process.env.DATABASE_URL = `file:${join(directory, "demo.db").replaceAll("\\", "/")}`;
process.env.RUST_LOG = "info";
execFileSync(process.execPath, [join(projectDirectory, "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
  cwd: projectDirectory,
  env: process.env,
  stdio: "inherit",
});
await import("../prisma/seed.js");
const { app } = await import("../src/app.js");
const { prisma } = await import("../src/db.js");
const port = Number(process.env.PORT ?? 3105);
const server = app.listen(port, "127.0.0.1", () => {
  console.log(`Demo database: ${directory}`);
  console.log(`Demo URL: http://127.0.0.1:${server.address().port}`);
});

async function stop() {
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
