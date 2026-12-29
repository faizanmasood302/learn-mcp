import { type CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createNote, deleteNote, getNote, listNotes, NOTE_TAGS, noteSchema, noteSummarySchema } from "./notes";

const TAG_HELP =
  "customer: about a buyer; supplier: about a vendor; stock: about products or inventory; task: something to do; general: anything else.";

const NOTE_ID_ERROR = "must be a note ID such as note_1a2b3c4d5e6f, not a title. Use list_notes to find it.";
const TITLE_ERROR = "is required and must be 1 to 120 characters. Shorten it and put the details in body.";
const BODY_ERROR = "is required and must be 1 to 5,000 characters. Split a longer text into several notes.";
const LIMIT_ERROR = "must be a whole number from 1 to 50. Use offset to get more notes.";
const OFFSET_ERROR = "must be a whole number, 0 or more.";
const TAG_ERROR = `must be one of: ${NOTE_TAGS.join(", ")}.`;

const noteId = z
  .string(NOTE_ID_ERROR)
  .regex(/^note_[0-9a-f]{12}$/, NOTE_ID_ERROR)
  .describe("The note's ID, for example note_1a2b3c4d5e6f. list_notes and create_note return it.");

// Hints the client uses to decide whether to ask the user first. They describe what
// a tool does and enforce nothing. openWorldHint is false everywhere because the
// tools only touch this server's own notes, not the public internet.
const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
// Adds a note and never changes one. Calling it twice makes two notes, so it isn't idempotent.
const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
// Repeating a delete changes nothing more, so it is idempotent.
const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

// An error the model can act on: what went wrong, then what to do next.
function toolError(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

// Runs a tool and turns an unexpected failure (KV is down, a stored note is damaged)
// into a tool error. The details go to the logs, not to the model or the user.
async function safely(whatNext: string, run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    console.error("notes tool failed", error);
    return toolError(`The notes storage had a problem. ${whatNext}`);
  }
}

// KV can take up to a minute to show a new note everywhere, so a missing note may just be new.
const NOT_FOUND_HELP =
  "Use list_notes to find the right ID. A note created in the last minute may not be visible yet, so try again shortly.";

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
        tag: z.enum(NOTE_TAGS, TAG_ERROR).optional().describe(`Only list notes with this tag. ${TAG_HELP} Leave it out for all notes.`),
        limit: z.number(LIMIT_ERROR).int(LIMIT_ERROR).min(1, LIMIT_ERROR).max(50, LIMIT_ERROR).default(20).describe("How many notes to return, 1 to 50. Defaults to 20."),
        offset: z.number(OFFSET_ERROR).int(OFFSET_ERROR).min(0, OFFSET_ERROR).default(0).describe("How many notes to skip, to get the next page. Defaults to 0."),
      }).strict(),
      outputSchema: z.object({
        total: z.number().int().describe("How many notes match in all, not just on this page."),
        offset: z.number().int(),
        notes: z.array(noteSummarySchema),
      }),
      annotations: READS,
    },
    async ({ tag, limit, offset }) => safely("Try list_notes again in a moment.", async () => {
      const all = await listNotes(notes, tag);
      const page = all.slice(offset, offset + limit);
      const lines = page.map((note) => `- ${note.id}: ${note.title} (${note.tag})`);
      // The text names every note too, for clients that don't read structuredContent.
      const text = [`Showing ${page.length} of ${all.length} notes.`, ...lines].join("\n");
      return { content: [{ type: "text", text }], structuredContent: { total: all.length, offset, notes: page } };
    }),
  );

  server.registerTool(
    "get_note",
    {
      title: "Read a note",
      description:
        "Read one saved note in full, including its text. Use this when the user wants to open, read, quote or summarize a specific note. Needs the note's ID; if you only have its title or topic, use list_notes to find the ID.",
      inputSchema: z.object({ id: noteId }).strict(),
      outputSchema: noteSchema,
      annotations: READS,
    },
    async ({ id }) => safely("Try get_note again in a moment. If it keeps failing, this note may be damaged.", async () => {
      const note = await getNote(notes, id);
      if (!note) return toolError(`No note has the ID ${id}. ${NOT_FOUND_HELP}`);
      const text = `${note.title} (${note.tag})\n\n${note.body}`;
      return { content: [{ type: "text", text }], structuredContent: note };
    }),
  );

  server.registerTool(
    "create_note",
    {
      title: "Create a note",
      description:
        "Save a new note and return its ID. Use this when the user asks to write down, save, jot or remember something as a note. Always adds a new note; it cannot change an existing one.",
      inputSchema: z.object({
        title: z.string(TITLE_ERROR).trim().min(1, TITLE_ERROR).max(120, TITLE_ERROR).describe("A short title that will make sense in a list, up to 120 characters."),
        body: z.string(BODY_ERROR).trim().min(1, BODY_ERROR).max(5000, BODY_ERROR).describe("The note's text, up to 5,000 characters."),
        tag: z.enum(NOTE_TAGS, TAG_ERROR).default("general").describe(`What the note is about. ${TAG_HELP} Defaults to general.`),
      }).strict(),
      outputSchema: noteSummarySchema,
      annotations: ADDS,
    },
    // Trying again blindly could save the note twice, so the message says to check first.
    async (input) => safely("The note may not have been saved. Check with list_notes before you try again.", async () => {
      const { id, title, tag, createdAt } = await createNote(notes, input);
      const text = `Created note ${id}: "${title}" (${tag}).`;
      return { content: [{ type: "text", text }], structuredContent: { id, title, tag, createdAt } };
    }),
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently delete one saved note. It cannot be undone. Use this only when the user asks to delete or remove a specific note. Needs the note's ID; if you only have its title, use list_notes to find the ID.",
      inputSchema: z.object({ id: noteId }).strict(),
      outputSchema: z.object({ id: z.string(), deleted: z.literal(true) }),
      annotations: DELETES,
    },
    async ({ id }) => safely("The note may not have been deleted. Check with list_notes before you try again.", async () => {
      const deleted = await deleteNote(notes, id);
      if (!deleted) return toolError(`Nothing was deleted: no note has the ID ${id}. ${NOT_FOUND_HELP}`);
      return { content: [{ type: "text", text: `Deleted note ${id}.` }], structuredContent: { id, deleted: true } };
    }),
  );

  return server;
}
