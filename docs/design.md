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

## Type and colour

From taste-skill (Leonxlnx/taste-skill), applied to every screen:

- **Two weights only:** 400 for text and 500 for headings and emphasis. No
  600 or 700 anywhere (`font-semibold` is not used).
- **Nothing under 13 px.** `text-xs` is 13 px in this app. Body copy on the
  landing page is 16 px; data views stay at `text-sm` (14 px).
- **Tight tracking on big type:** about -0.025em at 40 px and up, -0.035em on
  the hero. Headings use `text-wrap: balance`.
- **Mostly neutral, one accent.** Warm neutral surfaces, near-black ink (never
  #000) and one accent, persimmon. On the landing page the accent fills the
  one primary button, the focus ring, links and one closing band; in the app
  it marks the active place and focus. It stays under 3% of any other screen.
- **No violet or lavender** (OKLCH hues 270–330), in any token or chart
  colour. A unit test checks it.
- **Contrast:** body text 7:1, muted text 4.5:1, chart marks and the focus
  ring 3:1, in both themes (`tests/unit/theme-tokens.test.ts`).
- **Hairlines** are about 13% of the ink. Navigation bars are opaque, with a
  hairline: no blur or transparency.
- **Dark theme** is a real theme, not an inversion. "Same as device" is
  resolved by CSS alone, so the first paint is right.

## Motion

From Emil Kowalski's skills (emilkowalski/skill), the rule for the app:

- **Curves:** `--ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`) for entering
  and leaving, `--ease-in-out` (`cubic-bezier(0.77, 0, 0.175, 1)`) for moving
  on screen, `--ease-drawer` (`cubic-bezier(0.32, 0.72, 0, 1)`) for sheets.
  Never `ease-in`.
- **Only `transform` and `opacity` move.** Never `transition-all`; list the
  properties. Width, height, margin, padding and position never animate,
  which is why the sidebar collapses at once.
- **Frequency decides.** Something used a hundred times a day (the ⌘K command
  menu) does not animate at all. Something used tens of times a day (hover,
  list navigation) changes colour only. Occasional surfaces (menus, dialogs,
  sheets, toasts) get the standard motion.
- **Exits are faster than entrances.**

| Element | Motion |
| --- | --- |
| Button press | `scale(0.97)`, 150 ms, ease-out |
| Menu, popover | 200 ms in, 150 ms out, from `scale(0.95)` and transparent, origin at the trigger |
| Tooltip | 125 ms ease-out |
| Dialog | 200 ms in, 150 ms out; the overlay fades |
| Command menu | none |
| Sheet (phone sidebar) | 300 ms in, 200 ms out, drawer curve |
| Sidebar collapse | none (it changes layout) |
| Toast | Sonner's default |
| Status badge change | 150 ms colour fade only |
| Hover | colour only, 150 ms or less, pointer devices only |
| Charts | no draw-in animation: data people read does not move for style |
| Landing hero | once per visit: the headline rises (700 ms), the rest fades up 12 px (520 ms), 80 ms apart |

With reduced motion, transitions are effectively instant (see
`app/globals.css`) and the hero shows its finished frame. Both skills would
keep fades. We keep everything instant, because WCAG 2.3.3 prefers no motion
and the accessibility scan needs toasts and dialogs settled.

## Landing page

Taste-skill's page rules, applied to `components/marketing/landing.tsx`:

- Opaque nav, 72 px (56 px on phones), with one hairline.
- The hero is exactly one screen, and nothing of the next section shows. The
  h1 sits at y = 120 (96 on phones), names the category in eight words or
  fewer, and is followed by a 15–30-word sub-line, at most two actions and
  one hard fact.
- Content sits in a 1,280 px wrap with 80 px gutters (24 px on phones).
  Splits put text on the left and the visual on the right, top-aligned.
- Sections are separated by background or space only, with no rules or
  shadows. No card inside a card.
- Buttons are 44 px tall, with a 16 px label and 24 px padding. There is one
  filled primary per view, and no ghost or gradient buttons.
- Copy: no exclamation marks, em dashes, eyebrow labels, "Learn more",
  invented figures or "sample" tags.
- Checked at 1440, 1024, 768 and 390 px wide, in both themes.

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

**Facts page.** Tabs by what is left to do (Needs a person, In use,
Confirmed, Rejected), as links with counts so each tab and page has an
address. Under each value: a check badge (icon and words, styled like the
status badges), what a second reading read instead, and the words the value
was found in with the value marked. Only facts both checks agreed on can be
selected and confirmed together; the rest are confirmed one by one. A
conflict between sources is a card with its values side by side, each with
its source, page and words, and "Use this value" under each; "Keep both"
closes it when the facts are about different things. Nothing moves when a
fact is confirmed: it leaves the tab on the next render.

**Languages side by side.** Posts and Languages are tabs (links with
`aria-current`) under the campaign title, shown when a campaign has two or
more languages. A GET form picks two or three languages and a channel, so
each comparison has an address. One card per language: the copy marked with
its `lang`, then "Measured in the copy" (numbers only, with the words the
register was read from), then "Why it reads this way". Columns stack on
phones. The fact table keeps a minimum width and scrolls sideways inside a
focusable region (so the keyboard can scroll it) rather than breaking a
price across lines.

**Toasts.** One `<Toaster />` in the root layout. For completions, failures
with a next step, and undo. Never for validation or progress.

**Destructive actions.** Irreversible deletes ask first, naming what goes
("Delete 'Q3 brochure.pdf' and its 42 facts?"), with focus on Cancel.

## Checks before a screen is done

Long and Korean names without spaces; 0, 1 and 1,284 of something; missing page
numbers; every status in one list; empty states; slow network (no double
submit); server errors and offline; 320 px and 768 px; 200% zoom; keyboard only.
