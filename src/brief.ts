import { z } from "zod";
import type { McpConnection } from "./connection.js";
import type { SourceId } from "./servers.js";

/* ---------- What we read from each server ---------- */

const visit = z.object({ start: z.string(), end: z.string(), staff: z.string(), client: z.string(), job: z.string(), address: z.string() });
const scheduleOut = z.array(visit);

const coldQuotesOut = z.object({
  count: z.number(),
  total_value: z.number(),
  quotes: z.array(z.object({ client: z.string(), description: z.string(), value: z.number(), days_waiting: z.number(), job_number: z.string() })),
});

const pipelineOut = z.object({
  open_quotes: z.object({ count: z.number(), value: z.number() }),
  booked_work: z.object({ count: z.number(), value: z.number() }),
  win_rate_percent: z.number().nullable().optional(),
});

const overdueOut = z.object({
  count: z.number(),
  total_overdue: z.number(),
  invoices: z.array(z.object({ number: z.string(), customer: z.string(), balance_due: z.number(), days_overdue: z.number() })),
});

const cashOut = z.object({
  total_owed: z.number(),
  overdue: z.number(),
  received_last_days: z.object({ days: z.number(), amount: z.number() }),
});

const chaseOut = z.object({
  to_chase: z.number(),
  skipped: z.number(),
  rows: z.array(
    z.object({
      number: z.string(),
      customer: z.string(),
      amount: z.number(),
      days_overdue: z.number(),
      outcome: z.string(),
      reason: z.string(),
    }),
  ),
});

const missedOut = z.object({
  window_days: z.number(),
  within_minutes: z.number(),
  inbound_calls: z.number(),
  no_callback_in_time: z.number(),
  calls: z.array(z.object({ contact: z.string(), phone: z.string().nullable().optional(), called_at: z.string(), outcome: z.string() })),
});

const unansweredOut = z.object({
  count: z.number(),
  conversations: z.array(
    z.object({
      contact: z.string(),
      phone: z.string().nullable().optional(),
      channel: z.string(),
      last_message: z.string().nullable().optional(),
      waiting_hours: z.number(),
    }),
  ),
});

const staleOut = z.object({
  count: z.number(),
  total_value: z.number(),
  deals: z.array(z.object({ name: z.string(), contact: z.string(), stage: z.string(), value: z.number(), days_idle: z.number() })),
});

export interface BriefData {
  schedule?: z.infer<typeof scheduleOut>;
  coldQuotes?: z.infer<typeof coldQuotesOut>;
  pipeline?: z.infer<typeof pipelineOut>;
  overdue?: z.infer<typeof overdueOut>;
  cash?: z.infer<typeof cashOut>;
  chase?: z.infer<typeof chaseOut>;
  missed?: z.infer<typeof missedOut>;
  unanswered?: z.infer<typeof unansweredOut>;
  stale?: z.infer<typeof staleOut>;
  /** Sources we could not reach, with the reason. The brief says so instead of guessing. */
  unavailable: Array<{ source: SourceId; reason: string }>;
}

async function read<T>(conn: McpConnection, tool: string, args: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
  const text = await conn.callTool(tool, args);
  return schema.parse(JSON.parse(text));
}

/** Calls the read tools on all three servers and returns what they said. One server being down never sinks the brief. */
export async function collectBriefData(conns: Record<SourceId, McpConnection | undefined>): Promise<BriefData> {
  const data: BriefData = { unavailable: [] };
  const run = async (source: SourceId, job: (c: McpConnection) => Promise<void>) => {
    const conn = conns[source];
    if (!conn) {
      data.unavailable.push({ source, reason: "the server did not start" });
      return;
    }
    try {
      await job(conn);
    } catch (err) {
      data.unavailable.push({ source, reason: (err as Error).message });
    }
  };
  await Promise.all([
    run("servicem8", async (c) => {
      const [schedule, coldQuotes, pipeline] = await Promise.all([
        read(c, "schedule", {}, scheduleOut),
        read(c, "cold_quotes", { older_than_days: 7 }, coldQuotesOut),
        read(c, "pipeline_summary", {}, pipelineOut),
      ]);
      Object.assign(data, { schedule, coldQuotes, pipeline });
    }),
    run("myob", async (c) => {
      const [overdue, cash, chase] = await Promise.all([
        read(c, "overdue_invoices", {}, overdueOut),
        read(c, "cash_summary", { days: 30 }, cashOut),
        read(c, "chase_plan", {}, chaseOut),
      ]);
      Object.assign(data, { overdue, cash, chase });
    }),
    run("ghl", async (c) => {
      const [missed, unanswered, stale] = await Promise.all([
        read(c, "missed_call_audit", { days: 7, within_minutes: 30 }, missedOut),
        read(c, "unanswered_conversations", {}, unansweredOut),
        read(c, "stale_opportunities", { days: 14 }, staleOut),
      ]);
      Object.assign(data, { missed, unanswered, stale });
    }),
  ]);
  data.unavailable.sort((a, b) => a.source.localeCompare(b.source));
  return data;
}

