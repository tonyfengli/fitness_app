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
import { kiloHas, messagesOf, noteOn, phoneOf, staff } from "~/lib/kilo-leads";
import { savedLeads } from "~/lib/lead-record/store";
import { saveAnswers } from "~/lib/lead-record/views";
import { recordCall } from "~/lib/mcp/calls";
import { cardTools } from "~/lib/mcp/changes/cards";
import { contentTools } from "~/lib/mcp/changes/content";
import { founderNoteTools } from "~/lib/mcp/changes/founder-note";
import { leadNoteTools } from "~/lib/mcp/changes/lead-note";
import { leadTools } from "~/lib/mcp/changes/leads";
import { meetingTools } from "~/lib/mcp/changes/meetings";
import { memberTools } from "~/lib/mcp/changes/members";
import { reminderTools } from "~/lib/mcp/changes/reminders";
import { shiftTools } from "~/lib/mcp/changes/shift";
import { taskTools } from "~/lib/mcp/changes/tasks";
import { createGymMcp } from "~/lib/mcp/gym-mcp";
import { gymLookUps } from "~/lib/mcp/look-ups";
import { readPage } from "~/lib/mcp/look-ups/read";
import { sendTrace } from "~/lib/mcp/trace";
import { checkedOutreach, saveOutreach, saveRetentionEvent } from "~/lib/outreach";
import { everyoneNow } from "~/lib/sales-process/views";
import { newContacts } from "~/lib/shift/new-contacts";
import { realSaves } from "~/lib/shift/saves";
import { oldDay, rightNow } from "~/lib/shift/sources";
import * as store from "~/lib/shift/store";
import { REAL_SHIFTS_ON } from "~/lib/shift/thread";
import { claimCard, claimSend, lastCardChange, recordActivity } from "~/lib/team/activity";
import { REMINDERS_PAUSED, sendDayOf } from "~/lib/team/dayof";
import { meetingDrafts } from "~/lib/team/drafts";
import { granolaPosts, readGranola } from "~/lib/team/granola";
import { listMeetings, saveMeeting } from "~/lib/team/meetings";
import { founders } from "~/lib/team/people";
import { addNote, getProfile } from "~/lib/team/profile";
import * as tasks from "~/lib/team/tasks";

export const dynamic = "force-dynamic";
/** An answer takes a minute at most. The rest is for a birthday card that is still being drawn once the answer has gone out. */
export const maxDuration = 300;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const shiftReads = { savedLeads, messagesOf, phoneOf, read: readPage, openTasksFor: tasks.openTasksFor };

const tools = [
  ...gymLookUps(readPage),
  ...taskTools({ ...tasks, founders, recordActivity, remindersPaused: REMINDERS_PAUSED }),
  ...meetingTools({ founders, granolaPosts, readGranola, listMeetings, saveMeeting, meetingDrafts, createTasks: tasks.createTasks, pause }),
  ...memberTools({ founders, checkedOutreach, saveOutreach, recordActivity }),
  ...leadTools({ saveAnswers }),
  ...leadNoteTools({ founders, savedLeads, staff, noteOn, recordActivity }),
  ...shiftTools({
    store,
    practice: oldDay(shiftReads),
    live: REAL_SHIFTS_ON ? rightNow({ ...shiftReads, everyoneNow, newContacts }) : null,
    now: Date.now,
    founders,
    saves: (caller) => realSaves({ ...tasks, founders, staff, noteOn, kiloHas, checkedOutreach, saveOutreach, saveRetentionEvent, recordActivity }, caller),
  }),
  ...founderNoteTools({ founders, getProfile, addNote, recordActivity }),
  ...contentTools({ ...content, founders, recordActivity, read: readPage }),
  ...cardTools({ ...cards, founders, fetchMemberPhoto, recordActivity, lastCardChange, claimCard, claimSend, keepGoing: (work) => after(work), pause }),
  ...(REMINDERS_PAUSED ? [] : reminderTools({ founders, read: readPage, sendDayOf })),
];

const handle = createGymMcp({
  tools,
  assistants: [{ id: "grok", owner: "Tony", key: process.env.GROK_MCP_KEY?.trim(), tools: tools.map((tool) => tool.name), callsPerHour: 300 }],
  record: recordCall,
  trace: (call) => after(() => sendTrace(call)),
});

export { handle as DELETE, handle as GET, handle as POST };
