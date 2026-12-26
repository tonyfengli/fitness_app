# The shift thread: one text conversation through a sales shift

Whoever makes the calls gets one short text thread for a morning or an afternoon: who to call, what came
of it, what is left. An assistant (Grok) passes the texts on. Who is on the list, when something is sent,
the words, and what is saved are fixed rules in our code, so the same shift always gives the same texts.
Built December 25, 2026, from three stories Tony signed off. They are the tests:
`apps/nextjs/src/lib/shift/stories.test.ts`, word for word.

**Real shifts are on for Tony alone** since December 25, 2026, on his yes; the first is Monday, December 28.
`REAL_SHIFTS_ON` in `lib/shift/thread.ts` set to false leaves only practice. The founders come after that, and need a
key each: today everything Grok does counts as Tony's.

| Grok's tool | Does | Changes |
|---|---|---|
| `shift` | Where the shift stands, what somebody wrote, what to send now. `picture`: the list as a picture. `format: json`: every text so far, for a routine | Only its own memory |
| `shift_save` | Takes what the caller told, asks what is missing, saves after a yes | Kilo notes, outreach record, own tasks. In a practice: only the practice |
| `shift_practice` | Plays a shift on an old day, with a clock moved by hand | Only the practice |

## A shift

9 AM to 1 PM and 1 to 5 PM on working days. Nobody is tied to one: it says "the afternoon caller".

| When | What is sent |
|---|---|
| 8:45 AM, or 1 PM | Everyone on the list by number, and the leads by name |
| A new lead comes in | "New lead just now: …". Not while the caller said they are busy |
| 90 minutes without a word | One question: what still waits for a yes ("Not saved yet. …"), else a call Kilo shows ("Saw your call with …"), else whoever is next |
| 90 minutes more | Who can't wait, and "say pass". After that nothing until the handover |
| 30 minutes before the end | What still waits for a yes, else what can't wait: now, or hand over? Only to somebody who has written |
| 15 minutes before the end | What is left is handed over |
| 5 minutes later, if nobody ever wrote | The founder is told, once |

**The list** has at most eight on it, some of everything: leads (in the order of the
[call list](SALES-PROCESS.md)), failed payments, quiet members, welcome calls in the first two weeks, own
tasks. Three leads at least, five when many are new. The rest waits behind it and is only shown after "want 4 more?".

**One word and a day** for everybody, always in that shape: "Dana: new, day 1". More words were tried and only
confused. What there is to know about somebody ("texted us yesterday, asked about the price") is for whoever asks.

| Word | Who | Day 1 is |
|---|---|---|
| new | Somebody new, on their three days | The first working day we could call |
| waiting | They wrote or rang and nobody got back to them | The first working day we could answer |
| maybe no | The same, and what they wrote may be a no. Can wait for the next day | The same |
| visited, no-show, cancelled | A visit in the past week. "maybe visited" when nobody marked it | The working morning to call about it |
| call back | We said we would call | The day we said |
| starred | Starred in Kilo | Their last word |
| card declined, quiet, welcome call | Members. Here every day counts | The charge failed, their last class, they signed up |

Other payment reasons ("owes $40") have no day, and a task says when it is due.

**Always on it:** somebody who waits, a visit to call about (everybody whose first day it is) and a promised call, if
there are any. New leads take the places that are left. Before this rule the visits of December stood behind the new
and the waiting leads in all 29 shifts that had one, though the founders call them "a definite must".

**Without a name** (2 of 5 new contacts in December, nearly all people who only rang) somebody goes by the end of
their number: "Number …4821". Once the caller has talked to them they are asked "What's Number …4821's name?", once.
From then on, and for the next caller, they go by it. It goes into the note; putting it on the contact stays by hand
in Kilo, and the reply says so. With no name, no number and no word from them they aren't on the list: nobody can
reach them. A last message that may be a no can wait for the next day.

**Left at the end:** leads who are new, waiting or came in, failed payments and welcome calls go to the next
caller. Quiet members and own tasks wait for the next working day.

## The picture

