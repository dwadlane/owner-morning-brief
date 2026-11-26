import { describe, expect, it } from "vitest";
import { guard } from "../src/connection.js";
import { buildToolset, namespaced, parseNamespaced } from "../src/namespace.js";
import { SERVERS } from "../src/servers.js";
import { mockConn } from "./helpers.js";

const allow = (id: string) => SERVERS.find((s) => s.id === id)!.readTools;

function guarded() {
  return [guard(mockConn("servicem8"), allow("servicem8")), guard(mockConn("myob"), allow("myob")), guard(mockConn("ghl"), allow("ghl"))];
}

describe("namespacing", () => {
  it("joins and splits names", () => {
    expect(namespaced("servicem8", "cold_quotes")).toBe("servicem8__cold_quotes");
    expect(parseNamespaced("servicem8__cold_quotes")).toEqual({ id: "servicem8", tool: "cold_quotes" });
    expect(parseNamespaced("ghl__pipeline_summary")).toEqual({ id: "ghl", tool: "pipeline_summary" });
    expect(parseNamespaced("nonsense")).toBeNull();
    expect(parseNamespaced("__x")).toBeNull();
  });

  it("keeps the same tool name from two servers apart", async () => {
    const { tools } = await buildToolset(guarded());
    const names = tools.map((t) => t.name);
    expect(names).toContain("servicem8__pipeline_summary");
    expect(names).toContain("ghl__pipeline_summary");
  });
});

describe("toolset safety", () => {
  it("exposes the union of read tools and no write tools", async () => {
    const { tools } = await buildToolset(guarded());
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "servicem8__cold_quotes",
        "servicem8__pipeline_summary",
        "servicem8__schedule",
        "myob__overdue_invoices",
        "myob__cash_summary",
        "myob__chase_plan",
        "ghl__missed_call_audit",
        "ghl__unanswered_conversations",
        "ghl__stale_opportunities",
        "ghl__pipeline_summary",
      ].sort(),
    );
    for (const w of ["create_job", "add_job_note", "draft_reminder", "send_sms"]) {
      expect(names.some((n) => n.endsWith(`__${w}`))).toBe(false);
    }
  });

  it("routes a namespaced call to the right server", async () => {
    const conns = [mockConn("servicem8"), mockConn("myob")];
    const ts = await buildToolset(conns.map((c, i) => guard(c, allow(i === 0 ? "servicem8" : "myob"))));
    await ts.call("myob__cash_summary", { days: 30 });
    expect(conns[1]!.calls).toEqual([{ name: "cash_summary", args: { days: 30 } }]);
    expect(conns[0]!.calls).toEqual([]);
  });

  it("refuses write tools even if asked by name", async () => {
    const raw = mockConn("servicem8");
    const ts = await buildToolset([guard(raw, allow("servicem8"))]);
    await expect(ts.call("servicem8__create_job", { job_address: "1 Test St" })).rejects.toThrow(/Unknown or unavailable/);
    await expect(guard(raw, allow("servicem8")).callTool("create_job", {})).rejects.toThrow(/not a read tool/);
    expect(raw.calls).toEqual([]);
  });
});
