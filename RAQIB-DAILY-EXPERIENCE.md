# Raqib · A simpler daily experience

Product proposal · 18 December 2026 · [Saved review and test results](RAQIB-REVIEW-2026-12-18.md)

**Make Today answer “What should I do next?” in a glance.** Raqib already knows the plan, the tasks, the time spent and what still needs logging. Bring those pieces together before adding more things to track.

In the reviewed demo, Tasks started more than six phone screens down. Three gaps displayed 48 quick choices. Saving one gap erased text in another. The first release should make common actions easy to reach and safe to interrupt.

## A day with Raqib

| Moment | What appears first | What one tap can do |
| --- | --- | --- |
| Morning | Yesterday’s unfinished items, today’s first block and one suggested priority | Pin an existing task as the main thing to finish |
| During work | Current block, time remaining and the next concrete step | Mark the task done or leave a short note for later |
| After a break | One gap, its exact times and up to three recent choices | Log a familiar activity with Undo |
| When plans slip | The next fixed commitment and the time still free | Preview a shorter plan for the rest of the day |
| Evening | Completed work and just the questions still open | Choose the first step for tomorrow |
| Weekly review | One pattern with the dates and number of observations | Try one change in next week’s plan |

### Morning · Pick a priority in under a minute

Offer **Use today's plan** when the evening plan is ready. Let the user pin one existing task or project target. Show the next fixed commitment before inviting them to add more. Put yesterday’s detailed statistics, optional notes and missed check-ins behind a summary. Keep Start my day available even when nothing has been filled in.

For an unfinished task, offer **Today**, **Schedule** or **Leave for later**. Keep a link to its original entry so repeatedly carrying it over doesn't create a string of unrelated copies. After several moves, offer to break it down.

### Today · Keep the next action visible

Example with fictional data at 14:10

> **Finish the project brief** · 20 minutes left in this block  
> Next step — Write the three launch risks  
> Next commitment — Team review at 15:00  
> **2 tasks left** · **1 gap to log** · **Adjust plan**

On desktop, put this above the existing timeline with tasks alongside. On a phone, show the priority, next commitment and shortcuts before the statistics. A tap on Tasks should open the list in place. If there's no plan, offer **Pick a task** or **Log time**. On a day off, allow the whole planning section to collapse.

### Returning · Resume without rebuilding context

Let the user leave a one-line **Resume here** note when stopping work. Show it when they return, alongside the existing welcome-back prompt. For a 45-minute gap, suggest only recent or pinned labels and keep **More**, **Split** and **Later** available. For a split, entering “Lunch until 13:30” should automatically set the next start to 13:30.

Keep all unfinished fields through refresh and navigation. Never infer a completed task from an open app. Allow the user to mark a period private so Raqib stops asking about it without inventing an activity.

### When the day changes · Adjust only the time left

Suppose a meeting overruns by 35 minutes. A planned 60-minute study block now has 25 minutes before a fixed gym session. Offer **Study for 25 minutes**, **Move 35 minutes to tomorrow** or **Keep my plan**. Preview each move, preserve the original plan for review and allow Undo. Never move fixed commitments automatically.

### Evening · Finish in about two minutes

Start with a short recap of completed tasks, project progress and remaining gaps. Hide answered questions by default. Let the user edit any answer, skip the rest or continue tomorrow. When a task is linked to a project target, ask once whether to count it there. Check that repeated saves cannot double-count it.

End with one optional prompt — **What would make tomorrow easier to start?** Put the answer on the next morning’s screen.

## Features worth adding

These are proposed priorities and relative effort estimates. The time targets above are usability goals to test.

| Feature | Smallest useful version | Priority | Effort |
| --- | --- | --- | --- |
| Quick capture | A shortcut from any screen to save a task, an idea or a past activity without losing the current form. Review unassigned items in the evening. | First | Small |
| Resume here | One line attached to a task or project. Reopen it after a break and clear it when finished. | First | Small |
| Day templates | Save named plans such as Workday, Gym day and Weekend. Preview overlaps before applying. | Next | Medium |
| Focus sessions | Start a timed or open-ended session from a task. Bundle routine prompts until it ends. Keep time-sensitive reminders enabled. | Next | Medium |
| Project pace | Turn remaining work into a daily target. For example, 60 pages across four available days gives 15 pages a day. Let the user choose which days count. | Next | Medium |
| Weekly experiments | Turn one observation into a trial, such as reading before messages on three mornings. Compare matching weekdays and show how much data is missing. | Later | Medium |
| Search across notes | Search “What I learned”, project notes and check-ins locally by keyword and date. Return directly to the entry. | Later | Medium |
| Calendar availability | Optionally import busy times only to protect meetings when replanning. Keep event details out of the tracker by default. | Later | Large |

## Suggested build order

1. **Protect the record.** Address the [review findings](RAQIB-REVIEW-2026-12-18.md) on workout ownership, deletions, delayed events and unfinished forms. Make recording and sync status truthful. Require explicit opt-in for unattended orders.
2. **Shorten Today.** Pin one priority, move task and gap actions up, show one expanded gap and add Undo. Add quick capture and Resume here. Use existing tasks and plan blocks.
3. **Reduce repeated decisions.** Add short morning and evening views, named templates and a preview for adjusting the remaining day.
4. **Make Week useful for planning.** Compare the same elapsed weekdays, show sample counts and let the user schedule a small experiment. Add project pace before external calendar integration.

## How to decide if it helped

Try the current and proposed flows with the same demo day, then use the preferred version for a week. Keep measurements local and avoid recording note contents.

- From the first phone screen, reach any unfinished task or begin logging a gap with one tap.
- Fill two gaps, save one, wait a minute, switch pages and return. The second draft should still be there.
- Start a preplanned morning within 60 seconds and complete a normal evening review within two minutes. Check how many items were skipped alongside the time saved.
- Replan after a delay. Fixed events and completed work must stay unchanged. Undo must restore the previous schedule.
- At the end of the week, ask which prompt was useful, which was routinely dismissed and what still required entering the same information twice.

**If only one feature fits the next release, choose the compact Today view with safe drafts.** It improves an action people repeat throughout the day and needs no additional data source.
