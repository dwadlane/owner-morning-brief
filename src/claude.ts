import type { Toolset } from "./namespace.js";
import { stripDashes } from "./brief.js";

export const DEFAULT_MODEL = "claude-haiku-5-5";
export const MAX_TOOL_CALLS = 12;
const MAX_TURNS = MAX_TOOL_CALLS + 4;
const API_URL = "https://api.anthropic.com/v1/messages";

type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

interface Message {
  role: "user" | "assistant";
  content: string | Block[];
}

interface ApiResponse {
  stop_reason: string;
  content: Block[];
}

export function systemPrompt(business: string, date: string): string {
  return [
    `You write the morning brief for the Owner of ${business}, a trade business in Australia. Today is ${date}.`,
    "You have read-only tools for three systems: servicem8 (jobs and quotes), myob (invoices and chasing) and ghl (GoHighLevel, leads and calls).",
    "Call the tools you need, then write ONE brief in markdown with exactly these sections, in this order:",
    "## Jobs Today",
    "## Cold Quotes Worth a Call",
    "## Money Overdue (include the chase plan from the myob chase_plan tool)",
    "## Missed Calls and Unanswered Leads",
    "## Stopped for You (what you would not do alone: overdue accounts that need the Owner to phone, big quotes, and any write that needs confirm=true)",
    "Rules: plain English a tired person gets at a glance. Short lines. Money as A$ with a comma for thousands. Use only numbers the tools returned. You cannot send, text, edit or move anything, so never say you did.",
    "Use Title Case for Owner, Sales and Accounting. Never use em dashes or en dashes. Speak as we, never I.",
  ].join("\n");
}

export interface ClaudeOptions {
  toolset: Toolset;
  apiKey: string;
  model?: string;
  business: string;
  date: string;
  fetchImpl?: typeof fetch;
  maxToolCalls?: number;
}

export interface ClaudeResult {
  markdown: string;
  toolCalls: number;
  turns: number;
}

async function post(opts: ClaudeOptions, body: Record<string, unknown>): Promise<ApiResponse> {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": opts.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as ApiResponse;
}

/** Tool-use loop. Claude only ever sees the read tools in the toolset, and gets at most `maxToolCalls` calls. */
export async function runClaude(opts: ClaudeOptions): Promise<ClaudeResult> {
  const cap = opts.maxToolCalls ?? MAX_TOOL_CALLS;
  const model = opts.model || DEFAULT_MODEL;
  const messages: Message[] = [{ role: "user", content: "Write this morning's brief." }];
  let toolCalls = 0;

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    const body: Record<string, unknown> = {
      model,
      max_tokens: 2048,
      system: systemPrompt(opts.business, opts.date),
      tools: opts.toolset.tools,
      messages,
    };
    // Out of budget: Claude must write the brief with what it has.
    if (toolCalls >= cap) body.tool_choice = { type: "none" };

    const res = await post(opts, body);
    messages.push({ role: "assistant", content: res.content });
    const uses = res.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");

    if (res.stop_reason !== "tool_use" || uses.length === 0) {
      const text = res.content.filter((b): b is Extract<Block, { type: "text" }> => b.type === "text").map((b) => b.text).join("\n").trim();
      if (!text) throw new Error("Claude returned no brief");
      return { markdown: stripDashes(text) + "\n", toolCalls, turns: turn };
    }

    const results: Block[] = [];
    for (const use of uses) {
      if (toolCalls >= cap) {
        results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: `Tool call limit of ${cap} reached. Write the brief with what you already have.` });
        continue;
      }
      toolCalls++;
      try {
        results.push({ type: "tool_result", tool_use_id: use.id, content: await opts.toolset.call(use.name, use.input ?? {}) });
      } catch (err) {
        results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: (err as Error).message });
      }
    }
    messages.push({ role: "user", content: results });
  }
  throw new Error("Claude did not finish the brief");
}
