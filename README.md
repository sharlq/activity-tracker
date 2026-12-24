# رقيب (Raqib 2)

Version 2 is the main Windows app. Open **رقيب** from the desktop or Start menu.
The window and recorder use the same local journal, settings and reminders.
The separate preview window is no longer needed.

Raqib stores your activity journal on your Windows PC. Optional Gym sync, Fitbit,
phone access and phone orders can share data with other devices and services.

Tracks the app in front, idle time, games, Chrome sites, VS Code and Cursor projects, and
Claude Code sessions, plus music, podcasts, and videos playing in the background while you
do something else. Turns them into daily and weekly reports, and into a daily rhythm:

- **Morning:** the first time you're at the PC each morning, رقيب opens a page with
  last night's sleep, yesterday's summary, and asks how you feel, to plan the day (or
  adjust last night's plan), your goals for the day, and today's tasks.
- **Welcome back:** when you come back to the PC after a gap, a small window asks what you
  were doing while it's fresh.
- **Evening:** at 22:00 a notification sums up your day and asks you to log the gaps
  (time away from the PC, or idle at it), how you felt, how your goals went, and to plan
  tomorrow. If you
  only get to the PC after 23:00, it waits: the next morning page asks about yesterday.
- **Weekly review:** the week side by side: sleep, mood, energy, focus, goals, and what
  stood out, compared with the week before. On Sundays the evening notification offers it.
- **Reminders:** notifications every hour, or at set times, for medicine, water, or
  anything else.

## Setup

Requires Node.js 22.18 or newer on 64-bit Windows.

```bash
npm install
```

```bash
npm run build
```

```bash
npm test
```

Then start it hidden at every login, and right away:

```bash
npm run raqib -- install
```

## Usage

Check that it's running, when it last recorded something, and how big the database is:

```bash
npm run raqib -- status
```

Pause recording for a while (`30m`, `2h`, `1h30m`), or end the pause early. A pause
survives restarts, and nothing at all is recorded during it:

```bash
npm run raqib -- pause 30m
```

```bash
npm run raqib -- resume
```

Stop it, start it again, or stop it from starting at login:

```bash
npm run raqib -- stop
```

```bash
npm run raqib -- start
```

```bash
npm run raqib -- uninstall
```

To watch it work instead, run it in a terminal (Ctrl+C stops it). Stop the hidden one
first, since only one tracker can record at a time:

```bash
npm start
```

### How autostart works

`install` registers a Task Scheduler task called "Raqib" that runs at
your login, as you, without admin rights. (It replaces the task from before the rename,
"Personal Activity Tracker", if that's still there.) It also adds **رقيب** to the Start
menu, which opens its window. It runs `wscript.exe` with a small generated
launcher, `%USERPROFILE%\.activity-tracker\launch-hidden.vbs`, because Node on its own
always opens a console window.

The launcher starts a supervisor, which starts the tracker and restarts it if it crashes:
after 1 second, then 2, 4, and so on up to a minute while it keeps crashing. Restarts are
logged. As a safety net in case the supervisor itself dies, the task checks every 5
minutes and starts it again. The task never times out and keeps running on battery.

After pulling new code, run `npm run build`, then `npm run raqib -- stop` and
`npm run raqib -- start` to switch to it.

See how you spent today, a given day, or this week (Monday to Sunday). Reports also show
background listening and, for a day, what you logged yourself:

```bash
npm run report
```

```bash
npm run report -- --date 2026-11-05
```

```bash
npm run report -- --week
```

Add `--md` to also write the report as Markdown, ready to paste into a chat:
`report-2026-11-06.md` in the current folder, or `--md some/file.md`. Reports name
categories, projects, games, sites, and apps, but never window titles or full addresses.

See the newest raw events:

```bash
npm run raqib -- recent 30
```

Permanently delete events, background sound, and logged entries that ended before a date,
and tasks, check-ins, goals, day plans, and weekly reviews for days before it:

```bash
npm run raqib -- purge --before 2026-01-01
```

### Backups

While رقيب runs, it copies the database once a day to `backups\data-YYYY-MM-DD.db` in the
data folder and keeps the newest 14. Copy one now, or see the newest in `status`:

```bash
npm run raqib -- backup
```

To restore one, stop رقيب, copy it over `data.db` in the data folder, and start it again.
The backups sit on the same disk by default, so they protect against a bad purge or a
corrupt file, not a dead disk: set `backup.folder` (see Configuration) to a USB drive or a
synced folder for that. A synced folder copies your data off this PC, so choose it knowingly.

List Claude Code sessions for a day (today if no date is given):

```bash
npm run raqib -- claude --date 2026-11-05
```

Data lives in `%USERPROFILE%\.activity-tracker\`: `data.db` holds the events, and
`logs\tracker.log` is the log (rotated at 5 MB, 5 old files kept). Logs contain service
state only, never window titles or paths.

## رقيب's window

Open it from the Start menu, from a notification, or with:

```bash
npm run raqib -- open
```

Add `morning`, `evening`, `week`, `projects`, `reminders`, or `settings` to open that page. The window
is a page served by رقيب itself on 127.0.0.1, shown in a Chrome (or Edge) app window.

- **Today:** the day as lanes: your plan, what was on screen, what was playing, and what
  you logged. Plan blocks are green when kept, amber when partly kept, and red when missed. Below it: the gaps still to log, mood and energy, the day's goals, last night's
  sleep, your tasks, multitasking, and where the PC time went. Use the arrows to look at
  earlier days.
- **Quick add** opens from any page with the plus button or **Alt+Q**. Add a task for
  today or tomorrow and optionally write down its first step. Escape keeps a draft
  in this tab. Discard clears it.
- **Resume here** appears under the next task on Today. Pin a different task to
  bring it into focus. Choose the note to edit or remove it. When you bring an
  unfinished task into a new day, its note comes with it.
- **Focus** starts a timed or open-ended session on the current task. Return to
  Today to end it; an open-ended one stops by itself after 4 hours. Routine prompts wait while the timer runs. Reminders you
  scheduled still arrive. The timer does not mark a task complete.
- **Day templates** let you save a day's blocks from Morning or the plan editor.
  Choose a template, preview the times and select which blocks to add. Conflicts
  with existing blocks are skipped, including overnight commitments. Deleting a
  template leaves existing plans intact.
- **Adjust plan** on Today previews a later start for an unfinished block.
  Keep the original end time and optionally put the lost minutes into a free
  slot tomorrow. Mark commitments **Fixed time** in the full editor to exclude
  them from adjustments. The plan review retains the original times. Undo
  is available today before the block ends if neither block has changed and
  the original time is still free.
- **Search notes** in the top bar searches saved check-ins, project notes
  and What I learned by phrase and optional date range. Selecting a result
  opens the original entry. Searches run locally on the PC.
- **Morning** lets you pin a priority, bring over unfinished tasks and check in
  on mood and energy. Expand the details to review yesterday and confirm sleep.
  Choose **Today**, **Schedule** or **Leave for later** for unfinished tasks.
  Saved tasks remain in Morning until scheduled or completed. Copies link to
  the original task and keep its resume note. After two moves, **Break it down**
  lets you choose a smaller next step. Mondays also link to last week's review.
- **Evening log** puts unanswered items first. Review gaps in PC use, check off
  tasks and record progress on goals and projects. Reopen saved answers to make
  corrections. Choose **First step for tomorrow** to add a task for the next day.
- **Weekly experiment** lets you try one change per week. Choose days this week
  or next week and a measure. Mark **Tried** or **Skipped** on Today or Week.
  The comparison pairs completed Tried days with the same weekdays one week
  earlier. Missing readings, skipped days and unanswered days are shown separately.
- **Week:** Monday to Sunday: average focus, sleep, mood, and energy (with arrows against
  the week before), goals met and tasks done, a day-by-day table, bedtime and waking times
  and how much they vary, when in the day you focus, the biggest distractions, and a few
  plain observations ("After nights under 6h30m you focused 1h10m a day, against 2h40m
  after longer nights"). It only compares when it has at least two days on each side. Two
  boxes for your own review: what went well, and what to change next week.
  **Same weekdays** matches completed days with data in both weeks for each average.
  **Full weeks** includes today so far and compares all available days against the
  previous week. Tasks, goals and unlogged time always show the selected week's totals.
  On a phone, expand a day to see details or open its timeline.
- **Projects:** every project as a card with its progress bar, sub-tasks, today's targets, and
  a warning for any not touched in 3 days. Open one to add and edit sub-tasks, enter how many
  you did today (it saves as you type), tick checkboxes, write what you did, or mark "nothing
  today". Its **Plan** tab lists the planned days with each target (change one and it
  saves) and whether it was met, and **History** shows the last 90 days. Set the deadline,
  colour, and status (active, paused, finished) at the top. See [Projects](#projects).
- **Welcome back:** a small window that opens when you come back after a gap (see below).
- **Reminders:** "every N minutes/hours between two times" or "at these times", on chosen
  weekdays. A reminder stays on screen until you press **Done** or **Snooze**. If the PC was
  asleep through several reminder times, you get one reminder when it wakes, saying when it
  was due, not a burst. Nothing pops up while the screen is locked; it waits for you. رقيب
  records when you press **Done**: the page shows today's, and `raqib reminders [date]` any day's.
- **Settings:** when the morning page opens (default: first use between 08:00 and 12:00),
  when the evening log comes (22:00) and the cut-off after which it waits for the morning (23:00), the project reminder and when a project counts as untouched, the shortest gap worth asking about (15 minutes), how
  to ask when you come back (a small window, a notification, or not at all), and whether to
  record background sound.

### Coming back to the PC

When you return after a gap, رقيب asks what you were doing, with the same quick answers as
the evening log, so you log it while you still remember. By default it opens a small window;
in Settings you can have a notification instead, or switch it off.

- **What counts:** the time from your last input before you left to your first input back.
  If the screen was locked or the PC asleep or off, any gap of at least the shortest gap
  setting (15 minutes) counts. If the PC was left on and unlocked, it waits for 45 minutes,
  since you may have been reading or watching.
- **When it stays quiet:** if you've already logged at least 90% of that time, while
  recording is paused, and when the morning page or the evening log opens at that moment
  instead (they ask about the gaps themselves).
- A restart of the tracker counts as time away from the last thing it recorded.

### Sleep

Each day shows the night you woke from that morning:

- **Logged:** anything logged as `sleep` between 18:00 the evening before and 14:00. Entries
  up to 30 minutes apart are one night, since the evening log splits a night at midnight.
  Sleep logged later in the day, before 20:00, counts as a nap and is added to the total.
- **Estimated:** without logged sleep, the longest stretch of 3 to 11 hours in that window
  with no active PC use and nothing else logged, from your last input at night to your first
  in the morning. It's marked as an estimate, and the morning page asks you to confirm it
  (which logs it) or adjust the times. It doesn't guess if the PC wasn't used that evening,
  if you haven't used it yet this morning, or if the stretch is longer than 11 hours (it
  probably includes a morning out).

### The day's plan

A plan is the day in blocks of time: "07:00–08:00 Gym", "09:00–11:00 Study AWS", each with a
category if you like. The evening log asks you to plan tomorrow (start from today's plan
with one click, or the quick picks), and the morning page shows the plan to adjust, or asks
for one if there isn't one yet.

Each block is then held up against what happened in its time: what you logged counts
first, then what was on screen. A block is **kept** when at least 60% of it went to what
was planned, **partly** from 20%, and **missed** below that. The category decides what
counts: a "study" block is kept by logged study or by learning at the PC, and "any focus"
by any focused category. Without a category, a logged entry or site whose name matches the
block's label counts. Idle time with nothing logged doesn't count either way; it shows as
"not logged". Today shows the plan as its own lane and a card with each block and what
filled it; the evening log and its notification say how much of the planned time went as
planned; the morning page shows yesterday's.

```bash
npm run raqib -- plan add 09:00-11:00 "Study AWS" --category study --date tomorrow
```

```bash
npm run raqib -- plan
```

Also `plan rm <id>` and `plan copy yesterday` (same clock times, to today or `--to D`).

### Mood, energy, and goals

Twice a day, morning and evening, you rate your mood and energy from 1 (low) to 5 (great),
with an optional note in the evening. Goals are what you want to get done that day, as many as you like, set in
the morning and marked met, partly, or missed in the evening. Tasks stay the day's smaller
to-dos. All of it is kept in the same database, and `purge` deletes it with the rest.

If the PC is off at the evening time, the evening log comes the first time you use it later
that evening, up to the cut-off (23:00). After that it doesn't come at all: the next
morning page has a "Last night's log is still open" section with yesterday's check-in, any
goals not yet marked, and projects not yet answered. Yesterday's unlogged gaps show there too.

### The phone

The PC can't see your phone, so phone time comes from what you log: any entry whose label
says phone ("Phone: Instagram/TikTok", "On my phone", "على الجوال"). Logged time in a
distraction category (social media, video...) is added to the day's **distractions**, each
moment once (scrolling while YouTube plays on the PC isn't counted twice). The day, the
week table, and the weekly observations show phone time on its own too. The week averages
it only over days you logged the phone, so a day without an answer isn't read as a day
without the phone.

**Privacy:** the window signs in with the API token (the link رقيب opens contains it) and
then uses a cookie only this window's browser profile holds. Its data needs that cookie and a
custom header, which web pages on other sites can't send to 127.0.0.1. Your tasks,
reminders, and logged entries live in the same database as the events.

The timeline shows details when you hover a bar. To zoom, scroll over it, drag across a
stretch, or click a bar; double-click or **Whole day** zooms back out. Clicking a gap jumps
to its form.

Open **Activity list** under the chart for a chronological view of each
activity, its times and duration. Select **Gaps only** to jump straight to
missing time. Enter opens the selected gap. Escape returns to that row and
keeps your draft. After saving, **Undo** in the gap panel reopens the latest
gap if its entry is unchanged.

## Your day from the command line, or through Claude

Everything the window does with your day also works as commands, which write straight to
the database (running or not; the window catches up within a minute):

```bash
npm run raqib -- day yesterday
```

```bash
npm run raqib -- log 07:15-09:00 "Breakfast and coffee" --category meal
```

```bash
npm run raqib -- task add "Renew the credit card"
```

```bash
npm run raqib -- remind add "Take your medicine" --at 09:00,21:00
```

```bash
npm run raqib -- checkin evening --mood 3 --energy 2 --note "Long day at court"
```

```bash
npm run raqib -- goal add "Finish the health insurance form"
```

```bash
npm run raqib -- week
```

Also `unlog <id>`, `tasks`, `task done|undo|rm <id>` (`task done <id> --amount N` for a task linked to a project), `goals [date]`,
`goal met|partly|missed|clear|rm <id>`, `sleep [date]`, `reminders`,
`remind on|off|rm <id>`, and `remind add "..." --every 1h --from 09:00 --until 22:00 --days weekdays`.
`day --json` and `week --json` print every figure. Run `npm run raqib` for the full list.

The skill in `.claude/skills/raqib` teaches Claude Code these commands. In a Claude session
in this folder, say "let's log my day" (or "I was at the gym 6 to 7", or "remind me to take
my pills at 9 and 21") and Claude reads the gaps, asks what you did, and logs it.

### Orders from the phone

Tell رقيب what to do from your phone, even while the PC is off: "log machboos for lunch,
about 650 kcal", "I was at the gym 6 to 7", "add gym tomorrow at 6pm for an hour". Each order waits
on Convex (the gym app's backend) until the PC is on. Then رقيب runs it through Claude Code
in the background if you opted in, and writes Claude's reply back to the phone. It
checks for orders when it starts and then every minute.

Send them from the gym app (menu → *Orders for رقيب*, which also shows each order's state
and reply), or from an iPhone Shortcut ("Tell Raqib") that asks for text or dictation and posts it:

```
POST https://<deployment>.convex.site/order
Authorization: Bearer <SYNC_KEY>
{"text": "log machboos for lunch"}
```

`GET` on the same address (same key) returns the newest five with their replies; its `text`
field is ready for *Show Result*.

Set up once:

1. The gym sync's `gym-sync.json` (see `gym/README.md`). Orders use the same file.
2. Claude Code signed in on the PC: `npm i -g @anthropic-ai/claude-code`, then run `claude`
   once and sign in. رقيب finds it on PATH (or set `"claude": "C:\\path\\to\\claude.exe"`
   in `gym-sync.json`). Orders are off by default. Set `"orders": true` there to opt in.
3. Deploy the gym app's Convex functions (`npx convex deploy` in `gym/`).

**Settings → Recording & connections** lets you pause PC recording, see the last
successful background checks and stop Gym, Fitbit or phone orders independently.
Pausing recording leaves these connections active. Turning off a connection keeps
its credentials and lets any request in progress finish. Manual CLI sync is separate.

Unattended orders pre-approve adding a task, goal, plan block, meal or activity.
Make edits and deletions in the app. Each order counts against your
Claude usage like any session. A run is stopped after 10 minutes; one cut off by the PC
going to sleep is marked failed after 30 rather than run twice. Results also go to رقيب's log.

## Projects

Projects are the longer things going on in your life (an exam, a side project, a
tournament), unlike tasks and goals, which are for one day. Each project has sub-tasks, and
a sub-task is either **measured** ("Lecture slides, 120 slides", with a progress bar) or a
**checkbox** ("Book the venue"). The project's bar is the average of its sub-tasks, each
counting the same whatever its size. Manage them on the window's **Projects** page, from the
command line, or through Claude.

In **Projects → Plan**, choose **Set daily pace** on a measured sub-task.
Pick an end date and check the days you can work. The preview divides the
remaining work across those days in whole units. It includes work already
done today in today's target and reserves work assigned after the end date.
Saving replaces targets only within that range, including clearing targets
on unchecked days. Recorded progress stays intact.

Every evening the evening log asks what you did on each active project: type how many you did
of each sub-task ("16 slides"), tick what you finished, add a note, or press **Nothing today**.
It saves as you go. The morning page and Today show today's planned targets, each project's
progress, and any project you haven't touched in 3 days.

- **Reminders:** the evening notification names the projects you haven't answered yet. On
  days you skip the evening log, switch on **Remind me about my projects** in Settings (off by
  default, 21:00): it comes once a day only while a project is still unanswered, and not after
  the evening log has gone out. Settings also sets how many days without work flag a project
  (default 3).
- **Week:** the weekly review (window and `week` command) lists each project's week: what
  moved ("+64 slides · Lecture slides"), days worked, planned targets met, and projects
  nothing moved on.

```bash
npm run raqib -- project add "Anatomy exam" --due 2026-11-28
```

```bash
npm run raqib -- sub add 1 "Lecture slides" --total 120 --unit slides
```

```bash
npm run raqib -- progress 1 +15
```

```bash
npm run raqib -- projects
```

```
#1  Anatomy exam  █████████░░░░░░░  54%  due 2026-11-28
    #1  Lecture slides  ██████████░░  96 / 120 slides
    #2  Summary sheet  [x]
    2026-11-10: +15 slides · "Finished chapter 6"
    last worked on today
```

- **Counts automatically:** give a project match words, and PC time where a window title
  contains one, or the site, app, or editor workspace is one, counts toward it:
  `project match 1 "AWS Certified, aws.amazon.com"` (or the project's **Counts
  automatically** box in the window; `none` clears them). The time shows on its card, in
  the evening log ("47m on it at the PC today. How far did you get?"), in `projects`, and
  in the week. Idle time never counts. Time is not progress: you still say how far you got.
- **What you did each day:** `progress <sub id> +15` adds to a measured sub-task (`-3`
  corrects a mistake, `=12` sets the day's amount), `sub done <id>` ticks a checkbox,
  `project note <id> "..."` says what you did, and `project skip <id>` records "nothing
  today". All take `--date`.
- **Details:** `project show <id>` adds what's left and how much a day it takes to make the
  due date, when you'd finish at the last week's pace, and the plan. An active project
  with no work for 3 days is flagged.
- **Plans:** a plan says how much of each sub-task to do on which day. `project create
  --file plan.json` makes a whole project with its sub-tasks and daily targets in one step,
  and `project plan <id> --file plan.json` re-plans from today on, never touching past days
  or what you've done. Both check the file first and save all of it or nothing; add
  `--dry-run` to only check. `targets` shows the day's targets across your projects.
- **Also:** `project rename|due|pause|resume|done|rm`, `sub edit|undo|rm`, and `--json` on
  `projects`, `project show`, and `targets`.

The easiest way to set one up is to ask Claude: "I have an anatomy exam on the 28th, 6
chapters, about 120 slides and 8 past papers, plan it for me". It asks what it needs, shows
you a plan, and creates it once you agree.

A plan file looks like this (`due` and `targets` are optional; no `total` means a checkbox):

```json
{
  "name": "Anatomy exam",
  "due": "2026-11-28",
  "subtasks": [
    { "title": "Lecture slides", "total": 120, "unit": "slides", "due": "2026-11-20",
      "targets": { "2026-11-11": 15, "2026-11-12": 15 } },
    { "title": "Summary sheet", "targets": { "2026-11-27": 1 } }
  ]
}
```

For `project plan`, give existing sub-tasks by `"id"` (what you leave out stays as it is)
and new ones without. `purge` deletes project history (progress, notes, targets) before its
date but keeps the projects, and sub-task counts stay the same.

## Multitasking: background sound

Every second, رقيب reads Windows' audio meters to see which apps are making sound, and
records it alongside what's in front. The day then shows, for example, "Code + Spotify 40m":
an hour of work with a podcast playing in the background.

- **What counts:** an app that's actually producing sound. Short silences (a pause in
  speech) don't end it; snippets under 30 seconds, like notification sounds, don't count.
  Windows' own system sounds are ignored.
- **What's named:** the app, and its window title where that shows what's playing (Spotify
  shows the song). For Chrome, the extension reports which tabs are playing, so it's
  "youtube.com" with the video's title; without the updated extension it's just "chrome".
  Other browsers are recorded as the browser only, since their window title shows the tab in
  front, not the one playing.
- **Not multitasking:** sound from what you're looking at, such as the YouTube video in
  front of you. Another tab playing while you read a different site does count.
- **Same rules as windows:** nothing while locked or paused, and `exclude.apps`,
  `exclude.titleContains`, and `exclude.domains` apply.

It's stored in the `audio_events` table (`process_name`, `exe_path`, `title`, `domain`,
`start_ms`, `end_ms`), and `purge` deletes it with the events. Turn it off in Settings.

## Other screens

With more than one monitor, رقيب records the window on top of each screen that doesn't have
the focus, on every tick. The focused window stays the main record, so active time and
categories don't change. The day page's "Other screens" card and the reports show what was
up on each screen, what was most often side by side ("code + youtube.com 30m"), and what
was open while the PC sat idle, which helps tell reading apart from being away.

- **What counts as on top:** the frontmost visible app window covering at least a quarter of
  the screen. Minimized windows, windows on other virtual desktops, tool palettes, and the
  desktop and taskbar are skipped. Windows passing by for under 30 seconds don't count.
- **Screens are numbered** left to right, then top to bottom.
- **Chrome:** a Chrome window is recorded only if the extension says which tab it shows,
  because private windows look the same as normal ones. The extension (0.3.0 and later)
  reports every window's active tab every 30 seconds. Reload it in `chrome://extensions`
  after updating. Without it, Chrome windows on other screens are left out.
- **Same rules as windows:** nothing while locked or paused, and `exclude.apps`,
  `exclude.titleContains`, and `exclude.domains` apply.

It's stored in the `screen_events` table (`screen`, `process_name`, `exe_path`, `title`,
`domain`, `start_ms`, `end_ms`), and `purge` deletes it with the events. Turn it off in
Settings.

## Fitbit: heart-rate zones and calories burned

رقيب can bring in what a Fitbit band (the Fitbit Air, or any Fitbit) measures, through the
Google Health API. (The old Fitbit Web API was switched off on 2 November 2026.) This is the
one part of رقيب that reaches the internet: it only **reads** from your own Google account,
and nothing is ever sent there.

You get:

- **Each workout's heart-rate zones 1–5:** the time in each zone, average and top heart rate,
  and calories burned, read over the time of every workout you log, including the gym app's.
  A workout needs a start time and minutes for this. When the band recorded the same session
  itself, its calories are used.
- **Sessions only the band recorded,** like football, shown with their zones.
- **Each day:** calories burned (total and active), steps, resting heart rate, HRV, and time in
  each zone, against what you ate.

The zones are a share of your max heart rate:

| Zone | Max heart rate | Feels |
|---|---|---|
| 1 | 50–60% | Very light: warm-up, recovery |
| 2 | 60–70% | Light: easy and steady |
| 3 | 70–80% | Moderate: comfortably hard |
| 4 | 80–90% | Hard: threshold |
| 5 | 90–100% | Maximum: all-out |

Set your max heart rate under **Your zones**, or with `raqib fitbit max 192`. Until you do,
رقيب uses the band's own max heart rate, which Fitbit works out from your age.
`raqib fitbit max band` goes back to the band's. Changing it redraws every zone, past ones
too, because رقيب keeps the heart rate itself: every 10 seconds during workouts, and every
minute for the rest of the day.

**Sleep from the band:** each night stage by stage (awake, REM, light, deep), with time asleep
and in bed, how long you took to fall asleep, how often you woke, and your heart rate while
asleep (average and lowest). Once the band has finished working a night out, رقيب logs it as
a **Sleep** entry, so **Last night** on Today and the day's timeline have it without you
logging anything. Each night is logged once: one you already logged yourself is left alone,
and one you delete stays deleted. If the band later moves the times, the entry moves too,
unless you changed it.

**Walks and sport from the band:** each finished walk, run or game is logged the same way, as
a workout and an exercise slot. Weights are left to the gym app. One you already logged
yourself is left alone, but a walk during a gym session is still logged, on top of the gym's
own time.

It's under **Health → Exercise → Heart & calories**, with zones on each workout in the **Log**
and **Burned** on the Food page. From a terminal, run `raqib fitbit`.

### Set it up (once)

1. In the [Google Cloud Console](https://console.cloud.google.com/), make a project and turn
   on the **Google Health API**.
2. **OAuth consent screen:** choose External, and add your own Google account under **Test
   users**.
3. **Credentials → Create OAuth client ID → Desktop app.** A Web application client works
   too, if you give it the redirect URI `http://127.0.0.1:47615/callback`.
4. Save the client's ID and secret as `google-health.json` in the data folder
   (`%USERPROFILE%\.activity-tracker`). The JSON file Google lets you download works as it
   is. Otherwise write:

   ```json
   { "clientId": "….apps.googleusercontent.com", "clientSecret": "…" }
   ```

5. Sign in to the Google Health app on your phone with the same Google account, so the band's
   data is in that account.
6. Connect once, either from the **Connect** button in Heart & calories or with:

```bash
npm run raqib -- fitbit connect
```

After that, رقيب syncs every half hour and when its window opens. It reads the last 14 days
the first time. To sync right away, run:

```bash
npm run raqib -- fitbit sync
```

**The sign-in runs out after 7 days** while the Google project is in Testing. رقيب shows
when it will run out, and a Connect button once it has. To keep it for good, publish the app
on the OAuth consent screen. Google may then show an "unverified app" warning when you sign
in, which is fine for your own use. `raqib fitbit disconnect` forgets the sign-in.

The band's data reaches Google only when the Google Health app syncs it from your phone,
about every 15 minutes while that app is open.

The data is kept in `wearable_days`, `wearable_sessions`, `wearable_sleep`, `wearable_sleep_logged` and
`workout_heart`. The sign-in is kept in `google-health-token.json`, in the data folder.

## Configuration

Edit `config/config.json`, then restart the tracker. An invalid file stops the tracker
from starting, so a typo can't silently switch off your exclusions.

| Setting | Meaning |
| --- | --- |
| `pollIntervalMs` | How often to sample the foreground window (default 5000) |
| `idleThresholdMs` | Time without input before you count as idle (default 120000) |
| `exclude.apps` | Process names (`bank.exe` or `bank`) or full exe paths to never record |
| `exclude.titleContains` | Never record a window whose title contains this text (any case) |
| `exclude.domains` | Sites never to record, such as `bank.com` (subdomains included). Needs the Chrome extension |
| `gaming.games` | Extra games: process names (`celeste` or `celeste.exe`) or full exe paths |
| `browser.fullUrlDomains` | Sites whose full address is stored. Everywhere else, only the domain is kept |
| `api.port` | Port for the local API on 127.0.0.1 (default 5610) |
| `backup.folder` | Where the daily database copies go (default: `backups` in the data folder) |
| `backup.keep` | How many daily copies to keep (default 14) |
| `reading.apps` | Apps you read in without touching anything (default: Foxit, Acrobat, SumatraPDF, PDF-XChange) |
| `reading.idleThresholdMs` | How long without input in those apps before you count as idle (default 600000, 10 minutes) |

Excluded time leaves no trace: no row, no "excluded" marker, and no log line. It appears
only as an absence of events. Exclusions apply to new data only; use `purge` for old data.

## What gets recorded

Each row in the `events` table has `kind` (`window` or `idle`), `start_ms`, `end_ms`,
`duration_ms` (UTC milliseconds), `process_name`, `exe_path`, `title`, and for Chrome,
`domain` and (allowlisted sites only) `url`.

- **Merging:** consecutive samples of the same process and title become one event.
- **Idle:** after the threshold, idle is backdated to your last input, so walking away
  doesn't add 2 minutes to whatever was on screen. Idle events also keep what was in
  front (app, site, project), so reports can tell reading apart from being away: see
  "Idle time, by what was on screen". It still counts as idle, never as using the app.
  Moving the mouse, scrolling, or pressing a key ends idle.
- **Reading:** in a PDF reader (`reading.apps`) you count as idle only after 10 minutes
  without input, since reading slides doesn't touch the keyboard.
- **Calls:** while an app holds the microphone (Teams, Zoom, WhatsApp, Discord...) you're
  never idle, however long you go without typing, and the time is recorded with the call
  app, so it counts as `meeting` (see Categories). It reads the same "in use" flag Windows'
  privacy settings show; nothing is listened to or recorded. Noise filters (ASUS DenoiseAI,
  Krisp, NVIDIA Broadcast) don't count, and dictating to Claude or ChatGPT keeps you active
  without counting as a call.
- **Lock screen:** nothing is recorded while locked.
- **Sleep, shutdown, crash:** every sample is written straight away, so at most one
  interval is lost. A silence longer than 3 intervals is never bridged by an event.
- **Stalls:** if رقيب itself is held up (the PC busy launching a game, say) while the PC
  stays awake, it tells that apart from sleep using Windows' awake clock, and records
  across a stall of up to 5 minutes instead of leaving a hole. Each stall is logged with
  the slowest recent work, and anything on its main loop taking over 2 seconds is logged
  as "Slow: ...", so a repeat names its cause.

## Gaming

Rules are checked in this order when events are read, so editing `gaming.games` also
corrects past events:

1. **Your manual list** (`gaming.games`) counts as `gaming`.
2. **Steam, Epic, and Xbox app windows** count as `game launcher`.
3. **Exe paths containing** `steamapps\common`, `Epic Games`, or `XboxGames` count as
   `gaming`. The game's name comes from its folder.

While a game is in the foreground you are never marked idle, even if you step away. Lock
the screen if you want that time left out. Launchers still go idle as normal.

Controllers count as activity everywhere, through XInput. That covers Xbox controllers and
anything presented as one, such as a PlayStation pad through Steam Input or DS4Windows.
Stick drift inside the dead zone doesn't count, so a worn controller can't keep you "active".

If a game shows up as `unknown` in `recent` (Windows refused to reveal its path), it can't
be recognized by folder or name, and it will need a code change to detect.

## Chrome extension

The extension tells the tracker which tab is active: when you switch tabs or pages, and
every 15 seconds while Chrome is focused. The tracker attaches the site to the Chrome
time it's already recording, so Chrome time is split by site.

### Install it

1. Run `npm run build`. It compiles the extension into `chrome-extension/build`.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load
   unpacked**, and choose the `chrome-extension` folder.
3. Show the port and token:

   ```bash
   npm run raqib -- token
   ```

4. On the extension's **Details** page, open **Extension options**, paste them in, and
   click **Save and test connection**. It should say "Connected".

After changing the extension's code, run `npm run build` and click the reload icon on
`chrome://extensions`. Do that once now if you installed it before رقيب, so it can report
which tabs are playing sound.

### Privacy

- **Chrome needs the extension:** a Chrome window is recorded only when the extension
  has just reported that same tab. Anything it can't vouch for leaves no trace: private
  windows (Chrome 156 doesn't put "Incognito" in their titles, and hides them from
  extensions), excluded sites, and the first seconds after the tracker starts. Without
  the extension, Chrome isn't tracked at all.
- **What's stored:** only the domain and the page title. A full address is kept only for
  domains in `browser.fullUrlDomains`, minus any login details and `#fragment`.
- **The API:** it listens on 127.0.0.1 only, and requires the token in
  `config/api-token.txt`. It also rejects requests whose Host isn't 127.0.0.1 or
  localhost, which stops web pages from reaching it through DNS tricks. Delete the token
  file and restart to issue a new token.
- **Other browsers:** Edge, Firefox, and others have no extension, so they're recorded by
  window title. Use `exclude.titleContains` for their private windows and sensitive sites.

## VS Code and Cursor extension

While the editor is focused and you're typing or moving around, the extension tells the
tracker your workspace name, the current file's language, and the git branch. It sends
straight away when one of those changes, otherwise at most every 15 seconds. The tracker
attaches them to the editor time it's already recording, so editor time is split by
project and language.

It never sends file names, paths, or contents: a heartbeat has exactly those three fields,
and the tracker ignores anything else.

There's nothing to configure. When the tracker starts, it writes
`%USERPROFILE%\.activity-tracker\api.json` with its port and the path to its token, and
the extension reads both from there. The status bar shows **Tracker** with a pulse icon
when it's connected, or a warning icon if not; click it for details.

### Install it

```bash
npm run package -w activity-tracker-vscode
```

```bash
code --install-extension vscode-extension/build/activity-tracker.vsix
```

```bash
cursor --install-extension vscode-extension/build/activity-tracker.vsix
```

Then run **Developer: Reload Window** in each open editor window.

If several editor windows are open, each gets its own project: a heartbeat is matched to
the window whose title contains its workspace name. Editor windows without a heartbeat
are still recorded, just without project details.

## Claude Code sessions

Sessions are read straight from Claude Code's own logs in
`%USERPROFILE%\.claude\projects\**\*.jsonl` (or under `CLAUDE_CONFIG_DIR` if you've set
it) each time you ask. Nothing is copied into the tracker's database, and the logs are
only ever opened for reading.

For each session:

- **Project:** the folder name of the working directory it ran in.
- **Start and end:** the first and last message on the day you asked about.
- **Span:** end minus start.
- **Active time:** the time between messages, counting only gaps of 10 minutes or less.
  A 2-hour session where you stepped away for an hour shows about 1 hour active.

Only your messages and Claude's replies count, including subagents' work. Bookkeeping
lines in the logs, such as API records, don't. A session running past midnight is split
between the two days. No message text is read into the tracker.

## Categories

`config/categories.json` decides which category each moment belongs to. Rules are checked
top to bottom, and the first match wins, so put specific rules above general ones. Edits
apply to every report, including past days, because nothing is categorized when it's
recorded. No restart needed.

```json
{ "category": "video", "domain": ["youtube.com", "twitch.tv"] }
```

A rule has a `category` and one or more conditions. All conditions in a rule must match;
a condition given as a list matches if any item does. An optional `note` is ignored.

| Condition | Matches |
| --- | --- |
| `process` | App name, with or without `.exe` (`"chrome"`, `"Code.exe"`), or the full exe path |
| `exePath` | Text the program's path contains (`"\\Riot Games\\"`) |
| `title` | Text the window title contains, any case (`"Certification"`) |
| `domain` | A site and its subdomains (`"google.com"` covers `mail.google.com`); `"*"` is any site |
| `project` | An editor workspace name, any case; `"*"` is any project |
| `gaming` | `"game"` or `"launcher"`, using the gaming rules in `config.json` |
| `call` | The app holding the microphone (`"MSTeams"`, `"Zoom"`); `"*"` is any call |

Categories: `work`, `learning`, `debate`, `social media`, `video`, `news`,
`entertainment`, `gaming`, `game launcher`, `messaging`, `meeting`, `other`, `idle`.
Anything no rule matches is `other`, and idle time is always `idle`. A typo in a category
or condition name stops the report with a message, rather than being silently ignored.
`meeting` is neutral by default; add it to `focus` if your calls are work you want
counted as focus. `entertainment` is neutral too: it's for downtime you chose (a film, a
series you planned to watch), as opposed to `video` and the other distraction categories.
Add it to `distraction` if you'd rather it counted as one.

**Sorting what's left over:** the Week page has a **Not in any category** card listing the
sites and apps that added up to 2 minutes or more in `other` that week. Pick a category
and it's added to `categories.json` (into one rule per category marked "Added in رقيب",
near the top), which re-sorts every past day too. The rest of the file is left as you
wrote it.

