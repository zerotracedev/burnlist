"""Build Burnlist's data from the official GRID event feeds (Sky's The Limit 2026 data).

The GRID data is licensed only for the hackathon and must never be committed or published,
so this script reads a local clone of the starter repository and writes its output to
web/data-grid/, which is git-ignored. The public site keeps using Leaguepedia data; when
web/data-grid/ exists, the app switches to GRID data and turns on the Macro tab.

    STL_DATA_DIR=../stl-hackathon-2026-grid-starter python3 pipeline/grid.py

For each game, it extracts:
  - the draft in exact order (bans and picks, with the team and side of each action),
  - roles, inferred from the first items bought and where each player was early on,
  - early macro: first blood, scuttles, dragons, grubs, herald, first tower, gold at 10/15,
  - the jungler's position trail for the first 3:30, and kill positions before 15:00.
"""
from __future__ import annotations

import csv
import io
import json
import os
import shutil
import subprocess
import sys
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "data-grid"
DATA_DIR = Path(os.environ.get("STL_DATA_DIR", ROOT.parent / "stl-hackathon-2026-grid-starter"))

ROLES = ["Top", "Jungle", "Mid", "Bot", "Support"]
JUNGLE_STARTERS = ("Hatchling", "Seedling", "Pup")
SUPPORT_STARTERS = ("World Atlas", "Runic Compass", "Bounty of Worlds")
DRAGONS = {"infernalDrake", "mountainDrake", "oceanDrake", "cloudDrake", "hextechDrake", "chemtechDrake", "elderDrake"}
TRAIL_SECONDS = 210
KILL_WINDOW = 900


def open_feed(path: Path):
    """Yield decoded lines of a .jsonl.zst file, with whatever zstd support is available."""
    try:
        from compression import zstd  # Python 3.14+
        with zstd.open(path, "rt", encoding="utf-8") as f:
            yield from f
        return
    except ImportError:
        pass
    try:
        import zstandard
        with zstandard.open(path, "rt", encoding="utf-8") as f:
            yield from f
        return
    except ImportError:
        pass
    if not shutil.which("zstd"):
        sys.exit("Need Python 3.14+, `pip install zstandard`, or the zstd command line tool.")
    proc = subprocess.Popen(["zstd", "-dc", str(path)], stdout=subprocess.PIPE)
    assert proc.stdout is not None
    yield from io.TextIOWrapper(proc.stdout, encoding="utf-8")
    proc.wait()


def ts(value: str) -> float:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def game_of(ev: dict) -> str | None:
    games = (ev.get("seriesStateDelta") or {}).get("games") or []
    return games[0].get("id") if games else None


def parse_series(path: Path) -> dict[str, dict]:
    """One pass over a series feed. Returns raw per-game facts keyed by GRID game id."""
    games: dict[str, dict] = {}
    current = None

    def g(game_id):
        return games.setdefault(game_id, {"draft": [], "start": None, "players": {}, "events": [], "duration": None})

    for line in open_feed(path):
        env = json.loads(line)
        at = ts(env["occurredAt"])
        for ev in env["events"]:
            t = ev["type"]
            actor, target = ev.get("actor") or {}, ev.get("target") or {}
            gid = game_of(ev) or current
            if t in ("team-banned-character", "team-picked-character"):
                st = actor.get("state") or {}
                g(gid)["draft"].append({"kind": "ban" if "banned" in t else "pick", "team": st.get("name"),
                                        "side": st.get("side"), "champ": (target.get("state") or {}).get("name")})
                continue
            if t == "series-started-game":
                current = gid
                g(gid)["start"] = at
                continue
            if t == "team-won-game":
                clock = ((target.get("state") or {}).get("clock") or {}).get("currentSeconds")
                if clock:
                    g(target.get("id"))["duration"] = clock
                continue
            if current is None or games.get(current, {}).get("start") is None:
                continue
            game = games[current]
            sec = at - game["start"]
            if actor.get("type") == "player":
                st = actor.get("state") or {}
                pg = st.get("game") or {}
                p = game["players"].setdefault(st.get("id"), {"name": st.get("name"), "side": st.get("side"), "items": [],
                                                             "pos": [], "gold": {}})
                if "position" in pg and sec <= 600:
                    p["pos"].append((round(sec), pg["position"]["x"], pg["position"]["y"]))
                if "totalMoneyEarned" in pg:
                    for mark in (600, 900):
                        if sec <= mark:
                            p["gold"][mark] = pg["totalMoneyEarned"]
                if t == "player-purchased-item" and sec <= 150:
                    p["items"].append((target.get("state") or {}).get("name") or "")
                side = st.get("side")
                pos = pg.get("position")
                if t == "player-killed-player":
                    vpos = ((target.get("state") or {}).get("game") or {}).get("position") or pos or {}
                    game["events"].append({"t": round(sec), "type": "kill", "side": side, "player": st.get("name"),
                                           "x": vpos.get("x"), "y": vpos.get("y")})
                elif t in ("player-killed-ATierNPC", "player-killed-STierNPC", "player-killed-BTierNPC"):
                    game["events"].append({"t": round(sec), "type": target.get("id"), "side": side, "player": st.get("name")})
                elif t == "player-destroyed-tower":
                    game["events"].append({"t": round(sec), "type": "tower", "id": target.get("id"), "side": side})
    return games


