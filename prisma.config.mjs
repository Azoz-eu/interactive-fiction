import { defineConfig } from "prisma/config";
import { databaseUrl } from "./db-url.mjs";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: databaseUrl },
});
