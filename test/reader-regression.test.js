import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldShowStoryIntro } from "../public/reader-state.js";

const story = { startSceneId: 14, introVideoPath: "story-videos/intro.mp4" };

test("reader suppresses the Story intro when the starting scene has its own video", () => {
  assert.equal(shouldShowStoryIntro({
    isRealPlayer: true,
    introSkipped: false,
    story,
    scene: { id: 14, videoPath: "story-videos/scene.mp4" },
  }), false);
});

test("reader shows the Story intro only for an unskipped starting scene without video", () => {
  const scene = { id: 14, videoPath: null };
  assert.equal(shouldShowStoryIntro({ isRealPlayer: true, introSkipped: false, story, scene }), true);
});

test("skipping the Story intro suppresses it immediately", () => {
  const scene = { id: 14, videoPath: null };
  assert.equal(shouldShowStoryIntro({ isRealPlayer: true, introSkipped: true, story, scene }), false);
});

test("ending the Story intro video leaves the scene ready for its choices", () => {
  const scene = { id: 14, videoPath: null, choices: [{ id: 1, toSceneId: 15 }] };
  assert.equal(shouldShowStoryIntro({ isRealPlayer: true, introSkipped: true, story, scene }), false);
  assert.equal(scene.choices.length, 1);
});

test("choice navigation suppresses the Story intro on the next scene", () => {
  assert.equal(shouldShowStoryIntro({ isRealPlayer: true, introSkipped: false, story, scene: { id: 15, videoPath: null } }), false);
});

test("reader refresh can show the Story intro again only at the persisted start scene", () => {
  assert.equal(shouldShowStoryIntro({
    isRealPlayer: true,
    introSkipped: false,
    story,
    scene: { id: 14, videoPath: null, choices: [{ id: 1, toSceneId: 15 }] },
  }), true);
  assert.equal(shouldShowStoryIntro({
    isRealPlayer: true,
    introSkipped: false,
    story,
    scene: { id: 15, videoPath: null, choices: [{ id: 2, toSceneId: 19 }] },
  }), false);
});
