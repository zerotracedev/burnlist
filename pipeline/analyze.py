"""Turn the raw Leaguepedia rows into the compact data the Burnlist web app reads.

Output (web/data/):
  games.json    one record per game: sides, winner, series game number, patch,
                bans and picks in draft order with the role of each pick, and the
                objective counts used for macro context.
  players.json  per team, per role: who played and which champions, with results.
  summary.json  dataset facts (counts, date range, Fearless check) and the
                league-wide "comfort decay" curve by game number in a series.

Every number shown in the app is computed in the browser from these records, so
each claim can show the games it comes from.
"""
from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import winmodel

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "web" / "data"

ROLES = ["Top", "Jungle", "Mid", "Bot", "Support"]

# Leaguepedia disambiguates reused team names, e.g. "LYON (2024 American Team)".
DISAMBIGUATION = re.compile(r"\s*\((?:\d{4} )?[^)]*Team\)$")


def team_name(raw: str) -> str:
    return DISAMBIGUATION.sub("", raw or "").strip()


def to_int(value: str | None) -> int | None:
    try:
        return int(value) if value not in (None, "") else None
    except ValueError:
        return None


def load(name: str) -> list[dict]:
    return json.loads((RAW / f"{name}.json").read_text())


def clean_champ(value: str | None) -> str | None:
    """A champion name, or None for an empty slot (Leaguepedia writes "None" for a skipped ban)."""
    value = (value or "").strip()
    return None if value in ("", "None", "Loss of Ban") else value


def draft_record(game: dict, draft: dict) -> dict | None:
    """Build one game in draft order. Leaguepedia's Team1 is the blue side."""
    blue, red = team_name(game["Team1"]), team_name(game["Team2"])
    bans = {side: [clean_champ(draft.get(f"Team{n}Ban{i}")) for i in range(1, 6)]
            for side, n in (("blue", 1), ("red", 2))}
    picks = {}
    for side, n in (("blue", 1), ("red", 2)):
        order = [draft.get(f"Team{n}Pick{i}") or None for i in range(1, 6)]
        roles = [draft.get(f"Team{n}Role{i}") or None for i in range(1, 6)]
        if not all(order):
            # Fall back to role order when the pick order is missing.
            by_role = (draft.get(f"Team{n}PicksByRoleOrder") or "").split(",")
            if len(by_role) != 5 or not all(by_role):
                return None
            order, roles = by_role, ROLES[:]
        picks[side] = [{"champ": c, "role": r} for c, r in zip(order, roles)]
    winner = team_name(game["WinTeam"])
    return {
        "id": game["GameId"],
        "match": game["MatchId"],
        "event": game["Tournament"],
        "date": (game.get("DateTime UTC") or "")[:10],
        "patch": game.get("Patch") or "",
        "game": to_int(game.get("N GameInMatch")) or 1,
        "blue": blue,
        "red": red,
        "winner": "blue" if winner == blue else "red" if winner == red else None,
        "minutes": float(game.get("Gamelength Number") or 0) or None,
        "bans": bans,
        "picks": picks,
        "macro": {side: {
            "dragons": to_int(game.get(f"Team{n}Dragons")),
            "grubs": to_int(game.get(f"Team{n}VoidGrubs")),
            "heralds": to_int(game.get(f"Team{n}RiftHeralds")),
            "barons": to_int(game.get(f"Team{n}Barons")),
            "towers": to_int(game.get(f"Team{n}Towers")),
            "kills": to_int(game.get(f"Team{n}Kills")),
        } for side, n in (("blue", 1), ("red", 2))},
    }


def fearless_check(games: list[dict]) -> dict:
    """Count series where a champion was picked twice. Under Fearless Draft a
    champion can be picked once per series, so the count should be zero."""
    series = defaultdict(list)
    for g in games:
        series[g["match"]].append(g)
    multi = [s for s in series.values() if len(s) > 1]
    repeats = []
    for s in multi:
        seen = Counter()
        for g in s:
            for side in ("blue", "red"):
                for p in g["picks"][side]:
                    seen[p["champ"]] += 1
        dup = [c for c, n in seen.items() if n > 1]
        if dup:
            repeats.append({"match": s[0]["match"], "champions": dup})
    return {"series": len(series), "multi_game_series": len(multi), "series_with_repeats": len(repeats),
            "examples": repeats[:5]}


