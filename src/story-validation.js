// Expects a story whose scenes include their outgoing choices.
export function validateStoryGraph(story) {
  const scenesById = new Map(story.scenes.map((scene) => [scene.id, scene]));
  const missingStart = !scenesById.has(story.startSceneId);
  const visited = new Set();
  const pending = missingStart ? [] : [story.startSceneId];

  // Iterative depth-first search; visited prevents loops in cyclic stories.
  while (pending.length > 0) {
    const id = pending.pop();
    if (visited.has(id) || !scenesById.has(id)) continue;
    visited.add(id);
    for (const choice of scenesById.get(id).choices) {
      pending.push(choice.toSceneId);
    }
  }

  const unreachable = story.scenes
    .filter((scene) => !visited.has(scene.id))
    .map((scene) => ({ id: scene.id, title: scene.title }));
  const deadEnds = story.scenes
    .filter((scene) => !scene.isEnding && scene.choices.length === 0)
    .map((scene) => ({ id: scene.id, title: scene.title }));

  return { missingStart, unreachable, deadEnds };
}
