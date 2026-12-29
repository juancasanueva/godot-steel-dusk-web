# Live world for the Steel Dusk site

Second version of the page. The game's own city, vehicles and light run live in the browser behind the page.
Reads: `scripts/build-world.mjs` (packs game data into `public/world`), `src/world/` (the live scene), `src/components/`.

## Specs

- S1: "make a webpage using Astro for this new game https://github.com/juancasanueva/godot-steel-dusk for Windows, Linux, MAx, iPhone and IPad"
- S2: "Its ok, but its not amazing... I want the whoaw effect."

## Tasks

- [x] T1 (S2, inline) Build script: pack Cologne, vehicles, props, title and sounds from the game
- [x] T2 (S2, inline) Live renderer: world, light, weather, shadows, bloom (port of the game shaders)
- [x] T3 (S2, inline) Vehicles, shots, explosions and collapsing buildings
- [x] T4 (S1, S2, worker, finished inline) Live world behind the page, scroll film with camera shots tied to the sections, 3D title in the skyline, fallback gate, pause when hidden
- [x] T5 (S2, inline) Take command: tap to drive and fire; weather and vehicle sections run live
- [x] T6 (S1, inline) Sound, adaptive quality, keyboard, context loss
- [x] T7 (S1, S2, inline) Check in Chrome at desktop and phone sizes, run check, tests and build

Commits: work units on `feat/live-world`; each task's commit is in the Log. Push, pull request and merge stay with the user.

## Design

- The world is one fixed, full-window canvas behind the page. The page scrolls over it. Nothing in the page moves when it appears: the hero still (`key-art.png`) is the poster, and the canvas fades in over it when the first frame is ready.
- `src/components/World.astro` holds the canvas and the gate. `src/world/live.ts` loads, owns the one frame loop (`battle.tick`, `fx.tick`, `stage.light`, `stage.draw`, in that order) and pauses. `src/world/film.ts` holds the shots and the pure maths that turns scroll into a camera. `src/world/title.ts` builds the letters.
- Gate: no JavaScript, no WebGL 2, `prefers-reduced-motion: reduce`, `navigator.connection.saveData`, or a failed load all leave the still page exactly as it is now. `html[data-world="live"]` is set only when the first frame is drawn, and only that attribute takes away opaque section backgrounds.
- Film: one shot for each section, blended by scroll with a smoothed camera, never snapping. Every shot has to look good on every load, so its cast is staged (`spawn`, `supports.send`) and does not depend on what the commanders happen to do. Portrait screens get their own framing.
  1. Hero: dusk over the Rhine, the cathedral and STEEL DUSK as floodlit letters as tall as the towers. The first scroll flies through the letters and down to the street.
  2. Front map: straight down on the city, like a map, calm and dark behind the SVG map.
  3. Battle: low beside a moving tank column under fire; a building falls and jets pass while the section is on screen.
  4. Weather: a wide view of the river; the chosen condition changes the live sky, light and ground.
  5. Vehicles: the chosen vehicle, live, on an open square, with a slow orbit.
  6. Campaign, controls: the camera climbs away over the burning city by night.
  7. Download: back to the letters, from behind, against the last light.
- Text over the world keeps a contrast of at least 4.5 to 1, by a scrim in the page's own colours.
- Take command: `src/world/command.ts` holds the platoon, the camera and the orders, `src/components/Command.astro` the dialog, `src/world/marks.ts` what is written over the battle. Its code is only loaded when a live world exists.
- Sound: silent until the visitor asks, on in a battle unless the visitor turned it off (`src/world/sound.ts`).
- Slow machines: `src/world/pace.ts` lowers the number of pixels, gives them back where that does not help, and falls back to the still page below 20 pictures a second.

## Log

