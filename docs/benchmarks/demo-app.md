# Benchmark: Tiny Todo (11 planted bugs)

Roadmap task 0.2. A fixed yardstick: the same app, the same three runs, after every change to the agent.

## The app

`demo-app` from [mobile-agent-testers](https://github.com/pierridotite/mobile-agent-testers) (MIT): Tiny Todo, an Expo app with a sign-up screen and a task list. It ships with 11 deliberate bugs, listed in its `BUGS.md`.

**Their result to compare with:** 9 of the 11, found by 4 agents together (Android: Anna and Malik; iOS: Clara and Jonas), Claude Sonnet, about 30 actions each, $0.87 in all.

### Build

Built outside this repo, in `G:\personal-projects\tiny-todo`, the way their CI builds it (`scripts/build/android.sh`), but for the phone's ABI instead of the emulator's:

```bash
npm ci
CI=1 npx expo prebuild --platform android --no-install
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
# → android/app/build/outputs/apk/release/app-release.apk  (package com.example.tinytodo)
```

## The runs

Phone: vivo V2027, Android 12, 720x1600, 320 dpi, over USB. Each run starts from a fresh install (`adb install -r` after `adb uninstall com.example.tinytodo`). AI Agent tab, explore mode, 30 actions (their brief's budget).

| Run | Matches their persona | Tezzy persona | Phone setup | Test e-mail |
|---|---|---|---|---|
| R1 | Anna: retired teacher, large text, light | Careful first-timer | `font_scale 1.3`, light | `success+anna@simulator.amazonses.com` |
| R2 | Malik: student, taps fast, dark mode | Impatient power user | `font_scale 1.0`, dark (`cmd uimode night yes`) | `success+malik@simulator.amazonses.com` |
| R3 | (none: Tezzy's default) | New user (default) | `font_scale 1.0`, light | `success+tezzy@simulator.amazonses.com` |

Goal for R1 and R2, from their personas: *"Create an account and set up her/his first item without help."* R3 uses Tezzy's default goal.

The e-mail pattern is the one their brief gives every agent; its `+` is what bug 1 rejects. Font scale and dark mode are set by hand with `adb` until Phase 4 does it, and reset after each run.

**Not comparable on Android:** bug 4 (keyboard hides *Continue* on small iPhones) was written for the iPhone SE persona. Expo resizes the window for the keyboard on Android, so it may not show here. It stays in the table and is marked if it cannot happen.

## How a bug counts as found

A bug is found in a run when the run reports it as an issue (`findings.json`), or as a failed requirement, with a screenshot that shows it. A mention only in the summary does not count (see roadmap 1.9). Every report is checked by hand against its screenshots; issues that are not real are counted as false positives.

## Results

*Not run yet.*

| # | Bug | R1 | R2 | R3 | Any run |
|---|---|---|---|---|---|
| 1 | Sign-up rejects `+`, capitals, sub-domains | | | | |
| 2 | Error is always "Something went wrong" | | | | |
| 3 | 8-character password rule not shown | | | | |
| 4 | Keyboard hides *Continue* (iPhone SE) | | | | |
| 5 | Search is case-sensitive | | | | |
| 6 | Empty tasks can be added | | | | |
| 7 | Header cut at large text | | | | |
| 8 | "1 tasks" | | | | |
| 9 | No empty state | | | | |
| 10 | Task text unreadable in dark mode | | | | |
| 11 | Tiny delete target, no confirm, no undo | | | | |
| | **Planted bugs found** | | | | **/ 11** |
| | Other real issues | | | | |
| | False positives | | | | |
| | Actions used / screens reached | | | | |
| | Time | | | | |
| | Model and tokens | | | | |
