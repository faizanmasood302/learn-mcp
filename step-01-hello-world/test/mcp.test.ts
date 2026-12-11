import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// Sends one JSON-RPC request to /mcp the way a 2026-07-28 client does: no
// handshake, the protocol version and client details travel with every request.
async function callMcp(method: string, params: Record<string, unknown> = {}, id = 1) {
  const headers: Record<string, string> = {
    host: "localhost",
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": method,
  };
  if (method === "tools/call" && typeof params.name === "string") headers["mcp-name"] = params.name;

  const response = await exports.default.fetch("http://localhost/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  expect(response.status).toBe(200);
  // `any` because each MCP method returns a differently shaped result, and the
  // assertions below check exactly the fields they need.
  return (await response.json()) as { id: number; result?: any; error?: { message: string } };
}

describe("step 01 MCP server", () => {
  it("lists the greet and get_time tools", async () => {
    const reply = await callMcp("tools/list");
    const names = reply.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(["greet", "get_time"]);
  });

  it("greets by name", async () => {
    const reply = await callMcp("tools/call", { name: "greet", arguments: { name: "Ayesha" } });
    expect(reply.result.structuredContent.greeting).toContain("Ayesha");
  });

  it("keeps no state between requests: 20 concurrent greets each get their own name", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `Person ${i + 1}`);
    const replies = await Promise.all(
      names.map((name, i) => callMcp("tools/call", { name: "greet", arguments: { name } }, i + 1)),
    );
    replies.forEach((reply, i) => {
      expect(reply.id).toBe(i + 1);
      expect(reply.result.structuredContent.greeting).toBe(`Hello, ${names[i]}! Welcome to Stockroom's MCP server.`);
    });
  });

  it("rejects a missing name", async () => {
    const reply = await callMcp("tools/call", { name: "greet", arguments: {} });
    // The SDK reports invalid input either as a JSON-RPC error or as a tool error result.
    expect(reply.error ?? reply.result?.isError).toBeTruthy();
  });

  it("returns the time in a given time zone", async () => {
    const reply = await callMcp("tools/call", { name: "get_time", arguments: { timezone: "Asia/Karachi" } });
    expect(reply.result.structuredContent.timezone).toBe("Asia/Karachi");
  });

  it("defaults to UTC", async () => {
    const reply = await callMcp("tools/call", { name: "get_time", arguments: {} });
    expect(reply.result.structuredContent.timezone).toBe("UTC");
  });

  it("gives a recoverable error for an unknown time zone", async () => {
    const reply = await callMcp("tools/call", { name: "get_time", arguments: { timezone: "Mars/Olympus" } });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain("not a valid IANA time zone");
  });
});
