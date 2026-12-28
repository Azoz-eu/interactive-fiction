import express from "express";
import multer from "multer";
import { prisma } from "./db.js";
import { validateStoryGraph } from "./story-validation.js";
import { MEDIA_LIMITS, MEDIA_ROOT, MediaValidationError, removeMedia, saveMedia, validateUpload } from "./media.js";

export const app = express();
app.use(express.json());
app.use("/media", express.static(MEDIA_ROOT, { fallthrough: true, index: false, dotfiles: "deny" }));
app.use(express.static("public"));

const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MEDIA_LIMITS.image, files: 1, fields: 0 } }).single("file");
const videoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MEDIA_LIMITS.video, files: 1, fields: 0 } }).single("file");

function requireUpload(upload, kind) {
  return (req, res, next) => upload(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") return res.status(400).json({ error: `${kind} file exceeds the ${MEDIA_LIMITS[kind] / (1024 * 1024)} MB limit` });
      return res.status(400).json({ error: "invalid multipart upload" });
    }
    if (error) return next(error);
    try {
      req.media = validateUpload(req.file, kind);
      next();
    } catch (validationError) {
      if (validationError instanceof MediaValidationError) return res.status(400).json({ error: validationError.message });
      next(validationError);
    }
  });
}

async function replaceMedia(buffer, definition, kind, update) {
  const nextReference = await saveMedia(buffer, definition, kind);
  try {
    const result = await update(nextReference);
    if (result.previousReference) {
      try { await removeMedia(result.previousReference); }
      catch (error) { console.error("could not remove replaced media", error); }
    }
    return result.record;
  } catch (error) {
    try { await removeMedia(nextReference); }
    catch (cleanupError) { console.error("could not clean up failed media save", cleanupError); }
    throw error;
  }
}

// Server liveness only; this does not query the database.
app.get("/api/ping", (req, res) => res.json({ ok: true }));

function parsePositiveInt(value) {
  if (value === "" || /[^0-9]/.test(value)) return null;
  const id = Number(value);
  // Prisma Int is a signed 32-bit integer.
  return id > 0 && id <= 2147483647 ? id : null;
}

app.get("/api/stories", async (req, res) => {
  if (Object.keys(req.query).some((field) =>
    !["page", "perPage", "published"].includes(field) || typeof req.query[field] !== "string"
  )) {
    return res.status(400).json({ error: "supply only one page, perPage and published value" });
  }
  if (req.query.published !== undefined && !["true", "false"].includes(req.query.published)) {
    return res.status(400).json({ error: "published must be true or false" });
  }
  const page = parsePositiveInt(req.query.page ?? "1");
  const perPage = parsePositiveInt(req.query.perPage ?? "10");
  const skip = (page - 1) * perPage;
  if (page === null || perPage === null || perPage > 50 || skip > 2147483647) {
    return res.status(400).json({ error: "invalid pagination; perPage must be between 1 and 50" });
  }

  const where = {};
  if (req.query.published !== undefined) where.published = req.query.published === "true";
  const stories = await prisma.story.findMany({ where, orderBy: { id: "asc" }, skip, take: perPage });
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

app.get("/api/stories/:id", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid story id" });

  const story = await prisma.story.findUnique({
    where: { id },
    include: { scenes: true },
  });
  if (!story) return res.status(404).json({ error: "record not found" });
  res.json(story);
});

app.patch("/api/stories/:id", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid story id" });

  if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ error: "body must be an object" });
  }
  const fields = Object.keys(req.body);
  if (fields.length === 0 || fields.some((field) => !["title", "summary", "startSceneId"].includes(field))) {
    return res.status(400).json({ error: "supply only title, summary or startSceneId" });
  }

  const data = {};
  if (fields.includes("title")) {
    if (typeof req.body.title !== "string" || req.body.title.trim() === "") {
      return res.status(400).json({ error: "title must be non-empty text" });
    }
    data.title = req.body.title.trim();
  }
  if (fields.includes("summary")) {
    if (typeof req.body.summary !== "string") {
      return res.status(400).json({ error: "summary must be text" });
    }
    data.summary = req.body.summary;
  }

  if (fields.includes("startSceneId")) {
    const startSceneId = req.body.startSceneId;
    if (startSceneId !== null && (!Number.isInteger(startSceneId) || startSceneId < 1 || startSceneId > 2147483647)) {
      return res.status(400).json({ error: "startSceneId must be a positive integer or null" });
    }
    data.startSceneId = startSceneId;
  }

  const story = await prisma.$transaction(async (tx) => {
    const original = await tx.story.findUniqueOrThrow({ where: { id }, select: { startSceneId: true } });
    if (fields.includes("startSceneId")) {
      if (data.startSceneId !== null) {
        const scene = await tx.scene.findUniqueOrThrow({ where: { id: data.startSceneId }, select: { storyId: true } });
        if (scene.storyId !== id) return null;
      }
      if (data.startSceneId !== original.startSceneId) data.published = false;
    }
    return tx.story.update({ where: { id }, data });
  });
  if (!story) return res.status(400).json({ error: "starting scene must belong to this story" });
  res.json(story);
});

