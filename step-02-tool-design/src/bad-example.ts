import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// DELIBERATELY BAD. This is create_note designed badly, to compare with the good one in
// server.ts. TOOL-DESIGN.md explains each mistake. The server never registers it, so no
// client can see it. Don't import it into server.ts.
export function registerBadTool(server: McpServer, notes: KVNamespace): void {
  server.registerTool(
    "process", // Mistake 1: a vague name. Process what?
    {
      // Mistake 2: no title and no description, so nothing says when to use it.
      // Mistake 3: a loose schema. Everything is optional, nothing has a limit or an explanation.
      inputSchema: z.object({ data: z.string().optional(), type: z.string().optional() }),
      // Mistake 4: no annotations, so a client can't tell whether it reads, adds or deletes.
    },
    async ({ data, type }) => {
      await notes.put(`bad:${crypto.randomUUID()}`, JSON.stringify({ data, type }));
      // Mistake 5: a bare "ok". The model gets no ID, so it can't open or delete what it saved.
      return { content: [{ type: "text", text: "ok" }] };
    },
  );
}