With the first text of a shift goes one picture of everybody on the list, once: the same people, words and order as in
the texts, one fact under each name, a red dot for who can't wait. Our code draws it (`picture.ts` says what is on it,
`draw.ts` draws), no model is involved. A line that is too long is cut at the end, so what matters most stands first.
Later the caller can ask for it again ("show me my list"): then it shows who is still open. When it can't be drawn, the
text goes alone. Pictures arrive in iMessage as an answer (tried by Tony, December 25). Whether a routine can
send one there isn't tested.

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

- **It begins** with "start my shift", from 8:45 AM or 1 PM, or by itself when a routine in Grok looks.
- **Whatever is due goes out once:** with the next answer to the caller, or through the routine, whichever asks
  first. Without a routine the caller hears nothing before they write.
- **Late answers count.** A yes after 1 PM saves on the morning it belongs to, and that person comes off the
  afternoon's list. After 5 PM the last shift still takes what they tell, until midnight.
- **A shift nobody closed** hands over all the same: the next list reads it as if it had ended.
- **A forgotten practice ends** when a real shift begins. One started during a shift is a practice until it is stopped.
- **Slow Kilo:** the first list has up to 35 seconds for the leads, with members and tasks read at the same time.
  What came in and who was called has 8, and is left out until the next look.

The routine, to paste into Grok:

> Set up a routine called "Sales shift texts".
>
> When it runs: when there is a new text to send, on weekdays from 8:45 AM to 5 PM Pacific time. Watch my
> elev8-gym app for that with shift, format json, every 5 minutes. A text whose id wasn't in the list before is a
> new one. Whatever is in the list now counts as seen.
>
> What it does, for each new text, the oldest first: send it to me in our iMessage thread, word for word, as one
> message, with nothing before or after it. When a text says picture: true, first get the list as a picture with
> shift, picture true, and send me that picture. If you can't send a picture from a routine, send only the text.
>
> This routine only sends. It never uses shift_save, and never writes to anyone but me.
>
> If you can't watch that app or can't write to me there, don't set up anything else: tell me why. If you can,
> tell me what starts the routine, how often it checks, and whether a check that finds nothing new stays silent.

## Practice

"Practise the morning of December 16", then a time ("10:15") moves the clock. Everything that would have been
sent on the way is sent. The leads are as they were then. Members, payments and tasks are today's: they have no
history to go back to. A save goes to the practice's own rows and nowhere else, whatever the assistant asks. One
practice at a time. The same day again starts it over. After six hours without a word it is over.

## Where things are

| File in `lib/shift` | What it decides |
|---|---|
| `list.ts` | Who is on the list and why |
| `memory.ts` | What earlier shifts say about today's list |
| `talk.ts`, `times.ts` | When something is sent, and what comes next |
| `words.ts` | Every word that is sent or saved |
| `picture.ts`, `draw.ts` | The picture of the list |
| `tell.ts` | What was told, what is missing, what needs a yes |
| `sources.ts`, `old-day.ts`, `new-contacts.ts` | Reading Kilo and GymMaster, now or on an old day |
| `saves.ts` | Real saves |
| `thread.ts`, `store.ts` | Puts it together; tables `sales_shift` and `sales_shift_item` |

What a lead or member wrote is never kept in the tables. What the caller said about them is, in a few words.

## What it can't see

- A call from someone's own phone. Kilo doesn't have it, so the caller has to say so.
- Whether somebody came to a class nobody checked them into. It says "was booked".
- A new lead who writes from a second contact, until the hourly job has matched them.

## Played with the real Grok

December 25, 2026, in practice, three times each: "engaged" on the morning of December 16, "half engaged" and
"ghosting" on the afternoon of December 21. All nine were right: names, numbers, times, saves, nothing before a yes,
and only these three tools. What went wrong in the first round was ours: "No name N.", a likely no shown as somebody
waiting, a contact nobody can reach, and a result told together with "later" that was never asked about again. All
four have a test now.

Real shifts are played on made-up people only (`real-shift.test.ts`): no real one has been run with Grok yet.

## What is left

1. The first real shift with Grok, by Tony.
2. The routine above, set up by him in Grok. Whether a routine can deliver into iMessage isn't tested.
3. Then the founders, on his yes, with a key each.
