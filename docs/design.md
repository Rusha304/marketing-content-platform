# Interface guidelines

How screens in this app should look and behave. The components are shadcn/ui on
Base UI with Tailwind; nothing here needs another UI framework.

## Principles

- **One system.** Default and outline buttons, one card style. `rounded-md` for
  controls, `rounded-lg` for cards and dialogs. Headings: `text-2xl` for the
  page, `text-lg` for sections, `text-sm font-medium` for groups.
- **Shallow nesting.** No card inside a card; group with spacing and
  separators.
- **Dense but calm.** 4 px grid, `text-sm` body in data views, page gutter
  `px-4 md:px-6`.
- **Tables for things people scan or compare** (library, facts); cards only for
  summaries.
- **Colour means status.** Neutral surfaces and one primary colour. Semantic
  colours appear only in badges and alerts.
- **Stable numbers.** `tabular-nums` for counts, sizes and dates. Format with
  `Intl` in the reader's language.
- **Truncate per field.** Titles clamp to two lines; file names and URLs
  truncate with the full value in `title`. Dates and counts never truncate.
- **Flex hygiene.** `min-w-0` on text columns, `shrink-0` on icons, badges and
  row actions.
- **Every async region has four states:** loading (a skeleton shaped like the
  result, shown only after ~300 ms), empty (what goes here and one action),
  error (one plain sentence and Retry) and ready.
- **Forms.** Visible labels, verb-plus-object buttons ("Upload files"), errors
  under their field, success only after the server confirms.
- **Access.** Visible focus rings, a skip link, nothing that appears only on
  hover, no horizontal scrolling at 320 px, keyboard paths for everything a
  pointer can do.
- **Korean.** `word-break: keep-all` and line height 1.7 under `:lang(ko)`; no
  negative letter spacing on Hangul; `overflow-wrap: anywhere` only on file
  names and URLs.

## Motion

Tokens: `--ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`) for entering and
leaving, `--ease-in-out` (`cubic-bezier(0.77, 0, 0.175, 1)`) for moving. Animate
`transform` and `opacity` only; never `transition-all` or `ease-in`.

| Element | Motion |
| --- | --- |
| Button press | `scale(0.97)`, 150 ms |
| Menu | 200 ms in, 150 ms out, from `scale(0.95)` and transparent, origin at the trigger |
| Dialog | 250 ms in, 200 ms out; overlay fades |
| Toast | Sonner's default |
| Status badge change | 150 ms colour fade only |
| Progress | `scaleX` from the left, linear |
| Hover | colour only, ≤150 ms, pointer devices only |

No motion for: confirming or rejecting a fact, entering inline edit, form
errors, native selects, rows appearing, sorting or paging, route changes,
polling updates beyond the badge fade, or anything under ~300 ms. With reduced
motion, transitions are effectively instant (see `app/globals.css`).

## Patterns

**Upload area.** A dashed drop zone with a real "Choose files" button, accepted
types and limits printed beneath. Each file becomes a row: name, size,
progress, then its status. A failed row keeps its reason and Retry. One polite
live-region summary for the batch.

**Status badges** (icon plus text, never colour alone):

| Status | Look | Label |
| --- | --- | --- |
| `uploading` | outline | Uploading |
| `pending` | outline, clock | Queued |
| `processing` | blue, spinner | Processing |
| `ready` | green, check | Ready |
| `failed` | red, alert | Failed, with the reason in the row |
| `needs_model` | amber | Waiting for AI, retried automatically |

**Library list.** A table: name, kind, how it is used, status, facts, added.
Rows update in place while processing and never reorder under the pointer.
Fifty rows a page, with "Showing 1–50 of N" and Previous/Next links. On phones
"how it is used" moves under the name and "added" is hidden, so the table never
scrolls sideways.

**Brand kit.** Form on the left, a sticky preview on the right (below the
form on phones). Each colour has a picker and a code field; the preview uses a
typed code once it is valid. Read-only members see the same page with the
fields disabled.

**Asset grid.** Cards with the image (lazy-loaded), its description or "No
description yet", where it came from, and labelled actions. Search is a plain
GET form, so results have a URL.

**Fact review.** A table: subject, value, where it came from ("p. 3" or "the
page"), status, actions. Edit opens inputs in the row; Enter saves, Escape
cancels. Confirm and Reject are labelled buttons and apply at once.

**Toasts.** One `<Toaster />` in the root layout. For completions, failures
with a next step, and undo. Never for validation or progress.

**Destructive actions.** Irreversible deletes ask first, naming what goes
("Delete 'Q3 brochure.pdf' and its 42 facts?"), with focus on Cancel.

## Checks before a screen is done

Long and Korean names without spaces; 0, 1 and 1,284 of something; missing page
numbers; every status in one list; empty states; slow network (no double
submit); server errors and offline; 320 px and 768 px; 200% zoom; keyboard only.
