// Isolated visual fixture. Its records follow the existing Story/Scene/Choice shapes.
const storyId = 900001;
export const demoStory = {
  id: storyId, title: "The signal", summary: "A six-scene interface demonstration with two endings.",
  published: true, startSceneId: 1,
  scenes: [
    { id: 1, storyId, title: "The crossing", body: "A signal glows beyond a quiet crossing.\n“Which way should we go?” your companion asks.", isEnding: false,
      choices: [{ id: 1, label: "Take the lower path", fromSceneId: 1, toSceneId: 2 }, { id: 2, label: "Climb to the overlook", fromSceneId: 1, toSceneId: 3 }] },
    { id: 2, storyId, title: "The lower path", body: "You find a marker beside the path.\n“We can follow it, or head home.”", isEnding: false,
      choices: [{ id: 3, label: "Follow the marker", fromSceneId: 2, toSceneId: 4 }, { id: 4, label: "Return home", fromSceneId: 2, toSceneId: 5 }] },
    { id: 3, storyId, title: "The overlook", body: "From above, two routes become clear.\n“The signal is closer than it looked.”", isEnding: false,
      choices: [{ id: 5, label: "Approach the signal", fromSceneId: 3, toSceneId: 4 }, { id: 6, label: "Explore a new direction", fromSceneId: 3, toSceneId: 6 }] },
    { id: 4, storyId, title: "The signal", body: "A small beacon marks the meeting place.\n“We found it. What comes next is up to us.”", isEnding: false,
      choices: [{ id: 7, label: "Bring the news home", fromSceneId: 4, toSceneId: 5 }, { id: 8, label: "Continue the journey", fromSceneId: 4, toSceneId: 6 }] },
    { id: 5, storyId, title: "Homeward", body: "You return with a story to share.\nThis is the first demonstration ending.", isEnding: true, choices: [] },
    { id: 6, storyId, title: "A new direction", body: "A different route opens ahead.\nThis is the second demonstration ending.", isEnding: true, choices: [] },
  ],
};
// Presentation-only values: these are not fields in the current database.
export const demoHonor = { 1: 5, 2: 0, 3: 5, 4: 0, 5: 5, 6: -5, 7: 5, 8: -5 };
