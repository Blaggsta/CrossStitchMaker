# Cross Stitch Maker: project notes

Last updated: 2026-12-26

## Where things are
- **Live app:** https://blaggsta.github.io/CrossStitchMaker/ (GitHub Pages, deploys from `main` / root on every push, in about a minute)
- **Repository:** https://github.com/Blaggsta/CrossStitchMaker
- **Install on iPhone:** open the address in Safari, tap Share, then Add to Home Screen (Open as Web App on)
- **Why a web app, not native:** the iPhone 11 runs iOS 27, which needs Xcode 27. Xcode 27 needs macOS Tahoe 26.6+ on Apple silicon, and the 2018 Intel MacBook Pro can't run either.

## How updates work
1. Change the code, then test (`node --test tests/*.test.mjs`, and run the app locally with `python3 tools/serve.py`, which stops the browser showing old copies).
2. Commit, then push to `main`. CLAUDE.md says ask before pushing.
3. GitHub Pages rebuilds automatically. Progress shows in the **Actions** tab ("pages build and deployment").
4. Users get the new version the next time they open the app while online. If the app was only paused in the background, they may need to fully close it (swipe it away) first.
- When adding a new file the app needs offline, add it to the `SHELL` list in `sw.js`.

## Rules agreed
- **Updates must never lose users' saved data.** Version the stored data from the start, convert old data rather than deleting it, keep user data out of the service worker cache, and test upgrades before pushing.
- No estimated stitch time.
- The user enters the finished width **or** height (cm or in). The other side comes from the cropped picture.
- Charts for 12, 14 and 16-count Aida. 12-count uses 3 strands, 14 and 16 use 2.
- Fabric margin: 3 in / 7.5 cm on each side.
- Pictures stay on the phone and are never uploaded.

## Done (v1)
- Take a photo or choose from the photo library or Files
- Crop (drag the box, drag a corner)
- Size entry with live stitch counts; colour limit 2–40; tidy stray stitches
- Three charts compared side by side, sharing one DMC palette
- Colour key: symbol, DMC number, name, stitches, approximate skeins
- Zoomable chart viewer: symbols, thick lines every 10, numbers, centre arrows
- A4 PDF: cover page, key, chart pages of 60 × 80 stitches; Export, then Share / save
- Android and computers also get **Save PDF** (straight to Downloads). iPhone has Share only, since Save to Files is in its Share sheet (added 2026-12-20, not pushed yet)
- Works offline after the first visit; Home Screen icon
- 19 unit tests (sizing, colour maths, palette, PDF structure)

## Done (v2, 2026-12-21)
- **Step tabs:** Picture / Crop / Size / Charts at the top can be tapped to go back (or forward) to any step that's ready. Just looking at a step keeps the charts. Changing the crop or a setting clears them until "Make charts" is tapped again.
- **My Charts** (`js/store.js`): charts save automatically on "Make charts". If you open a saved chart and remake it, that chart is updated. Open, rename, duplicate, delete. Opened from the header button, and the 3 most recent are listed on the Picture screen.
  - Stored in IndexedDB (`csm` database, stores `meta` and `data`). Every record has `v: 1`. Changes to the format go through `migrateMeta` / `migrateData`, never a wipe.
  - Saves the picture (JPEG, or PNG if it has transparency), crop, settings, **and the finished charts**, so a later change to colour matching can't alter a saved chart.
  - Asks the browser to keep the data (`navigator.storage.persist`).
- 23 unit tests. End-to-end check in headless Chrome: make, tabs, remake, reload, reopen, PDF, rename, duplicate, delete.