def infer_roles(players: dict) -> dict:
    """Map player id -> role for one game, from starter items, early gold and early positions."""
    by_side = defaultdict(list)
    for pid, p in players.items():
        if p["side"] in ("blue", "red"):
            by_side[p["side"]].append(pid)
    roles = {}
    for side, pids in by_side.items():
        if len(pids) != 5:
            continue
        left = list(pids)

        def take(pred, role):
            hits = [x for x in left if pred(players[x])]
            if len(hits) == 1:
                roles[hits[0]] = role
                left.remove(hits[0])

        take(lambda pl: any(s in i for i in pl["items"] for s in JUNGLE_STARTERS), "Jungle")
        take(lambda pl: any(s in i for i in pl["items"] for s in SUPPORT_STARTERS), "Support")
        if "Support" not in [roles.get(x) for x in pids]:
            poorest = min(left, key=lambda x: players[x]["gold"].get(600, 1e9))
            roles[poorest] = "Support"
            left.remove(poorest)

        def lean(x):  # >0 toward the top lane (top left), <0 toward the bottom lane
            pts = [(px, py) for s, px, py in players[x]["pos"] if 90 <= s <= 600]
            return sum(py - px for px, py in pts) / len(pts) if pts else 0.0

        if "Jungle" not in [roles.get(x) for x in pids] and len(left) == 4:
            # jungler: the one whose early positions are furthest from all three lanes on average
            def lane_dist(x):
                pts = [(px, py) for s, px, py in players[x]["pos"] if 90 <= s <= 600]
                if not pts:
                    return 0
                return sum(min(abs(py - px), min(px, 15000 - py), min(15000 - px, py)) for px, py in pts) / len(pts)
            j = max(left, key=lane_dist)
            roles[j] = "Jungle"
            left.remove(j)
        if len(left) == 3:
            left.sort(key=lean)
            roles[left[0]], roles[left[1]], roles[left[2]] = "Bot", "Mid", "Top"
    return roles


def first(events, kind, pred=lambda e: True):
    for e in events:
        if (e["type"] == kind or (kind == "dragon" and e["type"] in DRAGONS)) and pred(e):
            return e
    return None


def tower_lane(tower_id: str | None) -> str | None:
    """'blue-turret-bot-1' -> 'bot'."""
    parts = (tower_id or "").split("-")
    return parts[2] if len(parts) > 2 else None


def keep(event: dict | None, *keys: str) -> dict | None:
    """The given keys of an event, or None when there was no such event."""
    return {k: event.get(k) for k in keys} if event is not None else None


