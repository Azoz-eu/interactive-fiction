export function shouldShowStoryIntro({ isRealPlayer, introSkipped, story, scene }) {
  return Boolean(
    isRealPlayer &&
    !introSkipped &&
    story?.introVideoPath &&
    scene &&
    scene.id === story.startSceneId &&
    !scene.videoPath,
  );
}