## Done (v3.0, 2026-12-21): Background removal
- New optional **Background** step: Picture → Crop → **Background** → Size → Charts.
  - **Keep**: tap the subject and the AI cuts it out (MagicTouch, MediaPipe, runs on the phone). More taps add parts it missed. **Remove** taps mark things kept by mistake.
  - **Erase / Restore** brushes with a size slider. Brush edits stay on top of later taps.
  - **Undo** (15 steps), **Start again**, **Fit crop to subject** (so the size you enter is the subject's size).
  - Pictures with transparency (iPhone "Lift subject" → Save Image) start with the background removed. Tip added on the Picture screen.
- Removed areas become **unstitched fabric**: plain squares in the chart and PDF, fabric in the preview. Edge stitches average only kept pixels. A stitch is fabric if less than half of it is kept. Tidy-up treats fabric like a colour. Stitch totals count stitched cells only.
- AI files in `vendor/mediapipe/` (about 45 MB, Apache 2.0, see its README). Downloaded on first use with a progress message, then kept in the `csm-ai-1` cache, which app updates don't clear. Runs in a worker (`js/segment-worker.js`).
- Speed (2018 Intel Mac, Chrome): first tap about 10 s including loading, then about 8.5 s per tap. The GPU gave broken masks, so it uses the CPU. **Needs trying on the iPhone 11.**
- Saved charts: record version 2 adds the background `mask` (run-length encoded). v1 charts upgrade automatically (tested: a chart saved by the pushed v2 app opens in v3 with an identical chart).
- The picture is worked on from its saved copy, so remaking a reopened chart gives exactly the same chart.
- `sw.js`: `CACHE` is now `csm-v3`. Old-cache cleanup only removes our own `csm-v…` / `csm-ai-…` caches.
- 33 unit tests (`tests/mask.test.mjs` is new). End-to-end in headless Chrome: upgrade from v2, tap cut-out on a street photo, remove tap, erase plus undo, fit crop, charts, PDF, reload and reopen, remake, transparent PNG.

## Done (v3.1, 2026-12-21): fixes
- **Cut-out download fix:** GitHub Pages sends the model gzip-compressed, with Content-Length giving the compressed size (26.8 MB, not 30.5 MB). The app now checks the download against the real unpacked size (`MODEL_BYTES` in `js/segment.js`). On failure it removes any bad cached copy. The end-to-end test now uses a server that compresses like GitHub.
- **Brush size dot:** an example dot next to the Erase/Restore slider shows the brush's real size on screen (red for Erase, green for Restore). The largest brush is now 40 px radius.

## Done (v5.0, 2026-12-24): Black & white charts
- Size step: **Stitch in: Colour / Black & white**. Black & white stitches the dark parts in DMC 310 and leaves the light parts as white fabric (same `EMPTY` squares as a removed background).
- **"How much black"** slider with a live preview (16-count). The middle (50) is the automatic dark/light split (Otsu's method on Lab lightness). The slider starts at 60, to show a little more outline and detail. All three counts share one split, worked out from the 16-count grid.
- Charts and PDF chart pages draw stitched squares light grey, so the every-10 lines and backstitch show. Previews are black on white Aida.
- Code: `js/mono.js`. Saved record **v4** adds `settings.style` / `settings.black`, and `mono: true` on black & white patterns. v3 charts upgrade as colour (tested: a chart saved by v4.2 opens and remakes identically). `CACHE` is now `csm-v5`.
- Idea: speckled (dithered) shading for mid-tones.

## Done (v5.0, 2026-12-24): crop tool visible on white pictures
- Corner handles are maroon with a white ring and always fully inside the picture. Lines are white over dark. The picture has a thin outline against the white card.

## Done (v4.2, 2026-12-21): zoom on the Background step
- Pinch with two fingers to zoom (up to 8×) and move, with any tool. −, + and Fit buttons, and the mouse wheel or trackpad pinch on a computer. With Keep/Remove, a one-finger drag moves the picture when zoomed in (a tap still taps). With Erase/Restore, one finger paints and two fingers move.
- The brush stays the size of the example dot on screen, so zooming in gives finer erasing. Picture pixels show as crisp squares when zoomed right in.
- A pinch never paints or taps: a dot painted by the first finger is taken back. Zoom resets on a new crop (including "Fit crop to subject").
- End-to-end test: buttons, pinch (touch events), wheel, panning, zoomed erase lands correctly and is finer, an AI tap while zoomed.

## Done (v4.1, 2026-12-21): backstitch controls under the picture
- The Backstitch section sits directly under the chart preview, so the lines can be watched while dragging the slider. Its one-line description hides once the switch is on.

## Done (v4.0, 2026-12-21): Backstitch outlines
- On the Charts screen: a **Backstitch lines** on/off switch and one **"How much outlining"** slider. Fully left = outline only (round a subject whose background was removed, including along the chart edge where it touches). Further right adds detail lines where neighbouring colours differ more than a threshold (ΔE2000 from 55 down to 10). Off hides the lines but keeps all settings and drawn lines.
- Lines run hole to hole along square edges. Stair-steps become diagonals (closed 1×1 boxes are kept). Specks under 3 segments are dropped when detail is on.
- **Draw or erase lines:** the chart viewer gets Draw / Erase / Move tools and Undo. Strokes are stored as fractions of the chart size, so they apply to all three counts and survive "Change size or colours". "Remove my lines" clears them.
- **Thread:** one backstitch thread (default 310 Black; also 3371, 3799, 838, 3781, 939, 902, 895, B5200), 1 strand. Shown in the colour key (line length in cm, approximate skeins), the PDF key and cover, the chart, the viewer and the previews.
- Code: `js/backstitch.js` (pure, unit tested). Saved record **v3** adds `backstitch` settings, and each pattern gets `backstitch` {thread, strands, keys, units}. v2 records upgrade (tested: a chart with a removed background saved by v3.1 opens unchanged with backstitch off). Changes save quietly 0.8 s after the last one.
- 44 unit tests. End-to-end: upgrade, switch, slider, thread, other counts, draw / undo / erase / move, PDF, reload and reopen, remake, switch off and on, new picture.
- Not yet: different thread colours for different lines; half-square (mid-hole) stitches.

## Versions and workflow
- The GitHub history was restarted on 2026-12-26 with a single commit, 823ec01, tagged `v5.0`. Earlier versions (v1.0 to v4.2) are described above, but their commits and tags aren't in this repository.
- Each release gets an annotated tag.
- Large pushes need `git -c http.postBuffer=524288000 push`.
- Plan once there are other users: one branch per update, merged to `main` only after testing is approved. Pages serves only `main`, so branches are tested either:
  1. **From the Mac over Wi-Fi** (quick): serve the branch and open `http://<Mac's IP>:8000` on the iPhone. No https, so no offline mode or true Home Screen install, and saved charts are separate. Use a compressing server to match GitHub.
  2. **On a test site** (closest to real): a second repo, e.g. `CrossStitchMaker-test`, with its own Pages address. Full https, offline and Home Screen. Use it for releases that touch downloads, offline mode or saved data.
- For now (single user) changes go straight to `main`.

## To do / ideas (not pushed)
- [ ] **"New version available – tap to update" bar** (the app checks for updates when it comes back on screen). Offered, waiting for a yes.
- [ ] **Add an empty `.nojekyll` file** so GitHub skips Jekyll (faster builds, and files starting with `_` are kept).
- [ ] **Anchor thread numbers:** needs a DMC→Anchor conversion source we're allowed to reuse. The two GitHub sources found have no licence.
- [ ] **Colour key layout on narrow phones:** long names wrap a lot.
- [x] **Save patterns between visits** (My Charts, v2)
- [ ] **Backup / export of My Charts** to a file (so charts survive deleting the app or changing phone)
- [ ] **Stitch progress tracking** (tap stitches as done)
- [x] **Backstitch / outlines** (v4.0)
- [ ] **Backstitch in more than one colour** (e.g. a darker shade of each area)
- [x] **Pinch to zoom** on the Background step (v4.2)
- [ ] **"Smooth edges"** option for the AI cut-out (fewer lone squares and notches on complicated shapes)
- [ ] **Test on the real iPhone 11:** camera, Photos access, PDF sharing, offline use, Home Screen install

## Plan: clean background (planned 2026-12-20, built in v3 with changes: AI tap instead of colour flood fill, no pinch zoom yet)
Problem from testing: photo backgrounds come out messy. Goal: keep the subject and leave the background as **unstitched fabric**.

**New flow:** Picture → Crop → **Clean** (optional, can skip) → Size → Charts

**1. Unstitched cells (the core change)**
- `state.mask`: one byte per source pixel (1 = keep, 0 = removed). Reset whenever a new picture is picked.
- Starts from the picture's transparency, so cut-outs from iPhone "Lift subject" (Photos → press and hold the subject → Share → Save Image) work with no extra steps. Today transparency turns into white thread.
- `resample.js`: average colours over kept pixels only, so the background doesn't bleed into edge colours. A cell is empty if less than half of it is kept. Returns `{rgb, empty}`.
- `palette.js`: `choosePalette` skips empty cells. In `buildPattern`, empty cells get a special value (`EMPTY = 0xFFFF`) that's not in the palette or the counts. `removeStrays` treats empty like any other colour, so lone stitches in the background and pinholes in the subject both get tidied.
- `chart.js`: empty cells are plain squares with no symbol. The preview shows them as fabric, not thread.
- Key, skeins, the stitch total (`chartDetails` / PDF cover) count **stitched** cells only. Fabric size still comes from the full chart.

**2. Clean step (new `js/clean.js` for the UI, `js/mask.js` for the pure functions so they can be tested)**
- Shows the cropped picture with removed areas tinted or checkered.
- **Tap to remove:** flood fill from the tapped point, matching by Lab colour distance, with a "Fussy ↔ Greedy" tolerance slider. Fill on a slightly blurred copy so JPEG noise doesn't stop it. Option: "also remove matching colours elsewhere" for background showing through gaps.
- **Eraser / Restore brushes** with a size slider. Pinch to zoom and pan for edges.
- **Undo** (up to 10 steps), **Reset**, **Skip**.
- Light smoothing after each fill to clear speckles.
- **"Fit crop to subject"** button: shrinks the crop to the kept area, so the size you enter is the subject's size.
- Tip on the Picture step about iPhone "Lift subject".

**3. Housekeeping**
- Add new files to `SHELL` in `sw.js` and bump `CACHE` to `csm-v2`.
- No saved data exists yet, so nothing to migrate. When saving patterns is added, the stored format must include the empty cells (follow the data rule).

**Tests**
- Unit: mask from transparency; flood fill and tolerance on a made-up image; resample with a mask (empty flags, edge colours); `buildPattern` / `removeStrays` with empty cells; stitched totals.
- End-to-end in headless Chrome: a transparent PNG, and a tap-fill on a real photo; check the chart, key and PDF.

**Later (only if the manual tools aren't enough):** a one-tap automatic cutout using a small on-phone AI model (about 5 MB, e.g. U2-Net-p with onnxruntime-web; check licences first). Its result would become the starting mask, which you could then tidy.

**Still to decide**
- Clean step after Crop (recommended), or before it?
- A fabric colour choice (white, cream, black…) for previews: now or later?

## Data sources
- DMC colours: `data/dmc_floss.csv` from sharlagelfand/dmc (MIT), originally from adrianj/CrossStitchCreator. See `data/LICENSE-dmc.md`. To regenerate `js/dmc.js`, run `python3 tools/build_dmc.py`.
- Icons: `python3 tools/make_icons.py`
