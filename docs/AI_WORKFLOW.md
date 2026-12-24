# Workflow: building Burnlist with PyCharm

This is the story of how Burnlist was built, and where the JetBrains tooling changed the
result. The short version: PyCharm's inspections ran as a quality gate on every layer
(Python pipeline, JavaScript engine, HTML and CSS), headless and in the IDE, and the
reports in [`inspections/`](inspections/) show the bugs they caught.

## 1. Start from the coach's question, not the data

The Category 2 brief asks two questions: which pick and ban tendencies repeat for an
opponent, and how their draft shifts in games 3, 4 and 5 of a Fearless series. Before
writing code, we checked whether the second question has an answer in the data. It does:
across 2026 pro play, the share of picks on a team's top-3 champions per role falls from
37.6% in game 1 to 10% in game 5. That one number set the product direction. A Fearless
prep tool should plan for depth and pool exhaustion, not only list favorite champions.

## 2. Pipeline in PyCharm

The pipeline is two small Python scripts. PyCharm run configurations (`.idea/runConfigurations/`)
cover each step, so the whole loop is one click per step:

| Run configuration | What it does |
|---|---|
| Fetch data | `pipeline/fetch.py`: Leaguepedia Cargo API → `data/raw/` |
| Analyze | `pipeline/analyze.py`: raw tables → `web/data/` |
| Serve | static server for `web/` on port 8091 |
| Pytest | pipeline tests |
| Engine tests | `node --test` for the browser engine |

Leaguepedia's Cargo API has quirks that were found by running the scripts in the debugger
and reading the raw JSON in the editor: field names come back with spaces
(`"N GameInMatch"`), team names carry disambiguation suffixes, skipped bans appear as the
string `"None"`, and a three-table join throws a server error, so the tables are fetched
separately and joined locally.

## 3. Inspections as a quality gate

A shared inspection profile lives in `.idea/inspectionProfiles/Project_Default.xml`, so the
IDE and the headless runner check the same things. The headless run is:

```bash
<pycharm>/bin/inspect.sh <project> .idea/inspectionProfiles/Project_Default.xml <out> -v1
```

Each run's reports were read, the real findings fixed, and the evidence kept:

| Run | Inspection | Finding | Fix |
|---|---|---|---|
| 1 | PyUnboundLocalVariable | In `fetch.py` the retry loop re-raised `last`, which is unbound if the loop never runs | `last: Exception \| None = None` before the loop |
| 2 | PyShadowingNames | A helper called `champ` was shadowed by loop variables of the same name | renamed to `clean_champ` |
| 2 | PyUnresolvedReferences | Joined game records were untyped, so attribute checks were blind | type hints `list[dict]`, `dict[str, dict]` |
| 3 | HtmlFormInputWithoutLabel | The champion search box had no label for screen readers | visually hidden `<label for="search">` |
| 3 | JSObjectNullOrUndefined | The saved draft board could be `null` when read back from storage | default to an empty array |
| 3 | JSUnusedGlobalSymbols | `fearlessLocked` was exported but never used | removed; the board tracks burned champions itself |
| 3 | PyUnresolvedReferences | A test indexed a record that may be `None` | assert it is not `None` first |
| 3 | Grazie | Punctuation and agreement in UI copy and comments | rewritten |
| 4 | PyTypeChecker | In `winmodel.py` a player looked up per role could be `None` where a `(player, champion)` key is built | typed the roster map |
| 4 | PyUnresolvedReferences | `analyze.py` indexed into a mixed-type summary dict | kept the model output in its own typed variable |
| 4 | JSUnusedLocalSymbols | An unused destructured variable in the new game-plan renderer | removed |
| 5 | PyShadowingNames | In `grid.py` a nested helper's parameter and a lambda shadowed loop variables of the feed parser | renamed |
| 5 | PyTypeChecker / PyUnresolvedReferences | First-objective lookups that can be `None`, a role lookup with a `None` player, and the `zstd` pipe's optional stdout | a `keep()` helper, explicit guards and an assertion |
| 5 | DuplicatedCode | `analyze.py` and `grid.py` wrote their outputs with the same four lines | one shared `write_outputs()` |

Not every finding is a bug, and the ones left are understood: CSS classes that only appear
in JavaScript template strings are reported as unused, the `$` query helper is mistaken for
jQuery, and JSON loaded at runtime has no declared shape. Knowing which warnings to ignore
is part of the gate.

## 4. Logic you can test without a browser

All draft logic lives in `web/js/engine.js` as pure functions with no DOM access: tendencies,
pools, the Monte Carlo series simulation, deny-pick scoring and pick prediction. That made
it testable with `node --test` from a PyCharm run configuration, and made the random parts
reproducible with a seeded generator. The UI (`app.js`) only renders what the engine returns.

## 5. Checking the output like a coach would

Every on-screen number shows its sample size. Each insight card carries the evidence behind
it. Screenshots of every tab were reviewed after each change, and the data was checked
against the rules of the format: of 140 multi-game series, none repeats a champion, which
confirms the sample is Fearless.

## 6. Adding the official GRID data without publishing it

The GRID event feeds are licensed only for the hackathon, so they must never reach the
repository or the public site. `pipeline/grid.py` streams them from a local clone (one pass
per series, in parallel, about a minute for 728 series), writes to the git-ignored
`web/data-grid/`, and the app picks that folder up when it exists. The *2b. Build GRID data*
run configuration sets `STL_DATA_DIR`, and `.gitignore` blocks the data formats. The parser
was the part PyCharm's inspections had the most to say about (run 5 above).

## 7. Testing an idea before shipping it

The brief suggests a live draft win-rate. We built the model first (`pipeline/winmodel.py`,
pure Python, run from the *Analyze* configuration) and scored it on a chronological
split before writing any UI. It did not beat "blue side wins" on the test games, so the
app shows that table and uses plain records with sample sizes instead. The unit tests in
`tests/test_winmodel.py` pin down the property that matters most: every feature is built
only from games played before the one being predicted.

## What we would do next

- Add counter-pick and blind-pick order to the simulation.
- Weight recent games more than old ones.
- Pull scrim data from a team's own tracker, which is where a pro staff would use this.
