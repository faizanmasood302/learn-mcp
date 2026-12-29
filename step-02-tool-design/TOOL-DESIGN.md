# Bad tool, good tool

The same job, saving a note, designed twice:

- **Bad:** `process` in [`src/bad-example.ts`](src/bad-example.ts). It is never registered, so no client can see it.
- **Good:** `create_note` in [`src/server.ts`](src/server.ts).

A model never sees our code. It chooses a tool from its name, description and input schema. This is all it would get for the bad one:

```json
{ "name": "process", "inputSchema": { "type": "object", "properties": { "data": { "type": "string" }, "type": { "type": "string" } } } }
```

Nothing there mentions notes.

## Side by side

| | `process` | `create_note` | Why it matters |
| --- | --- | --- | --- |
| **Name** | Could mean anything | Says the action and the thing | Some clients search tool names for the user's words. "Save a note" matches `create_note`, never `process` |
| **Description** | None | What it does, when to use it, and that it can't change a note | The model knows when to pick it, and when not to |
| **Inputs** | `data` and `type`, both optional | `title` and `body` required, with limits | The model doesn't have to guess what goes where |
| **Choices** | `type` is any text | `tag` is one of five values | No "urgent", "Urgent!" and "high" for the same idea |
| **Hints** | None | Adds data, deletes nothing | The client can decide when to ask the user |
| **Result** | "ok" | The new note's ID and title | The model can open or delete the note next |

## The same calls, sent to both

| Call | `process` | `create_note` |
| --- | --- | --- |
| No input at all | "ok", and saves an empty record | Error: title and body are required |
| Text sent under the wrong name, `text` | "ok", but **the text is lost** | Error that names the unknown key `text` |
| 100,000 characters | "ok" | Error: split it into several notes |
| Tag "urgent" | "ok" | Error that lists the five tags |

## Why the good version gets called correctly more often

1. **It gets picked.** Its name and description use the words a user would say.
2. **It gets the right input.** The schema shows the model what to send before it calls.
3. **Mistakes get fixed.** A wrong call returns an error that says what to change, so the model can try again. The bad tool answers "ok" to everything, so the model tells the user the note was saved when it wasn't.

The third point is the most serious. A tool that fails loudly gets corrected, and one that fails silently loses data.

## What this does and doesn't show

The second table comes from sending those calls to both tools. How often a model picks each tool has not been measured here. Choosing the right tool in Claude and ChatGPT is tested after the deploy.