app.post("/api/stories/:id/intro-video", requireUpload(videoUpload, "video"), async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid story id" });
  const story = await replaceMedia(req.file.buffer, req.media, "video", async (nextReference) => {
    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.story.findUniqueOrThrow({ where: { id }, select: { introVideoPath: true } });
      const record = await tx.story.update({ where: { id }, data: { introVideoPath: nextReference, published: false } });
      return { record, previousReference: current.introVideoPath };
    });
    return result;
  });
  res.json(story);
});

app.delete("/api/stories/:id/intro-video", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid story id" });
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.story.findUniqueOrThrow({ where: { id }, select: { introVideoPath: true } });
    if (!current.introVideoPath) return { previousReference: null };
    await tx.story.update({ where: { id }, data: { introVideoPath: null, published: false } });
    return { previousReference: current.introVideoPath };
  });
  if (result.previousReference) {
    try { await removeMedia(result.previousReference); }
    catch (error) { console.error("could not remove story intro video", error); }
  }
  res.status(204).end();
});

app.post("/api/stories/:id/publish", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid story id" });

  const result = await prisma.$transaction(async (tx) => {
    const story = await tx.story.findUniqueOrThrow({
      where: { id },
      include: { scenes: { include: { choices: true }, orderBy: { id: "asc" } } },
    });
    const details = validateStoryGraph(story);
    if (details.missingStart || details.unreachable.length > 0 || details.deadEnds.length > 0) {
      return { details };
    }
    return { story: await tx.story.update({ where: { id }, data: { published: true } }) };
  });
  if (result.details) {
    return res.status(409).json({ error: "this story cannot be published", details: result.details });
  }
  res.json(result.story);
});

app.delete("/api/stories/:id", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid story id" });

  const deleted = await prisma.$transaction(async (tx) => {
    await tx.story.findUniqueOrThrow({ where: { id }, select: { id: true } });
    const play = await tx.playthrough.findFirst({
      where: { OR: [{ storyId: id }, { currentScene: { storyId: id } }] },
      select: { id: true },
    });
    if (play) return false;
    await tx.story.delete({ where: { id } });
    return true;
  });
  if (!deleted) return res.status(409).json({ error: "story has an existing playthrough" });
  res.status(204).end();
});

app.get("/api/stories/:id/scenes", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid story id" });

  const story = await prisma.story.findUnique({ where: { id }, select: { id: true } });
  if (!story) return res.status(404).json({ error: "record not found" });
  const scenes = await prisma.scene.findMany({ where: { storyId: id }, orderBy: { id: "asc" } });
  res.json(scenes);
});

app.post("/api/stories/:id/scenes", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid story id" });

  if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ error: "body must be an object" });
  }
  if (Object.keys(req.body).some((field) => !["title", "body", "isEnding"].includes(field))) {
    return res.status(400).json({ error: "supply only title, body or isEnding" });
  }
  const { title, body = "", isEnding = false } = req.body;
  if (typeof title !== "string" || title.trim() === "" || typeof body !== "string" || typeof isEnding !== "boolean") {
    return res.status(400).json({ error: "title is required, body must be text, isEnding must be a boolean" });
  }

  const scene = await prisma.$transaction(async (tx) => {
    await tx.story.findUniqueOrThrow({ where: { id }, select: { id: true } });
    const created = await tx.scene.create({ data: { title: title.trim(), body, isEnding, storyId: id } });
    await tx.story.update({ where: { id }, data: { published: false } });
    return created;
  });
  res.status(201).json(scene);
});

app.post("/api/scenes/:id/image", requireUpload(imageUpload, "image"), async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid scene id" });
  const scene = await replaceMedia(req.file.buffer, req.media, "image", async (nextReference) => {
    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.scene.findUniqueOrThrow({ where: { id }, select: { imagePath: true, storyId: true } });
      const record = await tx.scene.update({ where: { id }, data: { imagePath: nextReference } });
      await tx.story.update({ where: { id: current.storyId }, data: { published: false } });
      return { record, previousReference: current.imagePath };
    });
    return result;
  });
  res.json(scene);
});