def build_game(meta_row: dict, raw: dict, series_meta: dict) -> dict | None:
    names = series_meta.get("team_names", {})
    sides = {meta_row["team1_side"]: names.get(meta_row["team1_id"], meta_row["team1_name"]),
             meta_row["team2_side"]: names.get(meta_row["team2_id"], meta_row["team2_name"])}
    if set(sides) != {"blue", "red"} or len([d for d in raw["draft"] if d["kind"] == "pick"]) < 10:
        return None
    roles = infer_roles(raw["players"])
    name_role = {(p["side"], p["name"]): roles.get(pid) for pid, p in raw["players"].items()}
    by_side_players = {s: {} for s in ("blue", "red")}
    for pid, p in raw["players"].items():
        if roles.get(pid) and p["side"] in by_side_players:
            by_side_players[p["side"]][roles[pid]] = p["name"]
    roster = series_meta["rosters"].get(meta_row["game_id"], {})  # (side, champion) -> player
    picks = {"blue": [], "red": []}
    bans = {"blue": [], "red": []}
    for d in raw["draft"]:
        if d["side"] not in picks:
            continue
        if d["kind"] == "ban":
            bans[d["side"]].append(d["champ"])
        else:
            player = roster.get((d["side"], d["champ"]))
            picks[d["side"]].append({"champ": d["champ"], "role": name_role.get((d["side"], player)) if player else None})
    if any(len(picks[s]) != 5 or any(p["role"] is None for p in picks[s]) for s in picks):
        return None
    for s in bans:
        bans[s] = (bans[s] + [None] * 5)[:5]
    ev = sorted(raw["events"], key=lambda e: e["t"])
    winner_side = next((s for s, name in sides.items() if
                        (meta_row["team1_id"] if meta_row["team1_side"] == s else meta_row["team2_id"]) == meta_row["winner_team_id"]), None)
    macro = {}
    for s in ("blue", "red"):
        mine = [e for e in ev if e.get("side") == s]
        macro[s] = {
            "dragons": sum(e["type"] in DRAGONS for e in mine),
            "grubs": sum(e["type"].startswith("voidGrub") for e in mine),
            "heralds": sum(e["type"] == "riftHerald" for e in mine),
            "barons": sum(e["type"] == "baron" for e in mine),
            "towers": sum(e["type"] == "tower" for e in mine),
            "kills": sum(e["type"] == "kill" for e in mine),
        }
    gold = {}
    for mark in (600, 900):
        tot = {s: sum(p["gold"].get(mark, 0) for p in raw["players"].values() if p["side"] == s) for s in ("blue", "red")}
        gold[str(mark)] = tot["blue"] - tot["red"]
    jungle_trail = {}
    for pid, p in raw["players"].items():
        if roles.get(pid) == "Jungle" and p["side"] in ("blue", "red"):
            jungle_trail[p["side"]] = [[s, round(x), round(y)] for s, x, y in p["pos"] if s <= TRAIL_SECONDS]
    fb = first(ev, "kill")
    ft = first(ev, "tower")
    fd = first(ev, "dragon")
    scut = {}
    for s in ("blue", "red"):
        e = next((e for e in ev if e["type"] in ("riftScuttlerTop", "riftScuttlerBot") and e.get("side") == s), None)
        scut[s] = {"where": "top" if e["type"].endswith("Top") else "bot", "t": e["t"]} if e else None
    early = {
        "firstBlood": keep(fb, "side", "t", "x", "y"),
        "firstDragon": keep(fd, "side", "t", "type"),
        "firstTower": {**keep(ft, "side", "t"), "lane": tower_lane(ft.get("id"))} if ft is not None else None,
        "firstHerald": keep(first(ev, "riftHerald"), "side", "t"),
        "firstScuttle": scut,
        "gold": gold,
        "jungleTrail": jungle_trail,
        "kills": [[e["t"], e["side"][0], round(e["x"]), round(e["y"])] for e in ev
                  if e["type"] == "kill" and e["t"] <= KILL_WINDOW and e.get("x") is not None and e.get("side") in ("blue", "red")],
    }
    return {
        "id": meta_row["game_id"],
        "match": meta_row["series_id"],
        "event": series_meta["event"],
        "date": meta_row["started_at"][:10],
        "patch": meta_row["patch"],
        "game": int(meta_row["game_number"]),
        "blue": sides["blue"],
        "red": sides["red"],
        "winner": winner_side,
        "minutes": round((raw["duration"] or 0) / 60, 1) or None,
        "bans": bans,
        "picks": picks,
        "macro": macro,
        "players": by_side_players,
        "early": early,
    }


