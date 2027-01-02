/**
 * The gym's tools for outside assistants, over MCP. POST /api/mcp
 *
 * Access: the assistant's own key ("Authorization: Bearer <key>"), good for this address and
 * its listed tools only. Rules in ~/lib/mcp/gym-mcp; the tools in ~/lib/mcp/look-ups (they only
 * read) and ~/lib/mcp/changes (they act as the key's owner); calls are counted by
 * ~/lib/mcp/calls and traced in Langfuse by ~/lib/mcp/trace.
 *
 * To cut an assistant off: remove its key in Vercel and redeploy (removing the connection on
 * its side works at once).
 */

import { after } from "next/server";

import { fetchMemberPhoto } from "~/lib/celebrations/photo";
import * as cards from "~/lib/celebrations/service";
import * as content from "~/lib/content/calendar";
import { recordedDays } from "~/lib/daily-record/store";
import { decksWith } from "~/lib/deck/decks";
import { deckSettings, googleDecks } from "~/lib/deck/google";
import { fetchGymMasterReport } from "~/lib/gymmaster-report";
import { listKiloContacts } from "~/lib/kilo";
import { boardNow, conversationsSince, eventsBetween, messagesOf, noteOn, staff } from "~/lib/kilo-leads";
import { savedLeads } from "~/lib/lead-record/store";
import { saveAnswers } from "~/lib/lead-record/views";
import { recordCall } from "~/lib/mcp/calls";
import { cardTools } from "~/lib/mcp/changes/cards";
import { contentTools } from "~/lib/mcp/changes/content";
import { deckTools } from "~/lib/mcp/changes/deck";
import { founderNoteTools } from "~/lib/mcp/changes/founder-note";
import { leadNoteTools } from "~/lib/mcp/changes/lead-note";
import { leadTools } from "~/lib/mcp/changes/leads";
import { meetingTools } from "~/lib/mcp/changes/meetings";
import { memberOffTools } from "~/lib/mcp/changes/member-off";
import { memberPickTools } from "~/lib/mcp/changes/member-picks";
import { memberTools } from "~/lib/mcp/changes/members";
import { reminderTools } from "~/lib/mcp/changes/reminders";
import { taskPickTools } from "~/lib/mcp/changes/task-picks";
import { taskTools } from "~/lib/mcp/changes/tasks";
import { textTools } from "~/lib/mcp/changes/texts";
import { createGymMcp } from "~/lib/mcp/gym-mcp";
import { gymLookUps } from "~/lib/mcp/look-ups";
import { readPage } from "~/lib/mcp/look-ups/read";
import { sendTrace } from "~/lib/mcp/trace";
import { offNow, putBack, savePicks, takeOff } from "~/lib/member-list/store";
import { sortedNow, toPutBack, toTakeOff } from "~/lib/member-list/views";
import { checkedOutreach, saveOutreach } from "~/lib/outreach";
import { claimCard, claimSend, lastCardChange, recordActivity } from "~/lib/team/activity";
import { REMINDERS_PAUSED, sendDayOf } from "~/lib/team/dayof";
import { meetingDrafts } from "~/lib/team/drafts";
import { granolaPosts, readGranola } from "~/lib/team/granola";
import { listMeetings, saveMeeting } from "~/lib/team/meetings";
import { founders } from "~/lib/team/people";
import { addNote, getProfile } from "~/lib/team/profile";
import { nameOnList, renameOnList, saveTaskPicks } from "~/lib/team/task-picks";
import * as tasks from "~/lib/team/tasks";
import * as kiloText from "~/lib/texts/kilo-text";
import { loadPeople } from "~/lib/texts/people";
import * as texts from "~/lib/texts/store";

export const dynamic = "force-dynamic";
/** An answer takes a minute at most. The rest is for a birthday card that is still being drawn once the answer has gone out. */
export const maxDuration = 300;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const tools = [
  ...gymLookUps(readPage),
  ...taskTools({ ...tasks, founders, recordActivity, nameOnList, renameOnList, remindersPaused: REMINDERS_PAUSED }),
  ...meetingTools({ founders, granolaPosts, readGranola, listMeetings, saveMeeting, meetingDrafts, createTasks: tasks.createTasks, pause }),
  ...memberTools({ founders, checkedOutreach, saveOutreach, recordActivity }),
  ...memberPickTools({ sortedNow, savePicks, read: readPage }),
  ...memberOffTools({ founders, toTakeOff, toPutBack, offNow, takeOff, putBack, recordActivity }),
  ...taskPickTools({ saveTaskPicks, read: readPage }),
  ...leadTools({ saveAnswers }),
  ...leadNoteTools({ founders, savedLeads, staff, noteOn, recordActivity }),
  ...founderNoteTools({ founders, getProfile, addNote, recordActivity }),
  ...contentTools({ ...content, founders, recordActivity, read: readPage }),
  ...cardTools({ ...cards, founders, fetchMemberPhoto, recordActivity, lastCardChange, claimCard, claimSend, keepGoing: (work) => after(work), pause }),
  ...(REMINDERS_PAUSED ? [] : reminderTools({ founders, read: readPage, sendDayOf })),
];

/** Texting people from the gym's number: only for the assistant that is meant to. Nobody gets one until KILO_TEXTS_TO is set (docs/TEXTING.md). */
const texting = textTools({
  founders,
  staff,
  recordActivity,
  people: (needs, now) => loadPeople({ listKiloContacts, savedLeads, teamAddresses: texts.teamAddresses, ourTextsEach: texts.ourTextsEach, staff, boardNow, conversationsSince, messagesOf, eventsBetween, recordedDays, report: fetchGymMasterReport, read: readPage }, needs, now),
  texts,
  kilo: kiloText,
  boardNow,
  conversationsSince,
  messagesOf,
  openTo: () => process.env.KILO_TEXTS_TO,
  keepGoing: (work) => after(work),
  pause,
  now: () => new Date(),
});
/** The Monday deck: only for Tony's own assistants, and only once Google's three values are set (docs/MONDAY-DECK.md). Until then the tools don't exist, and his assistant writes the slides in the chat. */
const google = deckSettings();
const deck = google ? deckTools({ decks: decksWith(googleDecks(google), pause), founders, recordActivity }) : [];
const named = (list: { name: string }[]) => list.map((tool) => tool.name);

const handle = createGymMcp({
  tools: [...tools, ...deck, ...texting],
  // Each on its own key, so one can be cut off without the others, and each acts as the founder it works for
  assistants: [
    { id: "grok", owner: "Tony", key: process.env.GROK_MCP_KEY?.trim(), tools: named([...tools, ...deck]) },
    { id: "muse", owner: "Tony", key: process.env.MUSE_MCP_KEY?.trim(), tools: named([...tools, ...deck]) },
    { id: "bubbz", owner: "Richie", key: process.env.BUBBZ_MCP_KEY?.trim(), tools: named([...tools, ...texting]) },
  ].map((assistant) => ({ ...assistant, callsPerHour: 300 })),
  record: recordCall,
  trace: (call) => after(() => sendTrace(call)),
});

export { handle as DELETE, handle as GET, handle as POST };