def player_pools(players: list[dict], games_by_id: dict[str, dict]) -> dict:
    """team -> role -> player -> champion -> {games, wins, last}"""
    pools: dict = defaultdict(
        lambda: defaultdict(lambda: defaultdict(lambda: defaultdict(lambda: {"games": 0, "wins": 0, "last": ""}))))
    for row in players:
        game = games_by_id.get(row["GameId"])
        if not game or row.get("Role") not in ROLES:
            continue
        team = team_name(row["Team"])
        cell = pools[team][row["Role"]][row["Link"]][row["Champion"]]
        cell["games"] += 1
        cell["wins"] += 1 if row.get("PlayerWin") == "Yes" else 0
        cell["last"] = max(cell["last"], game["date"])
    return json.loads(json.dumps(pools))


def player_pools_from_games(games: list[dict]) -> dict:
    """The same pools as player_pools, built from game records that carry players per role."""
    pools: dict = defaultdict(
        lambda: defaultdict(lambda: defaultdict(lambda: defaultdict(lambda: {"games": 0, "wins": 0, "last": ""}))))
    for g in games:
        for side in ("blue", "red"):
            names = g.get("players", {}).get(side, {})
            for p in g["picks"][side]:
                player = names.get(p["role"])
                if not player:
                    continue
                cell = pools[g[side]][p["role"]][player][p["champ"]]
                cell["games"] += 1
                cell["wins"] += 1 if g["winner"] == side else 0
                cell["last"] = max(cell["last"], g["date"])
    return json.loads(json.dumps(pools))


def write_outputs(out_dir: Path, games: list[dict], pools: dict, summary: dict) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "games.json").write_text(json.dumps(games, separators=(",", ":"), ensure_ascii=False))
    (out_dir / "players.json").write_text(json.dumps(pools, separators=(",", ":"), ensure_ascii=False))
    (out_dir / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False))


def comfort_decay(games: list[dict], pools: dict) -> list[dict]:
    """League-wide: in game N of a series, how often does a player end up on one
    of their own three most-played champions? Fearless should push this down."""
    top3 = {}
    for team, roles in pools.items():
        for role, people in roles.items():
            merged = Counter()
            for champs in people.values():
                for champ, cell in champs.items():
                    merged[champ] += cell["games"]
            top3[(team, role)] = {c for c, _ in merged.most_common(3)}
    by_game = defaultdict(lambda: [0, 0])
    for g in games:
        for side in ("blue", "red"):
            team = g[side]
            for p in g["picks"][side]:
                key = (team, p["role"])
                if key not in top3:
                    continue
                by_game[g["game"]][1] += 1
                by_game[g["game"]][0] += p["champ"] in top3[key]
    return [{"game": n, "comfortPicks": hit, "picks": total, "share": round(hit / total, 3) if total else None}
            for n, (hit, total) in sorted(by_game.items())]


def main() -> None:
    raw_games = {g["GameId"]: g for g in load("games")}
    drafts = load("drafts")
    games: list[dict] = []
    skipped = 0
    for d in drafts:
        g = raw_games.get(d["GameId"])
        record = draft_record(g, d) if g else None
        if record:
            games.append(record)
        else:
            skipped += 1
    games.sort(key=lambda g: (g["date"], g["id"]))
    by_id: dict[str, dict] = {g["id"]: g for g in games}
    players = load("players")
    # Who played each role in each game, so the app can tell the current roster.
    for row in players:
        g = by_id.get(row["GameId"])
        side = {"1": "blue", "2": "red"}.get(str(row.get("Side")))
        if g and side and row.get("Role") in ROLES:
            g.setdefault("players", {"blue": {}, "red": {}})[side][row["Role"]] = row["Link"]
    pools = player_pools(players, by_id)
    meta = json.loads((RAW / "meta.json").read_text())
    summary = {
        "source": meta["source"],
        "fetched": meta["fetched_utc"],
        "events": sorted({g["event"] for g in games}),
        "games": len(games),
        "skipped": skipped,
        "teams": len({g["blue"] for g in games} | {g["red"] for g in games}),
        "from": games[0]["date"] if games else None,
        "to": games[-1]["date"] if games else None,
        "fearless": fearless_check(games),
        "comfortDecay": comfort_decay(games, pools),
    }
    model = winmodel.train(games)
    win_model = {k: model[k] for k in ("features", "bias", "weights", "evaluation")}
    summary["winModel"] = win_model
    write_outputs(OUT, games, pools, summary)
    print(json.dumps({k: summary[k] for k in ("games", "skipped", "teams", "from", "to", "fearless")}, indent=2))
    print(summary["comfortDecay"])
    print(json.dumps(win_model["evaluation"], indent=2))


if __name__ == "__main__":
    main()