app.delete("/api/scenes/:id/image", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid scene id" });
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.scene.findUniqueOrThrow({ where: { id }, select: { imagePath: true, storyId: true } });
    if (!current.imagePath) return { previousReference: null };
    await tx.scene.update({ where: { id }, data: { imagePath: null } });
    await tx.story.update({ where: { id: current.storyId }, data: { published: false } });
    return { previousReference: current.imagePath };
  });
  if (result.previousReference) {
    try { await removeMedia(result.previousReference); }
    catch (error) { console.error("could not remove scene image", error); }
  }
  res.status(204).end();
});

app.post("/api/scenes/:id/video", requireUpload(videoUpload, "video"), async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid scene id" });
  const scene = await replaceMedia(req.file.buffer, req.media, "video", async (nextReference) => {
    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.scene.findUniqueOrThrow({ where: { id }, select: { videoPath: true, storyId: true } });
      const record = await tx.scene.update({ where: { id }, data: { videoPath: nextReference } });
      await tx.story.update({ where: { id: current.storyId }, data: { published: false } });
      return { record, previousReference: current.videoPath };
    });
    return result;
  });
  res.json(scene);
});

app.delete("/api/scenes/:id/video", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid scene id" });
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.scene.findUniqueOrThrow({ where: { id }, select: { videoPath: true, storyId: true } });
    if (!current.videoPath) return { previousReference: null };
    await tx.scene.update({ where: { id }, data: { videoPath: null } });
    await tx.story.update({ where: { id: current.storyId }, data: { published: false } });
    return { previousReference: current.videoPath };
  });
  if (result.previousReference) {
    try { await removeMedia(result.previousReference); }
    catch (error) { console.error("could not remove scene video", error); }
  }
  res.status(204).end();
});

app.post("/api/scenes/:id/choices", async (req, res) => {
  const fromSceneId = parsePositiveInt(req.params.id);
  if (fromSceneId === null) return res.status(400).json({ error: "invalid scene id" });

  if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ error: "body must be an object" });
  }
  const fields = Object.keys(req.body);
  if (fields.length === 0 || fields.some((field) => !["label", "toSceneId"].includes(field))) {
    return res.status(400).json({ error: "supply only label or toSceneId" });
  }
  const { label, toSceneId } = req.body;
  if (typeof label !== "string" || label.trim() === "") {
    return res.status(400).json({ error: "label is required and must be non-empty text" });
  }
  if (!Number.isInteger(toSceneId) || toSceneId < 1 || toSceneId > 2147483647) {
    return res.status(400).json({ error: "toSceneId must be a positive integer" });
  }

  const choice = await prisma.$transaction(async (tx) => {
    const source = await tx.scene.findUniqueOrThrow({ where: { id: fromSceneId }, select: { storyId: true } });
    const destination = await tx.scene.findUniqueOrThrow({ where: { id: toSceneId }, select: { storyId: true } });
    if (source.storyId !== destination.storyId) return null;

    const created = await tx.choice.create({
      data: { label: label.trim(), fromSceneId, toSceneId },
    });
    await tx.story.update({ where: { id: source.storyId }, data: { published: false } });
    return created;
  });
  if (!choice) return res.status(400).json({ error: "destination scene must belong to this story" });
  res.status(201).json(choice);
});

app.get("/api/scenes/:id", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid scene id" });

  const scene = await prisma.scene.findUnique({
    where: { id },
    include: { choices: { orderBy: { id: "asc" } } },
  });
  if (!scene) return res.status(404).json({ error: "record not found" });
  res.json(scene);
});

app.delete("/api/choices/:id", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid choice id" });

  await prisma.$transaction(async (tx) => {
    const choice = await tx.choice.findUniqueOrThrow({
      where: { id },
      select: { fromScene: { select: { storyId: true } } },
    });
    await tx.choice.delete({ where: { id } });
    await tx.story.update({ where: { id: choice.fromScene.storyId }, data: { published: false } });
  });
  res.status(204).end();
});

app.post("/api/plays", async (req, res) => {
  if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ error: "body must be an object" });
  }
  const fields = Object.keys(req.body);
  if (fields.length !== 1 || fields.some((field) => field !== "storyId")) {
    return res.status(400).json({ error: "supply only storyId" });
  }
  const { storyId } = req.body;
  if (!Number.isInteger(storyId) || storyId < 1 || storyId > 2147483647) {
    return res.status(400).json({ error: "storyId must be a positive integer" });
  }

  const result = await prisma.$transaction(async (tx) => {
    const story = await tx.story.findUniqueOrThrow({
      where: { id: storyId },
      include: { startScene: true },
    });
    if (!story.published) return { error: "story is not published" };
    if (!story.startSceneId || !story.startScene || story.startScene.storyId !== storyId) {
      return { error: "story has no valid starting scene" };
    }

    const playthrough = await tx.playthrough.create({
      data: { storyId, currentSceneId: story.startSceneId },
      include: { currentScene: { include: { choices: { orderBy: { id: "asc" } } } } },
    });
    return { playthrough };
  });
  if (result.error) return res.status(409).json({ error: result.error });
  res.status(201).json(result.playthrough);
});

