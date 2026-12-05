# Puzzle reports in Google Analytics 4

How to build the three puzzle reports (win rate, guesses, guess distribution) from the events
Pinpoint already sends. No code changes are needed for anything in this guide.

## The events these reports use

| Event | Sent when | Parameters |
| --- | --- | --- |
| `level_start` | A new game starts (not when a saved game is restored) | `level_name` ("No. 12"), `puzzle_id`, `answer` |
| `guess` | An accepted guess is submitted | `puzzle_id`, `answer`, `word`, `guess_number` (1-6), `result` (`correct` / `incorrect`), `temperature` (`cold` / `cool` / `warm` / `hot` / `correct` / `none`) |
| `level_end` | A game ends, **exactly once per game** | `level_name`, `puzzle_id`, `answer`, `success` (`true` = solved, `false` = failed), `guesses` (attempts used), `score` (`1/6` … `6/6`, `X/6`) |

Rejected guesses (not a word, too short, duplicates) are sent as `guess_rejected` and are not
counted as guesses. Abandoned games never send `level_end`, so they never count as failed.
Reloading, reopening, or switching between Daily and Endless restores the saved game without
resending any of these events.

**Definitions used below:** a *completed game* is one `level_end` event; a *solved game* is a
`level_end` with `success` = `true`; a *failed game* is a `level_end` with `success` = `false`.
Win rate = solved ÷ completed × 100.

## Step 1: one-time setup

### Register the custom dimensions

In GA4, go to **Admin → Data display → Custom definitions → Create custom dimension**. Create
one for each row below, all with **Scope: Event**:

| Dimension name | Event parameter |
| --- | --- |
| Puzzle ID | `puzzle_id` |
| Answer | `answer` |
| Word | `word` |
| Guess number | `guess_number` |
| Result | `result` |
| Temperature | `temperature` |
| Success | `success` |
| Guesses | `guesses` |
| Score | `score` |

Skip any you have already registered. These use 9 of the 50 event-scoped custom dimensions a
standard GA4 property allows.

> **Not retroactive.** A custom dimension only fills in for events collected **after** you
> register it. Earlier events still count in totals, but show `(not set)` for that dimension.
> New dimensions take up to 24-48 hours to appear in Explorations (Realtime shows the
> parameters sooner).

### Keep enough history

**Admin → Data collection and modification → Data retention → Event data retention:** change
the default **2 months** to **14 months**. Explorations can only look back as far as this
setting allows, and the change is not retroactive.

### Metrics

No custom metrics are needed. The reports use two built-in metrics:

- **Event count**: number of games (on `level_end`) or guesses (on `guess`).
- **Total users**: number of distinct players (optional, see Limitations).

## Step 2: build the reports in Explorations

For each report: **Explore → Blank**. In the **Variables** column, click **+** next to
*Dimensions* and import the dimensions listed; click **+** next to *Metrics* and import
**Event count**. Set the date range at the top of the Variables column.

To filter by puzzle, add a filter in **Tab settings → Filters**: *Puzzle ID* → **exactly
matches** → the id (for example `12`). Puzzle ID is the actual puzzle's id in both modes.

### Report 1: win rate by puzzle

| Setting | Value |
| --- | --- |
| Technique | Free form |
| Visualization | Table |
| Rows | Puzzle ID, Answer (set *Show rows* to 500) |
| Columns | Success |
| Values | Event count |
| Filters | Event name **exactly matches** `level_end` |

Each row is one puzzle. The `true` column is **solved games**, the `false` column is **failed
games**, and the row **Total** is **completed games**.

**Win rate is the one figure Explorations can't calculate**, because it divides two filtered
counts. Two ways to get it:

1. **Export (quickest):** use **Export data → Google Sheets** (top right of the exploration),
   then add a column: `= true ÷ Total × 100`.
2. **Looker Studio (live, sortable, comparable across puzzles):**
   1. Create a report with your GA4 property as the data source.
   2. **Resource → Manage blends → Add a blend**, with two tables from the same GA4 source:
      - Table 1: dimensions *Puzzle ID*, *Answer*; metric *Event count* renamed **Completed**;
        filter *Event name* = `level_end`.
      - Table 2: dimension *Puzzle ID*; metric *Event count* renamed **Solved**; filter
        *Event name* = `level_end` **and** *Success* = `true`.
      - Join: **Left outer** on *Puzzle ID*.
   3. Add a table chart on the blend with dimensions *Puzzle ID*, *Answer* and metrics
      *Completed*, *Solved*, plus two calculated fields:
      - **Failed** = `Completed - Solved`
      - **Win rate** = `Solved / Completed`, type *Percent*.
   4. Sort by *Win rate* to compare puzzles, or switch the chart to a bar chart.

