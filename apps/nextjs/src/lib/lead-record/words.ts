/**
 * What someone's own words ask of us: whether a message needs an answer, what they want, and what they
 * brought up. Fixed word lists, no network and no AI (words.test.ts). A list can miss an unusual phrase,
 * so a message it can't place counts as one to answer: better read twice than a lead nobody got back to.
 */

import type { Want } from "./facts";

/** "maybe": their words may be a no, so a person should read them before getting in touch */
export type Asks = "yes" | "maybe" | "no";

/** Something we sent them, by hand or by itself */
export interface Before {
  body: string;
}

const plain = (s: string) => s.replace(/[’‘`´]/g, "'").replace(/\s+/g, " ").trim();
const LINK = /\b(https?:\/\/|www\.)\S+/gi;
const NOT_WORDS = /[^\p{L}\p{N}'?]+/gu; // emoji and punctuation; a question mark says something
/** One rule out of several patterns */
const any = (...patterns: RegExp[]) => new RegExp(patterns.map((r) => r.source).join("|"), "i");
const everywhere = (r: RegExp) => new RegExp(r.source, "gi");

/** A phone sends "Loved “your text”" as a message of its own, in its own language: it quotes what we wrote, and nothing comes after */
const REACTED = any(
  /^(liked|loved|disliked|laughed at|emphasized|questioned|removed an? [\w ]{2,20} from) (an? |the |your )?(image|photo|picture|message|video|attachment|movie|audio message)\W*$/,
  /^(liked|loved|disliked|laughed at|emphasized|questioned) [“"].*[”"]$/,
);
const QUOTE = /[“”"„«»「」]/g;
function reactsTo(said: string, ours: string[]): boolean {
  if (REACTED.test(said)) return true;
  const marks = [...said.matchAll(QUOTE)].map((m) => m.index);
  const [open, close] = [marks[0], marks.length > 1 ? marks.at(-1)! : said.length];
  if (open === undefined || open > 40) return false; // more than "Reacted to" before it is a sentence
  const quoted = said.slice(open + 1, close);
  const rest = said.slice(close).replace(NOT_WORDS, " ").trim(); // some languages put "liked" after it
  return quoted.length >= 10 && !rest.includes("?") && rest.length < 25 && rest.split(" ").length <= 2 && ours.some((o) => o.includes(quoted.slice(0, 24)));
}

/** Confirms a visit: the reminder asks for a C. An R (another day) needs someone. */
const confirmsVisit = (said: string) => /^[^\w?]*(c|confirm(ed)?|yes,? confirm(ed)?)[^\w?]*$/i.test(said);

const WEEKDAY = "(mon|tues|wednes|thurs|fri|satur|sun)day";
const FOR_THAT = "( for)?( all)?( of)? (your|the|ur) (time|help|assistance|support)";
const CLOSING = new RegExp(
  String.raw`\b(thank(s| ?(you|u))?( so much| very much| a lot| again)?(${FOR_THAT}( and${FOR_THAT})?)?|ty(sm|vm)?|thx|tnx|(muchas )?gracias|igualmente|buen d[ií]a|(i )?(really )?appreciate (it|that|you|this|the help|your help|your time)|much appreciated|you too|same to you|likewise|(happy|merry|have a) (holidays?|christmas|thanksgiving|new years?|halloween|easter)|christmas to you( too)?|have an? (good|great|nice|blessed|wonderful|awesome|amazing) (one|day|morning|afternoon|night|evening|weekend|week|holiday|time|rest of your \w+)|good ?(night|bye)|bye|no (worries|problem)|np|all (good|set)( now)?|see (you|ya|u)( guys| all)?( then| there| soon| later| tomorrow| tmrw| tonight| in a bit| next week| (on )?${WEEKDAY})?( (morning|afternoon|evening|night))?|talk (to you )?(soon|later|then|tomorrow)|looking forward( to it)?|(can't|cant) wait|i'?ll (keep (that|it|you) in mind|let you( guys)? know|get back to you|reach out|contact you again|think about it))\b`,
  "gi",
);
/** Closes a conversation, unless we had asked something: then it is a yes */
const AGREEING = /\b(ok(ay|ie)?|k+|sounds (good|great|perfect|like a plan)|got (it|you|ya)|gotcha|understood|noted|perfect|great|awesome|cool|nice|amazing|wonderful|excellent|sweet|love (it|that)|will do|works for me)\b/gi;
const FILLER = /\b(and|so|much|for|the|a|an|to|you|your|all|it|that|this|that's|its|it's|is|very|too|now|again|though|tho|info|information|details|help|time|everything|quick|response|reply|replying|responding|update|offer|link|invite|sending|sharing|checking|explaining|getting|back|letting|me|know|reaching|out|oh|haha|lol|well|guys|man|bro|sir|boss|will|be|there|i|i'?m|am|we|as|in|on|with|just|really)\b/gi;
/** A word left over that asks or answers something */
const TELLING = any(
  /\?|\d/,
  /\b(yes|yeah|yea|yep|yup|sure|please|no|nope|not|can|can't|could|would|do|does|what|when|where|how|why|who|which|call|text|email|cancel|reschedule|stop|help|price|book|join|sign|ready|interested|want|need|but|if|late|early|sick|sorry|work|works|finished|filled|completed|submitted|signed|done)\b/,
  new RegExp(String.raw`\b(${WEEKDAY}s?|mon|tues?|weds?|thurs?|fri|sat|sun|today|tomorrow|tmrw|tonight|mornings?|afternoons?|evenings?|nights?|noon|weekends?|weekdays?|anytime|whenever|either|both)\b`),
  /\b(class|classes|gym|group|training|trainer|membership|monthly|annual|more|here|outside|waiting|deal|i'?m in|count me in|take it|let me know|hear(ing)? (back )?from|your call|absolutely|definitely|of course)\b/,
);
/** The same in Spanish. An accent ends a word for \b, so the edges are spelled out. */
const TELLING_ES = /(?<!\p{L})(s[ií]|claro|ma[ñn]ana|hoy|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|precios?|horarios?|informaci[oó]n|por favor|quiero|cu[aá]nto|cu[aá]ndo|d[oó]nde)(?!\p{L})/iu;
/** We asked for an answer without a question mark */
const TELL_US = /\b(let (me|us) know(?! if (you (have|need|are)|anything|there|that|it|this)\b)|tell me|just say|which|what (day|time))\b/i;

/** Nothing in it but thanks, a goodbye or an "ok" */
function closes(said: string, before: Before | null): boolean {
  const ours = before?.body.replace(LINK, " ") ?? "";
  const asked = ours.includes("?");
  const words = said.replace(NOT_WORDS, " ");
  const withoutThanks = words.replace(CLOSING, " ");
  const left = withoutThanks.replace(AGREEING, " ");
  if (left === words || (asked && left !== withoutThanks)) return false; // no closing words, or a yes to what we asked
  if (TELLING.test(left) || TELLING_ES.test(left)) return false;
  const rest = left.replace(FILLER, " ").trim().split(/\s+/).filter(Boolean);
  return !rest.length || (rest.length === 1 && !asked && !TELL_US.test(ours)); // one word more is a name or a slip of the thumb, or else what we asked for
}

/** To be left alone, however they put it: "Can you stop texting me?" is no question */
const LEAVE = any(
  /^\W*(please |pls )?(stop( ?all)?|unsubscribe|unsuscribe|opt ?out|end|quit|remove|alto|parar)( (it|this|now|stop|please|pls|me|thanks|thank you))*\W*$/,
  /\b(stop|quit) (te?xting|messaging|contacting|e-?mailing|spamming|bothering|harassing|writing)( to)?( me\b| us\b| this\b| my\b|\W*$)/,
  /\b(stop|quit) (sending|with) (me |us )?((these|the|any|all|your|more) )*(te?xts?|messages?|e-?mails?|these|this)\b|\bstop (these|the|all|your) (te?xts?|messages?|e-?mails?|calls?)\b/,
  /\b(can|could|will|would) you (please )?(not|stop) (te?xt|call|messag|contact|e-?mail)\w* (me|us)\b/,
  /\b(leave me alone|lose (my|this) number|fuck off|unsubscribe me)\b|\b(please|want to|like to|how (do|can) i|can (i|you)( please)?) unsubscribe\b/,
  /\bwrong (number|person)\b|\bn[uú]mero equivocado\b/,
  /\bdej(a|e|en|ar) de (mandar|escribir|enviar|llamar|molestar)|\bno me (llam|mand|escrib|envi|contact)|\bqu[ií]t[ae]n?me\b/,
);
/** Off a list. Off a class or out of a contract is something else: that needs someone. */
const OFF_THE_LIST = /\b(remove|delete|take) (me|my (\w+ )?(number|contact|info|information|name|cell|phone|e-?mail))\b|\b(remove|delete) this (number|contact)\b|(?<!\ban )\bopt(ing|ed)? (me )?out\b/i;
const A_BOOKING = new RegExp(String.raw`\b(class(es)?|sessions?|bookings?|appointments?|tour|wait ?list|schedule|spot|contract|membership|commitment|plan|${WEEKDAY}|tomorrow|today|tonight|\d{1,2}(:\d\d)? ?(am|pm))\b`, "i");
const wantsPeace = (text: string) => LEAVE.test(text) || (OFF_THE_LIST.test(text) && !A_BOOKING.test(text));

const NO_THANKS = /\b(no+|nope|nop|nah|naw),? (thanks?( ?(you|u))?|ty(sm|vm)?|thx|tnx|tks|(muchas )?gracias)\b/;
/** A no, unless something in it is still open */
const NO = any(
  NO_THANKS,
  /(\bbut )?\b(i'?m |i am |we'?re )?not (really |very )?(interested|intrested|intersted|intrest|interest|intereste)(?! in\b)\b|(\bbut )?\b(i'?m |i am )?no longer interested(?! in\b)/,
  /\b(stop|quit) calling\b/,
  /\b(do ?n[o']?t|never|not) (ever )?(call|te?xt|contact|message|e-?mail|write)( to)? (me|us|this number|my (phone|number|cell))\b/,
  /\bno more (te?xts?|messages?|calls?|e-?mails?)\b/,
  /\bno me interesa\b|\bno estoy interesad[oa]s?\b/,
);
/** After a no, still something to act on: "No thank you. Tuesday at 12 works", "Don't call me, just text me" */
const STILL_OPEN = any(
  new RegExp(String.raw`\b((?<!n'?t (really )?)works?|instead|(can|could|may) (i|we|you)|i (can|could|want|would)(?!'?t)|i'd|i'?ll (come|be there|take|try|sign|go with)|let's|how (about|much)|\d{1,2} ?(am|pm)|${WEEKDAY}|tomorrow|tonight)\b`),
  /\b(just|only) (want|need|the|open gym|classes)\b|(?<!not )\binterested in\b|(?<!(when|until|once|if|not) )\b(i'?m|i am) ready to\b|\bsign (me|us) up\b/,
  /\bbut (now|what|can|could|do|does|is|how|when|if|i'm|i am|i do|i have|i need|i want|i would|i'd)\b|\b(what|when) (is|are|do|does|about|time|days?|can)\b|\b(morning|afternoon|evening|night)s? (please|is|are)\b/,
  /\b(te?xt|call|e-?mail|message|dm|write|phone) (me|only|is|works|instead|first)\b|\bonly (text|call|e-?mail)\b/,
  /\b(until|till|yet|at work|before|after|during|while|this late|so (late|early))\b/, // not now, rather than never
);
/** A question to which a no says that all is well */
const ANYTHING_ELSE = /\b(any|other|more|have|got) (\w+ )?(questions?|concerns?|injur\w*|limitations?|allerg\w*|problems?|issues?|trouble)\b[^.!?]*\?|\banything (else|i can|we can|you)\b[^.!?]*\?|\bneed (any )?(help|directions)\b[^.!?]*\?/i;

/** A no: does it end things, is there something left to do about it, or is it all right the way it is? Null when it isn't one. */
function readNo(text: string, before: Before | null): { asks: Asks; refused: boolean } | null {
  if (wantsPeace(text)) return { asks: "no", refused: true };
  const bare = /^\W*(no+|nope|nop|nah|naw|none)\b/i.test(text);
  if (!NO.test(text) && !bare) return null;
  const left = text.replace(everywhere(NO), " ").replace(CLOSING, " ");
  if (left.includes("?") || STILL_OPEN.test(left)) return { asks: "yes", refused: false };
  if (ANYTHING_ELSE.test(before?.body ?? "") && !/\b(interested|calling|te?xts?|messages?|calls?)\b/i.test(text)) return { asks: "no", refused: false };
  if (!NO.test(text)) return null;
  return { asks: "no", refused: !/\bsee (you|ya|u)\b/i.test(text) };
}

/** Not a clear no, but no question either: not now, not this, or somewhere else */
const NOT_NOW = any(
  /^\W*(no+|nope|nop|nah|naw)\W*$|^\W*nah\b|^\W*((no|nope),? )?i'?m (good|fine|ok(ay)?|all set)(,? (thanks?|thank you|for now|right now))*\W*$/,
  /\bnot (interested|looking|at the moment|at this (time|moment)|right now|for me|any ?more|yet ready|what i'?m looking for)\b|\bnot (a|the) (\w+ )?(fit|match)\b(?! (person|guy|girl|man|woman))|\bno longer (looking|interested)\b/,
  /\bmaybe (later|another|some other|next(?! (week|month|mon|tue|wed|thu|fri|sat|sun)))\b|\b(another|some other) time\b|\bnext year\b/,
  /\b(gonna|going to|i'?ll|i will|have to) pass\b|\btoo far\b|\bdo ?n[o']?t (think it'?s for me|want (it|this|to (join|sign up|continue)))\b|\b(changed my mind|decided (not to|against)|never signed up)\b/,
  /\b(por ahora|ahorita) no\b|\bmuy lejos\b/,
  /(?<!\b(they|those|others?|gyms)\b[^.!?]{0,40})(\b(out ?(side)?( of)?|over|above|beyond) (my|our|the) (price range|budget)\b|\btoo (expensive|pricey|costly)\b)|\b(can ?not|can'?t|couldn'?t) (really )?afford\b|\b(muy|demasiado) caro\b/, // not when it is the other gyms that cost too much
  /\b(i'?ll|i will|gonna|going to|i can|i'd) (\w+ )?circle back\b|\bwait (until|till) (you|the gym|everything|it'?s)\b/,
  /\bcosta mesa\b[^.!?]{0,40}\b(closer|nearer|easier|instead)\b|\b(closer|nearer|easier)\b[^.!?]{0,30}\bcosta mesa\b/, // our other gym
);
const ELSEWHERE = /\b(another|a different|the other) gym\b|\bsomewhere else\b|\belsewhere\b|\botro gimnasio\b|\b(signed up|joined|going|went|membership) (at|with|to) (la fitness|24 ?hour|planet fitness|crunch|equinox|orange ?theory|f45|crossfit|eos|gold'?s|chuze|anytime|the y\b|ymca|lifetime)/i;

/** Does this message need someone to get back to them, and is it a no? `before`: the last thing we sent, which they may be answering */
function asksFor(text: string, social: boolean, before: Before | null): { asks: Asks; refused: boolean } {
  const says = (asks: Asks) => ({ asks, refused: false });
  const words = text.replace(LINK, " ").replace(NOT_WORDS, " ").trim();
  // A shared post, a picture or a smiley under a story asks nothing. A picture sent as a text may.
  if (!words) return says(social || text ? "no" : "yes");
  if (confirmsVisit(text)) return says("no");
  const no = readNo(text, before);
  if (no) return no;
  if (closes(text, before)) return says("no");
  return says(!text.includes("?") && (NOT_NOW.test(text) || ELSEWHERE.test(text)) ? "maybe" : "yes");
}

// ---------------------------------------------------------------------------
// What they want, and what they bring up

const WANTED: Record<Want, RegExp> = {
  open_gym: /\bopen[- ]?gym\b|\b(work(ing)? ?out|train(ing)?|lift(ing)?|gym) (on my own|by myself|alone|solo)\b|\bon my own\b|\bby myself\b|\bfree weights?\b|\b(gym|24 ?hour|24\/7) access\b|\baccess to the gym\b|\bprivate gym\b/i,
  classes: /\b(class|classes)\b|\b(small )?group (training|workouts?|fitness|sessions?)\b|\bbootcamp\b|\bmetcon\b/i,
  personal_training: /\bpersonal (train(er|ing)|coach)|\b(one|1)[- ]?on[- ]?(one|1)\b|\b1:1\b|\bprivate (training|sessions?|coach(ing)?)\b/i,
};
const NOT_WANTED = /\b(not|don'?t|no|without|isn'?t)\b[^.!?,;]{0,30}$/i;

/** The kinds of training they name, without the ones they say they don't want */
function wantsNamed(text: string): Want[] {
  return (Object.keys(WANTED) as Want[]).filter((w) => {
    const m = WANTED[w].exec(text);
    return m && !NOT_WANTED.test(text.slice(0, m.index));
  });
}

/** What leads bring up, as Grok and the founders see it */
export const TOPICS = {
  hours: "Hours and days",
  price: "Price or a deal",
  contract: "Contract length",
  distance: "Where it is, or how far",
  trial: "A free day or a pass",
  gym: "Equipment and the space",
  buildout: "The gym not being finished yet",
  injury: "An injury or pain",
  kids: "Training for their kids",
} as const;
export type Topic = keyof typeof TOPICS;

const ABOUT: Record<Topic, RegExp> = {
  hours: new RegExp(
    [
      /\b24 ?(\/ ?7|hours?|hrs?)\b/,
      /\b(gym|open|opening|closing|staffed|business|your|the|what|which) hours\b|\bhours (do|are|of|for)\b/,
      /\b(opens?|closes?|closed) (until|till|at|late|early|before|after|24|all (day|night))\b/,
      /\b(opens?|open gym|class(es)?) (on |during )?(the )?(sundays?|saturdays?|weekends?)\b|\bclass times?\b/,
      /\bwhat times?\b.{0,40}\b(class(es)?|open|close|gym|available|work|works)\b/,
      /\b(class|the|your|what'?s) schedules?\b(?! (an?|it|me|for|my)\b)|\bmy (work )?schedule\b/,
      /\b(work|working) (nights?|graveyard|weekends?|late)\b/,
      /\b(night|weekend|sunday|saturday|evening|morning|late|early|noon|midday) (class|classes|hours|access|sessions?|slots?)\b|\bany ?time (access|fitness)\b/,
      /\b(only|anything|available|unavailable|open gym)\b[^.!?]{0,30}\b(after|before|until|in the) (\d|late|morning|afternoon|evening|[ap]\.?m\b)/,
      /\b(times?|hours|schedule) (that |which )?(would|do|does|did|wo|don'?t really) ?(n'?t)? (work|fit)\b|\btoo (early|late) for me\b/,
    ]
      .map((r) => r.source)
      .join("|"),
    "i",
  ),
  price: /\b(price|prices|pricing|costs?|how much|fees?|rates?|monthly|(per|a|\/) ?month|expensive|afford|budget|cheap(er)?|deals?|specials|promo(tion)?s?|discounts?|(the|an?|this|that|any|your|current|special|intro) offers?)\b|\$ ?\d/i, // not "do you offer…"
  contract: /\b(contracts?|commit(ment)?s?|annual|full year|(1|2|one|two|a) year|\d+ months? (package|membership|commitment|contract)|month[- ]to[- ]month|cancel any ?time|lock(ed)? in|grandfather(ed)?)\b/i,
  distance: /\b(address|located|location|too far|how far|closer to|close to|distance|minutes? (away|drive)|nearby|near me|parking)\b/i,
  trial: /\b(trials?|guest pass|day pass|free (day|pass|class|session|workout|week)|drop[- ]?in|1 day|one day)\b/i,
  gym: /\b(equipment|machines?|racks?|squat|barbells?|dumbbells?|treadmills?|cardio|sauna|showers?|lockers?|bathrooms?|turf|facility|free weights?|crowd(ed|s)?)\b/i,
  buildout: /\b(build[- ]?out|renovat\w*|construction|under construction|expansion|expanding|up and running|still building|(not|isn'?t|when|once|until|till) [^.!?]{0,40}\b(fully done|finished|complete[d]?|open(ed)? yet|expanded))\b/i,
  injury: /\b(injur(y|ed|ies)|surger(y|ies)|rehab|physical therap|(back|knee|shoulder|hip|neck|joint) (pain|issues?|problems?)|in pain|cleared to)/i,
  kids: /\bmy (son|sons|daughter|daughters|kid|kids|child|children|boy|girl|teen(ager)?)\b|\b\d{1,2}[- ]?(years?|yr|yrs)[- ]old\b|\bchild ?care\b/i,
};
const topicsIn = (said: string): Topic[] => (Object.keys(ABOUT) as Topic[]).filter((t) => ABOUT[t].test(said));

/** One message of theirs, read by the rules. `ours`: what we sent them before it, automatic texts too, oldest first. */
export function readWords(said: string, social: boolean, ours: Before[]): { asks: Asks; refused: boolean; wants: Want[]; topics: Topic[] } {
  const text = plain(said);
  // It quotes us: none of it is theirs. A "?" put on a text of ours still wants to know something.
  if (reactsTo(text, ours.map((o) => plain(o.body)))) return { asks: /^questioned\b/i.test(text) ? "yes" : "no", refused: false, wants: [], topics: [] };
  return { ...asksFor(text, social, ours.at(-1) ?? null), wants: wantsNamed(text), topics: topicsIn(text) };
}