app.get("/api/plays/:id", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid playthrough id" });

  const playthrough = await prisma.playthrough.findUniqueOrThrow({
    where: { id },
    include: { currentScene: { include: { choices: { orderBy: { id: "asc" } } } } },
  });
  res.json(playthrough);
});

app.post("/api/plays/:id/choices", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid playthrough id" });

  if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ error: "body must be an object" });
  }
  const fields = Object.keys(req.body);
  if (fields.length !== 1 || fields.some((field) => field !== "choiceId")) {
    return res.status(400).json({ error: "supply only choiceId" });
  }
  const { choiceId } = req.body;
  if (!Number.isInteger(choiceId) || choiceId < 1 || choiceId > 2147483647) {
    return res.status(400).json({ error: "choiceId must be a positive integer" });
  }

  const result = await prisma.$transaction(async (tx) => {
    const playthrough = await tx.playthrough.findUniqueOrThrow({
      where: { id },
      select: { id: true, currentSceneId: true },
    });
    const choice = await tx.choice.findUniqueOrThrow({
      where: { id: choiceId },
      select: { fromSceneId: true, toSceneId: true },
    });
    const currentScene = await tx.scene.findUniqueOrThrow({
      where: { id: playthrough.currentSceneId },
      select: { isEnding: true },
    });
    if (currentScene.isEnding) return { error: "current scene is an ending" };
    if (choice.fromSceneId !== playthrough.currentSceneId) {
      return { error: "choice is not available from the current scene" };
    }

    const updated = await tx.playthrough.updateMany({
      where: { id, currentSceneId: playthrough.currentSceneId },
      data: { currentSceneId: choice.toSceneId },
    });
    if (updated.count !== 1) return { error: "choice is not available from the current scene" };

    return {
      playthrough: await tx.playthrough.findUniqueOrThrow({
        where: { id },
        include: { currentScene: { include: { choices: { orderBy: { id: "asc" } } } } },
      }),
    };
  });
  if (result.error) return res.status(409).json({ error: result.error });
  res.json(result.playthrough);
});

app.patch("/api/scenes/:id", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid scene id" });

  if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ error: "body must be an object" });
  }
  const fields = Object.keys(req.body);
  if (fields.length === 0 || fields.some((field) => !["title", "body", "isEnding"].includes(field))) {
    return res.status(400).json({ error: "supply only title, body or isEnding" });
  }

  const data = {};
  if (fields.includes("title")) {
    if (typeof req.body.title !== "string" || req.body.title.trim() === "") {
      return res.status(400).json({ error: "title must be non-empty text" });
    }
    data.title = req.body.title.trim();
  }
  if (fields.includes("body")) {
    if (typeof req.body.body !== "string") {
      return res.status(400).json({ error: "body must be text" });
    }
    data.body = req.body.body;
  }
  if (fields.includes("isEnding")) {
    if (typeof req.body.isEnding !== "boolean") {
      return res.status(400).json({ error: "isEnding must be a boolean" });
    }
    data.isEnding = req.body.isEnding;
  }

  const scene = await prisma.$transaction(async (tx) => {
    const original = await tx.scene.findUniqueOrThrow({ where: { id }, select: { storyId: true, isEnding: true } });
    const updated = await tx.scene.update({ where: { id }, data });
    if (fields.includes("isEnding") && data.isEnding !== original.isEnding) {
      await tx.story.update({ where: { id: original.storyId }, data: { published: false } });
    }
    return updated;
  });
  res.json(scene);
});

app.delete("/api/scenes/:id", async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (id === null) return res.status(400).json({ error: "invalid scene id" });

  const deleted = await prisma.$transaction(async (tx) => {
    const scene = await tx.scene.findUniqueOrThrow({ where: { id }, select: { storyId: true } });
    const play = await tx.playthrough.findFirst({ where: { currentSceneId: id }, select: { id: true } });
    if (play) return false;
    await tx.scene.delete({ where: { id } });
    await tx.story.update({ where: { id: scene.storyId }, data: { published: false } });
    return true;
  });
  if (!deleted) return res.status(409).json({ error: "scene is used by an existing playthrough" });
  res.status(204).end();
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
