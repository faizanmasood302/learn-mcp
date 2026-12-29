import { z } from "zod";

// The fixed set of tags. An enum stops the model inventing near-duplicates such as "stocks" or "to-do".
export const NOTE_TAGS = ["customer", "supplier", "stock", "task", "general"] as const;

// The small facts about a note. They are also kept as KV metadata, which KV returns
// with the list of keys, so listing notes never has to read every note's text.
export const noteSummarySchema = z.object({
  id: z.string().describe("The note's ID, needed by get_note and delete_note."),
  title: z.string(),
  tag: z.enum(NOTE_TAGS),
  createdAt: z.string().describe("When the note was created, in UTC (ISO 8601)."),
});
export const noteSchema = noteSummarySchema.extend({ body: z.string() });

export type NoteTag = (typeof NOTE_TAGS)[number];
export type NoteSummary = z.infer<typeof noteSummarySchema>;
export type Note = z.infer<typeof noteSchema>;

const PREFIX = "note:";

export async function createNote(kv: KVNamespace, input: { title: string; body: string; tag: NoteTag }): Promise<Note> {
  const id = `note_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const summary: NoteSummary = { id, title: input.title, tag: input.tag, createdAt: new Date().toISOString() };
  const note: Note = { ...summary, body: input.body };
  await kv.put(PREFIX + id, JSON.stringify(note), { metadata: summary });
  return note;
}

export async function getNote(kv: KVNamespace, id: string): Promise<Note | null> {
  const stored = await kv.get(PREFIX + id, "json");
  return stored === null ? null : noteSchema.parse(stored);
}

// Returns false when there was no such note. KV's own delete succeeds either way,
// so without this check the model would tell the user it deleted something it didn't.
export async function deleteNote(kv: KVNamespace, id: string): Promise<boolean> {
  if ((await kv.get(PREFIX + id)) === null) return false;
  await kv.delete(PREFIX + id);
  return true;
}

// Newest first. KV lists keys in alphabetical order, up to 1,000 at a time, so this
// reads every page of keys and sorts them. Fine for notes, not for a big table.
export async function listNotes(kv: KVNamespace, tag?: NoteTag): Promise<NoteSummary[]> {
  const notes: NoteSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list({ prefix: PREFIX, cursor });
    for (const key of page.keys) {
      // Skip an entry this server didn't write (added by hand in the dashboard, say),
      // so that one bad entry can't break the whole list.
      const note = noteSummarySchema.safeParse(key.metadata);
      if (note.success && (!tag || note.data.tag === tag)) notes.push(note.data);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
