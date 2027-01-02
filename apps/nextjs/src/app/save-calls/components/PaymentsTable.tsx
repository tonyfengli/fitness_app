"use client";

/**
 * The Payments tab, in the format of the migration board: everybody on the last finalized list, and below it whoever isn't on it
 * and has signed up or paid. A line has the plan, the next charge, the charges of three months, and a label when there is
 * something to say; a click opens the story. Who needs attention and every word here come from the server
 * (lib/payments/rules.ts), so the page can't disagree with the sales list.
 */

import type { ReactNode } from "react";
import { useState } from "react";

import type { PaymentRow } from "../types";

interface PaymentsTableProps {
  members: PaymentRow[];
  /** The last finalized month, "December" */
  month: string;
  onCopyPhone: (phone: string) => void;
}

type Filter = "all" | "owes" | "not_charged";
type SortBy = "name" | "next";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "$264", "$63.43" */
export const shortMoney = (n: number) => (Number.isInteger(n) ? `$${n.toLocaleString("en-US")}` : money(n));
const monthLabel = (month: string) => new Date(`${month}-01T12:00:00`).toLocaleDateString("en-US", { month: "short" });
export const owing = (members: PaymentRow[]) => members.filter((m) => m.flag === "owes");
export const totalOwed = (members: PaymentRow[]) => Math.round(owing(members).reduce((t, m) => t + m.owed, 0) * 100) / 100;

// Who owes first, then who isn't charged, then everybody else
const rank = (m: PaymentRow) => (m.flag === "owes" ? 0 : m.flag === "not_charged" ? 1 : 2);
function inOrder(a: PaymentRow, b: PaymentRow, by: SortBy, dir: 1 | -1) {
  const byName = a.name.localeCompare(b.name);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (by === "name") return byName * dir;
  if (!a.next.date || !b.next.date) return Number(!a.next.date) - Number(!b.next.date) || byName; // no charge ahead: last, either way
  return a.next.date.localeCompare(b.next.date) * dir || byName;
}

// A phone has the name and the next charge on one line and the charges below them
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 px-3 min-[520px]:grid-cols-[minmax(0,1fr)_58px_300px] min-[900px]:grid-cols-[minmax(0,1fr)_120px_516px] min-[900px]:gap-x-4 min-[900px]:px-4";

const CHIP = { bad: "bg-red-100 text-red-700", warn: "bg-orange-100 text-orange-800", mute: "bg-gray-100 text-gray-700" } as const;

