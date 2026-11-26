"use client";

/**
 * Content tab: the gym's content calendar (ai-crew/docs/CONTENT-CALENDAR.md). A plan is one
 * span of days, two weeks by default; its posts are laid out week by week. Each post carries a
 * category (why it exists: attract, grow, nurture, convert), an optional topic, a format, who
 * films it and where it stands. Naming who films creates that founder's filming task on the
 * Team tab. Everything is read and written through /api/agent/content; the rules live in
 * ~/lib/content/calendar and this file only lays them out.
 */

import { useCallback, useEffect, useState } from "react";

import type { Boost, Calendar, CalendarItem, Category, Format, Founder, ItemStatus, PlanLine, PlanStatus, Topic } from "~/lib/content/calendar";

interface View {
  today: string;
  plans: PlanLine[];
  topics: Topic[];
  founders: Founder[];
  calendar: Calendar | null;
  taskNote?: string | null;
}

const CATEGORIES: Category[] = ["attract", "grow", "nurture", "convert"];
const FORMATS: Format[] = ["reel", "carousel", "static", "story"];
const STATUSES: ItemStatus[] = ["idea", "approved", "filmed", "edited", "posted"];
const BOOSTS: Boost[] = ["undecided", "yes", "no"];
const PLAN_STATUSES: PlanStatus[] = ["draft", "ready", "reviewed"];

const CATEGORY_HELP: Record<Category, string> = {
  attract: "pulls new people to the page",
  grow: "wins followers",
  nurture: "for the people already following",
  convert: "asks for the visit or the sale",
};
const CATEGORY_COLOR: Record<Category, string> = { attract: "text-purple-700", grow: "text-blue-700", nurture: "text-green-700", convert: "text-pink-700" };
const PLAN_STATUS_LABEL: Record<PlanStatus, string> = { draft: "Being filled in", ready: "Ready for review", reviewed: "Reviewed" };
const STATUS_COLOR: Record<ItemStatus, string> = { idea: "bg-gray-100 text-gray-700", approved: "bg-blue-100 text-blue-800", filmed: "bg-amber-100 text-amber-900", edited: "bg-amber-100 text-amber-900", posted: "bg-green-100 text-green-800" };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const at = (day: string) => new Date(`${day}T12:00:00Z`);
const fmt = (day: string, opts: Intl.DateTimeFormatOptions) => at(day).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
const short = (day: string) => fmt(day, { month: "short", day: "numeric" });
const addDays = (day: string, n: number) => new Date(at(day).getTime() + n * 864e5).toISOString().slice(0, 10);
const span = (p: Pick<PlanLine, "startsOn" | "endsOn">) => `${short(p.startsOn)} – ${short(p.endsOn)}`;
const nextMonday = (day: string) => addDays(day, ((8 - at(day).getUTCDay()) % 7) || 7);

const input = "w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm text-gray-900 focus:border-blue-500 focus:outline-none";
const label = "block text-xs font-medium text-gray-600";
const primary = "rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50";
const plain = "rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

type Draft = Record<"title" | "postDate" | "category" | "format" | "topicId" | "notes" | "inspirationUrl" | "boost" | "filmerId" | "filmBy" | "status" | "postedUrl", string>;

const draftOf = (item: CalendarItem | null, postDate: string): Draft => ({
  title: item?.title ?? "",
  postDate: item?.postDate ?? postDate,
  category: item?.category ?? "",
  format: item?.format ?? "",
  topicId: item?.topicId ?? "",
  notes: item?.notes ?? "",
  inspirationUrl: item?.inspirationUrl ?? "",
  boost: item?.boost ?? "",
  filmerId: item?.filmerId ?? "",
  filmBy: item?.filmBy ?? "",
  status: item?.status ?? "idea",
  postedUrl: item?.postedUrl ?? "",
});

