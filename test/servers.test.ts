import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCommand, resolveCommand, serverEnv, SERVERS } from "../src/servers.js";

const spec = SERVERS[0]!;

describe("server launch commands", () => {
  it("splits words and honours quotes", () => {
    expect(parseCommand("node /a/b.js --flag")).toEqual({ command: "node", args: ["/a/b.js", "--flag"] });
    expect(parseCommand(`node "/my path/x.js" 'a b'`)).toEqual({ command: "node", args: ["/my path/x.js", "a b"] });
    expect(() => parseCommand(`node "oops`)).toThrow(/Unclosed/);
  });

  it("defaults to the sibling repo's dist", () => {
    const r = resolveCommand(spec, {}, "/work/owner-morning-brief");
    expect(r).toEqual({ command: "node", args: [path.resolve("/work", "servicem8-mcp", "dist", "index.js")] });
  });

  it("lets the env var win", () => {
    expect(resolveCommand(spec, { SERVICEM8_MCP_CMD: "npx servicem8-mcp" }, "/x")).toEqual({ command: "npx", args: ["servicem8-mcp"] });
  });

  it("turns on demo mode only when no real credential is set, and never enables writes", () => {
    expect(serverEnv(spec, {}).SERVICEM8_DEMO).toBe("1");
    expect(serverEnv(spec, { SERVICEM8_API_KEY: "k" }).SERVICEM8_DEMO).toBeUndefined();
    expect(serverEnv(spec, { GHL_ALLOW_WRITES: "1", MYOB_ALLOW_WRITES: "1" })).not.toHaveProperty("GHL_ALLOW_WRITES");
  });
});
