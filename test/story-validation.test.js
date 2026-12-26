import { test } from "node:test";
import assert from "node:assert/strict";
import { validateStoryGraph } from "../src/story-validation.js";

test("graph validation accepts a reachable branching story with endings", () => {
  const story = {
    startSceneId: 1,
    scenes: [
      { id: 1, title: "Start", isEnding: false, choices: [{ toSceneId: 2 }, { toSceneId: 3 }] },
      { id: 2, title: "Ending A", isEnding: true, choices: [] },
      { id: 3, title: "Ending B", isEnding: true, choices: [] },
    ],
  };
  assert.deepEqual(validateStoryGraph(story), { missingStart: false, unreachable: [], deadEnds: [] });
});

test("graph validation reports a missing starting scene in an empty story", () => {
  assert.deepEqual(validateStoryGraph({ startSceneId: null, scenes: [] }), {
    missingStart: true, unreachable: [], deadEnds: [],
  });
});

test("graph validation reports all scenes as unreachable when no start is selected", () => {
  const story = {
    startSceneId: null,
    scenes: [{ id: 1, title: "Ending", isEnding: true, choices: [] }],
  };
  assert.deepEqual(validateStoryGraph(story), {
    missingStart: true, unreachable: [{ id: 1, title: "Ending" }], deadEnds: [],
  });
});

test("graph validation rejects a start that is not one of the story's scenes", () => {
  const story = {
    startSceneId: 99,
    scenes: [{ id: 1, title: "Ending", isEnding: true, choices: [] }],
  };
  assert.deepEqual(validateStoryGraph(story), {
    missingStart: true, unreachable: [{ id: 1, title: "Ending" }], deadEnds: [],
  });
});

test("graph validation names disconnected scenes", () => {
  const story = {
    startSceneId: 1,
    scenes: [
      { id: 1, title: "Start and ending", isEnding: true, choices: [] },
      { id: 2, title: "Disconnected", isEnding: true, choices: [] },
    ],
  };
  assert.deepEqual(validateStoryGraph(story), {
    missingStart: false, unreachable: [{ id: 2, title: "Disconnected" }], deadEnds: [],
  });
});

test("graph validation names non-ending scenes without outgoing choices", () => {
  const story = {
    startSceneId: 1,
    scenes: [{ id: 1, title: "Dead end", isEnding: false, choices: [] }],
  };
  assert.deepEqual(validateStoryGraph(story), {
    missingStart: false, unreachable: [], deadEnds: [{ id: 1, title: "Dead end" }],
  });
});

test("graph validation accepts cycles without looping forever", () => {
  const story = {
    startSceneId: 1,
    scenes: [
      { id: 1, title: "First", isEnding: false, choices: [{ toSceneId: 2 }] },
      { id: 2, title: "Second", isEnding: false, choices: [{ toSceneId: 1 }] },
    ],
  };
  assert.deepEqual(validateStoryGraph(story), { missingStart: false, unreachable: [], deadEnds: [] });
});

test("graph validation accepts a self-loop as an outgoing choice", () => {
  const story = {
    startSceneId: 1,
    scenes: [{ id: 1, title: "Loop", isEnding: false, choices: [{ toSceneId: 1 }] }],
  };
  assert.deepEqual(validateStoryGraph(story), { missingStart: false, unreachable: [], deadEnds: [] });
});

test("graph validation collects unreachable scenes and dead ends together", () => {
  const story = {
    startSceneId: 1,
    scenes: [
      { id: 1, title: "Reachable dead end", isEnding: false, choices: [] },
      { id: 2, title: "Unreachable dead end", isEnding: false, choices: [] },
    ],
  };
  assert.deepEqual(validateStoryGraph(story), {
    missingStart: false,
    unreachable: [{ id: 2, title: "Unreachable dead end" }],
    deadEnds: [{ id: 1, title: "Reachable dead end" }, { id: 2, title: "Unreachable dead end" }],
  });
});
