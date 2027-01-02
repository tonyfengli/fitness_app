# The sales process: the list, how it went, and why leads join or don't

What the founders agreed about following up with leads, turned into fixed rules on top of the lead
record ([GYM-HISTORY.md](GYM-HISTORY.md)). Built December 25, 2026. Nothing is sent to anyone: it reads
what happened in Kilo and GymMaster. No AI decides anything here either, with two exceptions: which four
members and which tasks are on the day's list ("Members on the list", "Tasks on the list"). What people have to type is a note after
a talk or a visit, and why a card is closed (below, "Notes").

| Grok's tool | Answers | Data |
|---|---|---|
| `call_list` | The list: who is in Day 1, Day 2, Day 3 and Needs Human Today on the board in Kilo, who owes money, who isn't being charged, today's four members, today's tasks, and who wrote back | Kilo, GymMaster and the Team tab, read each time somebody asks |
| `member_cards` | A card for every member who can be on the list today, to choose from | Kilo, GymMaster, our own records |
| `member_picks` | Saves the four of the day, once, and later who gets a place that came free | Writes to our own database (`retention_member_pick`) |
| `member_off` | Takes a member off the list until they are put back, with why, and puts them back | Writes to our own database (`retention_member_off`) |
| `task_picks` | Saves the three tasks of the day for each founder whose tasks are on the list, once | Writes to our own database (`team_task_pick`) |
| `member_story` | One member's whole story: money in both GymMaster accounts, classes, messages, notes, tasks | Kilo, GymMaster, our own records |
| `call_list_history` | The leads on it over time: how it was at any moment, who came on and left, where they went, what was done with them, and what is known about each | Kilo's log of every card, read when somebody asks, with the lead record |
| `sales_scorecard` | What the process asked for and what happened, by day, week or month, back to October 2026 | Lead record (up to an hour old) |
| `lead_insights` | Why leads join or don't: where they stop, what they ask about, class times, whether calling pays | Lead record |
| `lead_note` | Saves a note about a lead in Kilo, after a yes to the exact words | Writes to Kilo |

What is about leads comes from one page, `/api/agent/sales-process`, what is about members from
`/api/agent/member-list` (both read only). What is missing in Kilo, notes
included, is in `lead_fixes`.

## What was agreed

- **A new lead gets two calls a day for three working days**, one in the morning and one in the
  afternoon, until they are in touch. After that the automatic texts go on and a call is optional.
- **Everyone who writes or rings gets an answer** in that half of the day.
- **The board in Kilo is the list** (December 28, 2026, below). Our rules follow the board and not the other way around.
- **After every visit there is a call** the next working morning, whether they came, didn't show up
  or cancelled. An early class (6 or 7 AM) is called the same morning.
- There is a morning caller and an afternoon caller. Who that is isn't written down anywhere in the
  system: the scorecard goes by the half of the day.
- **A talk on the phone and a visit get a note**, and whoever closes a card says why ("Notes" below).
- It counts from Monday, December 28, 2026. What the scorecard shows before that is where it
  started from, not something anyone failed at.

## The list

For leads there is one rule: **the open cards in Day 1, Day 2, Day 3 and Needs Human Today, as Kilo has them the moment somebody asks.**
Nothing is saved, ranked, added or left out, and there is no list anywhere else. It replaced two lists of our own on December 28, 2026 (the call list with its order, and the shift thread
with its texts at 8:45 AM and 1 PM): they were made twice a day by rules of ours, so they said something else than Kilo
within the hour.

- **Done for today** (December 29, 2026), by the calls and texts Kilo has:
  - Day 1, 2 and 3 need **a call**, picked up or not. When nobody picked up in the morning they are open again at noon,
    until the next call or until they are in touch.
  - Needs human needs **a call or a text**, once a day.
  - Whoever writes or rings after that is **open again** until somebody answers. The next morning everybody who is still in
    the column is.
- **It is always the same text** (December 30, 2026; there was a picture before), with a line for each column somebody was in
  today: "🔲 Day 3: 3 leads", "🔲 Day 3: 2 of 3 done", "✅ Day 3: 3 leads, all called" ("all contacted" when some only got a
  text). Who they are is told when somebody asks.