/** Three months, one column each: what was paid, and in red what is unpaid */
function Charges({ member }: { member: PaymentRow }) {
  const box = "col-span-2 grid grid-cols-3 overflow-hidden rounded-lg border border-gray-200 bg-gray-50 min-[520px]:col-span-1";
  if (member.paidBy && member.flag !== "not_charged" && !member.unpaid.length) {
    return (
      <div className={box}>
        <div className="col-span-3 px-3 py-[9px] text-[13px] text-gray-600">Paid on {member.paidBy.name}&apos;s card</div>
      </div>
    );
  }
  return (
    <div className={box}>
      {member.ledger.map(({ month, charges }) => {
        const lines = [...charges.map((c) => ({ ...c, tag: null })), ...member.unpaid.filter((u) => u.date.startsWith(month)).map((u) => ({ ...u, tag: u.failed ? "failed" : "unpaid" }))].sort((a, b) => a.date.localeCompare(b.date));
        return (
          <div key={month} className="min-w-0 border-l border-gray-200 px-[7px] pb-[7px] pt-1.5 first:border-l-0 min-[900px]:px-2.5 min-[900px]:pb-2 min-[900px]:pt-[7px]">
            <div className="mb-[3px] text-[10.5px] font-semibold uppercase leading-[1.45] tracking-[.09em] text-gray-500">{monthLabel(month)}</div>
            {!lines.length && <div className="font-mono text-[12.5px] leading-[1.6] text-gray-500">–</div>}
            {lines.map((l, i) => (
              <div
                key={`${l.date}-${i}`}
                className={`grid grid-cols-[2ch_1fr] gap-x-[5px] font-mono text-xs leading-[1.6] tabular-nums min-[900px]:grid-cols-[2ch_9ch_1fr] min-[900px]:gap-x-[7px] min-[900px]:text-[12.5px] ${l.tag ? "text-red-700" : ""}`}
              >
                <span className={`text-right ${l.tag ? "" : "text-gray-500"}`}>{Number(l.date.slice(8))}</span>
                <span className={`text-right ${l.tag ? "font-semibold" : ""}`}>{money(l.amount)}</span>
                {l.tag && (
                  <span className="col-start-2 -mt-0.5 mb-[3px] text-right font-sans text-[10.5px] font-semibold uppercase leading-[1.2] tracking-[.04em] min-[900px]:col-start-3 min-[900px]:my-0 min-[900px]:text-left min-[900px]:leading-[1.9]">
                    {l.tag}
                  </span>
                )}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Story({ member, onCopyPhone }: { member: PaymentRow; onCopyPhone: (phone: string) => void }) {
  const [copied, setCopied] = useState(false);
  const phone = member.phone;
  return (
    <div className="grid gap-4 border-t border-gray-200 bg-gray-50 px-3 pb-4 pt-3.5 min-[520px]:grid-cols-[minmax(0,1fr)_auto] min-[900px]:px-4">
      <dl className="grid min-[520px]:grid-cols-[max-content_minmax(0,1fr)] min-[520px]:gap-x-4 min-[520px]:gap-y-1">
        {member.story.map((line, i) => (
          <div key={i} className="contents">
            <dt className="text-gray-500">{line.when}</dt>
            <dd className="mb-2 min-[520px]:mb-0">{line.what}</dd>
          </div>
        ))}
      </dl>
      <div className="flex items-start gap-2">
        {phone ? (
          <>
            <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="whitespace-nowrap rounded-md border border-gray-900 bg-gray-900 px-3 py-1.5 font-medium text-white hover:bg-gray-800">
              Call
            </a>
            <button
              type="button"
              onClick={() => {
                onCopyPhone(phone);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="whitespace-nowrap rounded-md border border-gray-300 bg-white px-3 py-1.5 font-medium hover:bg-gray-100"
            >
              {copied ? "Copied" : "Copy number"}
            </button>
          </>
        ) : (
          <span className="py-1.5 text-gray-500">No phone number</span>
        )}
      </div>
    </div>
  );
}

function Row({ member, open, onToggle, onCopyPhone }: { member: PaymentRow; open: boolean; onToggle: () => void; onCopyPhone: (phone: string) => void }) {
  const words = member.name.trim().split(/\s+/);
  const { next, chip } = member;
  const isOff = next.note === "won't run";
  return (
    <li className="border-b border-gray-200 last:border-b-0">
      <div className={`${COLUMNS} cursor-pointer items-start gap-y-2.5 py-3 hover:bg-gray-50`} onClick={onToggle}>
        <div className="min-w-0">
          <button
            type="button"
            aria-expanded={open}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className="rounded text-left text-sm font-semibold leading-[1.35] text-gray-900 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 min-[900px]:text-[15px]"
          >
            {words.slice(0, -1).join(" ")}{" "}
            <span className="whitespace-nowrap">
              {words.at(-1)}
              <span aria-hidden className={`ml-2 inline-block h-1.5 w-1.5 border-b-[1.5px] border-r-[1.5px] border-gray-500 ${open ? "-rotate-[135deg]" : "mb-[3px] rotate-45"}`} />
            </span>
          </button>
          <div className="mt-px text-[13px] leading-[1.45] text-gray-500">{member.helper}</div>
          {chip && <span className={`mt-1.5 inline-block rounded px-2 py-0.5 text-xs font-medium ${CHIP[chip.tone]}`}>{chip.text}</span>}
        </div>
        <div className={`pt-0.5 text-right text-[13px] tabular-nums min-[520px]:text-left ${next.date ? "font-mono" : ""} ${isOff || !next.date ? "text-gray-500" : ""}`}>
          <span className={isOff ? "line-through" : ""}>{next.text}</span>
          {next.note && <span className="block font-sans text-xs font-medium text-orange-800">{next.note}</span>}
        </div>
        <Charges member={member} />
      </div>
      {open && <Story member={member} onCopyPhone={onCopyPhone} />}
    </li>
  );
}

function Pill({ on, onClick, label, tone = "", children }: { on: boolean; onClick: () => void; label: string; tone?: string; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`rounded-lg border px-3 py-[7px] font-medium text-gray-700 ${on ? "border-gray-900 bg-gray-100" : "border-gray-200 bg-white hover:border-gray-300"}`}>
      {label} <span className={`ml-0.5 font-semibold tabular-nums ${tone || "text-gray-900"}`}>{children}</span>
    </button>
  );
}

export function PaymentsTable({ members, month, onCopyPhone }: PaymentsTableProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<{ by: SortBy; dir: 1 | -1 }>({ by: "next", dir: 1 });
  // The first one who owes is open, so that it shows what a click does
  const [open, setOpen] = useState(() => new Set([...owing(members)].sort((a, b) => inOrder(a, b, "next", 1)).slice(0, 1).map((m) => m.memberId)));
  const toggle = (id: string) => setOpen((now) => new Set(now.has(id) ? [...now].filter((x) => x !== id) : [...now, id]));

  const owes = owing(members);
  const notCharged = members.filter((m) => m.flag === "not_charged");
  const sections = [
    { key: "finalized" as const, title: `Finalized members, ${month}` },
    { key: "below" as const, title: "Not finalized, but signed up or paid" },
  ].map((s) => {
    const all = members.filter((m) => m.section === s.key);
    return { ...s, all: all.length, rows: all.filter((m) => filter === "all" || m.flag === filter).sort((a, b) => inOrder(a, b, sort.by, sort.dir)) };
  });
  const nobody = sections.every((s) => !s.rows.length);

  const heading = (by: SortBy, label: string) => (
    <button type="button" title={`Sort by ${label.toLowerCase()}`} onClick={() => setSort((now) => ({ by, dir: now.by === by && now.dir === 1 ? -1 : 1 }))} className="py-2.5 text-left">
      {label}
      {sort.by === by && <span className="ml-[5px] text-[10px] text-blue-600">{sort.dir === 1 ? "▲" : "▼"}</span>}
    </button>
  );

  return (
    <div className="text-sm leading-[1.45] text-gray-900">
      <div className="mb-3 flex flex-wrap gap-2">
        <Pill label="Everyone" on={filter === "all"} onClick={() => setFilter("all")}>
          {members.length}
        </Pill>
        <Pill label="Owe money" tone={owes.length ? "text-red-700" : ""} on={filter === "owes"} onClick={() => setFilter("owes")}>
          {owes.length ? `${owes.length} · ${shortMoney(totalOwed(members))}` : 0}
        </Pill>
        <Pill label="Not being charged" tone={notCharged.length ? "text-orange-800" : ""} on={filter === "not_charged"} onClick={() => setFilter("not_charged")}>
          {notCharged.length}
        </Pill>
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <div className={`${COLUMNS} items-start border-b border-gray-200 bg-gray-100 text-[13px] font-semibold`}>
          {heading("name", "Client")}
          {heading("next", "Next charge")}
          <div className="hidden py-2.5 min-[520px]:block">Charges</div>
        </div>
        {sections.map(
          (s) =>
            !!s.rows.length && (
              <section key={s.key} aria-label={s.title}>
                <h3 className={`flex items-baseline gap-2 border-b border-gray-200 px-3 py-2.5 font-semibold min-[900px]:px-4 ${s.key === "below" ? "border-t-8 border-t-gray-50 bg-gray-100" : ""}`}>
                  {s.title}
                  <span className="font-medium text-gray-500">{filter === "all" ? s.all : `${s.rows.length} of ${s.all}`}</span>
                </h3>
                <ul>
                  {s.rows.map((m) => (
                    <Row key={m.memberId} member={m} open={open.has(m.memberId)} onToggle={() => toggle(m.memberId)} onCopyPhone={onCopyPhone} />
                  ))}
                </ul>
              </section>
            ),
        )}
        {nobody && <div className="px-4 py-8 text-center text-gray-500">{filter === "owes" ? "Nobody owes anything." : "Everybody is being charged."}</div>}
      </div>
      <p className="mx-0.5 mt-2.5 text-[13px] text-gray-500">Someone new shows up at the bottom the moment they sign or pay, and moves up once their month is finalized.</p>
    </div>
  );
}
