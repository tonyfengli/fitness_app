/**
 * Print lead follow-up views from live Kilo (read-only), to check by eye against Kilo's own
 * agent report. Output holds lead names: keep it out of git.
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/kilo-leads-peek.ts [view] [--date YYYY-MM-DD] [--person NAME] [--lead TEXT] [--json]
 * view: summary (default), waiting, new, appointments, activity, story
 */

import { leadFollowUp, VIEWS, type View } from "~/lib/kilo-leads";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const view = (process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "summary") as View;
if (!VIEWS.includes(view)) throw new Error(`view must be one of ${VIEWS.join(", ")}`);

async function main() {
  const t = Date.now();
  const r = await leadFollowUp({ view, date: arg("date"), person: arg("person"), lead: arg("lead") });
  console.log(process.argv.includes("--json") ? JSON.stringify(r.data, null, 2) : r.text);
  console.error(`\n(${Date.now() - t} ms, ${r.text.length} characters)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
