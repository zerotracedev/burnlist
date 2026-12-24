"""Tests for the data pipeline. Run: python -m pytest tests"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))

import analyze  # noqa: E402


def make_game(match, n, blue_picks, red_picks):
    return {
        "match": match, "game": n, "blue": "Alpha", "red": "Beta",
        "picks": {
            "blue": [{"champ": c, "role": r} for c, r in zip(blue_picks, analyze.ROLES)],
            "red": [{"champ": c, "role": r} for c, r in zip(red_picks, analyze.ROLES)],
        },
    }


def test_team_name_drops_leaguepedia_disambiguation():
    assert analyze.team_name("LYON (2024 American Team)") == "LYON"
    assert analyze.team_name("Cloud9") == "Cloud9"


def test_champ_treats_skipped_bans_as_empty():
    assert analyze.clean_champ("None") is None
    assert analyze.clean_champ("") is None
    assert analyze.clean_champ(" Azir ") == "Azir"


def test_fearless_check_finds_a_repeated_champion():
    a = make_game("m1", 1, list("ABCDE"), list("FGHIJ"))
    b = make_game("m1", 2, list("KLMNO"), list("PQRSA"))
    c = make_game("m2", 1, list("ABCDE"), list("FGHIJ"))
    result = analyze.fearless_check([a, b, c])
    assert result["series"] == 2
    assert result["multi_game_series"] == 1
    assert result["series_with_repeats"] == 1
    assert result["examples"][0]["champions"] == ["A"]


def test_comfort_decay_counts_top3_picks_per_game_number():
    pools = {"Alpha": {"Top": {"p": {"A": {"games": 5}, "B": {"games": 3}, "C": {"games": 2}, "D": {"games": 1}}}}}
    g1 = make_game("m1", 1, list("AXXXX"), list("YYYYY"))
    g2 = make_game("m1", 2, list("DXXXX"), list("YYYYY"))
    rows = {r["game"]: r for r in analyze.comfort_decay([g1, g2], pools)}
    assert rows[1]["comfortPicks"] == 1 and rows[1]["picks"] == 1
    assert rows[2]["comfortPicks"] == 0


def test_draft_record_reads_blue_as_team1_and_keeps_order():
    game = {"GameId": "g", "MatchId": "m", "Tournament": "T", "DateTime UTC": "2026-03-01 21:00:00",
            "Patch": "26.4", "Team1": "Alpha", "Team2": "Beta", "WinTeam": "Beta", "N GameInMatch": "2",
            "Gamelength Number": "31.5"}
    draft = {f"Team{t}{k}{i}": f"{t}{k}{i}" for t in (1, 2) for k in ("Ban", "Pick") for i in range(1, 6)}
    draft.update({f"Team{t}Role{i}": analyze.ROLES[i - 1] for t in (1, 2) for i in range(1, 6)})
    record = analyze.draft_record(game, draft)
    assert record is not None
    assert record["winner"] == "red"
    assert record["game"] == 2
    assert [p["champ"] for p in record["picks"]["blue"]] == [f"1Pick{i}" for i in range(1, 6)]
    assert record["bans"]["red"][0] == "2Ban1"
