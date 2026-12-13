# SLICR

A 3D glass block puzzle for the browser. Fill a flat layer of the cube and a blade of light slices it clean off.

**Play the Poki version: https://fanaustinca.github.io/slicr-poki/**

## Modes
- **Classic**: Beginner (4×4×4), Medium (5×5×5) and Expert (6×6×6 with multi-layer pieces). Levels rise as you slice, shapes get harder, and short dares pay out power-ups.
- **Gem rush**: the same three sizes with glowing gems worth 500 points each, which also push your combo up.
- **Daily cube**: one seeded cube per day, with a streak.
- **Adventure**: 200 levels in ten worlds, plus two seasonal worlds of 20 levels, each with its own rule, scenery, block material, song and sounds.
  - Mosswood: creeping vines. Coral Deep: bubbles that float up. Starfall: black holes that swallow neighbours.
  - Emberforge: magma that melts down a layer at a time. Brasswork: gears that make whole layers turn.
  - Seasonal, open 1 December to 15 January and not counted in the level total: Winterlight (Christmas) has presents to open, Midnight (New Year) has rockets that clear their column.

In the endless modes a **lifeline** turns up two or three times a game: just before you run out of room you get a golden piece cut to finish a layer.

## Controls
| | Mouse / touch | Keys |
|---|---|---|
| Place a piece | drag it onto the glowing layer | `1` `2` `3`, then click |
| Spin it | tap it (right-click while dragging) | `R` |
| Tip it forward / roll it sideways | the two buttons on its slot | `F` `G` |
| Change layer | layer bar or scroll wheel | `↑` `↓` |
| Look around the cube | drag empty space | `Q` `E` |
| Power-ups | buttons on the left | `Z` `X` `C` |
| Pause | button at the top | `P` |

## Android
The app is the same game inside Capacitor (`android/`, `src/platform/android.js`). GitHub builds it (workflow *Android app*), plays it on an emulated phone (`tests/android.mjs`) and keeps the APK and the unsigned store bundle as artifacts. `npm run android` refreshes the web part; `node tools/icons.mjs` redraws the icons.

## Development
```
npm install
npm run dev     # http://localhost:8961
npm test        # build, rules tests, then a real browser playing with the mouse
node tools/endless.mjs  # how long endless games last for a hasty bot and one that plans ahead
npm run tune    # the bot plays every level and rewrites star targets and move limits
GPU=1 npm run shots -- title classic l30 clear --tag review
```
- `src/core/`: the rules, with no DOM or rendering. Every turn returns a list of steps.
- `src/render/`: Three.js. `blocks.js` is the ray-cast glass shader, `stage.js` has the water simulation and post effects, `view.js` plays the steps back.
- `src/dsp.js`, `src/songs.js`, `src/audio.js`: every sound and all ten songs are synthesized on load; there are no audio files.

## Game portals
Work on `main` only. The `crazygames` and `poki` branches hold the same code with a different `platform.json`, and GitHub merges every tested push to `main` into them by itself. Each run keeps the finished builds as the artifacts `slicr-crazygames` and `slicr-poki`.

- `src/platform/`: one small file per site with its SDK calls (ads, saves, mute, gameplay signals). Nothing else in the game knows which site it is on.
- `node tests/portal.mjs crazygames` (or `poki`) builds for that site and checks it against the site's rules with a stand-in SDK. The folder to upload is `portal/<site>`.
- `node tools/media.mjs` films the covers and preview videos into `media/`.
- `node tools/bench.mjs` measures the frame cost of every scene.
