# رقيب · Gym

The workout page for the phone: today's plan day a set at a time, a rest timer between
sets, and a summary when you finish. The app is static (Vite, hosted on Vercel); the
data and the functions live in Convex. The progression engine is the PC's own
(`../tracker/src/progression.ts` and `trainingPlan.ts`), so the phone and رقيب always
give the same suggestion.

## Run it on this PC

```
npm install
npx convex dev          # first time: pick "start without an account" for a local backend
npm run dev             # http://localhost:5173
```

`.env.local` holds the Convex URL and, locally, the test keys. Set them on the backend:

```
npx convex env set GYM_KEY <long random text>    # what you type on the phone, once
npx convex env set SYNC_KEY <other long random text>
SYNC_KEY=<same> npm run push-from-pc           # copies the plan and history from رقيب
npm run check-parity                             # the cloud's suggestions match the PC's
```

## Put it on the web (free tiers)

1. **Convex.** `npx convex login`, then `npx convex dev --configure=new` to make a cloud
   project, and `npx convex deploy` for its production deployment. Set the keys there:
   `npx convex env set GYM_KEY … --prod` and `npx convex env set SYNC_KEY … --prod`.
2. **Your data.** Put `{ "url": "<production URL>", "syncKey": "…" }` in
   `~/.activity-tracker/gym-sync.json`. The PC exchanges workouts at 11:55 PM local
   time. If the PC is asleep or off, the next run catches up once. Failed exchanges
   retry after five minutes while the tracker is running. Rides and phone app events
   still import at startup, on window open and every half hour. The Gym sync switch
   controls both background jobs. `raqib gym-sync` runs a manual exchange.
3. **Vercel.** Import the GitHub repo, set *Root Directory* to `gym`, and keep *Include
   files outside the root directory* on (the functions import `../tracker/src`). Build
   command: `npx convex deploy --cmd 'npm run build'`, output `dist`. Add the
   `CONVEX_DEPLOY_KEY` environment variable (Convex dashboard → Settings → Deploy key).
4. **The phone.** Open the Vercel link, enter the gym key, then *Add to Home Screen*.
5. **Car rides (optional).** `npx convex env set RIDE_KEY <long random text> --prod`. An iPhone
   Shortcut on the car's Bluetooth connecting and disconnecting posts `{"kind":"start"}` or
   `{"kind":"end"}` to `https://<deployment>.convex.site/ride` with `Authorization: Bearer <RIDE_KEY>`.
   رقيب pulls them with the gym sync (every half hour) and logs each ride as *Car* under Commute.
6. **Orders for رقيب (optional).** Opt in with `"orders": true` in the PC's `gym-sync.json`.
   Use *Orders for رقيب* in the menu, or a Shortcut
   posting `{"text": "…"}` to `https://<deployment>.convex.site/order` with
   `Authorization: Bearer <SYNC_KEY>`. They wait in `orders` (`convex/orders.ts`) until the PC
   runs them through Claude Code (see the main README, *Orders from the phone*).

## Sync and corrections

The first exchange checks all PC workouts. Later exchanges compare them with
the last acknowledged contents in SQLite, including edits to old sets and notes.
An interrupted upload resumes after the last successful batch. `raqib gym-sync --full`
replays the PC workouts and body data for recovery. The phone still owns its plans.
Use `--replace-plan` only when deliberately replacing the phone's plans.

The Today screen subscribes separately to past recommendations and the selected
date's workouts. Logging a set updates only the latter. The phone computes the
live verdict with the shared training rules. After Finish, one history read prepares
the recap and strength trend. The cache holds up to 40 results. Correcting a workout
invalidates results from the affected day onward. Earlier recaps stay available.
Plan and weight inputs are checked on reads. An uncached result is calculated on demand.

Deploy the backend first, then publish the matching phone build. Confirm that
the deployment matches the URL in the PC's sync settings. For an existing cloud
development deployment, run the following from `gym` with the correct deployment
name and URL. The inline query checks the report index without returning user data.