function ItemForm({ item, postDate, plan, topics, founders, busy, onSave, onDelete, onCancel }: { item: CalendarItem | null; postDate: string; plan: PlanLine; topics: Topic[]; founders: Founder[]; busy: boolean; onSave: (d: Draft) => void; onDelete?: () => void; onCancel: () => void }) {
  const [d, setD] = useState<Draft>(() => draftOf(item, postDate));
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setD((prev) => ({ ...prev, [key]: e.target.value }));
  const offered = topics.filter((t) => t.active || t.id === d.topicId);
  const ready = d.title.trim() && d.postDate && d.category && d.format;

  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4">
      <div className="grid gap-3 sm:grid-cols-6">
        <div className="sm:col-span-4">
          <label className={label}>Title</label>
          <input className={input} value={d.title} onChange={set("title")} placeholder="Demolition Day" autoFocus />
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Post date</label>
          <input type="date" className={input} value={d.postDate} min={plan.startsOn} max={plan.endsOn} onChange={set("postDate")} />
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Category</label>
          <select className={input} value={d.category} onChange={set("category")}>
            <option value="">Choose…</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {cap(c)}: {CATEGORY_HELP[c]}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Format</label>
          <select className={input} value={d.format} onChange={set("format")}>
            <option value="">Choose…</option>
            {FORMATS.map((f) => (
              <option key={f} value={f}>
                {cap(f)}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Topic (optional)</label>
          <select className={input} value={d.topicId} onChange={set("topicId")}>
            <option value="">None</option>
            {offered.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-6">
          <label className={label}>Hook and notes</label>
          <textarea className={input} rows={2} value={d.notes} onChange={set("notes")} placeholder="The first line or first slide, and the points to cover" />
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Who films</label>
          <select className={input} value={d.filmerId} onChange={set("filmerId")}>
            <option value="">Nobody yet</option>
            {founders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Film by</label>
          <input type="date" className={input} value={d.filmBy} onChange={set("filmBy")} />
          {d.filmerId && !d.filmBy && <p className="mt-1 text-xs text-gray-500">Left empty: a week before the post date.</p>}
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Status</label>
          <select className={input} value={d.status} onChange={set("status")}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {cap(s)}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Boost</label>
          <select className={input} value={d.boost} onChange={set("boost")}>
            <option value="">From the category</option>
            {BOOSTS.map((b) => (
              <option key={b} value={b}>
                {cap(b)}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Inspiration link</label>
          <input className={input} value={d.inspirationUrl} onChange={set("inspirationUrl")} placeholder="https://…" />
        </div>
        <div className="sm:col-span-2">
          <label className={label}>Posted link</label>
          <input className={input} value={d.postedUrl} onChange={set("postedUrl")} placeholder="https://…" />
        </div>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <button className={primary} disabled={busy || !ready} onClick={() => onSave(d)}>
          {item ? "Save" : "Add to the calendar"}
        </button>
        <button className={plain} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        {onDelete && (
          <button className="ml-auto text-sm font-medium text-red-700 hover:underline disabled:opacity-50" disabled={busy} onClick={onDelete}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

function ItemRow({ item, onOpen }: { item: CalendarItem; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-gray-50">
      <div className={`text-xs font-medium ${CATEGORY_COLOR[item.category]}`}>
        {cap(item.category)} · {cap(item.format)}
        {item.topic ? ` · ${item.topic}` : ""}
      </div>
      <div className="text-sm font-semibold text-gray-900">{item.title}</div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
        <span className={`rounded px-1.5 py-0.5 font-medium ${STATUS_COLOR[item.status]}`}>{cap(item.status)}</span>
        <span className="text-gray-600">{item.filmer ? `${item.filmer} films${item.filmBy ? ` by ${short(item.filmBy)}` : ""}` : "Nobody films yet"}</span>
        {item.boost === "yes" && <span className="text-gray-600">· Boost</span>}
      </div>
    </button>
  );
}

function TopicList({ topics, busy, send }: { topics: Topic[]; busy: boolean; send: (action: string, payload: Record<string, unknown>) => Promise<boolean> }) {
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const move = async (index: number) => {
    const a = topics[index];
    const b = topics[index - 1];
    if (!a || !b) return;
    if (await send("update_topic", { topicId: a.id, sortOrder: b.sortOrder })) await send("update_topic", { topicId: b.id, sortOrder: a.sortOrder === b.sortOrder ? b.sortOrder + 1 : a.sortOrder });
  };
  return (
    <section>
      <h2 className="text-xl font-semibold text-gray-900">Topics</h2>
      <p className="mt-1 text-sm text-gray-600">What a post is about. Optional on every post; the category says why it exists, the topic says what it covers.</p>
      <div className="mt-3 rounded-lg border border-gray-200 bg-white">
        {topics.length === 0 && <p className="px-4 py-3 text-sm text-gray-500">No topics yet.</p>}
        {topics.map((t, index) => (
          <div key={t.id} className="flex items-center gap-3 border-b border-gray-100 px-4 py-2 text-sm last:border-0">
            {renaming?.id === t.id ? (
              <>
                <input className={`${input} max-w-xs`} value={renaming.name} onChange={(e) => setRenaming({ id: t.id, name: e.target.value })} autoFocus />
                <button
                  className={primary}
                  disabled={busy || !renaming.name.trim()}
                  onClick={async () => {
                    if (await send("update_topic", { topicId: t.id, name: renaming.name })) setRenaming(null);
                  }}
                >
                  Save
                </button>
                <button className={plain} onClick={() => setRenaming(null)}>
                  Cancel
                </button>
              </>
            ) : (
              <>
                <span className={t.active ? "font-medium text-gray-900" : "text-gray-400 line-through"}>{t.name}</span>
                {!t.active && <span className="text-xs text-gray-500">retired</span>}
                <span className="ml-auto flex gap-3 text-xs font-medium text-blue-700">
                  {index > 0 && (
                    <button className="hover:underline" disabled={busy} onClick={() => void move(index)}>
                      Move up
                    </button>
                  )}
                  <button className="hover:underline" disabled={busy} onClick={() => setRenaming({ id: t.id, name: t.name })}>
                    Rename
                  </button>
                  <button className="hover:underline" disabled={busy} onClick={() => void send("update_topic", { topicId: t.id, active: !t.active })}>
                    {t.active ? "Retire" : "Bring back"}
                  </button>
                </span>
              </>
            )}
          </div>
        ))}
        <div className="flex gap-2 border-t border-gray-200 px-4 py-3">
          <input className={`${input} max-w-xs`} value={name} onChange={(e) => setName(e.target.value)} placeholder="New topic" />
          <button
            className={plain}
            disabled={busy || !name.trim()}
            onClick={async () => {
              if (await send("add_topic", { name })) setName("");
            }}
          >
            Add
          </button>
        </div>
      </div>
    </section>
  );
}

export function ContentTab() {
  const [data, setData] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showTest, setShowTest] = useState(false);
  const [open, setOpen] = useState<string | null>(null); // an item id, or "new:<day>"
  const [newPlan, setNewPlan] = useState<{ startsOn: string; days: string; fillBy: string; reviewOn: string; ownerId: string; isTest: boolean } | null>(null);

  const planId = data?.calendar?.plan.id ?? null;

  const load = useCallback(async (plan: string | null, test: boolean) => {
    try {
      const params = new URLSearchParams();
      if (plan) params.set("plan", plan);
      if (test) params.set("test", "1");
      const res = await fetch(`/api/agent/content?${params.toString()}`);
      const body = (await res.json()) as View & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load(null, false);
  }, [load]);

  /** One write; the reply is the fresh calendar. False when the server refused it (the reason is shown). */
  const send = useCallback(
    async (action: string, payload: Record<string, unknown>): Promise<boolean> => {
      setBusy(true);
      setNotice(null);
      try {
        const res = await fetch("/api/agent/content", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, planId, includeTest: showTest, ...payload }) });
        const body = (await res.json()) as View & { error?: string };
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setData(body);
        setError(null);
        if (body.taskNote) setNotice(body.taskNote);
        return true;
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [planId, showTest],
  );

  if (error && !data) return <p className="mt-8 text-sm text-red-700">Couldn&apos;t load the content calendar: {error}</p>;
  if (!data) return <p className="mt-8 text-sm text-gray-500">Loading…</p>;

  const { calendar, plans, topics, founders } = data;
  const lastReal = plans.find((p) => !p.isTest);
  const startNewPlan = () => {
    const startsOn = lastReal && lastReal.endsOn >= data.today ? addDays(lastReal.endsOn, 1) : nextMonday(data.today);
    setNewPlan({ startsOn, days: "14", fillBy: "", reviewOn: "", ownerId: "", isTest: showTest });
  };

  const saveItem = async (item: CalendarItem | null, d: Draft) => {
    const payload = { ...d, topicId: d.topicId || null, filmerId: d.filmerId || null, filmBy: d.filmBy || null, boost: d.boost || undefined };
    if (await send(item ? "update_item" : "add_item", item ? { itemId: item.id, ...payload } : payload)) setOpen(null);
  };

  return (
    <div className="mt-8 space-y-10">
      <section>
        <div className="flex flex-wrap items-center gap-3">
          {plans.length > 0 && (
            <select
              className={`${input} w-auto`}
              value={planId ?? ""}
              onChange={(e) => {
                setOpen(null);
                void load(e.target.value, showTest);
              }}
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {span(p)} · {p.items} post{p.items === 1 ? "" : "s"}
                  {p.isTest ? " · rehearsal" : ""}
                </option>
              ))}
            </select>
          )}
          <button className={plain} onClick={startNewPlan} disabled={busy}>
            New plan
          </button>
          <label className="ml-auto flex items-center gap-2 text-xs text-gray-600">
            <input
              type="checkbox"
              checked={showTest}
              onChange={(e) => {
                setShowTest(e.target.checked);
                setOpen(null);
                void load(null, e.target.checked);
              }}
            />
            Show rehearsal plans
          </label>
        </div>

        {newPlan && (
          <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
            <div className="grid gap-3 sm:grid-cols-5">
              <div>
                <label className={label}>Starts</label>
                <input type="date" className={input} value={newPlan.startsOn} onChange={(e) => setNewPlan({ ...newPlan, startsOn: e.target.value })} />
              </div>
              <div>
                <label className={label}>Days covered</label>
                <input type="number" min={1} max={92} className={input} value={newPlan.days} onChange={(e) => setNewPlan({ ...newPlan, days: e.target.value })} />
              </div>
              <div>
                <label className={label}>Fill in by (optional)</label>
                <input type="date" className={input} value={newPlan.fillBy} onChange={(e) => setNewPlan({ ...newPlan, fillBy: e.target.value })} />
              </div>
              <div>
                <label className={label}>Review on (optional)</label>
                <input type="date" className={input} value={newPlan.reviewOn} onChange={(e) => setNewPlan({ ...newPlan, reviewOn: e.target.value })} />
              </div>
              <div>
                <label className={label}>Filled in by</label>
                <select className={input} value={newPlan.ownerId} onChange={(e) => setNewPlan({ ...newPlan, ownerId: e.target.value })}>
                  <option value="">Not set</option>
                  {founders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={newPlan.isTest} onChange={(e) => setNewPlan({ ...newPlan, isTest: e.target.checked })} />
              Rehearsal (a practice plan, kept apart from the real ones)
            </label>
            <div className="mt-4 flex gap-2">
              <button
                className={primary}
                disabled={busy || !newPlan.startsOn || !(Number(newPlan.days) >= 1)}
                onClick={async () => {
                  const endsOn = addDays(newPlan.startsOn, Math.round(Number(newPlan.days)) - 1);
                  if (newPlan.isTest) setShowTest(true);
                  if (await send("create_plan", { planId: undefined, startsOn: newPlan.startsOn, endsOn, fillBy: newPlan.fillBy || undefined, reviewOn: newPlan.reviewOn || undefined, ownerId: newPlan.ownerId || undefined, isTest: newPlan.isTest })) setNewPlan(null);
                }}
              >
                Create the plan
              </button>
              <button className={plain} onClick={() => setNewPlan(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {notice && <p className="mt-3 rounded-md border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-900">{notice}</p>}
      </section>

      {!calendar && !newPlan && <p className="text-sm text-gray-600">No plan yet. Start one with New plan: two weeks is the usual span.</p>}

      {calendar && (
        <>
          <section>
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <div>
                <h2 className="text-xl font-semibold text-gray-900">
                  {span(calendar.plan)}
                  {calendar.plan.isTest && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">Rehearsal</span>}
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  {calendar.counts.total} post{calendar.counts.total === 1 ? "" : "s"}
                  {FORMATS.filter((f) => calendar.counts.byFormat[f] > 0).map((f) => ` · ${calendar.counts.byFormat[f]} ${f}${calendar.counts.byFormat[f] === 1 || f === "static" ? "" : "s"}`)}
                  {calendar.counts.noFilmer > 0 ? ` · ${calendar.counts.noFilmer} with nobody to film` : ""}
                </p>
              </div>
              <div>
                <label className={label}>Status</label>
                <select className={`${input} w-auto`} value={calendar.plan.status} disabled={busy} onChange={(e) => void send("update_plan", { status: e.target.value })}>
                  {PLAN_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {PLAN_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={label}>Fill in by</label>
                <input type="date" className={`${input} w-auto`} value={calendar.plan.fillBy ?? ""} disabled={busy} onChange={(e) => void send("update_plan", { fillBy: e.target.value || null })} />
              </div>
              <div>
                <label className={label}>Review on</label>
                <input type="date" className={`${input} w-auto`} value={calendar.plan.reviewOn ?? ""} disabled={busy} onChange={(e) => void send("update_plan", { reviewOn: e.target.value || null })} />
              </div>
              <div>
                <label className={label}>Filled in by</label>
                <select className={`${input} w-auto`} value={calendar.plan.ownerId ?? ""} disabled={busy} onChange={(e) => void send("update_plan", { ownerId: e.target.value || null })}>
                  <option value="">Not set</option>
                  {founders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              {(calendar.plan.isTest || calendar.counts.total === 0) && (
                <button
                  className="text-sm font-medium text-red-700 hover:underline disabled:opacity-50"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(calendar.plan.isTest ? "Remove this rehearsal plan and everything in it?" : "Remove this empty plan?")) void send("delete_plan", {});
                  }}
                >
                  Remove plan
                </button>
              )}
            </div>
          </section>

          <section className="grid gap-6 lg:grid-cols-2">
            {calendar.weeks.map((week) => (
              <div key={week.startsOn} className="rounded-lg border border-gray-200 bg-white p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-200 pb-2">
                  <h3 className="text-base font-semibold text-gray-900">
                    {short(week.days[0] ?? week.startsOn)} – {short(week.days[week.days.length - 1] ?? week.startsOn)}
                  </h3>
                  {week.items > 0 && week.missing.length > 0 ? (
                    <span className="text-xs font-medium text-orange-800">No {week.missing.join(", ")} post this week</span>
                  ) : week.items > 0 ? (
                    <span className="text-xs font-medium text-blue-700">One of each category</span>
                  ) : null}
                </div>
                {week.days.map((day) => {
                  const items = calendar.items.filter((i) => i.postDate === day);
                  const adding = open === `new:${day}`;
                  return (
                    <div key={day} className="flex gap-3 border-b border-gray-100 py-2 last:border-0">
                      <div className={`w-12 shrink-0 rounded-md py-1 text-center ${day === data.today ? "bg-blue-100" : "bg-gray-100"}`}>
                        <div className="text-[10px] font-medium uppercase tracking-wide text-gray-500">{fmt(day, { weekday: "short" })}</div>
                        <div className="text-base font-bold leading-tight text-gray-900">{fmt(day, { day: "numeric" })}</div>
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        {items.map((item) =>
                          open === item.id ? (
                            <ItemForm
                              key={item.id}
                              item={item}
                              postDate={day}
                              plan={calendar.plan}
                              topics={topics}
                              founders={founders}
                              busy={busy}
                              onSave={(d) => void saveItem(item, d)}
                              onCancel={() => setOpen(null)}
                              onDelete={() => {
                                if (window.confirm(`Remove "${item.title}" from the calendar?`)) void send("delete_item", { itemId: item.id }).then((ok) => ok && setOpen(null));
                              }}
                            />
                          ) : (
                            <ItemRow key={item.id} item={item} onOpen={() => setOpen(item.id)} />
                          ),
                        )}
                        {adding ? (
                          <ItemForm item={null} postDate={day} plan={calendar.plan} topics={topics} founders={founders} busy={busy} onSave={(d) => void saveItem(null, d)} onCancel={() => setOpen(null)} />
                        ) : (
                          <button className="px-2 py-1 text-xs font-medium text-blue-700 hover:underline" onClick={() => setOpen(`new:${day}`)}>
                            + Add a post
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900">The mix</h2>
            <p className="mt-1 text-sm text-gray-600">The aim from Elev8 HQ is at least one post of each category every week.</p>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {CATEGORIES.map((c) => (
                <div key={c} className="rounded-lg border border-gray-200 bg-white p-4">
                  <div className="text-2xl font-bold text-gray-900">{calendar.counts.byCategory[c]}</div>
                  <div className={`text-sm font-semibold ${CATEGORY_COLOR[c]}`}>{cap(c)}</div>
                  <div className="text-xs text-gray-600">{cap(CATEGORY_HELP[c])}</div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      <TopicList topics={topics} busy={busy} send={send} />
    </div>
  );
}
