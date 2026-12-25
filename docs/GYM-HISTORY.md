# Gym history: the daily record and the lead record

Two records that fill themselves, so a question about the past is a look-up instead of an
investigation. Built December 24, 2026. Fixed rules only: no AI runs to keep them, nothing is
sent to anyone, and nobody has to type anything new. The sales process is built on top of it:
[SALES-PROCESS.md](SALES-PROCESS.md).

- **Daily record:** every member as they stood at the end of each day. Prices, next charges,
  balances and cards have no history in GymMaster or Stripe, so a day that isn't saved is gone.
- **Lead record:** how far each person who showed interest really got, worked out from what
  happened (messages, calls, appointments, visits, payments), not from the sales cards.

`/api/cron/history` runs every hour at a quarter past, from 4 AM to 10 PM Pacific. It reads
Kilo, GymMaster and the saved billing list, and writes two tables: `retention_member_snapshot` and
`lead`. The third, `lead_reading`, is written by the `lead_answers` tool.

## Why not the sales cards

On December 24, 211 of Kilo's 435 contacts had no card on the sales board (181 never had one, 30
had theirs deleted), and a card says what someone remembered to move it to. The messages, the
calendar, GymMaster's visits and its payments are there either way.

## What counts as each step

| Step | It counts when |
|---|---|
| Came in | Kilo got the contact. They belong to that month, whenever they book or join |
| We reached out | A person on our side wrote or called. Automatic texts don't count, nor the one Kilo sends after a missed call: it is signed with a login, so it is told apart by its words within five minutes of the call. A reply typed in Instagram or Facebook itself does (Kilo doesn't say who sent it) |
| Talked to us | They wrote, or spoke on a call of 30 seconds or more, or left a voicemail. Not a call of ours under two minutes after which we wrote as one does when nobody picked up ("I just gave you a call", "call me back"): that was a voicemail |
| Booked | An appointment in Kilo's calendar, or a class booking in GymMaster |
| Showed up | An appointment marked "showed", or a class they came to (Booking, Showed and Showed late, as everywhere else). When Kilo and GymMaster have the same visit (within 45 minutes) and disagree, Kilo's mark counts: GymMaster leaves "Booking" or "Showed late" on classes nobody looked at. Only its plain "Showed" is stronger, because someone checked them in. A class of today counts once it is marked or the day is over |
| Joined | The first membership payment since they came in. If another member pays for them: the end of the finalized month they came onto the member list |
| Still a member | Joined, and still on the member list. Someone whose pass ran out has left; someone whose plan starts later hasn't |

Booked, showed up and joined each include the ones after them. Reaching out and talking don't:
someone can book online without either.

**Close to the day:** a visit or first payment up to 14 days before Kilo got them is still
theirs (the desk adds people after they walk in).

**A member already:** on the finalized member list from before those two weeks, or paid since
it, and still on the list when they came in. Someone who had left by then is a lead like any
other: they came back.

**Not a lead, and shown with the reason:**

- test contacts (named so, or whose first message is just "test"), automatic notices, the gym's own
  accounts, sales pitches
- people on Instagram who only shared a story or a picture and never wrote a word
- members already, and members the gym app put into Kilo itself
- people who ticked only Costa Mesa
- callers with no name who only ever rang (they still show up as calls to return)
- the second contact of the same person: the first one counts
- anyone whose card a person closed in Kilo as "Not a real lead", also when they came in (for a job, say),
  but not when they joined; until it is opened again. An assistant
  that read their messages and thinks so only puts them in `lead_fixes`: they count until then
- contacts Kilo doesn't have any more, and someone new whose messages couldn't be read yet (the
  next run settles that)

Otherwise whoever came in or joined is a lead, whatever they wrote or ticked first.

**An old list:** 15 or more contacts inside ten minutes were loaded, not coming in (93 on
October 13, 83 of them people who can be counted). They are counted apart, because nobody knows
when they came in, and stay apart when part of the list is deleted in Kilo.

**Matching to GymMaster:** by the member number Kilo has, then phone, then email, then a full
name only one person has. A phone or email that two people share goes to the one with the
contact's name. Someone entered again in the new GymMaster account and never linked to their old
record is one person.

## Next to the finalized member lists

The founders check the KPI Overview's list every month, so it is the yardstick: it says who was a
member already, who joined on another member's payment, and who is still a member. `lead_funnel`
also shows, for every finalized month, how many of its new members came in as leads, how many were
on the old list, and who was neither and why; and any lead who paid but never made a list. A name
there either never went through Kilo, or one of the two records is wrong.

## Reading what leads wrote, once

