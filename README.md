# Burnlist

**Fearless Draft prep for League of Legends coaches.** Pick an opponent and Burnlist shows
what they ban and pick, how their draft changes from game 1 to game 5, and which of their
comfort champions you can "burn" early so they are gone for the rest of the series.

Live: https://zerotracedev.github.io/burnlist/web/ · Demo video (2:20): https://youtu.be/q_7UMm3lfJc

Built for the Cloud9 x JetBrains "Sky's The Limit" hackathon, Category 2 (League of Legends
draft and scouting).

## Two data modes

| | Public demo (link above) | Full mode, for judges |
|---|---|---|
| Data | Leaguepedia, CC BY-SA 3.0: 410 games from 9 events in 2026 | **Official GRID esports data** from the hackathon: 1,691 games, 728 series, 44 teams, LCK, LEC, LCS and LTA, 2025–2026 |
| Tabs | Scout, Series plan, Draft board, League | All of those plus **Macro**: jungle openings, early objectives, gold at 10 and 15, fight maps |
| How | open the link | clone the GRID starter repo next to this one, run `pipeline/grid.py`, serve `web/` (see below) |

The GRID data is licensed only for building and judging hackathon projects and must not be
published, so the public site cannot include it. `pipeline/grid.py` reads a local clone and
writes to `web/data-grid/`, which is git-ignored; the app uses it automatically when it is
there. Nothing from the GRID data is committed to this repository.

## The problem

Since 2025 the LCS and international events play **Fearless Draft**: a champion picked in a
series cannot be picked again by either team in that series. Classic scouting answers
"what does this team like to play?". In a Fearless series that answer runs out. By game 3
or 4 a team is drafting from what is left, and the coach who knows what is left wins the
draft before it starts.

Burnlist answers the two questions the Category 2 brief asks:

1. *What pick/ban tendencies repeat most often for this opponent?* → **Scout** tab.
2. *How does the opponent's draft shift in a Fearless game 3, 4 or 5?* → **Plan** tab
   and the live **Board**.

## What it does

| Tab | What a coach gets |
|-----|-------------------|
| **Scout** | Five insight cards, each with the evidence behind it (sample size, games). Player pools per role with the top-3 "comfort" champions marked. First-phase and second-phase ban priority, first-pick priority, bans aimed at them. A chart of how the team's comfort share moves from game 1 to game 5 against the league average. Macro habits (dragons, grubs, barons, towers) by side. |
| **Plan** | **How to win the draft**: up to five actions, each with its record: the ban target (the champion they win most with compared with without it, e.g. *Team Liquid are 11–0 on Ambessa, 51–34 without*), the best deny pick, the role whose comfort collapses latest in the series, the ban to expect, and the side to put them on. Then a Monte Carlo forecast (1,500 simulated series) of the opponent's lineup in each game of a Bo3 or Bo5, as a heatmap of how often each role is still on a comfort champion. **Deny picks**: champions in their comfort top 3 that our own player in that role also plays. Picking one in game 1 removes it for both teams; Burnlist measures how much it lowers their comfort in games 2 to 5, with and without the pick. |
| **Board** | A live draft board for the series. Champions burned in earlier games are greyed out. The advice panel updates after every step: their most likely next picks given what is gone, ban targets, deny picks still open, and our own comfort left. Series notes copy to the clipboard as plain text for the team chat. State is kept in the browser. |
| **Macro** (GRID) | Early-game context for the draft: which scuttle their jungler takes first on each side (and when), first blood, dragon, herald and tower rates against ours, the lane of their first tower, gold at 10:00 and 15:00, the jungler's positions from 1:15 to 3:30 on an original schematic map, and where they win and lose fights before 15:00. The Series plan adds an "Early jungle" action when their opening is predictable. |
| **League** | The league-wide comfort decay that motivates the whole tool, the check that the data really is Fearless, and the test of a win-probability model (below). |

