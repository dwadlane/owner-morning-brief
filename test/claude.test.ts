import { describe, expect, it } from "vitest";
import { guard } from "../src/connection.js";
import { runClaude, MAX_TOOL_CALLS } from "../src/claude.js";
import { buildToolset } from "../src/namespace.js";
import { SERVERS } from "../src/servers.js";
import { mockConn } from "./helpers.js";

type Req = { headers: Record<string, string>; body: any };

async function setup() {
  const raw = [mockConn("servicem8"), mockConn("myob"), mockConn("ghl")];
  const toolset = await buildToolset(raw.map((c) => guard(c, SERVERS.find((s) => s.id === c.id)!.readTools)));
  return { raw, toolset };
}

function fakeFetch(script: Array<(req: Req) => unknown>) {
  const seen: Req[] = [];
  const impl = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    const req = { headers: init.headers, body: JSON.parse(init.body) };
    seen.push(req);
    const next = script[Math.min(seen.length - 1, script.length - 1)]!;
    return { ok: true, status: 200, json: async () => next(req), text: async () => "" };
  }) as unknown as typeof fetch;
  return { impl, seen };
}

const toolUse = (id: string, name: string) => ({ type: "tool_use", id, name, input: {} });

describe("--claude loop", () => {
  it("sends the right headers and the namespaced read tools, then returns the brief", async () => {
    const { raw, toolset } = await setup();
    const f = fakeFetch([
      () => ({ stop_reason: "tool_use", content: [toolUse("t1", "servicem8__cold_quotes"), toolUse("t2", "myob__chase_plan")] }),
      () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "## Jobs Today\nTwo jobs \u2014 fine." }] }),
    ]);
    const r = await runClaude({ toolset, apiKey: "sk-test", business: "Bright Spark Electrical", date: "Fri", fetchImpl: f.impl });

    expect(f.seen[0]!.headers["anthropic-version"]).toBe("2023-06-01");
    expect(f.seen[0]!.headers["x-api-key"]).toBe("sk-test");
    expect(f.seen[0]!.body.model).toBe("claude-haiku-5-5");
    const names: string[] = f.seen[0]!.body.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("servicem8__cold_quotes");
    expect(names.some((n) => /create_job|send_sms|draft_reminder|add_job_note/.test(n))).toBe(false);

    expect(r.toolCalls).toBe(2);
    expect(raw[0]!.calls.map((c) => c.name)).toEqual(["cold_quotes"]);
    expect(raw[1]!.calls.map((c) => c.name)).toEqual(["chase_plan"]);
    expect(r.markdown).toContain("## Jobs Today");
    expect(r.markdown).not.toMatch(/[\u2013\u2014]/);

    const results = f.seen[1]!.body.messages.at(-1).content;
    expect(results.map((x: { tool_use_id: string }) => x.tool_use_id)).toEqual(["t1", "t2"]);
  });

  it("returns an error result, not a call, when Claude asks for a write tool", async () => {
    const { raw, toolset } = await setup();
    const f = fakeFetch([
      () => ({ stop_reason: "tool_use", content: [toolUse("w1", "ghl__send_sms")] }),
      () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }),
    ]);
    await runClaude({ toolset, apiKey: "k", business: "B", date: "d", fetchImpl: f.impl });
    const result = f.seen[1]!.body.messages.at(-1).content[0];
    expect(result.is_error).toBe(true);
    expect(raw[2]!.calls).toEqual([]);
  });

  it("caps tool calls at 12 and forces Claude to write", async () => {
    const { raw, toolset } = await setup();
    const f = fakeFetch([
      (req) =>
        req.body.tool_choice?.type === "none"
          ? { stop_reason: "end_turn", content: [{ type: "text", text: "brief" }] }
          : { stop_reason: "tool_use", content: Array.from({ length: 5 }, (_, i) => toolUse(`t${Math.random()}${i}`, "myob__cash_summary")) },
    ]);
    const r = await runClaude({ toolset, apiKey: "k", business: "B", date: "d", fetchImpl: f.impl });
    expect(MAX_TOOL_CALLS).toBe(12);
    expect(r.toolCalls).toBe(12);
    expect(raw[1]!.calls).toHaveLength(12);
    expect(f.seen.at(-1)!.body.tool_choice).toEqual({ type: "none" });
  });

  it("surfaces API errors", async () => {
    const { toolset } = await setup();
    const impl = (async () => ({ ok: false, status: 401, text: async () => "bad key" })) as unknown as typeof fetch;
    await expect(runClaude({ toolset, apiKey: "k", business: "B", date: "d", fetchImpl: impl })).rejects.toThrow(/401/);
  });
});
