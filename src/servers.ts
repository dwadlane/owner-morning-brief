import path from "node:path";

export type SourceId = "servicem8" | "myob" | "ghl";

export interface ServerSpec {
  id: SourceId;
  /** Plain-English name used in the brief. */
  label: string;
  /** Env var holding the full launch command, e.g. "node /path/to/dist/index.js". */
  cmdEnv: string;
  /** Sibling repo folder used for the default command. */
  repo: string;
  /** Env var that holds the real credential. When it is missing the server runs on demo data. */
  keyEnv: string;
  /** Env var that forces demo mode on the server. */
  demoEnv: string;
  /**
   * The only tools this agent will ever call or show to Claude.
   * Write tools (create_job, add_job_note, send_sms, draft_reminder and friends) are not here on purpose.
   */
  readTools: readonly string[];
}

export const SERVERS: readonly ServerSpec[] = [
  {
    id: "servicem8",
    label: "ServiceM8",
    cmdEnv: "SERVICEM8_MCP_CMD",
    repo: "servicem8-mcp",
    keyEnv: "SERVICEM8_API_KEY",
    demoEnv: "SERVICEM8_DEMO",
    readTools: ["cold_quotes", "pipeline_summary", "schedule", "list_jobs", "get_job", "find_clients"],
  },
  {
    id: "myob",
    label: "MYOB",
    cmdEnv: "MYOB_MCP_CMD",
    repo: "myob-mcp",
    keyEnv: "MYOB_API_KEY",
    demoEnv: "MYOB_DEMO",
    readTools: ["overdue_invoices", "cash_summary", "customer_balance", "list_invoices", "recent_payments", "chase_plan"],
  },
  {
    id: "ghl",
    label: "GoHighLevel",
    cmdEnv: "GOHIGHLEVEL_MCP_CMD",
    repo: "gohighlevel-mcp-safe",
    keyEnv: "GHL_PIT",
    demoEnv: "GHL_DEMO",
    readTools: [
      "find_contacts",
      "get_contact",
      "list_pipelines",
      "pipeline_summary",
      "stale_opportunities",
      "missed_call_audit",
      "unanswered_conversations",
      "upcoming_appointments",
    ],
  },
];

/** Split a command line into words. Understands single and double quotes. */
export function parseCommand(line: string): { command: string; args: string[] } {
  const words: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let started = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || cur) words.push(cur);
      cur = "";
      started = false;
    } else {
      cur += ch;
    }
  }
  if (quote) throw new Error(`Unclosed quote in command: ${line}`);
  if (started || cur) words.push(cur);
  if (words.length === 0) throw new Error("Empty server command");
  return { command: words[0]!, args: words.slice(1) };
}

/** The env var wins. Otherwise `node ../<repo>/dist/index.js`, resolved from this repo's root. */
export function resolveCommand(spec: ServerSpec, env: NodeJS.ProcessEnv, root: string): { command: string; args: string[] } {
  const custom = env[spec.cmdEnv]?.trim();
  if (custom) return parseCommand(custom);
  return { command: "node", args: [path.resolve(root, "..", spec.repo, "dist", "index.js")] };
}

/** Environment for a child server: ours, plus demo mode when no real credential is set. */
export function serverEnv(spec: ServerSpec, env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v;
  if (!out[spec.keyEnv]) out[spec.demoEnv] = "1";
  // Writes stay off for the server that has an opt-in switch. The agent never calls write tools anyway.
  delete out.GHL_ALLOW_WRITES;
  delete out.MYOB_ALLOW_WRITES;
  delete out.SERVICEM8_ALLOW_WRITES;
  return out;
}
