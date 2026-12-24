"""A small, honest draft win-probability model.

Each game becomes one row, blue side minus red side, built only from what was known
*before* that game (games are replayed in date order):

  elo       team strength from an Elo rating, in units of 100 points
  exp       sum over the five picks of log(1 + games the player had on that champion)
  champ     sum over the five picks of the champion's smoothed league win rate - 0.5

A logistic regression with a light L2 penalty is fit by gradient descent (pure Python,
no dependencies). It is evaluated on a chronological split, trained on the first 70% of
games and tested on the last 30%, against a coin flip and against Elo alone, so the app
can state how much the draft features really add.
"""
from __future__ import annotations

import math
from collections import defaultdict

FEATURES = ["elo", "exp", "champ"]
ELO_K = 32.0
ELO_START = 1500.0
PRIOR = 10  # champion win rate is smoothed toward 50% with this many virtual games


def sigmoid(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-z))


def champ_rate(stats: dict, champ: str) -> float:
    wins, games = stats.get(champ, (0, 0))
    return (wins + PRIOR / 2) / (games + PRIOR)


def build_rows(games: list[dict]) -> tuple[list[dict], dict]:
    """Replay games in date order; return one feature row per game and the final state."""
    elo: dict[str, float] = defaultdict(lambda: ELO_START)
    exp: dict[tuple[str, str], int] = defaultdict(int)  # (player, champ) -> games
    stats: dict[str, tuple[int, int]] = {}  # champ -> (wins, games)
    rows = []
    for g in sorted(games, key=lambda x: (x["date"], x["id"])):
        players: dict[str, dict[str, str]] = g.get("players") or {"blue": {}, "red": {}}
        side_feat = {}
        for side in ("blue", "red"):
            e = c = 0.0
            for p in g["picks"][side]:
                player = players[side].get(p["role"])
                if player:
                    e += math.log1p(exp[(player, p["champ"])])
                c += champ_rate(stats, p["champ"]) - 0.5
            side_feat[side] = (e, c)
        rows.append({
            "id": g["id"],
            "elo": (elo[g["blue"]] - elo[g["red"]]) / 100,
            "exp": side_feat["blue"][0] - side_feat["red"][0],
            "champ": side_feat["blue"][1] - side_feat["red"][1],
            "y": 1 if g["winner"] == "blue" else 0,
        })
        # Update state with the result of this game.
        expected = 1 / (1 + 10 ** ((elo[g["red"]] - elo[g["blue"]]) / 400))
        delta = ELO_K * (rows[-1]["y"] - expected)
        elo[g["blue"]] += delta
        elo[g["red"]] -= delta
        for side in ("blue", "red"):
            won = (side == g["winner"])
            for p in g["picks"][side]:
                player = players[side].get(p["role"])
                if player:
                    exp[(player, p["champ"])] += 1
                w, n = stats.get(p["champ"], (0, 0))
                stats[p["champ"]] = (w + won, n + 1)
    return rows, {"elo": dict(elo), "champs": {c: [w, n] for c, (w, n) in sorted(stats.items())}}


def fit(rows: list[dict], features: list[str], l2: float = 0.01, steps: int = 4000, lr: float = 0.1) -> dict:
    w = {f: 0.0 for f in features}
    b = 0.0
    n = len(rows)
    for _ in range(steps):
        gw = {f: l2 * w[f] for f in features}
        gb = 0.0
        for r in rows:
            err = sigmoid(b + sum(w[f] * r[f] for f in features)) - r["y"]
            gb += err / n
            for f in features:
                gw[f] += err * r[f] / n
        b -= lr * gb
        for f in features:
            w[f] -= lr * gw[f]
    return {"bias": b, "weights": w}


def predict(model: dict, row: dict) -> float:
    return sigmoid(model["bias"] + sum(model["weights"][f] * row[f] for f in model["weights"]))


def score(model: dict, rows: list[dict]) -> dict:
    if not rows:
        return {"games": 0}
    probs = [predict(model, r) for r in rows]
    acc = sum((p >= 0.5) == (r["y"] == 1) for p, r in zip(probs, rows)) / len(rows)
    brier = sum((p - r["y"]) ** 2 for p, r in zip(probs, rows)) / len(rows)
    logloss = -sum(math.log(max(1e-9, p if r["y"] else 1 - p)) for p, r in zip(probs, rows)) / len(rows)
    return {"games": len(rows), "accuracy": round(acc, 3), "brier": round(brier, 3), "logloss": round(logloss, 3)}


def train(games: list[dict]) -> dict:
    rows, state = build_rows(games)
    cut = int(len(rows) * 0.7)
    train_rows, test_rows = rows[:cut], rows[cut:]
    full = fit(train_rows, FEATURES)
    elo_only = fit(train_rows, ["elo"])
    blue_rate = sum(r["y"] for r in train_rows) / max(1, len(train_rows))
    coin = {"bias": math.log(blue_rate / (1 - blue_rate)) if 0 < blue_rate < 1 else 0.0, "weights": {}}
    final = fit(rows, FEATURES)
    return {
        "features": FEATURES,
        "bias": round(final["bias"], 4),
        "weights": {f: round(v, 4) for f, v in final["weights"].items()},
        "prior": PRIOR,
        "elo": {t: round(v, 1) for t, v in sorted(state["elo"].items())},
        "champs": state["champs"],
        "evaluation": {
            "split": "chronological: first 70% of games train, last 30% test",
            "train": len(train_rows),
            "test": score(full, test_rows),
            "eloOnly": score(elo_only, test_rows),
            "blueSideOnly": score(coin, test_rows),
        },
    }