/* ---------- Writing the brief ---------- */

/** A quote this size deserves a phone call, not a text. */
export const BIG_QUOTE = 5000;

const LABEL: Record<SourceId, string> = { servicem8: "ServiceM8", myob: "MYOB", ghl: "GoHighLevel" };

export const money = (n: number) => `A$${Math.round(n).toLocaleString("en-AU")}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function waiting(hours: number): string {
  if (hours < 48) return `${Math.round(hours)} hours`;
  return `${Math.round(hours / 24)} days`;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
}

function digits(phone?: string | null): string {
  return (phone ?? "").replace(/\D/g, "");
}

/** The brief must never carry long dashes. Anything that sneaks in from a server or a model becomes a comma. */
export function stripDashes(text: string): string {
  return text.replace(/\s*[\u2013\u2014]\s*/g, ", ");
}

export interface RenderOptions {
  business: string;
  date: Date;
  /** True when every server is running on its built-in fictional data. */
  demo?: boolean;
}

export function renderBrief(d: BriefData, opts: RenderOptions): string {
  const out: string[] = [];
  const dateLabel = opts.date.toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const down = (s: SourceId) => d.unavailable.find((u) => u.source === s);

  out.push(`# Morning Brief for the Owner, ${opts.business}`, "", `${dateLabel}. Read from ServiceM8, MYOB and GoHighLevel at once.`, "");

  // The three numbers the Owner reads first.
  const heads: string[] = [];
  if (d.schedule) heads.push(`**${plural(d.schedule.length, "job")}** booked today`);
  if (d.overdue) heads.push(`**${money(d.overdue.total_overdue)}** overdue`);
  if (d.unanswered) heads.push(`**${plural(d.unanswered.count, "lead")}** waiting on a reply`);
  if (heads.length) out.push(heads.join(", ") + ".", "");

  for (const u of d.unavailable) {
    out.push(`> We could not reach ${LABEL[u.source]} this morning (${u.reason}). Those sections are left out rather than guessed.`, "");
  }

  // Jobs today
  out.push("## Jobs Today", "");
  if (down("servicem8")) out.push("ServiceM8 was not available, so there is no schedule here.", "");
  else if (!d.schedule?.length) out.push("Nothing is booked today.", "");
  else {
    for (const v of d.schedule) out.push(`- **${v.start} to ${v.end}**: ${v.staff} at ${v.client}, ${v.address}. ${v.job}.`);
    out.push("");
  }

  // Cold quotes
  out.push("## Cold Quotes Worth a Call", "");
  if (down("servicem8")) out.push("ServiceM8 was not available, so there are no quotes here.", "");
  else if (!d.coldQuotes?.count) out.push("No quote has gone quiet for a week. Nothing to chase.", "");
  else {
    const q = d.coldQuotes;
    out.push(`${plural(q.count, "quote")} worth **${money(q.total_value)}** have waited 7 days or more with no answer.`, "");
    for (const x of q.quotes) {
      out.push(`- **${x.client}**, ${x.description}: ${money(x.value)}, waiting ${x.days_waiting} days (job ${x.job_number}).`);
    }
    out.push("");
    if (d.pipeline) {
      const p = d.pipeline;
      const win = p.win_rate_percent == null ? "" : ` We have won ${p.win_rate_percent}% of the quotes that got a decision.`;
      out.push(`Open quotes total ${money(p.open_quotes.value)} across ${p.open_quotes.count}, and ${money(p.booked_work.value)} of work is booked.${win}`, "");
    }
  }

  // Money overdue
  out.push("## Money Overdue", "");
  if (down("myob")) out.push("MYOB was not available, so there are no Accounting numbers here.", "");
  else if (!d.overdue?.count) out.push("Nothing is overdue.", "");
  else {
    const { overdue, cash, chase } = d;
    const owed = cash ? ` Customers owe ${money(cash.total_owed)} in all, and ${money(cash.received_last_days.amount)} came in over the last ${cash.received_last_days.days} days.` : "";
    out.push(`**${money(overdue.total_overdue)}** is overdue across ${plural(overdue.count, "invoice")}.${owed}`, "");
    if (chase) {
      const rows = chase.rows.filter((r) => r.outcome !== "Skip");
      const section = (title: string, outcome: string, how: string) => {
        const list = rows.filter((r) => r.outcome === outcome);
        if (!list.length) return;
        out.push(`**${title}**`, "");
        for (const r of list) out.push(`- ${r.customer}, ${r.number}, ${money(r.amount)}, ${r.days_overdue} days late. ${how}`);
        out.push("");
      };
      out.push("Chase plan from Accounting:", "");
      section("Friendly reminder", "Chase 1", "A short, polite nudge.");
      section("Firmer reminder", "Chase 2", "A firmer note with the due date.");
      section("Owner phone call", "Call the customer", "Past 40 days, so this is a call, not an email.");
    }
  }

  // Leads
  out.push("## Missed Calls and Unanswered Leads", "");
  if (down("ghl")) out.push("GoHighLevel was not available, so there are no Sales numbers here.", "");
  else {
    const waitingPhones = new Set((d.unanswered?.conversations ?? []).map((c) => digits(c.phone)).filter(Boolean));
    if (d.unanswered?.count) {
      out.push(`**${plural(d.unanswered.count, "customer")}** wrote or called and ${d.unanswered.count === 1 ? "is" : "are"} still waiting, the longest for ${waiting(Math.max(...d.unanswered.conversations.map((c) => c.waiting_hours)))}.`, "");
      for (const c of d.unanswered.conversations) {
        const what = c.channel === "call" ? "called" : `texted "${(c.last_message ?? "").replace(/[.!?]+$/, "")}"`;
        out.push(`- **${c.contact}** ${what}. Waiting ${waiting(c.waiting_hours)}.`);
      }
      out.push("");
    } else if (d.unanswered) out.push("Every customer who got in touch has had a reply.", "");

    const lost = (d.missed?.calls ?? []).filter((c) => c.outcome === "no_callback" && !waitingPhones.has(digits(c.phone)));
    if (lost.length) {
      out.push("Missed calls with no callback, not already listed above:", "");
      for (const c of lost) out.push(`- **${c.contact}** rang on ${dayLabel(c.called_at)}. Nobody called back.`);
      out.push("");
    }
    if (d.missed) {
      out.push(`Last ${d.missed.window_days} days: ${d.missed.no_callback_in_time} of ${d.missed.inbound_calls} inbound calls were missed and not returned within ${d.missed.within_minutes} minutes.`, "");
    }
    if (d.stale?.count) {
      out.push(`${plural(d.stale.count, "open deal")} worth ${money(d.stale.total_value)} ${d.stale.count === 1 ? "has" : "have"} gone quiet for 14 days or more. The biggest is ${d.stale.deals.slice().sort((a, b) => b.value - a.value)[0]!.name} at ${money(d.stale.deals.slice().sort((a, b) => b.value - a.value)[0]!.value)}.`, "");
    }
  }

  // Stopped for you
  out.push("## Stopped for You", "", "We read, we sort, we draft. These are the things we would not do on our own:", "");
  const calls = (d.chase?.rows ?? []).filter((r) => r.outcome === "Call the customer");
  if (calls.length) {
    const total = calls.reduce((s, r) => s + r.amount, 0);
    out.push(`- **Phone calls for you, ${money(total)} in all.** These accounts are too old for an email:`);
    for (const r of calls) out.push(`  - ${r.customer}, ${r.number}, ${money(r.amount)}, ${r.days_overdue} days late.`);
  }
  const held = (d.chase?.rows ?? []).filter((r) => r.outcome === "Skip" && r.days_overdue > 0);
  if (held.length) {
    out.push(`- **Held back on purpose.** ${held.map((r) => `${r.customer} ${r.number} (${r.reason})`).join("; ")}`);
  }
  const big = (d.coldQuotes?.quotes ?? []).filter((q) => q.value >= BIG_QUOTE);
  if (big.length) {
    out.push(`- **Big quotes that need your voice, not a text.** ${big.map((q) => `${q.client} (${money(q.value)})`).join(", ")}.`);
  }
  out.push(
    "- **Anything that writes.** We have not sent a reminder, texted a customer, logged a note or moved a deal. Every one of those runs as a preview first and only goes through with `confirm=true`, after you say yes. MYOB cannot send email at all, so you press send.",
  );
  out.push("");

  out.push("---", "", "Read only. Generated by owner-morning-brief from three MCP servers.");
  if (opts.demo) {
    out.push("", "Demo data. ServiceM8 and MYOB show Bright Spark Electrical. The GoHighLevel demo account ships as a plumbing business, so its leads read differently. With live accounts all three describe your one business.");
  }
  out.push("");
  return stripDashes(out.join("\n"));
}
