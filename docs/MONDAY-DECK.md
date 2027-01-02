# The slides for the founders' meeting

Tony's assistant (Grok, or Muse) prepares the Monday deck with him in the chat, by voice or text. When he says "build it",
the app makes the styled deck in Google Slides. After that it changes one slide at a time. Built January 1, 2027.

Live since January 1, 2027; the first real deck was made that evening. It replaced the old way, which was taken out the same day:
the Mac Mini's reading and deck builder, the Notion page of the week and `/deck` in Claude Code.

| Tool | What it does |
|---|---|
| `deck` | Shows the deck as it is in Google Slides now: its words, its link, what is still blank, what was added by hand |
| `deck_create` | Makes the meeting's deck from the slides agreed in the chat |
| `deck_update` | Changes, adds, moves or takes out one slide. The link stays the same |

Only Tony's own assistants have them (`app/api/mcp/route.ts`).

## What was agreed

- **The assistant brings words, the app brings the look.** Ten layouts, no others: cover, people, scoreboard, table, question,
  proposal, who does what, steps, short bullets, full bullets. Their rules are in `lib/deck/check.ts`, their look in `draw.ts`.
- **Text first.** The skeleton is talked through in the chat. Nothing is made before "build it".
- **Plain white, black words.** Titles are in Montserrat, the font of the celebration cards; the rest is Helvetica Neue. No lines or shapes
  for decoration. Red is only in the logo, the step that is on now, and links.
- **Words stay as they are.** Text is never made smaller than it can be read, and never cut: a slide that doesn't fit is turned down
  with the reason. Only full bullets go on by themselves, on a "(continued)" slide.
- **A blank stays a blank.** `____` is drawn in grey and counted in every answer.
- **No password, login, email address or key** gets on a slide. Names of members can't be recognized here: the assistant asks first.
- **What Tony types in Google Slides stays.** A change only touches the pieces that differ. The assistant has to name the code the
  slide had when it was last read, so nothing is written over unseen. A slide he made or took apart himself isn't redrawn.

## How it works

1. A deck starts as `lib/deck/template.pptx`, which Google turns into Slides. It holds the Elev8 look: three layouts with the
   logo and the page number, and one empty sample slide of each. It is an ordinary PowerPoint file and can be edited as one,
   as long as the three samples and their order stay.
2. The slides are drawn with one request to Google, all of them or none. A deck that fails on the way goes to the trash.
3. The file gets hidden tags with the meeting's day. That is how it is found again, whatever it is called and wherever it is moved.
   Decks from the Mac Mini don't have the tags, so they can't be read or changed here.
4. Each piece of a slide carries its role in its id, so its words can be read back after changes by hand.

Nothing is in our database except the line in the activity record ("made", "changed slide 4"). The words of the slides are left out
of the call log. Langfuse gets them, like every other answer.

## How it was set up

Everything is in Tony's own Google account, in the Google project "Elev8 decks" (number 1078686858483). The Mac Mini isn't part of it.

1. Done January 1, 2027: the Google Drive and Google Slides APIs are on in that project.
2. Pushed. The deck tools stay hidden without the values of step 4. The push brought the page `/privacy`, which Google asks for in step 3.
3. In the project's branding: home page `https://app.g1fitnessoc.com`, privacy page `https://app.g1fitnessoc.com/privacy`. Then
   "Publish app". While the project is on "Testing", Google ends every approval after seven days.
4. Tony runs `node apps/nextjs/scripts/google-decks-approval.mjs` and presses Allow. The three values go straight to Vercel
   (`GOOGLE_DECKS_CLIENT_ID`, `GOOGLE_DECKS_CLIENT_SECRET`, `GOOGLE_DECKS_REFRESH_TOKEN`). The approval covers only the files
   this tool makes itself.
5. Deploy once more, then ask Grok to restart its gym connector. It has three more tools.
6. Build a first real deck and go through the list below.

The Mac Mini still has an approval of its own, in another Google project (566955308309) under another Google account. The old deck
builder there is gone, but the personal Chief reads that Drive with it. It goes when the Mini goes.

## To check on the first real deck

The tests use a stand-in for Google (`lib/deck/fake-google.ts`), and every kind of request was held against Google's published
description of its service. What only the real one can show:

- The template comes through with its three layouts, the logo and the page number on every slide.
- Bullets and sub-bullets have the right depth and distance.
- Table lines: one dark line under the header, light ones between rows, none around.
- A slide added later has its page number. Google may leave it out there.
- How long "build it" takes. An answer has 55 seconds.

## Tests

From `apps/nextjs`:

```bash
GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/deck/*.test.ts src/lib/mcp/changes/deck.test.ts
```
