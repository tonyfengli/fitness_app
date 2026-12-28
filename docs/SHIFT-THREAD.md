# The shift thread: one text conversation through a sales shift

Whoever makes the calls gets one short text thread for a morning or an afternoon: who to call, what came
of it, what is left. An assistant (Grok) passes the texts on. Who is on the list, when something is sent,
the words, and what is saved are fixed rules in our code, so the same shift always gives the same texts.
Built December 25, 2026, from three stories Tony signed off. They are the tests:
`apps/nextjs/src/lib/shift/stories.test.ts`, word for word. After the first real morning, on
December 28, the list became the board in Kilo, because that is how the founders work through it, and the
first text a checklist with one line for each part of it.

**Real shifts are on for Tony alone** since December 25, 2026, on his yes; the first is Monday, December 28.
`REAL_SHIFTS_ON` in `lib/shift/thread.ts` set to false leaves only practice. The founders come after that, and need a
key each: today everything Grok does counts as Tony's.

| Grok's tool | Does | Changes |
|---|---|---|
| `shift` | Where the shift stands, what somebody wrote, what to send now. `picture`: the list as a picture. `format: json`: for Grok's routine | Only its own memory |
| `shift_save` | Takes what the caller told, asks what is missing, saves after a yes | Kilo notes, outreach record, own tasks. In a practice: only the practice |
| `shift_practice` | Plays a shift on an old day, with a clock moved by hand | Only the practice |

## A shift

9 AM to 1 PM and 1 to 5 PM on working days. Nobody is tied to one: it says "the afternoon caller".

| When | What is sent |
|---|---|
| 8:45 AM, or 1 PM | The checklist: a line for each column of the board, each member and each own task |
| A new lead comes in | "New lead just now: …". Not while the caller said they are busy |
| 90 minutes without a word | One question: what still waits for a yes ("Not saved yet. …"), else a call Kilo shows ("Saw your call with …"), else whoever is next |
| 90 minutes more | Who can't wait, and "say pass". After that nothing until the handover |
| 30 minutes before the end | What still waits for a yes, else what can't wait: now, or hand over? Only to somebody who has written |
| 15 minutes before the end | What is left is handed over |
| 5 minutes later, if nobody ever wrote | The founder is told, once |

The checklist, as it goes out in the morning and as it reads later the same day for who asks "what's left?":

```
Monday: 6 to do                     Monday: 5 to do

➖ Day 1: nobody                    ➖ Day 1: nobody
🔲 Day 2: 2 leads                   ✅ Day 2: 2 of 2 done
🔲 Day 3: 5 leads                   🔲 Day 3: 1 of 5 done
🔲 Casey: call, card declined, $148 🔲 Casey: call, card declined, $148
🔲 Riley: welcome call              🔲 Riley: welcome call
🔲 Jordan: text, last class Dec 5   🔲 Jordan: text, last class Dec 5
🔲 Needs human today: 11 leads      🔲 Needs human today: 11 leads
```

Nothing moves when it is done: it only gets its tick. The names of the leads are on the picture. Each shift starts
with a list of its own, so at 1 PM nothing is ticked.

**What ticks a lead:** a call (answered or not), a text where a text will do, or their card. When it moves on because
somebody dealt with them (In Communication, Booking Confirmed, Reschedule, No Show, Showed, Won), or is marked
Abandoned, Lost or Won, there is nothing left to do. A card Kilo moves to a later day by itself isn't that, and neither
is a column we don't know. Is the card back, they are to do again. After a talk it still asks how it went. Handed over
isn't ticked: they come off the checklist.

**The list is the board in Kilo.** Every open card in Day 1, Day 2, Day 3, Awaiting Manual Response and Needs Human
Today, however many, read when the shift begins. Somebody is on it every day until their card moves
([the rules](SALES-PROCESS.md)). With them: yesterday's visits, this morning's for the afternoon, and whoever we
promised a call that day.

| In this order | Who |
|---|---|
| Day 1, Day 2, Day 3 | Open cards. Always named, also with nobody in them. A new lead without a card stands where Kilo would have put it |
| Yesterday's visits | Only when there are any. Since the last working day ("Visits since Friday"), and "This morning's visits" after 1 PM: who came, then who didn't show up, then who called off |
| Waiting on us | Whoever we said we would call that day |
| Own tasks | |
| Members | Calls first: failed payments, welcome calls. Then who is texted: quiet ones |
| Needs human today | Open cards, with those of Awaiting Manual Response in front. Always named |

