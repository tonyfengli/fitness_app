# The sales process: who to call, how it went, and why leads join or don't

What the founders agreed about following up with leads, turned into fixed rules on top of the lead
record ([GYM-HISTORY.md](GYM-HISTORY.md)). Built December 25, 2026. No AI decides anything here,
nothing is sent to anyone, and nobody has to type anything new: it reads what happened in Kilo and
GymMaster.

| Grok's tool | Answers | Data |
|---|---|---|
| `call_list` | Who to call this morning or afternoon, in order, and why | Live |
| `sales_scorecard` | What the process asked for and what happened, by day, week or month, back to October 2026 | Lead record (up to an hour old) |
| `lead_insights` | Why leads join or don't: where they stop, what they ask about, class times, whether calling pays | Lead record |

All three come from one page, `/api/agent/sales-process` (read only).

## What was agreed

- **A new lead gets two calls a day for three working days**, one in the morning and one in the
  afternoon, until they are in touch. After that the automatic texts go on and a call is optional.
- **Everyone who writes or rings gets an answer** in that half of the day.
- **After every visit there is a call** the next working morning, whether they came, didn't show up
  or cancelled. An early class (6 or 7 AM) is called the same morning.
- David makes the morning calls, Richie the afternoon ones. Confirming a visit is Richie's, and
  optional.
- It counts from Monday, December 28, 2026. What the scorecard shows before that is where it
  started from, not something anyone failed at.

## The order of the call list

Everyone is on it once, at the first of these that fits. Any other reason is printed behind it.

| | Who | On it until |
|---|---|---|
| 1 | New leads on their first three working days. Their first day comes before the second and third | This half-day's call is made; or they write, pick up, book or join |
| 2 | Whoever wrote or rang and waits on us, if their last try is from the last 14 days (also callers without a name, and people writing from a second contact). Then cards in "Needs Human Today" or "Awaiting Manual Response" nobody touched since they got there | Someone gets back to them |
| 3 | A visit to follow up in this half-day | Someone called |
| 4 | Visits of the past 7 days not reached yet | They pick up, write or book again |
| 5 | Starred in Kilo | Once a day |
| 6 | Tasks in Kilo due today or earlier | Someone has been in touch since the task's day |

Beside the list: visits still to come today and tomorrow, people past their three days without a
word, cards to move on, tasks to tick off, and how many wrote or rang longer than 14 days ago and
never got an answer.

Nobody is on it who joined or isn't a lead. Two others only when they made the move themselves:

- **Someone who said no:** when they asked for something, rang or came in after it, when their card
  was put in a column for a person more than an hour after it (Kilo moves cards by itself right
  after a message), or when a task in Kilo says to get in touch.
- **Someone who opted out of texts:** when they rang. The list says to call and not to write.
  Someone whose texts don't arrive (a landline) didn't ask for anything: Kilo turns their texts off
  by itself. They are called like anyone else, and the list says our last text didn't arrive.

## What counts, exactly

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
  isn't in the scorecard, and is on the list until somebody writes to them.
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
gym", a bare "no") is on the list marked "may be a no", and isn't in the scorecard. Anything the rules
can't place needs an answer: better read twice than a lead nobody got back to. The word lists are in
`lead-record/words.ts`.

**Picked up, or only a voicemail.** Kilo has the same word for a talk and for a voicemail we leave. So a
call of ours counts as a talk from half a minute on, unless we wrote right after it (within 30 minutes) as
one does when nobody picked up: "I just gave you a call", "call me back", "what time is good to connect?",
"our call got disconnected". Two minutes or more is a talk whatever we wrote: nobody leaves a voicemail
that long. Without this, somebody who only got a voicemail would drop off the two calls a day. The words
are in `NOT_REACHED` in `lead-record/facts.ts`. Calls of theirs say how they ended: our voicemail (listen
to it first), picked up and over within half a minute, or rang out.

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
- What was said on a call: Kilo has no transcripts.
- Where a card stood in the past, or when a star or task was set.
- Callers who aren't in Kilo as a lead are on the list, but not in the scorecard.
- Costa Mesa. Kilo is Anaheim's.

## For David's task list, later

`/api/agent/sales-process?view=calls&half=morning` is made to feed it: `for` (day and half), `people`
in order with `kiloId`, `name`, `spot`, `reasons`, `url`, and the lists beside it. How his list looks
is still to be decided; nothing is sent to him now.

## Changing something

- **How many days, hours or weeks:** the numbers are at the top of `sales-process/half-days.ts`,
  `duties.ts`, `call-list.ts` and `insights.ts`. Nothing is saved, so a change applies back to
  October the next time someone asks.
- **What needs an answer, or a topic:** `lead-record/words.ts`. **What tells a voicemail from a talk:**
  `NOT_REACHED` in `lead-record/facts.ts`. After either, raise `RULES` in `facts.ts` by one, so every
  conversation is read again on the next run. Until then the answers go by the last reading.
- **Tests:** `src/lib/sales-process/*.test.ts` and `src/lib/lead-record/words.test.ts`. On December 25 every
  working half-day since November 2 was also replayed twice, with only what was known at that moment.
  Whoever the scorecard counts was on the list then: 981 of 986. The other five hang on a visit that was
  booked or struck out later.

## Where it started: October 21 to December 24, 2026

| | Morning | Afternoon |
|---|---|---|
| New-lead calls made in time | 6 of 252 | 99 of 288 |
| People answered in time | 135 of 163 | 101 of 112 |
| Visits called the next working morning | 6 of 57 (31 more later) | |
| Calls made | 17 | 281 |

October 21 is the day of the first call made through Kilo.
