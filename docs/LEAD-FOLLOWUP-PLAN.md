# Lead follow-up data for G1 Bot (build plan)

Written Dec 9 2026 for the model that builds it. Read all of it before starting.

## Goal

A founder's own assistant (Instinct) asks G1 Bot questions in Slack, in free form, about lead
follow-up in Kilo. G1 Bot must answer with exact data, the same way every time, for about a cent
a question. We only supply the data. The daily process, reminders and alerts are **not** ours:
Instinct runs those by asking Slack.

So the work is: one read-only data source in code, one gym tool with six views, and short
instructions so G1 Bot relays results instead of rewriting them.

## Why this shape

- G1 Bot runs GPT-6.1 Sol with no reasoning. It is good at picking a tool and relaying text,
  weak at multi-step analysis (a 24-call, 21-cent Slack answer happened Dec 9). So every number
  is computed in code and returned as finished text.
- Instinct reads G1 Bot's Slack reply as text. Short, exact, labelled lines are easiest for
  another model to read and also fine for founders.
- The Kilo token stays on Vercel. It never goes to the Mac Mini or to any agent.

## What the founders said they need (from the sales lead's interview)

Follow-up has a fixed order: (1) leads waiting with no response, (2) fresh leads from today or
yesterday, (3) today's appointments and missed ones. The commitment is a daily 9:00 to 12:00
Pacific follow-up window, at least an hour of work in the CRM. Zero activity in a day is the red
flag. Today this is checked by opening Kilo's agent report and comparing days by hand.

Also wanted: the full story of one lead, start to finish, to see what really happened.

## What Kilo gives us (tested Dec 9, read-only)

Kilo is HighLevel API v2. Client: `apps/nextjs/src/lib/kilo.ts` (`kiloRequest`, sends the
required User-Agent). Env: `KILO_API_TOKEN`, `KILO_LOCATION_ID`. Design notes:
`~/ai-crew/docs/KILO-INTEGRATION.md`.

| Need | Endpoint | Status |
|---|---|---|
| Staff list (id → first name) | `GET users/?locationId=` | Works. Six users. The two that share a name are **both David's logins** (work email and personal email; he uses both every week). Decided Dec 9: **David is the combination of both**, so logins with the same first and last name count as one person |
| Leads waiting | `GET conversations/search?locationId=&lastMessageDirection=inbound&sortBy=last_message_date&sort=desc` (also `status=unread`) | Works. Rows carry `lastMessageDate`, `lastMessageDirection`, `lastMessageType`, `lastManualMessageDate`, `unreadCount`, `assignedTo`, `contactId`, `tags`, `opportunities` |
| Messages of a conversation | `GET conversations/{id}/messages?limit=` | Works. Each has `direction`, `messageType` (SMS, EMAIL, CALL, INTERNAL_COMMENT, ACTIVITY_OPPORTUNITY, ACTIVITY_APPOINTMENT…), `source`, `userId`, `dateAdded`, `body`, `status`, `meta` (call duration) |
| Lead pipeline | `GET opportunities/pipelines?locationId=` then opportunity search | Works. Pipeline "S2C" has stages such as "Day 1 · New Lead · Call Needed", "Awaiting Manual Response", "Booking Confirmed", "No Show (Auto)", "Showed". Opportunity search is already used in `lib/kilo-retention.ts` |
| Calendars | `GET calendars/?locationId=` | Works. Six calendars |
| Appointments | `GET calendars/events` | **Unverified.** Returned 422 "Either of userId, calendarId or groupId is required", so the scope is accepted; call once per calendar with `calendarId`, `startTime`, `endTime` (epoch ms) |
| New contacts by date | `POST contacts/search` with a `dateAdded` filter | **Unverified.** My filter returned 0 although leads came in. Check the filter shape, or use the S2C pipeline's Day 1 stage and opportunity `createdAt` instead (preferred: it is how the team already sees new leads) |
| Kilo tasks | `locations/{id}/tasks/search` | 401, not in scope. Not needed |

**Hand-sent versus automated.** Outbound messages come in three kinds: `source: "app"` with a
`userId` (a person sent it), `source: "workflow"` with a `userId` (automation, stamped with the
assigned user), `source: "app"` without a `userId`. **Only the first kind counts as a person's
activity.** Verify on a few known messages before trusting it; calls and internal comments by a
user also count.

