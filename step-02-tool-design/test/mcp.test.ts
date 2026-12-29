import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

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

async function callTool(name: string, args: Record<string, unknown> = {}) {
  return callMcp("tools/call", { name, arguments: args });
}

// Creates a note and returns the ID from the tool's reply.
async function create(args: { title: string; body: string; tag?: string }): Promise<string> {
  const reply = await callTool("create_note", args);
  return reply.result.structuredContent.id;
}

async function list(args: Record<string, unknown> = {}) {
  const reply = await callTool("list_notes", args);
  return reply.result.structuredContent as { total: number; notes: { id: string; title: string }[] };
}

describe("step 02 notes server", () => {
  // Each test starts with no notes. This is the test runtime's local KV, never the real one.
  beforeEach(async () => {
    const { keys } = await env.NOTES.list();
    await Promise.all(keys.map((key) => env.NOTES.delete(key.name)));
  });

  it("lists the four notes tools", async () => {
    const reply = await callMcp("tools/list");
    const names = reply.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(["list_notes", "get_note", "create_note", "delete_note"]);
  });

  it("marks the read tools read-only and only delete_note destructive", async () => {
    const reply = await callMcp("tools/list");
    const hints = reply.result.tools.map((tool: { name: string; annotations: Record<string, boolean> }) => [
      tool.name,
      tool.annotations.readOnlyHint,
      tool.annotations.destructiveHint,
    ]);
    expect(hints).toEqual([
      ["list_notes", true, false],
      ["get_note", true, false],
      ["create_note", false, false],
      ["delete_note", false, true],
    ]);
  });

  it("returns a readable text summary beside the structured data", async () => {
    const id = await create({ title: "Call Lira", body: "They want 40 plates.", tag: "customer" });
    const text = async (name: string, args = {}) => (await callTool(name, args)).result.content[0].text;
    expect(await text("list_notes")).toBe(`Showing 1 of 1 notes.\n- ${id}: Call Lira (customer)`);
    expect(await text("get_note", { id })).toBe("Call Lira (customer)\n\nThey want 40 plates.");
    const deleted = await callTool("delete_note", { id });
    expect(deleted.result.content[0].text).toBe(`Deleted note ${id}.`);
    expect(deleted.result.structuredContent).toEqual({ id, deleted: true });
  });

  it("creates a note, then reads it back in a separate request", async () => {
    const id = await create({ title: "Call Lira", body: "They want 40 plates.", tag: "customer" });
    const reply = await callTool("get_note", { id });
    expect(reply.result.structuredContent).toMatchObject({ id, body: "They want 40 plates.", tag: "customer" });
  });

  it("uses the general tag when none is given", async () => {
    const id = await create({ title: "Idea", body: "Try a new shelf." });
    const reply = await callTool("get_note", { id });
    expect(reply.result.structuredContent.tag).toBe("general");
  });

  it("filters by tag and pages through the list, without the notes' text", async () => {
    await create({ title: "A", body: "secret text", tag: "stock" });
    await create({ title: "B", body: "secret text", tag: "stock" });
    await create({ title: "C", body: "secret text", tag: "task" });
    expect((await list()).total).toBe(3);

    const first = await list({ tag: "stock", limit: 1 });
    const second = await list({ tag: "stock", limit: 1, offset: 1 });
    expect(first.total).toBe(2);
    expect([first.notes[0]?.title, second.notes[0]?.title].sort()).toEqual(["A", "B"]);
    expect(JSON.stringify(first)).not.toContain("secret text");
  });

  it("deletes a note, and says so when there is nothing to delete", async () => {
    const id = await create({ title: "Old", body: "Remove me." });
    expect((await callTool("delete_note", { id })).result.isError).toBeFalsy();
    expect((await list()).total).toBe(0);
    expect((await callTool("delete_note", { id })).result.isError).toBe(true);
    expect((await callTool("get_note", { id })).result.isError).toBe(true);
  });

  // Each message must say what to do next, because the model reads it and tries again.
  it.each([
    ["get_note", { id: "Call Lira" }, "id: must be a note ID such as note_1a2b3c4d5e6f"],
    ["get_note", {}, "Use list_notes to find it"],
    ["delete_note", { id: "Call Lira" }, "Use list_notes to find it"],
    ["create_note", { body: "No title" }, "title: is required"],
    ["create_note", { title: "   ", body: "Blank title" }, "title: is required"],
    ["create_note", { title: "x".repeat(121), body: "Text" }, "1 to 120 characters"],
    ["create_note", { title: "Too long", body: "x".repeat(5001) }, "Split a longer text into several notes"],
    ["create_note", { title: "Bad tag", body: "Text", tag: "urgent" }, "customer, supplier, stock, task, general"],
    ["list_notes", { limit: 500 }, "limit: must be a whole number from 1 to 50"],
    ["list_notes", { search: "Lira" }, "search"],
  ])("explains bad input to %s: %j", async (name, args, message) => {
    const reply = await callTool(name, args);
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain(message);
    expect((await list()).total).toBe(0);
  });

  it("says how to recover when a note doesn't exist", async () => {
    const id = "note_000000000000";
    const read = await callTool("get_note", { id });
    expect(read.result.isError).toBe(true);
    expect(read.result.content[0].text).toContain("Use list_notes to find the right ID");
    const removed = await callTool("delete_note", { id });
    expect(removed.result.isError).toBe(true);
    expect(removed.result.content[0].text).toContain("Nothing was deleted");
  });

  it("survives a damaged entry in KV without leaking technical details", async () => {
    await create({ title: "Good", body: "Fine." });
    await env.NOTES.put("note:note_aaaaaaaaaaaa", "{broken");
    expect((await list()).notes.map((note) => note.title)).toEqual(["Good"]);

    const reply = await callTool("get_note", { id: "note_aaaaaaaaaaaa" });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain("The notes storage had a problem");
    expect(reply.result.content[0].text).not.toContain("JSON");
  });
});
