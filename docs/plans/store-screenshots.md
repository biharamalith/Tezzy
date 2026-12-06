# Plan: Play Store screenshots from an agent run

Goal: after an agent run, the developer picks a few screens and exports framed
Google Play screenshots, in every language a persona ran in. The idea and the
layout code come from goldie (`G:\personal-projects\goldie`, MIT).

Not in the first version: App Store / iOS, preview video, a full design editor.

## What Tezzy already has

- Every run saves one screenshot per step: `runs/<run>/NN.png`
  (`src-tauri/src/explorer/ai_agent.rs:585`).
- Each step carries `screen_id` and `new_screen` from the AI engine, but only in
  the live event. Nothing on disk says which step showed which screen.
- Personas set the locale, dark mode and font size, and restore them after the
  run (`src-tauri/src/drivers/device_setup.rs`).
- The AI engine (Python) already calls an LLM and can render images with Pillow.

## Steps

1. **Save the screen list.** Write `steps.json` in the run folder:
   step, screen_id, new_screen, the agent's thought, and the screenshot file.
   Keep one screenshot per screen (the cleanest one: no keyboard, no dialog).
   *Done when:* a run folder lists its distinct screens.

2. **Clean status bar.** Add a `demoStatusBar` option to `DeviceSetup`. It
   turns on Android's SystemUI demo mode (clock 9:41, full battery, full
   signal, no notifications) and turns it off on restore, like the other
   persona settings. Store screenshots are only offered for runs that had it on.
   *Done when:* screenshots from such a run show no real notifications or
   battery level.

3. **Render in the AI engine.** Add `POST /v1/store/render`: it takes
   screenshots, headlines, a background colour and a font, and returns PNGs
   at 1080 x 1920 (Play phone, 9:16, 24-bit, no alpha). Port two of goldie's
   layouts with Pillow: `classic` (headline above the phone) and `copy-below`.
   Use goldie's Pixel bezel (`pixel-10-pro.webp`, Apache 2.0, from the Android
   SDK) and two or three of its OFL fonts. Scale real-phone screenshots to fit
   the bezel's screen.
   *Done when:* a test renders a known screenshot to a 1080 x 1920 PNG that
   matches a reference image.

4. **Headlines by the LLM.** For each picked screen, the LLM writes a short
   headline (max ~30 characters) from the screen and the agent's notes. The
   user can edit it. For other locales, translate the headlines, or use the
   persona run's own language.

5. **Store Screenshots panel.** In the run report, add a "Store screenshots"
   tab: pick 2 to 8 screens (Play's limit), reorder, edit headlines, choose
   layout and colour, see a live preview, then export a zip with one folder
   per locale.

6. **Credits and paywall.** Add goldie's MIT notice, the Pixel bezel's
   Apache 2.0 notice and the fonts' OFL to Tezzy's third-party licenses.
   Make export a paid feature; free users get a preview with a watermark.

## Order and size

Steps 1 and 2 are small and also help bug reports. Step 3 is the main work.
Steps 4 and 5 are mostly UI. Rough total: one to two weeks.

## Risks

- **Bad captures.** Run screenshots can land mid-animation or with a keyboard
  open. Step 1 picks the cleanest shot, and the panel lets the user swap it.
- **Odd screen sizes.** Real phones have different aspect ratios. Fit the
  screenshot into the bezel's screen and crop the bottom if needed. Never
  stretch it.
- **Demo mode.** Some phone makers' builds ignore SystemUI demo mode. If so,
  say that the status bar could not be cleaned instead of hiding the problem.