## Build

### 1. `apps/nextjs/src/lib/kilo-leads.ts` (new)

Pure read functions, no writes. Reuse `kiloRequest`; reuse helpers in `lib/kilo-retention.ts`
where they already read conversations or opportunities.

- `listStaff()` → one person per first and last name, holding every login with that name (David's two logins are one person); first name plus last initial when two different people share a first name.
- `waitingLeads()` → conversations whose last message is inbound: contact, channel, when the
  lead last wrote, hours waiting, assigned staff, pipeline stage. Oldest first. Exclude contacts
  tagged "current members".
- `newLeads(sinceDays = 2)` → leads created in the window: when, source/tags, stage, first
  hand-sent touch (who, when, minutes to first touch) or "no hand-sent touch yet".
- `appointments(date)` → that day's events across the six calendars: time, calendar, status
  (confirmed, showed, no-show, cancelled), assigned staff. Include yesterday's no-shows.
- `staffActivity(date, staffId?)` → per person, hand-sent only: texts, emails, calls (and
  connected calls ≥ 30 s), internal comments, distinct leads touched, first and last action
  time, **and the same counts inside 9:00–12:00 Pacific**. A person with nothing shows zeros,
  not a missing row. Read messages from conversations updated that day (`dateUpdated`), not all
  conversations.
- `leadStory(query)` → one lead found by name, phone or contact id: created when and from where,
  then a timeline, one line per event (time, who, hand-sent or automated, channel, direction,
  first 80 characters), stage changes, appointments, the longest gap, and current stage. If
  several leads match, return the matches and ask which.
- `summary(date)` → counts of all of the above in the founders' order, plus each person's
  window activity.

All times Pacific (`America/Los_Angeles`). Keep each function to as few Kilo calls as possible
and run independent calls in parallel; add a short in-memory cache (60 s) so several questions
in a row do not re-read Kilo.

### 2. `apps/nextjs/src/app/api/agent/leads/route.ts` (new)

`GET /api/agent/leads?view=summary|waiting|new|appointments|activity|story|brief&date=YYYY-MM-DD&person=&lead=&format=json`

- Auth with `validateFounderAccess`, like `api/agent/at-risk/route.ts`.
- Default response is **finished plain text** (see format below); `format=json` returns the
  objects. Follow whatever the other agent routes do for the text/JSON switch.
- Bad view or unknown person → a one-line message listing the valid choices.
- End every answer with the line the other tools use:
  `Data: live from Kilo, generated <time> (Pacific).`

### 3. Gym tool `gym__lead_followup` in `~/ai-crew/gym/gym-mcp/server.mjs`

Copy the pattern of `class_roster`. Arguments: `view` (required, the six above), `date?`,
`person?`, `lead?`, `format?`. Description in one sentence per view. Add the tool to the `cos`
allow list in `~/ai-crew/openclaw.json` if tools are listed there by name, and to anything that
counts tools (the workflow board caption says 46 gym tools; it becomes 47, tell Tony).

### 4. G1 Bot instructions, `~/ai-crew/gym/agents/chief-of-staff/AGENTS.md`

The file is 30,699 characters against a 32,000 limit (`bootstrapMaxChars`); run
`scripts/check-bootstrap-size.py` after editing. Add:

- One line on the call sheet:
  `gym__lead_followup {view: "summary"|"waiting"|"new"|"appointments"|"activity"|"story"|"brief", date?, person?, lead?}`
- A short rule, about four lines: lead and CRM follow-up questions (leads waiting, new leads,
  appointments, no-shows, who did what in Kilo, the 9 to 12 window, a lead's story) go to this
  tool; pick one view, or `summary` when unsure; **relay the tool's text as it is, numbers and
  names unchanged, no added arithmetic, judgement or advice**; one tool call per question unless
  the question names two views.

### 5. Answer format (the part that matters most)

Plain text, no tables, no markdown beyond line breaks. First line is the headline with the
date; then labelled lines; lists capped at 10 rows with "+N more"; exact numbers; every time
has a zone. Example shape (invented data):

```
Lead follow-up, Wed Dec 9 (as of 2:10 PM PT)
Waiting on us: 2 (oldest 19h)
New leads since yesterday: 2 (1 untouched by a person)
Appointments today: 3 (1 showed, 2 upcoming); no-shows yesterday: 1
Hand-sent activity today, total / inside 9-12:
- <Staff A>: 31 texts, 11 emails, 4 calls / 9-12: 12 texts, 3 emails, 1 call
- <Staff B>: 0 / 9-12: 0
```

The same labels must be used in every answer so another model can rely on them.

### 6. Tests

- Unit-test the pure parts (hand-sent filter, window maths across midnight UTC, name
  de-duplication, row caps) with fixtures; no live calls in tests.
- A script `apps/nextjs/scripts/kilo-leads-peek.ts` that prints each view for a date, for
  checking by eye against Kilo's own agent report for the same day. **The counts must match
  Kilo's agent report for at least two people on two days**; if they differ, find out why
  before going on.
- Add six questions to `~/ai-crew/evals/questions.json` (one per view, phrased the way a
  founder or an assistant would ask) and run `python3 evals/run.py --only <ids>` on the Mini.
  Pass = one tool call, numbers relayed unchanged, under 2 cents.
- A real Slack DM to G1 Bot for each view, and one asked through Instinct.

### The brief view (added Dec 9)

`view=brief` is the morning brief's data in one answer, for Instinct ("lead brief data today" or
"lead brief data YYYY-MM-DD"). The gym app gives the lead part: every lead waiting on a reply
(their last message quoted in full up to 500 characters, numbers masked; our last hand-sent
message; stage; who it is assigned to; our hand-sent touches with the first one; the flag "said not
interested"), new leads (untouched first, the same fields), and the day's
activity. A touch is a text, email or DM we sent, a call we made, or a call from the lead that
connected; notes and missed calls from the lead are not touches. Every waiting lead is listed (Dec 10).
Conversations that are not leads are left out of the waiting count, in every view, and listed
under "NOT COUNTED AS LEADS" with the reason: our own account (the name has Elev8 or G1 Fitness),
an automatic notification, a sales pitch with no lead card, or a contact staff tagged "not a lead"
in Kilo (the way to mark a staff member's personal account). With a past date the waiting list is worked out from message
history as of the end of that day (stages are today's). G1 Bot's tool adds failed payments
(names only), the at-risk count with the dashboard link, and one person's open tasks (default
David), which Instinct sends as a second message from the same pull. Flags are wording hints,
never decisions.

## Rules

- **Read-only on Kilo.** No writes, no messages sent, no workflow changes.
- **No lead or member names in git:** not in code, tests, fixtures, docs or commit messages.
  Fixtures use invented names. Real output stays in the scratchpad.
- **Commits and pushes need Tony's OK.** A push to main deploys to Vercel. `ai-crew` changes
  reach the Mini by `git pull` there (`ssh mac-mini`; on any SSH failure stop and diagnose,
  never retry).
- **No database change is needed.** If one seems needed, stop and ask.
- Never start a second `next dev` in `apps/nextjs`.
- Other sessions have uncommitted files in both repos; leave them alone.
- Phone numbers are never printed in answers, logs or chat.
- This reports on a partner's work. Keep the wording neutral and factual: counts and times, no
  judgement words. Show every staff member the same way.

## Open points to settle while building

1. Which of the two same-named Kilo users is the active one (ask Tony, or see which has recent
   hand-sent messages).
2. The appointments call and the new-leads source (both marked unverified above).
3. Whether "leads touched" in Kilo's agent report counts the same things as ours; match it.
4. Whether the message snippet in a lead's story should be shown at all (default: 80 characters).

## Not in scope

- Alerts, the noon check, reminders, the daily process (Instinct does these through Slack).
- Patterns across many leads ("where do leads stall"). One lead at a time only.
- Hosting the gym tools publicly for other assistants.
- Changing G1 Bot's model or reasoning setting.

## Order of work

1. Settle the two unverified calls with a throwaway script.
2. `kilo-leads.ts` and its tests; check counts against Kilo's agent report.
3. The route; check each view's text by eye.
4. Ask Tony's OK, push fitness_app, confirm on Vercel.
5. The gym tool, instructions and eval questions in `ai-crew`; ask OK, push, pull on the Mini.
6. Slack tests, then one through Instinct. Tell Tony what the workflow board needs.