- L1: "make a webpage using Astro for this new game https://github.com/juancasanueva/godot-steel-dusk for Windows, Linux, MAx, iPhone and IPad"
- L2: "Its ok, but its not amazing... I want the whoaw effect."
- L3: decision: render the game's real world with three.js instead of a video or stills, because it is the one thing no other game page has, and the visitor can take command of it.
- L4: the still version stays as the fallback for no JavaScript, no WebGL 2, reduced motion and data saving.
- L5: T1 evidence: `round.mjs` (scratch) compared `city.bin` with `cologne.map`: vertex and triangle counts equal for ground, buildings and water, heights within 8 mm, `nav` and `ids` byte-equal. 5.1 MB in all; a visitor loads about 3.6 MB for the first view.
- L6: T2 evidence: `/lab` compiles without shader errors in Chrome (Metal), six skies looked at next to the game's own pictures, river mirrors the skyline, `astro check` 0 errors. Not tried yet: a phone, Safari, the middle and low presets. `src/pages/lab.astro` is a test page and has to go before publishing.
- L7: "continue" (2026-12-29, new session).
- L8: T3 evidence: no vehicle could be created, because `build-world.mjs` writes `turn: null` for a part that is not turned and `vehicle.ts` spread it. `astro check` had missed it because the type said it is always there; type and constructor are fixed. After that, in WebKit (the app's browser, 466x450): 220 s of battle without errors or NaN places, 0.05 ms a tick, points taken, kills, a drone shot down, airstrike, barrage, collapse; frame loop 17 ms median, 18 ms at the 95th percentile; tank, explosion and smoke looked at.
- L9: found on the way: `Battle.begin()` does not put fallen buildings back up; `fx.tick` has to run once per drawn frame.
- L10: "yes", to: "Do you want me to commit this in reviewable steps on a branch as I go?"
- L11: commits on `feat/live-world`: first site 251d30a, 4405b8e, 60e59c3; T1 1d3f040; T2 f694882; T3 1f74e8d, b03821b, 322c24a. Each of the eight was checked out alone in a scratch clone: `astro check` 0 errors and 0 warnings, tests pass (from 4405b8e on), build passes.
- L12: "continue with the implementation" (2026-12-29, new session; the earlier one, whose worker wrote most of T4, had been closed). The rest goes inline: one writer, no parallel units.
- L13: T4 evidence: 25 tests. In Chromium on Metal: every section looked at in 1440x900 and 390x844; section positions equal to the still page at both sizes; no world without WebGL 2, with reduced motion, data saving or a failed load; still page back after a lost context; 0 frames drawn in a hidden tab and under a part that fills the window; frame time 16.7 ms median and 17.2 ms at the 95th percentile at 1440x900 and two pixels to the point. Found on the way: caption padding had moved the page by 13 px, and the pause missed by a fraction of a pixel.
- L14: T4 commits 8dbbc5a, ccd8e17, 5da28cd, 3dfdf13. T5 commits a207998, 6d7bc48, 6321610, 6774423. T6 commits cc0bf09, 3540e9f. T7 commits 15381ba, 8742b1e and "frame the live city for tablets". Each one up to 8742b1e was cloned alone: `astro check` 0 errors, tests pass.
- L15: T5 evidence, in Chromium at 1440x900 and 390x844: a tap on an enemy makes all three attack it, arrow keys drive, key 2 calls the barrage, the end card appears and Enter begins again, Escape goes back to the same place with the focus on the button. Without the rule for `led` units the test for the commanders fails.
- L16: T6 evidence: no audio context and no sound file before the first press; peak level 0.21 to 0.68, never clipped; suspended in a hidden tab and when turned off. Nobody has listened to it yet. Imitated slow machines: 34 ms of work for pixels goes from 1440 to 921 pixels wide, a fixed 30 ms keeps all pixels, 180 ms ends on the still page.
- L17: T7 evidence, on the built site: 47 tests, `astro check` 0 errors; same layout with and without the world at 390, 820 and 1440 pixels; 0 world files on a page with reduced motion; 13.9 ms median and at most 14.9 ms at the 95th percentile for a picture (72 Hz screen, two pixels to the point), also in a battle. 155 texts measured over the world at two sizes: all have enough contrast except two names on the phone's map where the white front line runs behind them, as on the still page. Found on the way: the battle's code was loaded by still pages; an upright iPad had text over the letters, figures over the tanks and the sound button over the score; a sideways iPad cut off the last letter.
- L18: not tried: a real phone or iPad, Safari, Firefox, a slow graphics card. The native review tool says medium risk and no review due.
