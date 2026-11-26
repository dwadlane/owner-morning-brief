import { existsSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { collectBriefData, renderBrief } from "../src/brief.js";
import { connectServer, guard, PACKAGE_ROOT, type McpConnection } from "../src/connection.js";
import { SERVERS, type SourceId } from "../src/servers.js";

const dist = (repo: string) => path.resolve(PACKAGE_ROOT, "..", repo, "dist", "index.js");
const custom = (s: (typeof SERVERS)[number]) => Boolean(process.env[s.cmdEnv]);
const ready = SERVERS.every((s) => custom(s) || existsSync(dist(s.repo)));

describe.skipIf(!ready)("real demo servers over stdio", () => {
  const conns: Partial<Record<SourceId, McpConnection>> = {};
  afterAll(async () => {
    await Promise.allSettled(Object.values(conns).map((c) => c!.close()));
  });

  it("connects to all three and builds a brief from live demo data", async () => {
    for (const spec of SERVERS) conns[spec.id] = guard(await connectServer(spec), spec.readTools);

    const data = await collectBriefData({ servicem8: conns.servicem8, myob: conns.myob, ghl: conns.ghl });
    expect(data.unavailable).toEqual([]);
    expect(data.overdue?.total_overdue).toBeGreaterThan(0);

    const md = renderBrief(data, { business: "Bright Spark Electrical", date: new Date(), demo: true });
    expect(md).toContain("## Stopped for You");
    expect(md).toContain("A$28,680");
  }, 30_000);

  it("shows only read tools through the guard", async () => {
    for (const spec of SERVERS) {
      const names = (await conns[spec.id]!.listTools()).map((t) => t.name);
      expect(names.length).toBeGreaterThan(0);
      for (const n of names) expect(spec.readTools).toContain(n);
    }
  });
});
