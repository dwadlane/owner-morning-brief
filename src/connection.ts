import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolveCommand, serverEnv, type ServerSpec, type SourceId } from "./servers.js";

export interface ToolInfo {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  /** True when the server marks the tool readOnlyHint. */
  readOnly: boolean;
}

/** The small surface the agent needs from an MCP client. Tests replace it with a mock. */
export interface McpConnection {
  id: SourceId;
  listTools(): Promise<ToolInfo[]>;
  /** Returns the tool's text output. Throws when the tool reports an error. */
  callTool(name: string, args?: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
}

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function connectServer(spec: ServerSpec, env: NodeJS.ProcessEnv = process.env): Promise<McpConnection> {
  const { command, args } = resolveCommand(spec, env, PACKAGE_ROOT);
  const client = new Client({ name: "owner-morning-brief", version: "0.1.0" });
  const transport = new StdioClientTransport({ command, args, env: serverEnv(spec, env), stderr: "ignore" });
  try {
    await client.connect(transport);
  } catch (err) {
    throw new Error(`${spec.label} MCP server did not start (${command} ${args.join(" ")}): ${(err as Error).message}`);
  }
  return {
    id: spec.id,
    async listTools() {
      const { tools } = await client.listTools();
      return tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema as Record<string, unknown>,
        readOnly: t.annotations?.readOnlyHint === true,
      }));
    },
    async callTool(name, toolArgs = {}) {
      const res = await client.callTool({ name, arguments: toolArgs });
      const content = (res.content ?? []) as Array<{ type: string; text?: string }>;
      const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
      if (res.isError) throw new Error(text || `${name} failed`);
      return text;
    },
    close: () => client.close(),
  };
}

/** Wraps a connection so only allowlisted tools can ever be called, whoever asks. */
export function guard(conn: McpConnection, allowed: readonly string[]): McpConnection {
  const allow = new Set(allowed);
  return {
    id: conn.id,
    async listTools() {
      return (await conn.listTools()).filter((t) => allow.has(t.name) && t.readOnly);
    },
    async callTool(name, args) {
      if (!allow.has(name)) throw new Error(`${conn.id}__${name} is not a read tool, so this agent will not call it`);
      return conn.callTool(name, args);
    },
    close: () => conn.close(),
  };
}
