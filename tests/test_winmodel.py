import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))

import winmodel  # noqa: E402


def game(i, blue, red, winner, champ="A", date=None):
    pick = [{"champ": f"{champ}{k}", "role": r} for k, r in enumerate(["Top", "Jungle", "Mid", "Bot", "Support"])]
    return {"id": str(i), "date": date or f"2026-01-{i + 1:02d}", "blue": blue, "red": red, "winner": winner,
            "picks": {"blue": pick, "red": [{"champ": f"Z{k}", "role": p["role"]} for k, p in enumerate(pick)]},
            "players": {"blue": {r: f"{blue}-{r}" for r in ["Top", "Jungle", "Mid", "Bot", "Support"]},
                        "red": {r: f"{red}-{r}" for r in ["Top", "Jungle", "Mid", "Bot", "Support"]}}}


def test_features_use_only_earlier_games():
    rows, state = winmodel.build_rows([game(0, "X", "Y", "blue"), game(1, "X", "Y", "blue")])
    assert rows[0]["elo"] == 0 and rows[0]["exp"] == 0 and rows[0]["champ"] == 0
    assert rows[1]["elo"] > 0  # X won game 0
    assert rows[1]["champ"] > 0  # A champions won game 0, Z champions lost it
    assert state["champs"]["A0"] == [2, 2]


def test_fit_learns_the_sign_of_a_clear_signal():
    rows = [{"elo": x / 10, "y": 1 if x > 0 else 0} for x in range(-20, 21) if x]
    model = winmodel.fit(rows, ["elo"], steps=500)
    assert model["weights"]["elo"] > 0
    assert winmodel.predict(model, {"elo": 1.5}) > 0.5 > winmodel.predict(model, {"elo": -1.5})


def test_train_reports_a_chronological_evaluation():
    games = [game(i, "X", "Y", "blue" if i % 3 else "red") for i in range(20)]
    m = winmodel.train(games)
    assert m["evaluation"]["train"] == 14
    assert m["evaluation"]["test"]["games"] == 6