- **A column nobody was in today isn't on the list**: a tick there would look like work done. The same when Kilo moved the
  last ones on by itself and nobody was in touch with them. With nobody in any of the four it says "Leads: none today".
- **A call from someone's own phone** isn't in Kilo, so that lead stays open.
- **A name is written "Ada O."**, on the list and in an answer: the first name in full, of the last one only the letter.
  The whole last name only when two people would read the same, or when somebody asks for it.
- **An abandoned or lost card** stays in its column in Kilo, and is nobody to call: only open ones count.
- **A column is only left out when it was looked at.** Kilo says how many cards there are; when it sends fewer,
  doesn't answer, or one of the four columns has another name, there is no list and the answer says why.
- **Not on it:** Awaiting Manual Response, visits, tasks in Kilo and new leads without a card. Members and the founders' own
  tasks come under the leads, by rules of their own (next sections).
- **Beside it:** the lead record tells more about somebody on the list (`lead_followup`, view story), and never who is on
  it. It can be an hour old; the calls and texts of whoever has something new are read again with the list.

Who is on it is in `sales-process/board.ts`, what is done in `day-lines.ts`, the read in `lead-record/fresh.ts`.

**Every part counts what is done** (December 29, 2026): what there is to do while nothing is done yet ("6 leads", "5 to do", "3 to
do"), then "5 of 6 done", "2 of 5 done", "1 of 3 done". For the members it is the ticks under the heading, so payments that are clear
count as one. A task that is off for today isn't counted.

## Members on the list

Agreed on December 28, 2026. Under the leads: **the lines about money**, **four members to reach out to today**, and **who wrote
back and who didn't**.

- **Payments** is one item by a fixed rule: everybody who owes money right now, on one line, the most owed first ("Payments: Ada
  $426, Ben $112 (texted Wed 12:50 PM)"). It is read each time, like the leads: a card refused at noon is on it at noon. With
  nobody left it says "clear". Who owes is decided by the one rule in the next section.
- **Not being charged** (January 1, 2027) is a second item, there only when there is somebody: their sign-up was never finished,
  so GymMaster runs none of their bills.
- **➖ Off since yesterday** says for one working day who came off the payments line and how: paid, settled, bill cancelled, or on
  hold to a day. It is nothing to do.
- **The time behind a name** (December 30, 2026) is the last there was between us: when one of us texted, called, talked or
  emailed, or what they answered when that came later ("wrote back Fri 9:12 AM"). **Nobody leaves the line for writing back**
  (January 1, 2027; until then a reply took them off for a day): only paying, a cancelled bill, a hold or a founder does.
  - **A founder's word is enough.** "Just texted Ada about her payment" is saved with `outreach_log` (`retention_event`), because a
    text from their own phone never shows in Kilo. The time is when they said it: nobody can see when it was sent. Told on a
    later day, only the weekday stands there.
  - **In Kilo** it is the time of the message or the call. The nightly sync's copies in `retention_event` are left out: their time is the sync's.
  - The latest counts, and it stands there for seven days, so that a weekday means one day only. What was written before they
    owed anything was about something else and doesn't count.
- **The four** the assistant chooses, once, with the first list of the morning: it reads a card on everybody who is new (30
  days) or hasn't come for two weeks (`member_cards`) and saves its choice (`member_picks`). They stay all day. Whoever is on
  a line about money can't be one of them.
- **Done**, and ticked off, is one of the four who wrote back, talked to us on the phone or came to class. For somebody new it
  is enough that a person of ours wrote to them. A text without an answer or a class booked ahead is only said on the line
  (", texted", ", booked Wed"). Nobody can tick anyone off by hand.
- **Whoever wrote back or talked to us rests** for a week, and isn't one of the four then. Somebody quiet we texted or called rests
  too, until they answer or five days are over; then they can be one of the four again.
- **Wrote back** (reworked on December 30, 2026) tells who answered and who didn't, in six lines at most. Its heading counts the quiet
  members we got in touch with in the last five days: "Wrote back: 6 of 12 texted Mon". What was sent today counts from tomorrow
  on. Under it, in this order:
  - **❗ waits for our answer**, the longest first, until somebody answers, however long ago they wrote (up to 60 days).
  - **💬 wrote back**, on the day they write and the next; after a weekend or a holiday since the last working day. Five at most with
    those who wait, and the assistant decides which: it reads both sides of each talk and is told what counts most (a hurt or trouble
    in the family, money or the plan, why they stay away and when they are back). What our answer has settled is no highlight.
  - **⏳ hasn't answered**, quiet members only, by fixed rules: the lines that are left, whoever is away the shortest first, and the rest as one
    count ("2 more, away 2 months or more"). Off it once they write, talk to us, come to class, or five days after our last try. By the same number
    their card on the Member Retention board goes to No Reply.
  - **Who counts:** members who are new, quiet or on a line about money. A regular who writes is answered in Kilo and isn't on the
    list; the assistant can tell when somebody asks. Leads are never in it.
  - **Our answer to somebody isn't reaching out:** only a first word to somebody who hadn't written in the week before is. Whoever came
    back to class since then still counts in the heading.
  - Always there, with "Nobody yet" or "Nothing new". In full, private matters too, in the assistant's words from theirs. Hearts,
    pictures and automatic messages don't count.
- **Taken off by a founder** (December 30, 2026): "take Ada off the payments" is saved (`member_off`, `retention_member_off`), so it
  holds for every list from then on, however it is asked for. It works for the payments line and for the four, and **lasts until
  somebody puts them back**, also when they owe more by then. Whoever stops being a member is gone from the list by that alone.
  - **One of the four taken off** leaves a free place, and the assistant picks somebody else at once. The other three stay. Put
    back before that, they are one of the four again; after it, they can be chosen the next morning.
  - **It counts everywhere** (January 1, 2027; before it was about this list alone): they don't count as owing on the Payments tab,
    in the brief or in an answer either. GymMaster goes on charging them: nothing changes there.
  - **Why is asked for once**, when something is unpaid or isn't charged, and can be told later. It is what the Payments tab says
    about them: 'Taken off the sales list: "..."'.
  - **A lead can't be taken off here:** Kilo is the truth for leads, so they leave when their card moves.
- **Left out:** staff, trials, whoever isn't a current member.
- **When members can't be read** the leads go out all the same, and the list says so. When what was picked can't be read,
  the payments line is there all the same and nobody is picked again.
- The Kilo board "Member Retention" follows every hour between 5 AM and 4 PM (`/api/cron/kilo-retention`). The list doesn't
  read that board: it goes by the messages and visits themselves.

The rules are in `member-list/facts.ts` (money: `payments/rules.ts`), what a card and a story say in `cards.ts`, the wording of the list in `list.ts`, the
reads in `gather.ts`, and what the assistant is told in `mcp/look-ups/sales-list.ts` and `member-list.ts`.

## Payments: one rule for every list

Agreed on January 1, 2027, because the Payments tab on /kpi, the sales list and the assistant's answers each had a rule of their own
and named different people. Now all of them go by `payments/rules.ts`, and so do the morning brief, the groups for texts, the KPI
page in Notion and the daily record.

- **Who counts as a member:** everybody on the last finalized list, plus anyone new who has **signed up or paid** for a plan, either
  one. A drop-in pays for a class and not for a plan. Whoever a founder took off stays off: marked lost, left out of a month by
  hand, or taken off the sales list. (`live-roster.ts`)
- **Owes** is a charge that isn't paid in the new GymMaster account, charge by charge. GymMaster's own balance isn't used: it says $0
  during a hold and when a sign-up was never finished. A charge of today counts once the card was refused, else from tomorrow. The
  old account's bills that were never sent don't count.
- **Not being charged** is somebody whose sign-up was never finished: GymMaster doesn't run their bills.
- **On hold:** off every list until the hold ends, and back then if something is still unpaid.
- **Refused, and nothing is owed any more:** not flagged. A label behind the name says what happened, "Settled Dec 31", "Bill
  cancelled Jan 2", and the name opens to the story of the last three months.

**The Payments tab** (Retention on /kpi) has a row for everybody on the finalized list and, below it, whoever isn't on it and has
signed up or paid. Under the name stand the plan and its price, beside it the next charge and the charges of three months. It is
saved every half hour. What a founder sets by hand shows at once: somebody taken off or put back, the reason, a correction of a
month, a month closed. When GymMaster doesn't answer in full, the saved list isn't replaced: none is made from half an answer.

**When a month is closed** the review names what somebody owes beside "Mark lost" and among the lost, so that nobody who owes comes
off the list by accident.

## Tasks on the list

Agreed on December 29, 2026: a section of its own between the members and Wrote back, "Tasks (Dana): 3 to do, 7 open", for the
tasks a founder has on the Team tab. Tasks about leads in Kilo aren't among them.

- **Whose:** the founders named in `LIST_TASKS_OF` in Vercel, by first name, with a comma between two. Without it there is no
  such section. A change takes a new deployment.
- **The three** the assistant chooses, once, with the first list of the morning and after the members: `call_list` gives it everything
  that founder has open and how to choose (due today first, then what is late the longest or what others wait for), and it saves
  its choice with a short name for each (`task_picks`). They stay all day and none is added. What isn't done goes back to the
  others, and can be chosen again the next morning.
- **The task itself is the truth.** Only the choice is kept (`team_task_pick`); whether it is done and when it is due is read from the
  task each time, and written on the list by fixed rules: "due today", "9 days late", "3 weeks late".
- **A task renamed in the chat** gets its full new name on the Team tab and a new short name (4 words at most) on the day's list
  (`task_update` with `list_name`).
- **✅ is only for done**, through an assistant or on the Team tab. **➖** needs nothing more today without being done: moved to a later
  day, handed on, or dropped.
- **"Show all tasks"** is `tasks` with a person: numbered, to be answered by number ("1 and 7 done").
- **When tasks can't be read** the rest goes out all the same, and the list says so.

The rules and the wording are in `team/task-list.ts`, the reads and the saving in `team/task-picks.ts`, what the assistant is
told in `mcp/look-ups/sales-tasks.ts`.

## The list over time

Asked for on December 28, 2026: what did it look like at 9, what got done, who left it. Kilo writes every move of a card into
the lead's conversation, so the board can be worked out as it was at any moment, by the same rule as the list. Nobody has to
take a snapshot. It goes back to December 21, 2026, and at most 31 days are answered at a time.

- **At a moment** a card stands where its last move put it. What Kilo's log doesn't go back to is taken from the column a
  card came from. Off the list is: another column, or marked Abandoned, Lost or Won, or the card is gone from the board.
- **The counts add up:** on it at the start + came on - left = on it at the end. Whoever left and came back in that time counts
  once, as still on it.
- **Left doesn't mean reached.** Kilo moves cards to Day 2, 3 and 4 by itself. So it says how many left without a call or a
  message from us that day, and how many had none from the day they came onto the list. A call from someone's own phone isn't in Kilo.
- **With each lead** comes what the lead record knows: source, wants, how far they got, visits, what they brought up, whose
  word was last. Never their words, and never who of us did what.
- **How fresh:** the board and its moves are read when somebody asks. The hourly job keeps each lead's moves in the record
  (`log.moves`), so only those whose card or conversation changed since are read again (`lead-record/fresh.ts`). Visits, tasks
  and notes are as the hourly job left them.
- **When a conversation can't be read**, the answer says for how many leads. The board still says where their card is.

The rule is in `sales-process/history.ts`, the answer in `historyView` in `views.ts`.

## What counts in the scorecard, exactly

**The two halves of a day.** What comes in before 11 AM belongs to that morning, before 4 PM to that
afternoon, anything later to the next working morning. A call before noon is a morning call.
Weekends and holidays aren't working days: New Year's Day, Memorial Day, July 4, Labor Day,
Thanksgiving and the Friday after, Christmas Eve and Christmas. A lead of a Saturday has their
first day on Monday.

**In time** means done in the half-day it was due, or before. Later counts as "later", and the
scorecard says how many of those were the same day. What was done comes first and the reasons not to
do it second: a call that got someone to join was made, and someone who joined before anyone called
was nobody's miss.

- **New lead:** any call counts until they are in touch, answered or not. A text doesn't: it is
  shown as "only written to". Ringing again within 10 minutes is one call. Someone without a number
  isn't in the scorecard.
- **Answer:** a text, a message or a call back. Several messages back and forth in one half-day are
  one answer. Someone who comes in has been answered. The text Kilo sends by itself some two minutes
  after a missed call is none, though a login signs it: they wait until a person calls or writes.
- **Visit:** a call. Someone without a number can be written to instead. A no-show can be rung from
  the start of the class. Two visits in one morning's calls are one call, about the one they came
  to. No call is due when they joined, said no or had the next visit booked by then. After 7 days a
  call isn't about the visit any more. GymMaster doesn't say when a class was booked or called off.
  What nobody knows is never a miss.

**What needs an answer.** Thanks, "ok", a goodbye, a heart, a shared post and a "C" for a confirmed
visit don't. A clear no doesn't either. A message that may be a no ("not right now", "I found another
gym", a bare "no") isn't in the scorecard. Anything the rules
can't place needs an answer: better read twice than a lead nobody got back to. The word lists are in
`lead-record/words.ts`.

**Picked up, or only a voicemail.** Kilo has the same word for a talk and for a voicemail we leave. So a
call of ours counts as a talk from half a minute on, unless we wrote right after it (within 30 minutes) as
one does when nobody picked up: "I just gave you a call", "call me back", "what time is good to connect?",
"our call got disconnected". Two minutes or more is a talk whatever we wrote: nobody leaves a voicemail
that long. Without this, somebody who only got a voicemail would drop off the two calls a day. The words
are in `NOT_REACHED` in `lead-record/facts.ts`. Calls of theirs say how they ended: our voicemail (listen
to it first), picked up and over within half a minute, or rang out.

## Notes

One free line, by whoever knows it: what they said, what holds them back, what comes next. On the Notes
tab in Kilo or as a comment in the conversation. In both places it counts once.

| What | When it is missing | Where it shows |
|---|---|---|
| A note after a **talk on the phone** | At the end of that day. Not after a voicemail or a call nobody picked up | `lead_fixes`, scorecard |
| A note after a **visit** | At noon of the next working morning, the time to call about it (the same morning after a 6 or 7 AM class). Not after a no-show. Whoever calls writes it, and asks the trainer when the lead doesn't pick up | The same |
| A **reason** for closing a card | At the end of that day, if they ever talked to us or came. Who never answered needs none | `lead_fixes` |
| A **task** with a day | At the end of that day, when the last note says there is something still to do, or the card was closed as "Waiting for the bigger gym" or "Not right now". Not when we were in touch on a later day, they booked, or there was a task for it | `lead_fixes` |

- **Anyone's note will do.** The scorecard counts mornings and afternoons, never people.
- **From Monday, December 28, 2026.** Open leads from before who talked to us or came and have no note at
  all are a list of their own (`no_note_yet`). Only a missing task is told of from before too, as long as the
  lead is open: it is still to be done. Nobody is asked to go back over cards closed before then.
- **What isn't a note:** what came over with leads from Costa Mesa, and what was put in by the hundred when
  Kilo was set up and tidied ("Status review", "Added manually"). A lead's page shows it as "copied note".
- **What is kept:** when a note was written, by whom, whether something is still to be done, and a closing
  reason. The words stay in Kilo and are read from there when someone asks, without phone numbers and
  mail addresses. A note saved through an assistant isn't kept in our own logs either (Langfuse, where every
  answer goes, does have it).
- **Nobody is called because of a note.** A task does that.
- When a tab couldn't be looked at since, nothing is said to be missing.

**Closing reasons.** Our hours don't fit; Price; Too far; Chose another gym; Waiting for the bigger gym; Not
right now; Not a real lead; No reason given. The one picked in Kilo counts. When Kilo doesn't ask for one,
the closing note begins with it: "Price. Too much for twice a week".

**Not a real lead** as the reason takes them out of every count and list, unless they joined, until the card is
opened again or a later note gives another reason. An
assistant that read their messages and thinks so only puts them in `lead_fixes` for a person to decide.

**Where they came from** is asked by whoever has the first talk, and typed into the contact's Source in Kilo:
Instagram or Facebook ad, Instagram, Google, friend or member, walked by, Costa Mesa.

**Saving a note through an assistant** (`lead_note`). It can only add. Asked once, it shows the lead and the
exact words and saves nothing; it saves when asked again with the code it gave for exactly those. The note
begins with who said it, because every assistant uses the same login in Kilo: "Dana: Liked the class, wants
to start in January. (saved through Grok)". It counts as that person's note.

## Insights

**How it stands** puts every lead in one place: joined, waiting on us, said no or opted out, said not now
or trains elsewhere, a visit booked, heard from this past week, went quiet (7 days without a word from
them), never answered us, or nobody reached out by hand. "Not now" goes by the last thing they said,
whatever we wrote after it, until they ask something, speak with us, book or come in. It is apart from a
no, because a person can try those again later.

**Tried again** is asked of those who went quiet or never answered: on how many days somebody wrote or
rang by hand since they were last in touch, or since their last visit. The rest of that same talk (12
hours) isn't another try. Neither is an answer they were waiting for, however late it came; for someone
who never said a word that is our first message or call. Nor is a word back when they called off a visit,
or a text that never arrived. Automatic texts don't count. `tried_again = no` names everyone nobody tried
again, with a link to each.

**The old list**, put into Kilo all at once in October, isn't in these counts, because nobody knows when
those people came in. `old_list` names them.

**What they wanted** is what they booked, ticked or named themselves; the ad's tag only when that
leaves it open. Someone can want two things. **What they brought up** is counted from their own
words: hours, price, contract, distance, a free day, equipment, the build-out, an injury, their kids.
"In the last thing they wrote" means just that: a hint, not the reason. For the reason, Grok reads
those few leads (`lead_pages` takes the same group) and saves what it found.

**Class times** count people, not visits: which hours and days leads book, come to, and join from
(their last visit before the first payment). By class time and not by trainer, because GymMaster has
only one trainer on it.

**Calling** compares only leads older than 10 days, by what they got in their first half-day before
they were in touch themselves. It shows what happened, not what a call does by itself: a busy week
has fewer calls and other leads.

## What it can't see

- A call from someone's own phone. Only calls through Kilo are there.
- Whose turn it was. So the scorecard is by morning and afternoon, never by person.
- What was said on a call, unless somebody writes a note: Kilo has no transcripts.
- Where a card stood in the past, or when a star or task was set.
- Callers who aren't in Kilo as a lead (`lead_fixes`, kind `call_to_return`, has them).
- Costa Mesa. Kilo is Anaheim's.

## For reminders, later

Nothing is sent to anyone now. Two answers are made to feed something that does:

- `call_list_history` with `format: json`: `snapshots`, the counts, `leftTo`, `work`, `days` for more than one day, and `people` with their `path`, `touches` and `lead`.
- `call_list` with `format: json`: the four columns, and in each the leads with `kiloId`, `name`, `since` and `url`.
- `lead_fixes` with `format: json`: every entry in `fixes` has a `key` that stays the same for as long as it
  is the same thing to put right, so a routine that keeps the keys knows what is new.

## Changing something

- **How many days, hours or weeks:** the numbers are at the top of `sales-process/half-days.ts`,
  `duties.ts` and `insights.ts`. Nothing is saved, so a change applies back to
  October the next time someone asks.
- **What needs an answer, or a topic:** `lead-record/words.ts`. **What tells a voicemail from a talk:**
  `NOT_REACHED` in `lead-record/facts.ts`. After either, raise `RULES` in `facts.ts` by one, so every
  conversation is read again on the next run. Until then the answers go by the last reading.
- **What is a note, a promise or a closing reason:** `lead-record/notes.ts` (raise `RULES` too). **When a note is
  due:** `sales-process/notes-due.ts`.
- **Whose tasks are on the list:** `LIST_TASKS_OF` in Vercel. **How many:** `PICKS` in `team/task-list.ts`.
- **Tests:** `src/lib/sales-process/*.test.ts` and `src/lib/lead-record/words.test.ts`.

## Where notes started: December 1 to 25, 2026

With the same rules, before anyone worked to them: 16 of 27 talks on the phone had a note that same day, and 1
of 13 visits had one by the next working noon. Five open leads were left with no note at all.

## Where it started: October 21 to December 24, 2026

| | Morning | Afternoon |
|---|---|---|
| New-lead calls made in time | 6 of 252 | 99 of 288 |
| People answered in time | 135 of 163 | 101 of 112 |
| Visits called the next working morning | 6 of 57 (31 more later) | |
| Calls made | 17 | 281 |

October 21 is the day of the first call made through Kilo.
