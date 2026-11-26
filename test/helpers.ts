import type { McpConnection, ToolInfo } from "../src/connection.js";
import type { SourceId } from "../src/servers.js";

export const FIXTURES: Record<string, unknown> = {
  schedule: [{ start: "08:00", end: "10:00", staff: "Matt Rossi", client: "Dana Whitfield", job: "Install 2 split system circuits", address: "7 Lake Ave, Niddrie VIC 3042" }],
  cold_quotes: {
    count: 2,
    total_value: 12000,
    quotes: [
      { client: "Keilor Builders", description: "Warehouse high bay lighting", value: 9600, days_waiting: 23, job_number: "1009" },
      { client: "Harper Family", description: "Switchboard upgrade", value: 2400, days_waiting: 15, job_number: "1001" },
    ],
  },
  pipeline_summary: { open_quotes: { count: 4, value: 37750 }, booked_work: { count: 2, value: 5150 }, win_rate_percent: 80 },
  overdue_invoices: {
    count: 2,
    total_overdue: 19000,
    invoices: [
      { number: "INV1", customer: "Keilor Builders", balance_due: 14000, days_overdue: 96 },
      { number: "INV2", customer: "Northside Cafe", balance_due: 5000, days_overdue: 36 },
    ],
  },
  cash_summary: { total_owed: 25000, overdue: 19000, received_last_days: { days: 30, amount: 1250 } },
  chase_plan: {
    to_chase: 2,
    skipped: 1,
    rows: [
      { number: "INV1", customer: "Keilor Builders", amount: 14000, days_overdue: 96, outcome: "Call the customer", reason: "Over 40 days" },
      { number: "INV2", customer: "Northside Cafe", amount: 5000, days_overdue: 36, outcome: "Chase 2", reason: "Firmer" },
      { number: "INV3", customer: "Disputed Co", amount: 900, days_overdue: 20, outcome: "Skip", reason: "On the skip list" },
    ],
  },
  missed_call_audit: {
    window_days: 7,
    within_minutes: 30,
    inbound_calls: 10,
    no_callback_in_time: 4,
    calls: [{ contact: "Aisha Rahman", phone: "+61400000108", called_at: "2026-11-23T09:00:00.000Z", outcome: "no_callback" }],
  },
  unanswered_conversations: {
    count: 1,
    conversations: [{ contact: "Luke Anderson", phone: "+61400000109", channel: "sms", last_message: "Still keen on that quote.", waiting_hours: 26 }],
  },
  stale_opportunities: { count: 1, total_value: 14500, deals: [{ name: "Bathroom rough in", contact: "Mei Chen", stage: "Quote Sent", value: 14500, days_idle: 18 }] },
};

const TOOLS: Record<SourceId, Array<{ name: string; readOnly: boolean }>> = {
  servicem8: [
    { name: "cold_quotes", readOnly: true },
    { name: "pipeline_summary", readOnly: true },
    { name: "schedule", readOnly: true },
    { name: "create_job", readOnly: false },
    { name: "add_job_note", readOnly: false },
  ],
  myob: [
    { name: "overdue_invoices", readOnly: true },
    { name: "cash_summary", readOnly: true },
    { name: "chase_plan", readOnly: true },
    // Marked read-only by the real server, but it drafts emails, so it is not on the allowlist.
    { name: "draft_reminder", readOnly: true },
  ],
  ghl: [
    { name: "missed_call_audit", readOnly: true },
    { name: "unanswered_conversations", readOnly: true },
    { name: "stale_opportunities", readOnly: true },
    { name: "pipeline_summary", readOnly: true },
    { name: "send_sms", readOnly: false },
  ],
};

export interface MockConn extends McpConnection {
  calls: Array<{ name: string; args?: Record<string, unknown> }>;
}

export function mockConn(id: SourceId, overrides: Partial<Record<string, unknown>> = {}): MockConn {
  const calls: MockConn["calls"] = [];
  return {
    id,
    calls,
    async listTools(): Promise<ToolInfo[]> {
      return TOOLS[id].map((t) => ({ name: t.name, description: `${t.name} tool`, inputSchema: { type: "object", properties: {} }, readOnly: t.readOnly }));
    },
    async callTool(name, args) {
      calls.push({ name, args });
      const value = name in overrides ? overrides[name] : FIXTURES[name];
      if (value instanceof Error) throw value;
      if (value === undefined) throw new Error(`no fixture for ${name}`);
      return JSON.stringify(value);
    },
    async close() {},
  };
}
