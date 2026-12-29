# Texting people from the gym's number

An assistant can text people through Kilo for the founder it works for: one person, several, or a group. Built
December 28, 2026 for bubbz, Richie's assistant. Only bubbz has these tools. Grok and Muse don't. bubbz has every
other gym tool as well, and acts as Richie in them.

**Not live yet.** Nothing can be sent until the steps under "Going live" are done.

| Tool | Answers |
|---|---|
| `text_audience` | Who a group is, and who in it can't get a text and why. Sends nothing |
| `text_send` | Shows who gets which words. Sends them after a yes to exactly that |
| `text_replies` | Who wrote or called in, what they said, whether anyone got back to them, and how the last text went |

## What was agreed

From the requirements bubbz wrote for Richie and the answers of December 28, 2026.

- **Everybody can be texted:** leads, members and the team.
- **Leads and members from 9 AM to 8 PM.** The team at any hour.
- **A yes every time**, to the people and to the words. A yes is good for one send.
- **Only from 714-902-2495.** Kilo has a second number, 714-410-6295, that must not be used. Nobody can pick a number here.
- **Nobody new is added to Kilo.** A new contact there gets a call and a text by itself.
- **No text with a blank in it.** `[Day]` or `{nickname}` stops the whole text. Someone a blank can't be filled in for gets nothing, and is named.
- **Cards stay where they are.** The tool moves none, and says so when Kilo moved one.
- **Replies go to the founder**, who decides what to write back. The assistant answers nobody by itself.

## How a send goes

1. Asked without a code, it shows who gets it, who doesn't and why, and the exact words. Nothing is sent.
2. It adds what somebody should know before a yes: who was taken for a name that isn't a whole name, who got these words
   already or may have, who told us they aren't interested, who waits for an answer that this isn't.
3. After a yes the assistant asks again with the code it got. The code covers every name, number and word, and is good
   that day only. If anything changed, or one of them wrote in between, it is shown again.
4. Everybody is written down before the first text goes out (table `text_message`), so nobody gets it twice.
5. Of a group, one person from every column on the sales board goes first, and the next one there when that text doesn't
   arrive (four at most). The rest isn't sent when one of those cards moves, when a text left from another number, or when
   that couldn't be seen.
6. The answer says who got it, who didn't, and whether it arrived. A long list goes on after the answer: `text_replies` has the rest.

## Who a group is

Groups are put together from filters: status, column, tag, plan, payment, appointment, the day they joined, days since the
last class, days waiting for us, and more (`lib/texts/audience.ts`). A new idea needs no new code. A filter, column or tag
that doesn't exist is an error, never a bigger group. Left out of every group, and named:

- texts switched off in Kilo, or they texted STOP. Off on one contact is off for every contact with that phone
- no phone number a text can go to
- they said they aren't interested, or somebody with the same phone did, or what they last wrote can't be read just now (by
  name they can still get one, and it is said first)
- a filter can't be told for them, for example because their card couldn't be checked
- a second contact of the same person, the same phone number twice, or the phone of somebody who was left out
- the phone number or email address of a member with another name: a family on one phone
- they got the same words in the last 24 hours, or may have, on any phone of theirs. Whoever's text didn't arrive can get it again

A list that can't be read, or only half, is an error. It never sends to half a list. One send goes to 200 people at most.

**The day somebody joined** is the first day GymMaster has for them, also when they left and came back. The lead record's day
won't do: for a member who was put into Kilo later, that is only their first payment since. A group by that day
leaves out whoever left since, unless it asks for former members.

## What counts as an answer

Kilo puts no name on a text that comes this way, so it would look automatic. The gym app fills in the founder it was sent
for wherever it reads messages: lead record, sales list and retention board.

A text to one person counts as our answer to them, and so does one to people picked because they wait. In any other text
to several people, whoever waits for an answer still waits: they would be forgotten otherwise. The preview names them. A
lead who had the last word before a greeting stays on the morning brief, question or not. A greeting to a group counts as
getting back to nobody.

## When Kilo doesn't do as told

- **It refuses one person:** they are named with Kilo's reason, and the others go on. After five in a row it stops.
- **It doesn't answer:** the text is looked up in Kilo and never sent again on a guess. If it can't be found yet, the answer
  says it may have gone out. It is looked up again two minutes later.
- **8 PM comes halfway:** the rest gets nothing and is named.

## Going live

In this order. Each step needs Tony.

1. Push the code. Then, in the main checkout, `git pull` and `pnpm db:push` for the table `text_message`. Not from a branch:
   the push would drop a new table that only another branch has. Until the table is there nothing is sent, and everything
   else works as before.
2. In Kilo: Settings, Private Integrations, "OpenClaw", switch on `conversations/message.write`.
3. In Vercel: `BUBBZ_MCP_KEY`, a key of its own, 32 characters or more. Whoever has it can text in Richie's name.
4. In Vercel: `KILO_TEXTS_TO` with the Kilo id of one test contact. Only that contact gets texts, and everything else can be
   shown and not sent. When the test is done: `everyone`. Empty or gone = switched off again.

**What the first text has to show**, because it can't be known before:

- It leaves from the 902 number and arrives.
- **Whether Kilo moves the card, and how fast.** After a text typed by hand, Kilo moves most cards from Awaiting Manual
  Response, Day 1, Day 2 and Day 3 to In Communication, and its own texts start there. The test contact needs a card on the
  board for this. We look for about 12 seconds, so a slower move would be missed.
- It counts as Richie's in the lead record.

## Not built

Saved texts (Class Confirmation, after a voicemail, after a trial) and texts that go out at a set time. Saved texts need
`locations/templates.readonly` in Kilo.

## Where it is

`lib/mcp/changes/texts.ts` and `text-replies.ts` are the tools. The rules are in `lib/texts`: `audience.ts` who a group is,
`list.ts` who gets a text and why not, `words.ts` the blanks, `send.ts` the sending, `report.ts` how it went, `store.ts` the
record, `kilo-text.ts` the only place that sends one, `people.ts` where the facts about everybody come from. Neither the words
nor a phone number is kept in our database or in Vercel's log: Kilo has them. The trace in Langfuse has both, as for every tool.

The tests run on a made-up gym (`lib/texts/test-gym.ts`) with no network. After a change to `store.ts`, try it on a
throwaway Postgres too (PGlite): two sends at once, a send that was cut off, a database that hangs, and the table missing.
