# Owner Morning Brief

**One brief at 6 AM: today's jobs, A$28,680 overdue, 5 leads waiting, from ServiceM8, MYOB and GoHighLevel at once.**

[![CI](https://github.com/dwadlane/owner-morning-brief/actions/workflows/ci.yml/badge.svg)](https://github.com/dwadlane/owner-morning-brief/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/github/license/dwadlane/owner-morning-brief)](LICENSE) [![Release](https://img.shields.io/github/v/release/dwadlane/owner-morning-brief)](https://github.com/dwadlane/owner-morning-brief/releases)

A small TypeScript agent that plays the MCP client for three servers at once and writes ONE plain-English morning brief for the Owner of a trade business. It reads. It sorts. It drafts. It never sends, texts or books anything on its own.

The numbers above are real output from the demo data for Bright Spark Electrical, a fictional Melbourne electrician. See the full brief in [`examples/morning-brief.md`](examples/morning-brief.md).

## What the Owner Gets

| Section | Where it comes from | Example from the demo |
|---|---|---|
| Jobs Today | ServiceM8 `schedule` | 2 jobs, Matt at 8 AM, Priya at 10 AM |
| Cold Quotes Worth a Call | ServiceM8 `cold_quotes`, `pipeline_summary` | 3 quotes worth A$18,850 waiting 7+ days |
| Money Overdue, with the chase plan | MYOB `overdue_invoices`, `cash_summary`, `chase_plan` | A$28,680 overdue, 2 reminders, 2 calls |
| Missed Calls and Unanswered Leads | GoHighLevel `missed_call_audit`, `unanswered_conversations`, `stale_opportunities` | 5 customers waiting, 4 of 10 calls missed |
| Stopped for You | All three | A$22,400 in accounts that need a phone call |

## How It Fits Together

```mermaid
flowchart LR
    Agent["owner-morning-brief<br/>MCP client agent"]
    S["servicem8-mcp<br/>jobs and quotes"]
    M["myob-mcp<br/>invoices and chasing"]
    G["gohighlevel-mcp-safe<br/>leads and calls"]
    Brief["Morning Brief<br/>markdown for the Owner"]
    Claude["Claude Messages API<br/>--claude mode only"]

    Agent <-->|stdio| S
    Agent <-->|stdio| M
    Agent <-->|stdio| G
    Agent -.->|read tools only| Claude
    Agent --> Brief
```

The agent starts each server as a child process over stdio, lists its tools, and calls only the ones on a read allowlist. A guard wraps every connection, so a write tool cannot be called by the code or by Claude, even by name.

## Quick Start

You need Node 20 or newer and the three sibling servers built next to this repo.

```bash
git clone https://github.com/dwadlane/servicem8-mcp
git clone https://github.com/dwadlane/myob-mcp
git clone https://github.com/dwadlane/gohighlevel-mcp-safe
git clone https://github.com/dwadlane/owner-morning-brief

for r in servicem8-mcp myob-mcp gohighlevel-mcp-safe owner-morning-brief; do
  (cd $r && npm ci && npm run build)
done

cd owner-morning-brief
npm run brief
```

With no API keys, all three servers run on their built-in demo data. To point at servers somewhere else, set a launch command for each:

| Variable | What it does | Default |
|---|---|---|
| `SERVICEM8_MCP_CMD` | How to start the ServiceM8 server | `node ../servicem8-mcp/dist/index.js` |
| `MYOB_MCP_CMD` | How to start the MYOB server | `node ../myob-mcp/dist/index.js` |
| `GOHIGHLEVEL_MCP_CMD` | How to start the GoHighLevel server | `node ../gohighlevel-mcp-safe/dist/index.js` |
| `BUSINESS_NAME` | Name in the brief heading | `Bright Spark Electrical` |

To use real accounts, set each server's own credentials (see their READMEs). The agent passes your environment through and only turns on demo mode for a server that has no key.

The GoHighLevel demo account ships as a plumbing business, so in demo mode its leads read differently from the electrical jobs. With live accounts all three describe your one business.

## The Two Modes

**1. `--deterministic` (the default, no key needed).** The agent calls the tools directly and assembles the brief with code. Same data in, same brief out. If one server is down, that section says so and the rest still arrives.

```bash
node dist/index.js --deterministic --out brief.md
```

**2. `--claude`.** Claude reads the same data and writes the brief in its own words.

```bash
export ANTHROPIC_API_KEY=...        # your key
export ANTHROPIC_MODEL=claude-haiku-5-5   # optional, this is the default
node dist/index.js --claude
```

It uses the Claude Messages API through plain `fetch` (`anthropic-version: 2023-06-01`) in a tool-use loop. Claude gets the union of the three servers' read-only tools, namespaced like `servicem8__cold_quotes` and `ghl__pipeline_summary`, so two servers can share a tool name. Write tools are never shown to Claude, and the loop is capped at 12 tool calls. When the cap is hit, Claude has to write the brief with what it has.

## When It Stops

We built this to hand off, not to push on.

- **Big overdue accounts go to the Owner as a phone call.** Anything past 40 days is not an email problem. The brief lists it under Stopped for You with the dollars.
- **Big quotes get a voice, not a text.** Open quotes of A$5,000 or more are flagged for a personal call.
- **Invoices on the skip list stay skipped,** and the brief says why.
- **Nothing that writes is ever done alone.** Sending a reminder, texting a customer, logging a job note, creating a job and moving a deal are all write tools. The agent does not call them. In the sibling servers each one runs as a preview first and only goes through with `confirm=true`.
- **MYOB cannot send email at all,** so a person always presses send.
- **`draft_reminder` is left out on purpose.** The MYOB server marks it read only, but it writes an email, so it is not on the allowlist.

## Tests

```bash
npm test
```

25 tests: brief assembly and the Stopped for You section on mocked MCP clients, namespacing and the write-tool guard, the Claude loop with a mocked `fetch` (headers, 12 call cap, refused write tools), launch command parsing, and one integration test that spawns the three real demo servers over stdio. The integration test skips itself when a sibling `dist` folder is missing.

CI checks out the three sibling repos next to this one, builds them, then builds and tests this repo on Node 22.

## The Three Servers

- [servicem8-mcp](https://github.com/dwadlane/servicem8-mcp): jobs, quotes, clients and schedule
- [myob-mcp](https://github.com/dwadlane/myob-mcp): invoices, payments and the chase plan
- [gohighlevel-mcp-safe](https://github.com/dwadlane/gohighlevel-mcp-safe): contacts, calls, conversations and deals, read only by default

## License

MIT. See [LICENSE](LICENSE).

---

Built by Gaps2Gains. Want this for your business? [Book a Free Discovery Call](https://gaps2gains.com/diagnosis)
