const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const defineSidebarPlayer = require("../src/main/features/sidebar-player");

const notifications = [];
const context = { notify: async (...args) => notifications.push(args) };
defineSidebarPlayer(context);

(async () => {
  const calls = [];
  const firstFrame = { executeJavaScript: async (script, userGesture) => {
    calls.push({ frame: 1, script, userGesture });
    return false;
  } };
  const secondFrame = { executeJavaScript: async (script, userGesture) => {
    calls.push({ frame: 2, script, userGesture });
    return true;
  } };
  const contents = { isDestroyed: () => false, mainFrame: { framesInSubtree: [firstFrame, secondFrame] } };
  assert.equal(await context.pictureInPicture(contents), true,
    "picture-in-picture should continue to nested frames until a video is found");
  assert.deepEqual(calls.map(call => call.frame), [1, 2]);
  assert.ok(calls.every(call => call.userGesture === true), "PiP must run with a user gesture");
  assert.match(calls[0].script, /requestPictureInPicture/);
  assert.match(calls[0].script, /exitPictureInPicture/);
  assert.equal(notifications.length, 0, "a successful PiP request should not display an error");

  const noVideo = { isDestroyed: () => false, mainFrame: { framesInSubtree: [
    { executeJavaScript: async () => false }
  ] } };
  assert.equal(await context.pictureInPicture(noVideo), false);
  assert.equal(notifications.length, 1, "missing video should produce a user-facing explanation");
  assert.equal(await context.pictureInPicture(null), false);

  const root = path.join(__dirname, "..", "src", "main");
  const sidebar = fs.readFileSync(path.join(root, "features", "sidebar.js"), "utf8");
  const tabMenu = fs.readFileSync(path.join(root, "tabs", "context-menu.js"), "utf8");
  const player = fs.readFileSync(path.join(root, "features", "sidebar-player.js"), "utf8");
  assert.match(sidebar, /created\.webContents\.on\("context-menu", \(event, params\) => \{[\s\S]*?params\.mediaType !== "video"/,
    "the sidebar website context menu must expose video PiP");
  assert.match(sidebar, /pictureInPicture\?\.\(created\.webContents\)/,
    "sidebar PiP must route through the shared media handler");
  assert.match(tabMenu, /ctx\.pictureInPicture\(targetWebContents\)/,
    "regular tabs must share the same PiP handler as sidebar websites");
  assert.match(player, /ctx\.pictureInPicture\(ctx\.sidebar\.contents\(url\)\)/,
    "the sidebar icon menu must retain a fallback PiP entry");
  console.log("media: ok");
})().catch(error => { console.error(error); process.exit(1); });