"Next" follows the same order, from the top to the bottom, and names two at a time from a long column.

**Members and own tasks:** four, or as many as fill the list up to eight. **Behind it**, for "give me more": whoever
wrote or is new and isn't on the board comes first, then the rest, four at a time.

**What to do** is said first: call, text (they wrote last), email, or message (no phone number). Whoever rang is called
back. Then what happened last: "No answer yesterday", "Talked Monday", "Texted us Friday", "Visit booked for tomorrow".
A text after a call belongs to the call.

**In the texts after that** each has a few words: "Dana: call, no answer yesterday", "Sam: call, came Saturday",
"Robin: text, waiting since yesterday", "Casey: call, card declined Dec 10". More than six at once are cut: "Dana, Sam,
Robin, Casey, Riley and 9 others". What else there is to know is for whoever asks.

**"Take Dana off"** takes somebody off the list, and saves nothing about them. Somebody on the board is back the next
working day unless the card is moved, and the reply says so. Any other lead stays off until something new happens, a
member for five working days, and the next member moves up. "Put Dana back" undoes it.

**A call from the caller's own phone** counts once they told it.

**Nobody picked up?** Day 1 to 3 are called again the same afternoon, the rest of the board the next day. Somebody who came
in is called again the same afternoon too. A no-show or somebody who called off is called again the next day. A promised call comes back on the next working day, for three days; one that a
shift didn't get to is on the next list.

**Without a name** (2 of 5 new contacts in December, nearly all people who only rang) somebody goes by the end of
their number: "Number …4821". Once the caller has talked to them they are asked "What's Number …4821's name?", once.
From then on, and for the next caller, they go by it. It goes into the note; putting it on the contact stays by hand
in Kilo, and the reply says so. With no name, no number and no word from them they aren't on the list: nobody can
reach them. A last message that may be a no can wait for the next day.

**A welcome call** is for the first two weeks of a plan: nobody is welcomed before it starts.

**Left at the end:** everybody on the board, leads who are waiting or came in, failed payments and welcome calls go to
the next caller. Quiet members and own tasks wait for the next working day.

## The picture

Only for who asks: "show me my list", as often as they like. It is the same checklist with the names under each column,
crossed off once they are done, and at the bottom who comes in that day (nothing to do about them). Whoever has no name
is counted: "5 with no name". A long column shows three lines of names, "and 27 others". Our code draws it
(`checklist.ts` makes the lines for both, `picture.ts` adds the names, `draw.ts` draws), no model is involved. Asked for
before the list went out, it takes the place of the words. When it can't be drawn, the list goes in words.

We read in what they wrote that they ask for it (`asksToSee`), and don't wait for the assistant to say so: in the
practice of December 26, 2026, Grok passed on "show me my list" without `picture`, and wrote the list out by itself.

**Why not by itself.** A shift was to begin with it. Tried by Tony on December 26, 2026: asked to send it five minutes later
without a word from him, Grok woke up on time and got the picture from us, and nothing arrived, no words either. Grok's
own explanation: a text it sends of its own accord can't carry images. As an answer a picture does arrive, and plain
words arrive by themselves (both tried in his own thread, not in a group). The Mac Mini could send it, but it is being
retired. So every text is words now.

## Saving

- **Nothing is saved before a yes to the exact words**, by a code that only fits those words. No yes is
  needed for the caller's own tasks, or for a call or text Kilo shows by itself. Without a yes it asks again
  after 90 minutes, before the end and in the handover; whoever it is about goes to the next caller all the same.
- **What is missing is asked, never filled in:** the day of a visit, why somebody stopped, what a member said.
- **A lead:** a note in Kilo that begins "Morning caller:". Booking a visit and closing a card stay by hand in
  Kilo; when Kilo doesn't show it, the caller is told.
- **A member:** the outreach record, and "onboarded" after a welcome call they answered.
- **Not called again:** closed, until they write. Talked: until the day that was agreed; without one, a lead who
  wants to join 1 working day, to come again 2, is thinking 4; a member 5, or 3 after a text. Not reached: a
  payment or welcome call the next working day, a quiet member after 2.

