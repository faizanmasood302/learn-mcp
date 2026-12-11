import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Builds a brand-new MCP server for ONE request. Nothing here may outlive the
// request: the spec (2026-07-28) has no protocol sessions, so any copy of the
// Worker can answer any request, and memory is not a place to keep data.
export function buildServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });

  const greetInput = z.object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .describe("The name of the person to greet, 'Faizan'."),
  });
  const greetOutput = z.object({ greeting: z.string() });

  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description:
        "Say hello to a person by name. Use this when the user asks you to greet someone or says hello and gives a name.",
      inputSchema: greetInput,
      outputSchema: greetOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ name }) => {
      const output = { greeting: `Hello, ${name}! Welcome to Stockroom's MCP server.` };
      return { content: [{ type: "text", text: output.greeting }], structuredContent: output };
    },
  );

  const timeInput = z.object({
    timezone: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe("An IANA time zone such as 'Asia/Karachi' or 'America/New_York'. Leave it out for UTC."),
  });
  const timeOutput = z.object({
    timezone: z.string(),
    localTime: z.string(),
    iso: z.string(),
  });

  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Get the current date and time, optionally in a given IANA time zone. Use this when the user asks what time or date it is somewhere.",
      inputSchema: timeInput,
      outputSchema: timeOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC";
      const now = new Date();
      let localTime: string;
      try {
        localTime = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(now);
      } catch {
        // A clear, recoverable error: the model can retry with a valid zone.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `"${zone}" is not a valid IANA time zone. Try a name like "Europe/London" or "Asia/Karachi".`,
            },
          ],
        };
      }
      const output = { timezone: zone, localTime, iso: now.toISOString() };
      return { content: [{ type: "text", text: `It is ${localTime} in ${zone}.` }], structuredContent: output };
    },
  );

  return server;
}