Example from the 2026 data: against FlyQuest, Burnlist's best deny pick is **K'Sante**
(top). Taking it in game 1 drops FlyQuest's expected top-lane comfort in games 2 to 5
from 28% to 21%.

## Data and methodology

**Source.** [Leaguepedia](https://lol.fandom.com) Cargo API, tables `ScoreboardGames`,
`PicksAndBansS7` and `ScoreboardPlayers`, licensed CC BY-SA 3.0. Nine 2026 events: LCS
Lock-In, Spring, Spring Playoffs, Summer, Summer Playoffs, Americas Cup, the EWC North
America qualifier, and Worlds Play-In and Main Event. That is **410 games, 161 series and 25
teams** from 2026-01-24 to 2026-11-14.

**Pipeline.**

1. `pipeline/fetch.py` downloads the three tables per event with paging and retries and
   stores the raw JSON in `data/raw/`.
2. `pipeline/analyze.py` joins them by game id, cleans team names (Leaguepedia adds
   disambiguation suffixes) and champion names (skipped bans arrive as `None`), assigns
   picks to roles, and writes three files to `web/data/`: one record per game, per-team
   player pools, and a summary.
3. Everything after that runs in the browser (`web/js/engine.js`), with no server and no
   build step.

**Checks on the data.**

- **Fearless check:** of 140 multi-game series, **0** repeat a champion, so the sample
  really is Fearless.
- **Comfort decay** (league-wide share of picks that are on the player's team-role
  top-3 champions):

  | Game | 1 | 2 | 3 | 4 | 5 |
  |------|---|---|---|---|---|
  | Comfort share | 37.6% | 29.8% | 21.7% | 19.6% | 10.0% |
  | Picks | 1,610 | 1,400 | 780 | 240 | 70 |

  Comfort falls by roughly three quarters from game 1 to game 5. Late games are decided by
  depth, which is what Burnlist plans for.

**Definitions.**

- *Comfort champion*: one of the three champions a team's role has played most in the
  sample, across every player who held that role.
- *Tendencies*: counts by side and by draft phase, always shown with the number of games
  behind them. Cards with too few games say so.
- *Roster*: the latest player seen in each role.

**Simulation.** `simulateSeries` plays out a series many times with a seeded random
generator (xorshift, so results can be reproduced). In each game, bans are drawn from each
team's own ban history. Picks are drawn per role from a weight that mixes the current
player's history (×3), teammates in that role (×1) and the league's share for the role
(×6, so a team can still reach an unexpected champion). Nothing picked earlier in the
series can be picked again. A forced pick (for example "we take K'Sante in game 1") is
applied before sampling, which is how deny picks are scored.

**Why there is no live win-% meter.** The brief suggests one, so we built and tested
it before deciding. `pipeline/winmodel.py` fits a logistic regression on features known
before each game (team Elo; each player's games on their champion; the champion's smoothed
league win rate), trained on the first 70% of games in date order and tested on the last
30%:

| Model | Leaguepedia test (123 games) | GRID test (508 games) |
|---|---|---|
| Draft + Elo | 56.1% acc · log loss 0.756 | 65% acc · log loss 0.655 |
| Elo only | 56.1% · 0.714 | 65% · 0.655 |
| Blue side always wins | 56.9% · 0.686 | 54% · 0.691 |

On both datasets the draft features add nothing measurable over team strength. On the
larger GRID sample Elo does carry real signal (65%), but that number does not move when a
pick is made, so a "live draft win-%" would be showing noise. Burnlist shows records with
sample sizes instead, and the League tab shows this test.

**Ban targets.** For each champion a team has played at least 4 times, Burnlist compares
their record with it and without it, smoothed toward 50% (2 wins in 4 virtual games) so a
3–0 record does not outrank 12–4.

**Limits, stated plainly.**

- Comfort uses the whole sample, including late games, so it slightly favors champions
  a team played often in any game.
- The model draws picks and bans independently per role. It does not model counter-picks
  or blind-pick order.
- International opponents have fewer games in the sample. Every number in the app shows
  its sample size so the coach can judge it.

## How JetBrains tools were used

PyCharm 2026.3 was the IDE for the whole project, and its tools were part of the
workflow, not an afterthought. The `.idea/` folder is committed.

- **Run configurations** (`.idea/runConfigurations/`): *Fetch data*, *Analyze*, *Serve*,
  *Pytest* and *Engine tests*. Anyone who opens the repo in PyCharm can rebuild the data and
  run both test suites in one click each.
- **Code inspections as a quality gate.** A shared inspection profile lives in
  `.idea/inspectionProfiles/Project_Default.xml`. It was run on the Python pipeline and the
  JavaScript, HTML and CSS front end, both in the IDE and headless with PyCharm's
  `inspect.sh`. The reports are kept in [`docs/inspections/`](docs/inspections/) together
  with the fixes they led to:
  - `PyUnboundLocalVariable` caught a retry loop in `fetch.py` that could raise an unbound
    variable if every attempt failed.
  - `PyShadowingNames` caught a helper named `champ` that shadowed a loop variable; it is
    now `clean_champ`.
  - `PyUnresolvedReferences` led to type hints on the joined game records.
  - On the web side it found an unlabeled search input (now labeled for screen readers),
    a dead export, and grammar in comments (Grazie).
- **Formatter and type hints** keep the pipeline readable for whoever maintains it next.

See [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md) for the full workflow write-up.

## Run it with the GRID data (full mode)

```bash
cd ..   # next to this repository, never inside it
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
cd stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta && cd ../burnlist
python3 pipeline/grid.py               # about a minute on 8 cores; needs the zstd tool, the zstandard package or Python 3.14
python3 -m http.server 8091 -d web     # open http://localhost:8091
```

`STL_DATA_DIR` points at the clone if it lives somewhere else. In PyCharm, the run
configuration *2b. Build GRID data* does the same.

**How grid.py reads the feeds.** One streaming pass per series file (no decompressed copies
on disk), in parallel:

- the draft comes from `team-banned-character` and `team-picked-character` events, in
  exact order;
- roles come from the first items each player buys (jungle pets, the support item), the
  lowest gold at 10:00 for support, and early positions for top, mid and bot. Each player's
  usual role then fixes one-off misreads (pro players rarely change roles);
- early macro comes from `player-killed-player`, `player-killed-ATierNPC` (dragons, grubs,
  herald), `player-killed-BTierNPC` (scuttles), `player-destroyed-tower` and players'
  `totalMoneyEarned`, timed from `series-started-game`;
- only finished games in sessions GRID marks as valid are used (`meta/games.csv`).

## Run it locally

```bash
python3 -m venv .venv && .venv/bin/pip install pytest
python3 pipeline/fetch.py       # downloads data/raw/*.json from Leaguepedia
python3 pipeline/analyze.py     # writes web/data/*.json
python3 -m http.server 8091 -d web   # open http://localhost:8091
.venv/bin/python -m pytest -q   # pipeline tests
node --test tests/engine.test.mjs    # engine tests
```

No API keys and no build step are needed. Python 3.11+ and Node 20+.

## Project layout

```
pipeline/   fetch.py, analyze.py, winmodel.py: Leaguepedia → web/data/*.json
web/        the app: index.html, styles.css, js/engine.js (pure logic), js/app.js (UI)
tests/      pytest for the pipeline, node:test for the engine
docs/       inspection reports and the workflow write-up
.idea/      PyCharm project, run configurations, inspection profile
```

## License

Code: MIT, see [LICENSE](LICENSE). Data: Leaguepedia, CC BY-SA 3.0.

Burnlist is not endorsed by Riot Games and does not reflect the views or opinions of Riot
Games or anyone officially involved in producing or managing Riot Games properties. League
of Legends is a trademark of Riot Games, Inc. Not affiliated with Cloud9 or JetBrains.