def load_meta():
    series = {r["series_id"]: r for r in csv.DictReader(open(DATA_DIR / "lol" / "series.csv", encoding="utf-8"))}
    games = defaultdict(list)
    for r in csv.DictReader(open(DATA_DIR / "meta" / "games.csv", encoding="utf-8")):
        if r["title"] == "lol" and r["session_valid"] == "True" and r["finished"] == "True":
            games[r["series_id"]].append(r)
    rosters = defaultdict(dict)
    for r in csv.DictReader(open(DATA_DIR / "meta" / "rosters.csv", encoding="utf-8")):
        if r["title"] == "lol":
            rosters[r["game_id"]][(r["side"], r["character_name"])] = r["player_name"]
    # One name per team id: sponsor renames (e.g. "Team Liquid Honda") share an id.
    team_names = {r["team_id"]: r["name"] for r in csv.DictReader(open(DATA_DIR / "meta" / "teams.csv", encoding="utf-8"))
                  if r["title"] == "lol"}
    return series, games, rosters, team_names


def process(args):
    sid, file, event, rows, rosters, team_names = args
    try:
        raw = parse_series(DATA_DIR / file)
    except Exception as e:  # a broken feed should not stop the whole build
        return sid, [], f"{type(e).__name__}: {e}"
    out = []
    for row in rows:
        r = raw.get(row["game_id"])
        if r:
            built = build_game(row, r, {"event": event, "rosters": rosters, "team_names": team_names})
            if built:
                out.append(built)
    return sid, out, None


def main() -> None:
    if not (DATA_DIR / "lol" / "series.csv").exists():
        sys.exit(f"GRID data not found at {DATA_DIR}. Clone the starter repo and set STL_DATA_DIR.")
    series, games_meta, rosters, team_names = load_meta()
    jobs = [(sid, s["file"], s["event"], games_meta[sid], {g["game_id"]: rosters[g["game_id"]] for g in games_meta[sid]}, team_names)
            for sid, s in series.items() if games_meta.get(sid)]
    games, errors = [], []
    with ProcessPoolExecutor() as pool:
        for i, (sid, out, err) in enumerate(pool.map(process, jobs, chunksize=4)):
            games.extend(out)
            if err:
                errors.append((sid, err))
            if (i + 1) % 100 == 0:
                print(f"{i + 1}/{len(jobs)} series", flush=True)
    games.sort(key=lambda g: (g["date"], g["match"], g["game"]))
    # Stable roles: a player's most common inferred role overrides one-off misreads.
    usual = defaultdict(Counter)
    for g in games:
        for s in ("blue", "red"):
            for role, name in g["players"][s].items():
                usual[name][role] += 1
    # Players almost never switch roles in pro play, so when the five players of a side have
    # five different usual roles, use those; the per-game inference only breaks ties.
    fixed = 0
    for g in games:
        for s in ("blue", "red"):
            names = g["players"][s]
            usual_role = {name: usual[name].most_common(1)[0][0] for name in names.values()}
            if len(names) != 5 or sorted(usual_role.values()) != sorted(ROLES):
                continue
            remap = {role: usual_role[name] for role, name in names.items()}
            if all(old == new for old, new in remap.items()):
                continue
            g["players"][s] = {remap[role]: name for role, name in names.items()}
            for p in g["picks"][s]:
                p["role"] = remap[p["role"]]
            fixed += 1
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import analyze
    import winmodel
    pools = analyze.player_pools_from_games(games)
    total_games = sum(len(v) for v in games_meta.values())
    summary = {
        "source": "GRID official esports data (Sky's The Limit 2026 hackathon license, local only)",
        "fetched": datetime.now().strftime("%Y-%m-%dT%H:%M:%SZ"),
        "events": sorted({g["event"] for g in games}),
        "games": len(games),
        "skipped": total_games - len(games),
        "teams": len({g["blue"] for g in games} | {g["red"] for g in games}),
        "from": games[0]["date"] if games else None,
        "to": games[-1]["date"] if games else None,
        "fearless": analyze.fearless_check(games),
        "comfortDecay": analyze.comfort_decay(games, pools),
        "roleFixes": fixed,
        "feedErrors": len(errors),
        "grid": True,
    }
    model = winmodel.train(games)
    summary["winModel"] = {k: model[k] for k in ("features", "bias", "weights", "evaluation")}
    analyze.write_outputs(OUT, games, pools, summary)
    print(json.dumps({k: summary[k] for k in ("games", "skipped", "teams", "from", "to", "roleFixes", "feedErrors")}, indent=2))
    print(summary["fearless"], summary["comfortDecay"])
    for sid, err in errors[:5]:
        print("feed error", sid, err)


if __name__ == "__main__":
    main()