## A real shift

- **It begins** by itself, or with "start my shift" from 8:45 AM or 1 PM.
- **Every text goes out once:** with the next answer to the caller, or through Grok's routine, whichever
  asks first. Without it the caller hears nothing before they write.
- **Late answers count.** A yes after 1 PM saves on the morning it belongs to, and that person comes off the
  afternoon's list. After 5 PM the last shift still takes what they tell, until midnight.
- **A shift nobody closed** hands over all the same: the next list reads it as if it had ended.
- **A forgotten practice ends** when a real shift begins. One started during a shift is a practice until it is stopped.
- **Slow Kilo:** the first list has up to 35 seconds for the leads, with members and tasks read at the same time.
  What came in and who was called has 8, and is left out until the next look.

The routine, to paste into Grok:

> Change my routine "Sales shift texts".
>
> When it runs: when there is a new text to send. Watch my elev8-gym app for that with shift, format json, every 5
> minutes from 8:00 AM to 4:55 PM Pacific time on weekdays (one schedule line). Nothing is in the list before
> 8:45 AM, so no text can go out early. A text whose id wasn't in the list before is a new one. Whatever is in the
> list now counts as seen.
>
> What it does, for each new text, the oldest first: send it to me in our iMessage thread, word for word, as one
> message, with nothing before or after it. Words only: never fetch or send a picture from this routine.
>
> This routine only sends. It never uses shift_save, and never writes to anyone but me.
>
> Tell me what starts the routine, how often it checks, and whether a check that finds nothing new stays silent.

Its schedule is one line, so it can't begin at 8:45: asked for that, Grok began at 9:00, and the first text of the day
would have come a quarter of an hour late (December 27, 2026). The last thing due is at 4:50 PM.

## Practice

"Practise the morning of December 16", then a time ("10:15") moves the clock. Everything that would have been
sent on the way is sent. The leads are as they were then. Where their
card stood isn't kept, so the board is made up: a silent new lead stands in their day, and whoever waited on us
under "Needs human today". Members, payments and tasks are today's: they have no
history to go back to. A save goes to the practice's own rows and nowhere else, whatever the assistant asks. One
practice at a time. The same day again starts it over. After six hours without a word it is over.

## Where things are

| File in `lib/shift` | What it decides |
|---|---|
| `list.ts` | Who is on the list and why |
| `memory.ts` | What earlier shifts say about today's list |
| `talk.ts`, `times.ts` | When something is sent, and what comes next |
| `words.ts` | Every word that is sent or saved |
| `checklist.ts` | The lines of the checklist and what is ticked, for the text and the picture |
| `picture.ts`, `draw.ts` | The checklist as a picture, with the names |
| `tell.ts` | What was told, what is missing, what needs a yes |
| `sources.ts`, `old-day.ts`, `new-contacts.ts` | Reading Kilo and GymMaster, now or on an old day |
| `saves.ts` | Real saves |
| `thread.ts`, `store.ts` | Puts it together; tables `sales_shift` and `sales_shift_item` |

What a lead or member wrote is never kept in the tables. What the caller said about them is, in a few words.

## What it can't see

- A call from someone's own phone. Kilo doesn't have it, so it only counts once the caller says so.
- Whether somebody came to a class nobody checked them into. It says "was booked".
- A new lead who writes from a second contact, until the hourly job has matched them.

## Played with the real Grok

December 25, 2026, in practice, three times each: "engaged" on the morning of December 16, "half engaged" and
"ghosting" on the afternoon of December 21. All nine were right: names, numbers, times, saves, nothing before a yes,
and only these three tools. What went wrong in the first round was ours: "No name N.", a likely no shown as somebody
waiting, a contact nobody can reach, and a result told together with "later" that was never asked about again. All
four have a test now.

The first real shift began on Monday, December 28, 2026: the first text came by itself at 8:45 AM. The checklist came
after it, and hasn't been through Grok yet: whether the boxes and ticks arrive in iMessage as we send them is to be seen.

## What is left

1. A save during a real shift: so far only played on made-up people (`real-shift.test.ts`).
2. A group iMessage: Tony, two others and Grok. To try first: whether Grok's routine can write there by itself, whether
   Grok answers in a group with our tools, and whether it answers somebody other than Tony.
3. Then the founders, on his yes, with a key each.
