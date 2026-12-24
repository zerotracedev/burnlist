# Burnlist

**Fearless Draft prep for League of Legends coaches.** Pick an opponent and Burnlist shows
what they ban and pick, how their draft changes from game 1 to game 5, and which of their
comfort champions you can "burn" early so they are gone for the rest of the series.

Live: https://zerotracedev.github.io/burnlist/web/ · Demo video (2:16): https://youtu.be/c3D8rLlMJgk

Built for the Cloud9 x JetBrains "Sky's The Limit" hackathon, Category 2 (League of Legends
draft and scouting).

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
| **Plan** | A Monte Carlo forecast (1,500 simulated series) of the opponent's lineup in each game of a Bo3 or Bo5, as a heatmap of how often each role is still on a comfort champion. **Deny picks**: champions in their comfort top 3 that our own player in that role also plays. Picking one in game 1 removes it for both teams; Burnlist measures how much it lowers their comfort in games 2 to 5, with and without the pick. |
| **Board** | A live draft board for the series. Champions burned in earlier games are greyed out. The advice panel updates after every step: their most likely next picks given what is gone, ban targets, deny picks still open, and our own comfort left. Series notes copy to the clipboard as plain text for the team chat. State is kept in the browser. |
| **League** | The league-wide comfort decay that motivates the whole tool, and the check that the data really is Fearless. |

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
  - On the web side it found an unlabeled search input (now labelled for screen readers),
    a dead export, and grammar in comments (Grazie).
- **Formatter and type hints** keep the pipeline readable for whoever maintains it next.

See [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md) for the full workflow write-up.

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
pipeline/   fetch.py, analyze.py: Leaguepedia → web/data/*.json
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
