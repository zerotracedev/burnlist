import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))

import grid  # noqa: E402


def player(name, side, items, x, y, gold):
    return {"name": name, "side": side, "items": items, "gold": {600: gold}, "pos": [(s, x, y) for s in range(100, 600, 50)]}


def side_players(side):
    return {
        f"{side}1": player("Topper", side, ["Doran's Shield"], 1500, 12000, 4000),
        f"{side}2": player("Jungler", side, ["Gustwalker Hatchling"], 6000, 6000, 3800),
        f"{side}3": player("Mider", side, ["Doran's Ring"], 7400, 7500, 4200),
        f"{side}4": player("Botter", side, ["Doran's Blade"], 12500, 1500, 4300),
        f"{side}5": player("Supper", side, ["World Atlas"], 12000, 1800, 2500),
    }


def test_roles_from_items_and_positions():
    roles = grid.infer_roles({**side_players("blue"), **side_players("red")})
    assert roles["blue1"] == "Top" and roles["blue2"] == "Jungle" and roles["blue3"] == "Mid"
    assert roles["blue4"] == "Bot" and roles["blue5"] == "Support"
    assert roles["red4"] == "Bot"


def test_support_falls_back_to_lowest_gold():
    ps = side_players("blue")
    ps["blue5"]["items"] = ["Health Potion"]
    roles = grid.infer_roles(ps)
    assert roles["blue5"] == "Support"


def test_first_finds_dragons_by_type():
    events = [{"type": "kill", "t": 100}, {"type": "cloudDrake", "t": 400, "side": "red"}]
    assert grid.first(events, "dragon")["t"] == 400
    assert grid.first(events, "riftHerald") is None
