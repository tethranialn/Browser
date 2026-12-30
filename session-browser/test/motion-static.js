// Regression checks for static hover feedback and stable widget placement.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const src = path.join(__dirname, "..", "src");
const motion = fs.readFileSync(path.join(src, "ui", "motion.js"), "utf8");
const part2 = fs.readFileSync(path.join(src, "ui", "styles", "part-2.css"), "utf8");
const part5 = fs.readFileSync(path.join(src, "ui", "styles", "part-5.css"), "utf8");
const startPage = fs.readFileSync(path.join(src, "ui", "start-page.js"), "utf8");
const startup = fs.readFileSync(path.join(src, "ui", "startup.js"), "utf8");

assert.doesNotMatch(motion, /new MutationObserver|const MOVING\s*=|function settle\s*\(/,
  "normal DOM updates must not trigger automatic FLIP animations");
assert.match(part2, /\.start-tile:hover\s*\{[^}]*transform:\s*none\s*!important/s,
  "start-page tiles must not jump on hover");
assert.match(part5, /\.tab-chip:hover\s*\{[^}]*border-color:\s*var\(--accent\)/s,
  "tab outline hover feedback must remain");
assert.match(part5, /\.tab-chip:hover\s*\{[^}]*transform:\s*none\s*!important/s,
  "tabs must not move on hover");
assert.match(part5, /\.group-chip:hover, \.side-item:hover, \.widget:hover[^{]*\{[^}]*transform:\s*none\s*!important/s,
  "groups, side items and widgets must not jump on hover");
assert.match(part5, /\.widget\s*\{[^}]*animation:\s*none\s*!important;/s,
  "widgets must not replay entrance animations on render");
assert.match(part5, /:hover[^{}]*,\s*:is\([^{}]+\):hover \*\s*\{[^}]*transition:\s*none\s*!important/s,
  "hovered controls and their children must not animate");
assert.match(startPage, /widget\.reposition\s*=\s*\(\{ preserve = false \} = \{\}\)/,
  "widget positioning must support preserving saved coordinates on resize");
assert.match(startPage, /if \(preserve && widget\.dataset\.placed\)\s*\{\s*move\(widget\.offsetLeft, widget\.offsetTop\);\s*return;/,
  "resizing must clamp existing widget positions instead of running the overlap solver");
assert.match(startup, /widget\.reposition\?\.\(\{ preserve: true \}\)/,
  "window resize must preserve existing widget coordinates");
assert.doesNotMatch(startup, /widgets\.forEach\(widget => delete widget\.dataset\.placed\)/,
  "window resize must not reset widget placement state");
console.log("motion-static: ok");
