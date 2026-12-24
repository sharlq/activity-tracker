# Raqib app review

18 December 2026 · Windows · Current working tree on `exercise-plan`

**Fix cross-device data loss first.** A set logged on the phone can disappear after a successful sync. A deleted workout can also return. Both outcomes undermine the training history Raqib uses to recommend the next workout. The most useful interface changes are to preserve unfinished entries and put today's actions within easy reach.

## Priorities

| Order | Improvement | Impact | Evidence |
| --- | --- | --- | --- |
| 1 | Keep sets when switching devices | High | Reproduced with real handlers and a simulated database |
| 2 | Make workout deletions consistent | High | Reproduced in temporary SQLite |
| 3 | Show what leaves the PC and make phone orders opt-in | High | Interface and code review |
| 4 | Recover delayed rides and phone sessions | High | Failing test and controlled replay |
| 5 | Preserve unfinished forms during refresh | High | Reproduced in the demo |
| 6 | Bring tasks, plans and gaps closer together | Medium | Measured on desktop and phone layouts |
| 7 | Make weekly comparisons easier to interpret | Medium | Interface and code review |
| 8 | Make timeline details accessible by keyboard | Medium | Rendered controls and code review |
| 9 | Protect offline gym entries and surface sync failures | Medium | Code review, needs device testing |

## Data integrity and user control

### 1. A phone set can disappear during the next PC sync

I simulated one PC-created workout with one set. Logging another set on the phone increased the count to two. The PC pulled zero changed workouts. Its next upload replaced the record, leaving one set.

