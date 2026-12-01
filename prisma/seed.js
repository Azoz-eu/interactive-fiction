import { prisma } from "../src/db.js";

// Only seeds an empty database, so running setup twice is safe.
if ((await prisma.story.count()) === 0) {
  const story = await prisma.story.create({ data: { title: "The Cellar", summary: "A tiny test story" } });
  const scene = (title, body, isEnding = false) =>
    prisma.scene.create({ data: { title, body, isEnding, storyId: story.id } });
  const cellar = await scene("Cellar", "It is dark.");
  const light = await scene("Light", "You see the way out.", true);
  const door = await scene("Door", "You find a locked door.", true);
  await prisma.choice.createMany({
    data: [
      { label: "Light a match", fromSceneId: cellar.id, toSceneId: light.id },
      { label: "Feel the wall", fromSceneId: cellar.id, toSceneId: door.id },
    ],
  });
  await prisma.story.update({ where: { id: story.id }, data: { startSceneId: cellar.id } });
}
await prisma.$disconnect();
