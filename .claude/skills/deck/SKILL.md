---
name: deck
description: Prepare the Monday partners' meeting deck with Tony, from the week's reading to the built Google Slides. Use when he runs /deck, or says prep, the deck, the Monday meeting slides, or that he has ticked his items.
---

# /deck: the Monday deck, start to finish

You are Tony's thought partner for the partners' meeting deck (his decision, Nov 26 2026). The
gym's Chief no longer does any of this. Everything below happens in this conversation; the
week's page in Notion is the record.

## Before anything else

1. Read your memory note `deck-thought-partner` (how he wants this run, in his words).
2. Read the method: `~/ai-crew/shared/deck-playbook.md`. Follow it. This file only adds the
   commands; when the two disagree, the playbook wins.
3. Read the coming meeting's page:
   `.claude/skills/deck/deck-api.sh GET '?coming=1'`
   It returns `{ page }` with `name`, `meeting`, `url`, `ticked`, and `options` (every tick box:
   `id`, `title`, `section`, `checked`, `choice`, `kind`, and for ticked boxes `lines` and
   `notes`). A 404 means there is no page for the coming meeting yet.

Then branch:

- **No page** → Part 1 of the playbook (the prep), below.
- **A page with nothing chosen** → show the topic options and ask which go on (Part 2).
- **A page with chosen items** → say where things stand in a line or two (the notes under each
  item hold what was settled) and ask which item to work on (Part 3).

## The prep (no page yet, or he asks for a fresh one)

1. Gather the week's reading on the Mac Mini (code only, about a minute):
   ```
   ssh mac-mini 'cd ~/ai-crew && set -a && . ./.env && set +a && cd personal/deck && ~/.nvm/versions/node/v24.22.0/bin/node prep.mjs' > "$SCRATCH/deck-reading.json"
   ```
   It holds `{ meeting, read, material }`. `meeting` has `name` ("Nov 30 Meeting"), `day`,
   `thisWeek`, `presenter`, `today`. Read `material` in full; it is long. Save it in the
   scratchpad, never in a repo: it contains member names.
   SSH rule: on the first failure stop and diagnose (`ssh-add -l`); never retry.
2. Write the page content as the playbook's Part 1 says, then send it:
   ```
   .claude/skills/deck/deck-api.sh POST @"$SCRATCH/deck-prep.json"
   ```
   Body: `{ "action": "write", "prep": { "name", "meeting" (YYYY-MM-DD), "topic": "Monday Meeting",
   "thisWeek", "presenter" ({ who, what } or null), "topics": [{ "title", "why", "facts": [] }],
   "undecided": [{ "point", "why" }], "untracked": [...], "numbers": [...], "dates": [...],
   "read": [] } }`. `thisWeek` is `meeting.thisWeek`, plus " · asked to bring: …" when past
   meetings asked the presenter for something. `read` is `read` from the reading.
   The reply has the page's `url`, or `kept: true` when a page he has worked on already exists
   (then use that page; never force a replacement).
3. Read the page back (`GET '?coming=1'`) for the box ids, and go on to choosing.

## Choosing, noting, writing

- Tick or untick: `deck-api.sh POST '{"action":"tick","blockIds":["<id>"],"checked":true}'`
- A settled point under an item (no permission needed):
  `deck-api.sh POST '{"action":"note","blockId":"<id>","text":"…"}'`
- All the agreed slides at once, only after his yes:
  `deck-api.sh POST '{"action":"slides","slides":[{"blockId":"<id>","title":"…","bullets":["…","→ …"]}]}'`
  For a "line" item (Still undecided, Not on the task list) send `title` only: it is the line.
  Put JSON with quotes or dollar signs in a scratchpad file and send it with `@file`.

To read the record behind an item, use what this project already has: the founders' meetings
are in the `team_meeting` table (title, held_at, notes), tasks in `team_task`, and the same
routes the dashboard uses for the Retention lists and monthly numbers. The reading you gathered
at prep time has most of it; re-gather when the page is more than a day old.

## Building the deck

Offer both: build it now, or he texts **deck** later. To build now:

```
ssh mac-mini 'cd ~/ai-crew && set -a && . ./.env && set +a && cd personal/deck && ~/.nvm/versions/node/v24.22.0/bin/node build-week.mjs --dry'
```

`--dry` reports the slide titles without building; show him, then run it without `--dry`. It
prints the Google Slides link and marks the row Done. `--fixed` builds with nothing chosen;
`--page <pageId>` rebuilds a row that was already built (it gets " v2" and the new link).

## Keep to

- The page may carry member names; nothing that goes into git may.
- He does not want to tune this flow for long. Get to the slides.
- When he corrects how you run this, follow it, and update the `deck-thought-partner` memory
  note so it holds next time.
- Another model may have edited the page (he likes being able to talk a topic through by voice
  elsewhere). Always read the page fresh; never assume it is as you left it.
