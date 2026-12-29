import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createNote, deleteNote, getNote, listNotes, NOTE_TAGS, noteSchema, noteSummarySchema } from "./notes";

const TAG_HELP =
  "customer: about a buyer; supplier: about a vendor; stock: about products or inventory; task: something to do; general: anything else.";

const noteId = z
  .string()
  .regex(/^note_[0-9a-f]{12}$/, "A note ID looks like note_1a2b3c4d5e6f. Use list_notes to find it.")
  .describe("The note's ID, for example note_1a2b3c4d5e6f. list_notes and create_note return it.");

// Hints the client uses to decide whether to ask the user first. They describe what
// a tool does and enforce nothing. openWorldHint is false everywhere because the
// tools only touch this server's own notes, not the public internet.
const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
// Adds a note and never changes one. Calling it twice makes two notes, so it isn't idempotent.
const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
// Repeating a delete changes nothing more, so it is idempotent.
const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

// Builds a brand-new MCP server for ONE request. Nothing here may outlive the
// request: the spec (2026-07-28) has no protocol sessions, so any copy of the
// Worker can answer any request. The notes live in Workers KV, passed in here.
export function buildServer(notes: KVNamespace): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-02", version: "0.1.0" });

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List saved notes, newest first, with each note's ID, title, tag and creation date. Use this when the user asks what notes they have, wants notes about a topic, or mentions a note without its ID. Does not return the note's text; use get_note for that.",
      inputSchema: z.object({
        tag: z.enum(NOTE_TAGS).optional().describe(`Only list notes with this tag. ${TAG_HELP} Leave it out for all notes.`),
        limit: z.number().int().min(1).max(50).default(20).describe("How many notes to return, 1 to 50. Defaults to 20."),
        offset: z.number().int().min(0).default(0).describe("How many notes to skip, to get the next page. Defaults to 0."),
      }),
      outputSchema: z.object({
        total: z.number().int().describe("How many notes match in all, not just on this page."),
        offset: z.number().int(),
        notes: z.array(noteSummarySchema),
      }),
      annotations: READS,
    },
    async ({ tag, limit, offset }) => {
      const all = await listNotes(notes, tag);
      const page = all.slice(offset, offset + limit);
      const lines = page.map((note) => `- ${note.id}: ${note.title} (${note.tag})`);
      // The text names every note too, for clients that don't read structuredContent.
      const text = [`Showing ${page.length} of ${all.length} notes.`, ...lines].join("\n");
      return { content: [{ type: "text", text }], structuredContent: { total: all.length, offset, notes: page } };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Read a note",
      description:
        "Read one saved note in full, including its text. Use this when the user wants to open, read, quote or summarize a specific note. Needs the note's ID; if you only have its title or topic, use list_notes to find the ID.",
      inputSchema: z.object({ id: noteId }),
      outputSchema: noteSchema,
      annotations: READS,
    },
    async ({ id }) => {
      const note = await getNote(notes, id);
      if (!note) return { isError: true, content: [{ type: "text", text: `Note ${id} was not found.` }] };
      const text = `${note.title} (${note.tag})\n\n${note.body}`;
      return { content: [{ type: "text", text }], structuredContent: note };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create a note",
      description:
        "Save a new note and return its ID. Use this when the user asks to write down, save, jot or remember something as a note. Always adds a new note; it cannot change an existing one.",
      inputSchema: z.object({
        title: z.string().trim().min(1).max(120).describe("A short title that will make sense in a list, up to 120 characters."),
        body: z.string().trim().min(1).max(5000).describe("The note's text, up to 5,000 characters."),
        tag: z.enum(NOTE_TAGS).default("general").describe(`What the note is about. ${TAG_HELP} Defaults to general.`),
      }),
      outputSchema: noteSummarySchema,
      annotations: ADDS,
    },
    async (input) => {
      const { id, title, tag, createdAt } = await createNote(notes, input);
      const text = `Created note ${id}: "${title}" (${tag}).`;
      return { content: [{ type: "text", text }], structuredContent: { id, title, tag, createdAt } };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently delete one saved note. It cannot be undone. Use this only when the user asks to delete or remove a specific note. Needs the note's ID; if you only have its title, use list_notes to find the ID.",
      inputSchema: z.object({ id: noteId }),
      outputSchema: z.object({ id: z.string(), deleted: z.literal(true) }),
      annotations: DELETES,
    },
    async ({ id }) => {
      const deleted = await deleteNote(notes, id);
      if (!deleted) return { isError: true, content: [{ type: "text", text: `Note ${id} was not found.` }] };
      return { content: [{ type: "text", text: `Deleted note ${id}.` }], structuredContent: { id, deleted: true } };
    },
  );

  return server;
}