### Report 2: guesses by puzzle

| Setting | Value |
| --- | --- |
| Technique | Free form |
| Visualization | Table |
| Rows | Word, Temperature (optionally Answer, to show the puzzle's answer on every row) |
| Values | Event count, sorted descending |
| Filters | Event name **exactly matches** `guess`, and Puzzle ID **exactly matches** the id |

Event count is how many times each word was guessed for that puzzle. The winning guess shows
with Temperature `correct` (Result `correct`); add a filter *Result* = `incorrect` to leave it
out.

**Percentage of total guesses:**

- In the exploration, switch **Visualization** to **Donut chart** with *Word* as the only
  row. Each slice shows its share of all guesses (small words are grouped).
- For an exact percentage on every row, use Looker Studio: a table with dimension *Word*,
  metric *Event count*, filters *Event name* = `guess` and *Puzzle ID* = the id; then on the
  metric choose **Comparison calculation → Percent of total**.

### Report 3: guess distribution

| Setting | Value |
| --- | --- |
| Technique | Free form |
| Visualization | Donut chart (percentages) or Table (counts) |
| Rows | Score |
| Values | Event count |
| Filters | Event name **exactly matches** `level_end`, and Puzzle ID **exactly matches** the id |

Score has seven values: `1/6` to `6/6` (solved in that many guesses) and `X/6` (failed).
Because the filter keeps only completed games, the percentages add up to 100%. Use the Donut
chart for percentages, or the Table for counts. In Looker Studio, use Percent of total as in
Report 2.

## What works where

| Need | GA4 Explorations | Needs Looker Studio, export, or BigQuery |
| --- | --- | --- |
| Filter any event by puzzle | Yes | |
| Answer for each puzzle | Yes | |
| Every guess for a puzzle, with frequency | Yes | |
| Temperature of each guess | Yes | |
| Share of total guesses per word | Approximate (donut chart) | Exact: Looker Studio *Percent of total* |
| Completed / solved / failed games per puzzle | Yes | |
| Win rate per puzzle, comparing puzzles | No (needs a ratio of two filtered counts) | Looker Studio blend, or Sheets export |
| Guess distribution (counts and %) | Yes (table and donut) | |

BigQuery export (**Admin → Product links → BigQuery links**, free tier available) gives raw
events for any custom SQL, but only from the day the link is created.

## Limitations

- **Daily and Endless can't be told apart yet.** No current parameter says which mode a game
  was played in, and the same puzzle can be played in both (Endless never serves the current
  day's daily, but serves the same puzzle on other days). Per-puzzle figures therefore combine
  both modes. See *Recommended change* below.
- **High-cardinality words.** `word` can have thousands of distinct values. Standard GA4
  reports group rare values into `(other)` once a dimension passes about 500 distinct values a
  day. Explorations are less affected but may sample very large date ranges. Always filter
  Report 2 to one puzzle and a sensible date range; for complete word lists use BigQuery.
- **Data thresholds.** With Google signals enabled, GA4 can hide rows with few users. If
  small puzzles disappear, set **Admin → Data display → Reporting identity** to *Device-based*
  for these reports.
- **Games vs players.** Event count counts games. A player who clears their browser data or
  switches devices can replay a daily, which counts as another game. Use *Total users* instead
  of Event count to count distinct players.
- **Temperature `none`.** A guess submitted in the first moment after a puzzle opens, before
  its temperature file has downloaded, is sent with temperature `none` (the screen fills it in
  a moment later). The same word can then appear on two rows.
- **Daily number vs puzzle id.** Reports use `puzzle_id`. For the first 1,000 days the daily
  number equals the puzzle id; after that the daily schedule starts again from puzzle 1, so a
  puzzle id's figures include every day it was played.

## Recommended change (needs your approval; not implemented)

To separate Daily from Endless, add one parameter, **`game_mode`** (`daily` or `endless`), to
the existing `level_start`, `guess`, and `level_end` events (three lines in
`src/composables/useGame.ts`), then register it as a custom dimension *Game mode*. Every report
above can then add *Game mode* as a row, column, or filter. No event names or other parameters
would change. Data collected before the change would show `(not set)` for Game mode.
