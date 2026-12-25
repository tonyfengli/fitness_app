/**
 * What an assistant answers after reading a lead: one choice from each list, so the answers can be
 * counted ("why didn't they book?") without reading anybody twice. Saved in `lead_reading`. A choice can
 * be added or reworded here without touching the database; one that is taken away stays on old answers.
 */

/** What was asked for can't be answered that way. The words are for the person asking. */
export class LeadAskError extends Error {}

export const ANSWERS = {
  wants: {
    classes: "group classes",
    open_gym: "open gym",
    personal_training: "personal training",
    several: "more than one of these",
    never_said: "they never said",
  },
  blocker: {
    none: "nothing they've said",
    price: "what it costs",
    schedule: "the hours or class times",
    distance: "too far, or moving away",
    health: "an injury, illness or pregnancy",
    later: "not now: travel, work, starting another time",
    nerves: "unsure it's for them, or nervous to start",
    other_gym: "goes to another gym",
    we_dropped_it: "they wanted to go on and we didn't answer or follow through",
    went_quiet: "stopped answering, no reason given",
    other: "something else, said in the summary",
  },
  interest: {
    ready: "wants to book, come or join",
    interested: "asks real questions",
    lukewarm: "short, polite answers",
    no: "said no",
  },
  promised: {
    nothing: "nothing open",
    call: "call them",
    information: "send prices, times or other information",
    visit: "set up or confirm their visit",
    offer: "hold a price or send an offer",
    answer: "find something out and get back to them",
    other: "something else, said in the summary",
  },
} as const;

export type Question = keyof typeof ANSWERS;
export type Answers = { [Q in Question]: keyof (typeof ANSWERS)[Q] };
export const QUESTIONS = Object.keys(ANSWERS) as Question[];
export const SUMMARY_CHARS = 240;

/** What a saved answer means; one from a choice that is gone reads as it was saved */
export const meaning = (question: Question, answer: string) => (ANSWERS[question] as Record<string, string>)[answer] ?? answer;

/** How many gave each answer, most first */
export function answerCounts<R extends Record<Question, string>>(readings: R[]): Record<Question, { answer: string; means: string; count: number }[]> {
  const count = (q: Question) => {
    const n = new Map<string, number>();
    for (const r of readings) n.set(r[q], (n.get(r[q]) ?? 0) + 1);
    return [...n].map(([answer, c]) => ({ answer, means: meaning(q, answer), count: c })).sort((a, b) => b.count - a.count || a.answer.localeCompare(b.answer));
  };
  return { wants: count("wants"), blocker: count("blocker"), interest: count("interest"), promised: count("promised") };
}