`focus` and `distraction` at the top of the file list which categories count as each:

- **Switches:** how many times you jumped between a focus and a distraction category.
  Brief glances count. Neutral time, such as messaging, other, or idle, doesn't break
  a run, so work → messages → work isn't a switch.
- **Longest focused stretch:** the longest unbroken run of focus categories. Interruptions
  under a minute don't break it; a gap of a minute or more, such as a locked screen, does.

The timeline folds interruptions under a minute into the block around them, and labels
each block with what took most of its time: the project, game, site, or app.

The Claude app's window is always titled just "Claude", so Claude blocks are named from
Claude Code's logs instead: `claude: <chat name>` for the chat with the most messages
during the block, or for the chat you sent your next message to within 5 minutes (you
were writing it). Conversations in the app's Chat tab aren't stored on your PC, so those
blocks stay plain `claude`. Chat names also appear in the Claude Code sessions list, and
in `--md` files, so check them before pasting a report somewhere.

## Uninstall

1. Stop it and remove autostart (this also removes the Start menu shortcut and the
   notification name):

   ```bash
   npm run raqib -- stop
   ```

   ```bash
   npm run raqib -- uninstall
   ```

2. Remove the extension from `chrome://extensions` in each Chrome profile, and from VS Code
   and Cursor (Extensions view, or `code --uninstall-extension local.activity-tracker-vscode`).
3. Delete `%USERPROFILE%\.activity-tracker\` to remove all recorded data.
4. Delete this folder.
