import type { McpConnection, ToolInfo } from "./connection.js";
import type { SourceId } from "./servers.js";

export const SEP = "__";

export function namespaced(id: SourceId, tool: string): string {
  return `${id}${SEP}${tool}`;
}

export function parseNamespaced(name: string): { id: string; tool: string } | null {
  const i = name.indexOf(SEP);
  if (i <= 0 || i + SEP.length >= name.length) return null;
  return { id: name.slice(0, i), tool: name.slice(i + SEP.length) };
}

export interface ClaudeTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface Toolset {
  tools: ClaudeTool[];
  call(name: string, args: Record<string, unknown>): Promise<string>;
}

/** The union of every (already guarded) connection's read-only tools, namespaced like servicem8__cold_quotes. */
export async function buildToolset(conns: McpConnection[]): Promise<Toolset> {
  const byId = new Map(conns.map((c) => [c.id as string, c]));
  const tools: ClaudeTool[] = [];
  for (const conn of conns) {
    const listed: ToolInfo[] = await conn.listTools();
    for (const t of listed) {
      if (!t.readOnly) continue;
      tools.push({
        name: namespaced(conn.id, t.name),
        description: `[${conn.id}] ${t.description ?? t.name}`,
        input_schema: t.inputSchema,
      });
    }
  }
  const known = new Set(tools.map((t) => t.name));
  return {
    tools,
    async call(name, args) {
      const parsed = parseNamespaced(name);
      const conn = parsed ? byId.get(parsed.id) : undefined;
      if (!parsed || !conn || !known.has(name)) throw new Error(`Unknown or unavailable tool: ${name}`);
      return conn.callTool(parsed.tool, args);
    },
  };
}
