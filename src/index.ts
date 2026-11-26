#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { collectBriefData, renderBrief } from "./brief.js";
import { DEFAULT_MODEL, runClaude } from "./claude.js";
import { connectServer, guard, type McpConnection } from "./connection.js";
import { buildToolset } from "./namespace.js";
import { SERVERS, type SourceId } from "./servers.js";

const HELP = `owner-morning-brief: one morning brief from ServiceM8, MYOB and GoHighLevel MCP servers.

Usage: owner-morning-brief [--deterministic | --claude] [--out file.md]

  --deterministic   Default. Calls the read tools directly and builds the brief in code. No API key.
  --claude          Lets Claude pick the tools and write the brief. Needs ANTHROPIC_API_KEY.
  --out <file>      Write the brief to a file instead of the screen.

Environment:
  SERVICEM8_MCP_CMD, MYOB_MCP_CMD, GOHIGHLEVEL_MCP_CMD   How to start each server.
                                                         Default: node ../<repo>/dist/index.js
  ANTHROPIC_API_KEY, ANTHROPIC_MODEL (default ${DEFAULT_MODEL})
  BUSINESS_NAME (default Bright Spark Electrical)
`;

async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(HELP);
    return 0;
  }
  const known = new Set(["--deterministic", "--claude", "--out"]);
  const outIdx = argv.indexOf("--out");
  const outFile = outIdx >= 0 ? argv[outIdx + 1] : undefined;
  if (outIdx >= 0 && !outFile) throw new Error("--out needs a file name");
  for (const [i, a] of argv.entries()) {
    if (a.startsWith("--") && !known.has(a)) throw new Error(`Unknown option ${a}. Try --help.`);
    if (!a.startsWith("--") && argv[i - 1] !== "--out") throw new Error(`Unexpected argument ${a}. Try --help.`);
  }
  if (argv.includes("--claude") && argv.includes("--deterministic")) throw new Error("Pick one mode: --deterministic or --claude.");
  const useClaude = argv.includes("--claude");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (useClaude && !apiKey) throw new Error("--claude needs ANTHROPIC_API_KEY. Use --deterministic to run without a key.");

  const business = process.env.BUSINESS_NAME || "Bright Spark Electrical";
  const date = new Date();
  const conns: Partial<Record<SourceId, McpConnection>> = {};
  const failures: Array<{ source: SourceId; reason: string }> = [];

  await Promise.all(
    SERVERS.map(async (spec) => {
      try {
        conns[spec.id] = guard(await connectServer(spec), spec.readTools);
      } catch (err) {
        failures.push({ source: spec.id, reason: (err as Error).message });
      }
    }),
  );

  try {
    let markdown: string;
    if (useClaude) {
      const live = Object.values(conns);
      if (live.length === 0) throw new Error(failures.map((f) => f.reason).join("\n"));
      const toolset = await buildToolset(live);
      const result = await runClaude({
        toolset,
        apiKey: apiKey!,
        model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
        business,
        date: date.toDateString(),
      });
      process.stderr.write(`Claude used ${result.toolCalls} tool calls.\n`);
      markdown = result.markdown;
    } else {
      const data = await collectBriefData({ servicem8: conns.servicem8, myob: conns.myob, ghl: conns.ghl });
      for (const f of failures) if (!data.unavailable.some((u) => u.source === f.source)) data.unavailable.push(f);
      markdown = renderBrief(data, { business, date, demo: SERVERS.every((s) => !process.env[s.keyEnv]) });
    }
    if (outFile) await writeFile(outFile, markdown);
    else process.stdout.write(markdown);
    return 0;
  } finally {
    await Promise.allSettled(Object.values(conns).map((c) => c!.close()));
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`owner-morning-brief: ${(err as Error).message}\n`);
    process.exit(1);
  },
);