The phone selects a workout by date and plan day, including records owned by the PC. The pull only includes gym-owned workouts. The upload then replaces the PC-owned record. See [logSet](gym/convex/training.ts#L105), [changedSince](gym/convex/sync.ts#L220) and [pushWorkouts](gym/convex/sync.ts#L70).

**Fix now.** Make PC-owned workouts read-only on the phone until both devices can safely edit them. Enforce the rule in the backend and explain it before the user logs a set. For seamless handoff, track revisions and merge changes by stable set ID.

**Acceptance test.** Start a workout on either device, continue on the other and sync twice. Every accepted set must appear exactly once on both devices. Any rejected edit must be visible immediately.

### 2. Deleting a workout can leave time behind or bring the workout back

In a temporary database, removing a phone-created set via the desktop Log path queued no correction. A newer copy of the same workout restored the set. Deleting the whole workout left its linked “Gym training” time on the timeline. A later update from the phone restored the workout too.

**Fix.** Use the same correction queue for both set-removal paths. Keep a deletion record until the other device acknowledges it. Remove the automatically linked timeline entry in the same transaction, preserving independently logged exercise. Make deletion scope explicit and offer Undo for a single set.

**Acceptance test.** Remove a set, then a workout, while offline. Replay an older copy and a subsequent phone edit. The deletion should persist or trigger a visible conflict. Check the workout list, timeline and training totals together.

Evidence from [desktop Log controls](tracker/ui/app.js#L3639), [local deletion](tracker/src/journal.ts#L1331), [set removal](tracker/src/journal.ts#L1377) and [incoming workouts](tracker/src/gymSync.ts#L174).

### 3. The privacy message and recording status need to reflect actual settings

The sidebar says “Nothing is sent anywhere.” Settings repeats that claim unconditionally. With gym sync configured, uploads include workouts, weigh-ins, waist measurements and notes when present. A valid gym configuration also enables polling for phone orders unless explicitly disabled. With Claude Code available, those orders can run unattended and replies go back to the phone. The header shows “Noticing” even in the non-recording demo.

**Fix.** Show recording, phone access, Gym, Fitbit and Orders separately. List each destination, the relevant data, last successful sync and an off switch. Require a separate opt-in for Orders and limit unattended actions to explicitly supported operations. Make the header show Demo, Recording or Paused until a specific time. Clarify which integrations keep running during a recording pause.

**Acceptance test.** Compare a fresh install, demo, paused tracker and gym-only setup. Enabling workout sync alone should never start an unattended order. Each screen should accurately describe enabled services.

Evidence from [header and sidebar](tracker/ui/index.html#L22), [Settings](tracker/ui/app.js#L2406), [upload fields](tracker/src/gymSync.ts#L93), [order defaults](tracker/src/orders.ts#L80) and [background jobs](tracker/src/service.ts#L578).

### 4. Delayed sync drops valid journeys and app sessions

The [failing test](tracker/src/gymSync.test.ts#L190) mixes a fixed start date with the computer's current time. I also replayed an 18-minute session with the start and end in different pulls. After a one-hour delay, both a ride and an app session were saved. After 14 hours, neither was saved. A PC turned off overnight can hit this case.

The tracker discards stored starts before checking incoming ends. The limits are [12 hours for rides](tracker/src/rides.ts#L103) and [three hours for apps](tracker/src/phoneApps.ts#L79).

**Fix and test.** Match events by their recorded times before expiring unmatched starts. Retain pending starts across a paginated backlog. Inject a clock into the pull test and cover immediate, overnight, duplicate and genuinely overlong sessions. Freezing the test clock alone would hide the user-facing bug.

## Everyday usability

### 5. Saving one gap clears another draft

On Today, I typed “Demo walk” in the second gap and saved “Meal” in the first. The meal persisted and the second field went blank. [Saving a gap](tracker/ui/app.js#L732) rebuilds [the entire page](tracker/ui/app.js#L5769). The one-minute refresh also checks focus, so a draft can be vulnerable after the user clicks away.

**Fix and test.** Update only the saved row and affected totals, or keep drafts by day and gap boundaries. Verify that label, category and edited times survive another save and a minute with focus elsewhere. Restore focus to the next unfinished gap.

### 6. Today puts frequent actions too far down the page

With three gaps in the demo, Tasks began about 2,343 pixels down on desktop. At a 390 × 844 phone viewport it began 5,592 pixels down, more than six screens from the top. Each gap repeated 16 quick choices before its form.

**Fix.** Keep the timeline and add a compact row near the top with the next plan block, remaining tasks and unlogged time. Make each item jump to its section. Expand one gap at a time, showing recent choices and a “More” option. Keep every category available.

**Success measure.** A user can reach an incomplete task or start filling a gap from the first phone screen with one tap. See [Today layout](tracker/ui/app.js#L1635) and [gap forms](tracker/ui/app.js#L708).

### 7. Week needs a clearer comparison period and a narrower phone view

The current week showed five days of focus against the previous week's available days. Different weekday mixes can change the result. On the phone, the 11-column table measured 750 pixels inside a 309-pixel scrolling area. Goals, tasks and unlogged time were initially out of view.

**Fix.** Compare equivalent elapsed weekdays by default and show both sample counts. Keep the full-week comparison available. On narrow screens, start with day, focus and unlogged time, then expand a day for details. See [week aggregation](tracker/src/ui.ts#L410), [averages](tracker/src/report/week.ts#L75) and [table](tracker/ui/app.js#L1983).

### 8. Keyboard users miss timeline details

The zoom buttons have accessible names. Individual [timeline bars](tracker/ui/app.js#L350) use hover and click handlers on plain elements. Keyboard users cannot inspect those same details directly.

**Fix and test.** Add a chronological list alternative with time, duration, activity and an action for gaps. Verify that someone using only the keyboard can inspect a segment, open a gap and return to the same point.

### 9. Offline logging needs recovery and visible sync status

The gym UI shows “waiting for signal” and blocks finishing while sets are pending. [Pending sets](gym/src/main.ts#L305) live in memory, while the [rest timer](gym/src/timer.ts#L21) survives reloads. I found no app-level recovery for pending sets after a page restart. On the PC, [gym sync failures](tracker/src/gymSync.ts#L451) go to logs.

**Fix and test.** Save pending operations locally with unique IDs, confirm each once on the server and show the last successful sync. On a test device, log two sets offline, close the app, reopen and reconnect. Both sets should arrive exactly once, with a visible retry option if either fails.

## Verification and scope

- **594 of 595 tests passed** with Node 24.16.0. Tracker passed 519 of 520, CLI 60 of 60, Chrome extension 5 of 5 and VS Code extension 10 of 10. The ride failure repeated in isolation.
- Gym type checking and its production build passed. Gym is separate from the root test command. Add a cross-device sync suite and a browser test for draft preservation to the regular checks.
- I inspected Today, Week, Evening log, Settings and Health using fictional data. The phone-sized checks covered the responsive tracker interface. The gym sync simulation used real handlers with a small in-memory stand-in for Convex.
- I did not use personal activity records, exercise a live cloud deployment, run unattended orders or test physical phones, wearables, Windows notifications or live extension capture.

**Keep** the shared workout progression logic, the daily backup feature, the plan-versus-actual timeline and the isolated demo. The demo provides a ready-made starting point for repeatable interface tests.
