import express from "express";
import { prisma } from "./db.js";

export const app = express();
app.use(express.json());
app.use(express.static("public"));

app.get("/api/stories", async (req, res) => {
  const stories = await prisma.story.findMany({ orderBy: { id: "asc" } });
  res.json(stories);
});

app.post("/api/stories", async (req, res) => {
  const { title, summary = "" } = req.body ?? {};
  if (typeof title !== "string" || title.trim() === "" || typeof summary !== "string") {
    return res.status(400).json({ error: "title is required, summary must be text" });
  }
  const story = await prisma.story.create({ data: { title: title.trim(), summary } });
  res.status(201).json(story);
});

// 404 layer first, error handler last.
app.use((req, res) => res.status(404).json({ error: "not found" }));

app.use((err, req, res, next) => {
  if (err.code === "P2002") return res.status(409).json({ error: "already exists" });
  if (err.code === "P2025") return res.status(404).json({ error: "record not found" });
  if (err.status === 400) return res.status(400).json({ error: "invalid JSON" });
  console.error(err);
  res.status(500).json({ error: "server error" });
});
