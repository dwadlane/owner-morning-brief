import { describe, expect, it } from "vitest";
import { collectBriefData, renderBrief, stripDashes } from "../src/brief.js";
import { mockConn } from "./helpers.js";

const date = new Date(2026, 10, 27, 6, 0, 0);

async function brief(opts: { down?: "servicem8" | "myob" | "ghl" } = {}) {
  const conns = {
    servicem8: opts.down === "servicem8" ? undefined : mockConn("servicem8"),
    myob: opts.down === "myob" ? mockConn("myob", { overdue_invoices: new Error("boom") }) : mockConn("myob"),
    ghl: opts.down === "ghl" ? undefined : mockConn("ghl"),
  };
  const data = await collectBriefData(conns);
  return { data, md: renderBrief(data, { business: "Bright Spark Electrical", date }), conns };
}

describe("brief assembly", () => {
  it("has the five sections in order", async () => {
    const { md } = await brief();
    const order = ["## Jobs Today", "## Cold Quotes Worth a Call", "## Money Overdue", "## Missed Calls and Unanswered Leads", "## Stopped for You"].map((h) => md.indexOf(h));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("leads with the three numbers an Owner reads first", async () => {
    const { md } = await brief();
    expect(md).toContain("**1 job** booked today, **A$19,000** overdue, **1 lead** waiting on a reply.");
  });

  it("builds the chase plan and flags the phone call", async () => {
    const { md } = await brief();
    expect(md).toContain("**Owner phone call**");
    expect(md).toContain("Keilor Builders, INV1, A$14,000, 96 days late");
    expect(md).toContain("**Firmer reminder**");
  });

  it("lists what it will not do alone", async () => {
    const { md } = await brief();
    const stopped = md.slice(md.indexOf("## Stopped for You"));
    expect(stopped).toContain("Phone calls for you, A$14,000 in all");
    expect(stopped).toContain("Keilor Builders (A$9,600)");
    expect(stopped).not.toContain("Harper Family");
    expect(stopped).toContain("confirm=true");
  });

  it("holds back skipped invoices that are late, with the reason", async () => {
    const { md } = await brief();
    expect(md).toContain("Disputed Co INV3 (On the skip list)");
  });

  it("only calls read tools", async () => {
    const { conns } = await brief();
    const called = [...conns.servicem8.calls, ...conns.myob.calls, ...conns.ghl.calls].map((c) => c.name);
    expect(called).not.toContain("create_job");
    expect(called).not.toContain("draft_reminder");
    expect(called).not.toContain("send_sms");
  });

  it("says so when a server is down and keeps the rest", async () => {
    const { md, data } = await brief({ down: "ghl" });
    expect(data.unavailable.map((u) => u.source)).toEqual(["ghl"]);
    expect(md).toContain("We could not reach GoHighLevel");
    expect(md).toContain("## Jobs Today");
    expect(md).toContain("**1 job** booked today, **A$19,000** overdue.");
  });

  it("reports a failing tool as that source being unavailable", async () => {
    const { data, md } = await brief({ down: "myob" });
    expect(data.unavailable[0]).toMatchObject({ source: "myob", reason: "boom" });
    expect(md).toContain("MYOB was not available");
  });

  it("never emits em or en dashes", async () => {
    const { md } = await brief();
    expect(md).not.toMatch(/[\u2013\u2014]/);
    expect(stripDashes("a \u2014 b \u2013 c")).toBe("a, b, c");
  });

  it("adds the demo note only for demo runs", async () => {
    const { data } = await brief();
    expect(renderBrief(data, { business: "X", date, demo: true })).toContain("Demo data.");
    expect(renderBrief(data, { business: "X", date })).not.toContain("Demo data.");
  });
});
