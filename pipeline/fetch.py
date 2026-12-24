"""Download 2026 pro League of Legends draft data from Leaguepedia's Cargo API.

Leaguepedia (lol.fandom.com) publishes pick/ban order, game results and player
champions for every pro game under CC BY-SA 3.0. This script saves the raw rows
to data/raw/ so the analysis can run offline and be repeated exactly.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://lol.fandom.com/api.php"
RAW = Path(__file__).resolve().parent.parent / "data" / "raw"
USER_AGENT = "burnlist-draft-prep/1.0 (hackathon project; github.com/zerotracedev/burnlist)"

# Every event Cloud9 played in during 2026, plus the whole of each, so that every
# opponent they met (or could meet at Worlds) has its own games in the sample.
EVENTS = [
    "LCS/2026 Season/Lock-In",
    "LCS/2026 Season/Spring Season",
    "LCS/2026 Season/Spring Playoffs",
    "LCS/2026 Season/Summer Season",
    "LCS/2026 Season/Summer Playoffs",
    "2026 Americas Cup",
    "Esports World Cup 2026/Online Qualifiers/North America",
    "2026 Season World Championship/Play-In",
    "2026 Season World Championship/Main Event",
]

TABLES = {
    "games": ("ScoreboardGames", [
        "GameId", "MatchId", "OverviewPage", "Tournament", "DateTime_UTC", "Patch",
        "Team1", "Team2", "WinTeam", "Gamelength_Number", "N_GameInMatch",
        "Team1Dragons", "Team2Dragons", "Team1Barons", "Team2Barons",
        "Team1Towers", "Team2Towers", "Team1VoidGrubs", "Team2VoidGrubs",
        "Team1RiftHeralds", "Team2RiftHeralds", "Team1Atakhans", "Team2Atakhans",
        "Team1Gold", "Team2Gold", "Team1Kills", "Team2Kills",
    ]),
    "drafts": ("PicksAndBansS7", [
        "GameId", "MatchId", "OverviewPage", "Team1", "Team2", "Winner", "N_GameInMatch",
        *[f"Team{t}Ban{i}" for t in (1, 2) for i in range(1, 6)],
        *[f"Team{t}Pick{i}" for t in (1, 2) for i in range(1, 6)],
        *[f"Team{t}Role{i}" for t in (1, 2) for i in range(1, 6)],
        "Team1PicksByRoleOrder", "Team2PicksByRoleOrder",
    ]),
    "players": ("ScoreboardPlayers", [
        "GameId", "OverviewPage", "Team", "Link", "Champion", "Role", "Side", "PlayerWin",
        "Kills", "Deaths", "Assists", "CS", "Gold", "DamageToChampions",
    ]),
}


def cargo(table: str, fields: list[str], where: str, offset: int) -> list[dict]:
    params = {
        "action": "cargoquery", "format": "json", "tables": table,
        "fields": ",".join(fields), "where": where, "limit": "500", "offset": str(offset),
    }
    url = f"{API}?{urllib.parse.urlencode(params)}"
    last: Exception | None = None
    for attempt in range(6):
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                body = json.load(response)
        except OSError as error:  # network hiccup: back off and retry
            time.sleep(2 ** attempt)
            last = error
            continue
        if "error" in body:
            if "ratelimit" in json.dumps(body).lower():
                time.sleep(10 * (attempt + 1))
                continue
            raise RuntimeError(f"{table}: {body['error'].get('info')}")
        return [row["title"] for row in body.get("cargoquery", [])]
    raise RuntimeError(f"{table}: gave up after retries ({last})")


def fetch_event(name: str, table: str, fields: list[str]) -> list[dict]:
    where = f'OverviewPage="{name}"'
    rows, offset = [], 0
    while True:
        batch = cargo(table, fields, where, offset)
        rows.extend(batch)
        if len(batch) < 500:
            return rows
        offset += 500
        time.sleep(1.5)


def main() -> int:
    RAW.mkdir(parents=True, exist_ok=True)
    for key, (table, fields) in TABLES.items():
        everything = []
        for event in EVENTS:
            rows = fetch_event(event, table, fields)
            print(f"{key:8} {len(rows):5}  {event}")
            everything.extend(rows)
            time.sleep(1.5)
        (RAW / f"{key}.json").write_text(json.dumps(everything, indent=0, ensure_ascii=False))
    meta = {"source": "Leaguepedia (lol.fandom.com), CC BY-SA 3.0", "events": EVENTS,
            "fetched_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    (RAW / "meta.json").write_text(json.dumps(meta, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