A lead's log is mostly automatic texts and system entries. `lead_pages` writes one short page
instead (about a twentieth of the size): the dates, the words people wrote and every note of ours, without
phone numbers or email addresses. The assistant picks its answers from fixed lists
(`lead-record/answers.ts`) and saves them with `lead_answers`. From then on "why aren't people
booking?" counts saved answers. Only a new message from the lead brings their page back, not one
from us, and not a note on their Notes tab. Messages and notes aren't stored; they are read from Kilo when a
page is asked for. Kilo has no transcript of calls.

**Waiting on us** means something of theirs still needs an answer. Thanks, "ok", a goodbye, a heart
or a shared post doesn't, and a clear "no" doesn't. A message that only might be a no does, and says
so. It ends when someone writes or calls, when they answer our call, or when they come in. The word
lists are in `lead-record/words.ts`; they also note what someone wants and brings up (hours, price,
distance...), never the words themselves. "Opted out" means out of texts: someone who only
unsubscribed from emails can be answered, and someone who opted out and then rings can be called.
Kilo also turns texts off by itself when one can't be delivered. That isn't opting out: they can
still be called, and the record says the last text didn't arrive.

## How far back

| What | From |
|---|---|
| Leads | October 9, 2026, Kilo's first day |
| Joins, losses, payments, holds | August 2, 2026 (worked out from GymMaster and the finalized months when asked) |
| The at-risk list | August 31, 2026 (visits before August 1 are unreliable) |
| Prices, plans, next charges, balances, cards | The day the job first ran |

Losses before the daily record are known by month, not by day. GymMaster doesn't say when a
class was booked: it counts from the first day the job saw it, or the day of the class.

## What keeps a bad answer out

- **The daily record** saves only with today's billing list, no GymMaster error, classes in the
  answer, and at least 90% of the member list. Saving again the same day replaces the day, but a
  plan, price, charge or card that couldn't be read this time stays as the earlier save had it. A
  run that began earlier and ends later changes nothing.
- **The lead record** needs visits and payments from the new GymMaster account, a member list
  brought up to today, and contacts, cards and conversations from Kilo. When more than a tenth of
  the contacts (and more than ten) are suddenly missing, Kilo isn't believed until it has said so
  for a day. What was known stays, and the next hour tries again.
- A conversation that can't be read keeps what it showed before, and stops nobody else's.
- The leads are saved before anything is asked about their tasks and notes. Kilo gives those one person at a
  time, for two minutes at most (41 seconds for 225 leads on December 25): first the leads who talked to us or
  booked, then the rest, the latest first. Who isn't reached keeps what was known before, and until when it was
  known, so a note is never called missing before somebody looked. The Notes tab is only read for those who
  talked to us or booked. What is kept of a note: SALES-PROCESS.md, "Notes".
- The two parts fail on their own. The run answers 500 when either failed (Vercel, cron logs).

## Changing something

- **A rule in `lead-record/facts.ts`, or one it takes from `kilo-leads-core.ts`:** raise `RULES`
  by one. Every conversation is read again on the next run (about 15 seconds for 355), and the
  rule applies back to the first lead.
- **A choice in `lead-record/answers.ts`:** no database change. Old answers stay as they were.
- **Run it now:** open `/api/cron/history` signed in as a founder.

## Where it is

| | |
|---|---|
| Job | `apps/nextjs/src/app/api/cron/history` |
| Lead record | `apps/nextjs/src/lib/lead-record`: `facts` rules, `words` what a message asks, `notes` what counts as a note and the closing reasons, `sync` reading and saving, `funnel` counting, `lists` the finalized lists, `page`, `answers`, `fixes`, `views` |
| Daily record | `apps/nextjs/src/lib/daily-record`: `store` saving, `changes` comparing days, `what-changed` the answer |
| Pages | `/api/agent/lead-record`, `/api/agent/what-changed` (read only) |
| Grok's tools | `lead_funnel`, `lead_pages`, `lead_fixes`, `lead_answers`, `lead_note`, `what_changed` |
| Tables | `packages/db/src/schema/lead.ts`, `packages/db/src/schema/retention.ts` |

The three tables hold names, so they are made with `enableRLS`: the website and the TV app carry
Supabase's public key, and that key can't read them. The gym app connects as their owner and can.
Keep it that way when a table is changed.

## Checked on real records, December 25, 2026

243 leads since October 9: 203 reached, 147 talked to us, 56 booked, 32 showed up, 12 joined, all
12 still members. All 435 contacts are accounted for: 243 leads, 83 from the old list, 109 left out
with a reason. (The first count, on December 24, said 281 leads and 37 who showed up. 38 weren't
leads: 23 had only rung without anyone picking up, and Kilo's automatic text after it looked like an
answer; seven sold something, seven had only shared a story, one was a test contact with visits of
its own. Four others had cancelled or not come, and only GymMaster's "Showed late" or "Booking" said
otherwise.)

Every new member on the finalized lists was found. October's 7: 2 leads, 4 from the old list and
1 with no matching contact in Kilo. November's 4: all leads, one of them a member who came back
after a hold.
