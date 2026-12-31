# Steel Dusk website

![Two tanks face each other on a city street at dusk](public/og.jpg)

The website of [Steel Dusk](https://github.com/juancasanueva/godot-steel-dusk), a real-time tank battle over real German cities, for Windows, Linux, Mac, iPhone and iPad.

The game's own Cologne runs live behind the page. Scrolling moves the camera through it, and **Take command** lets visitors play a battle right there. It is built with [Astro](https://astro.build) and [three.js](https://threejs.org), and the result is a static site.

## Run it

You need Node 22.23.4 or later and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm dev
```

Then open http://localhost:4321.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts the site and reloads it on every change |
| `pnpm check` | Checks the types |
| `pnpm test` | Runs the tests |
| `pnpm build` | Writes the finished site to `dist/` |
| `pnpm preview` | Serves `dist/`, to look at the finished site |

## Common changes

**Offer a download.** Put its address in `href` in [`src/data/game.ts`](src/data/game.ts). As long as one platform has an address, the buttons on the page say "Download" and do not point to the source.

**Offer a new version.** Change `version` in `src/data/game.ts` once the release is on GitHub. The addresses follow from it, as long as the files keep their names. Correct the file sizes there too.

**Change text, figures, controls or credits.** Most of them are in `src/data/game.ts` too. The rest is in the component of its section.

**Change the privacy policy.** It is [`src/pages/privacy.astro`](src/pages/privacy.astro), and the App Store points to it at `/privacy`. Correct it, and its date, before the game or the website starts to handle data in another way.

**Change what the camera shows.** [`src/world/shots.ts`](src/world/shots.ts) holds one shot for each section of the page, in the same order. Each has a framing for wide and one for upright screens.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/components/` | One component for each section, plus the live world, the battle and the sound button |
| `src/data/` | Facts about the game, and the outlines of the campaign map |
| `src/world/` | The live city: drawing, vehicles, battle rules, camera and sound |
| `public/world/` | City, vehicles and sounds, packed from the game |
| `public/film/` | The trailer, for iPhone and iPad, each in two sizes |
| `scripts/` | Tools that bring data over from the game |
| `tests/` | Tests for the campaign, the battle, the camera and the sound |
| `odd/tasks/` | Notes on how the live world was planned, built and checked |

## When the live city stays away

The page works without it. Visitors get still pictures instead when:

- JavaScript or WebGL 2 is missing
- they prefer reduced motion or save data
- the city does not load, or the graphics card gives up
- the device is too slow, even with fewer pixels

Nothing on the page moves when the city appears, so check both versions after a change to the layout. Turning on reduced motion in your system settings shows the still one.

## Update from the game

The files from the game are already in this repository. Only run these scripts when the game itself has changed, with a copy of [its repository](https://github.com/juancasanueva/godot-steel-dusk) at hand:

```bash
node scripts/build-front.mjs ../godot-steel-dusk    # campaign map
node scripts/build-images.mjs ../godot-steel-dusk   # pictures and icons
node scripts/build-world.mjs ../godot-steel-dusk    # city, vehicles and sounds
node scripts/build-film.mjs ../godot-steel-dusk     # trailer
```

`build-world.mjs` and `build-film.mjs` need [ffmpeg](https://ffmpeg.org). The first empties `public/world/` before it writes the new files. The second reads the App Store previews from `build/store/`, which the game's repository does not hold, so they have to be made there first.

## Publish

Any host for static files can serve `dist/`. Set `SITE_URL` for the build, because the links for social media need the full address:

```bash
SITE_URL=https://example.com pnpm build
```

On Vercel this is not needed: the build uses the production domain by itself.

## Credits

- Map data: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL
- Districts: © BKG (2026) [dl-de/by-2-0](https://www.govdata.de/dl-de/by-2-0), VG2500, changed
- Borders, rivers and roads: [Natural Earth](https://www.naturalearthdata.com)
- Elevation: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), Mapzen, AWS open data
- Engine of the game: [Godot Engine](https://godotengine.org), MIT licence
- Font: [Barlow Semi Condensed](https://github.com/jpt/barlow), SIL OFL 1.1