```powershell
npx convex run --deployment <deployment-name> --push --inline-query '!!(await ctx.db.query("reports").withIndex("by_day").first())'
$env:VITE_CONVEX_URL = "https://<deployment-host>.convex.cloud"
npm run build
```

A new cache can return `false`. Publish the contents of `gym/dist` to the existing
phone site. Reopen the phone app online to pick up the new shell. Rebuild and
restart the desktop tracker to activate the schedule. In Convex Usage, group
Database I/O by function. The updated phone uses `training:activeWorkout` and
`training:recommendations`. Only older clients and parity checks use `training:today`.

Workouts started on the PC are read-only on the phone. Continue on the PC or
choose another plan day on the phone. The PC can correct a phone workout.
Desktop set removals and whole-workout deletions wait for sync. Removing a
workout also clears its automatic training time. Manual entries stay in place.
The PC keeps the deleted workout number and creation time to reject stale copies.

Deploy the Convex functions and schema together with the updated gym app.
Until the backend is updated, desktop workout deletions stay queued. Run
`npm test` in `gym` to exercise the handlers with an in-memory database.

## How it fits together

- `convex/schema.ts`: the plan and workouts, mirrored from رقيب's SQLite tables. Ids stay
  numbers: PC ones keep the PC's id, ones logged here count up from 100,000,000.
- `convex/lib/source.ts`: the cloud's data as the engine's `TrainingSource`.
- `convex/plans.ts`: plans, each with its own days and exercises, edited on the phone. One
  plan is active and "today" follows it. A lift keeps its history across plans: sessions
  from another plan count as history, so switching plans doesn't reset weights.
  `push-from-pc` sends the PC's plan up only the first time (as "Main plan"); after that the
  phone owns plans (`-- --replace-plan` overwrites them with the PC's).
- `convex/training.ts`: today, log a set, remove a set, rest length, finish, summary, past.
- Supersets (`supersets` table; a plan exercise's `supersetNum` and `supersetOrder`): two or
  more lifts on a day done in rounds, a set of A1, a set of A2, then one rest (each superset
  has its own). Sets are still logged to each exercise, so history and progress stay per
  lift. `convex/lib/supersets.ts` letters and orders them; `src/supersetFlow.ts` says whose
  turn it is. Made and edited in the plan editor (*Superset with next*, *Leave superset*).
- `convex/migrations.ts`: one-off data changes, run by hand (`npx convex run migrations:<name>`,
  add `--prod` for the deployed one). `calvesV1` is the calf day of `tracker/src/calfWork.ts`.
- `convex/strength.ts`: the strength score and strength balance (#/strength), from the
  shared `../tracker/src/strength.ts`. Each muscle group's best lift in 90 days, as a 1RM
  on its reference lift for your bodyweight, scored 100 points per level (Beginner …
  Elite); the overall score is the mean of upper and lower body.
- `convex/sync.ts`: what the PC calls with the sync key (push the plan and history; later,
  pull what was logged here).
- `src/`: the page. `timer.ts` counts down to a time rather than by ticks, so a locked
  screen can't make it drift; it beeps, vibrates where the phone allows (not iPhones),
  and can keep the screen on.

## Recovering unsent sets

Deploy the Convex schema and functions **before** the new phone build. The new
client sends a request ID with each set and requires the matching server. Older
clients can keep logging while the phone build rolls out.

Open the production app online first. On browsers supporting service workers,
the installed app shell can reopen with the most recently loaded plan day on
the same date. Each new set is saved to browser storage before rest starts.
Keep the app open or reopen it to sync. The app shows the waiting count and
last confirmed set, with Retry for failures. A retry uses the original ID even
if the server saved the set and the reply never reached the phone.

Clearing site data removes local copies, including unsent sets. The cache is
for this personal gym deployment. Plan edits, set edits and other actions
still need a connection.
