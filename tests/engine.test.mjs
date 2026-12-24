// Tests for the browser engine. Run: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import * as E from "../web/js/engine.js";

const pick = (champs) => champs.map((champ, i) => ({ champ, role: E.ROLES[i] }));
function game(id, match, n, blue, red, bp, rp, winner = "blue") {
  return { id, match, game: n, blue, red, winner, date: `2026-01-0${n}`, bans: { blue: ["B1", "B2", "B3", "B4", "B5"], red: ["R1", "R2", "R3", null, null] },
    picks: { blue: pick(bp), red: pick(rp) },
    players: { blue: Object.fromEntries(E.ROLES.map((r) => [r, `${blue}-${r}`])), red: Object.fromEntries(E.ROLES.map((r) => [r, `${red}-${r}`])) },
    macro: { blue: {}, red: {} } };
}
const games = [
  game("1", "m1", 1, "Us", "Them", ["a1", "a2", "a3", "a4", "a5"], ["t1", "t2", "t3", "t4", "t5"]),
  game("2", "m1", 2, "Them", "Us", ["u1", "u2", "u3", "u4", "u5"], ["b1", "b2", "b3", "b4", "b5"], "red"),
];
const pools = {
  Them: Object.fromEntries(E.ROLES.map((r, i) => [r, { [`Them-${r}`]: { [`t${i + 1}`]: { games: 6, wins: 3, last: "" }, [`u${i + 1}`]: { games: 4, wins: 2, last: "" }, [`x${i + 1}`]: { games: 1, wins: 0, last: "" } } }])),
  Us: Object.fromEntries(E.ROLES.map((r, i) => [r, { [`Us-${r}`]: { [`t${i + 1}`]: { games: 3, wins: 2, last: "" }, [`a${i + 1}`]: { games: 5, wins: 3, last: "" } } }])),
};

test("tendencies count by side with sample sizes", () => {
  const t = E.tendencies(games, "Them");
  assert.equal(t.games, 2);
  assert.equal(t.blue.games, 1);
  assert.equal(t.firstPickBlue[0].key, "u1");
  assert.equal(t.wins, 0);
});

test("roster comes from the latest game", () => {
  assert.equal(E.roster(games, "Them").Top, "Them-Top");
});

test("the simulation never repeats a champion inside a series", () => {
  const f = E.simulateSeries({ games, pools, us: "Us", them: "Them", length: 5, runs: 200 });
  assert.equal(f.length, 5);
  for (const g of f) for (const r of E.ROLES) assert.ok(g.roles[r].comfort >= 0 && g.roles[r].comfort <= 1);
  // Their best champion is gone after it is picked once, so game 1 is the most comfortable.
  assert.ok(E.meanComfort(f, 1, 1) > E.meanComfort(f, 5, 5));
});

test("the simulation is repeatable with the same seed", () => {
  const a = E.simulateSeries({ games, pools, us: "Us", them: "Them", runs: 100, seed: 3 });
  const b = E.simulateSeries({ games, pools, us: "Us", them: "Them", runs: 100, seed: 3 });
  assert.deepEqual(a, b);
});

test("deny picks are shared comfort champions and lower their later comfort", () => {
  const d = E.denyPicks({ games, pools, us: "Us", them: "Them", length: 3, runs: 300 });
  assert.ok(d.picks.length > 0);
  for (const p of d.picks) assert.match(p.champ, /^t\d$/);
  assert.ok(d.picks[0].after <= d.picks[0].before);
});

test("predictPicks skips unavailable champions", () => {
  const p = E.predictPicks(games, pools, "Them", "Top", new Set(["t1"]));
  assert.ok(!p.some((x) => x.champ === "t1"));
});

test("ban targets compare records with and without a champion", () => {
  const gs = [
    game("1", "m1", 1, "Them", "X", ["k", "a2", "a3", "a4", "a5"], ["t1", "t2", "t3", "t4", "t5"], "blue"),
    game("2", "m1", 2, "X", "Them", ["u1", "u2", "u3", "u4", "u5"], ["k", "b2", "b3", "b4", "b5"], "red"),
    game("3", "m2", 1, "Them", "X", ["c1", "a2", "c3", "c4", "c5"], ["t1", "t2", "t3", "t4", "t5"], "red"),
  ];
  const k = E.banTargets(gs, "Them", 2).find((c) => c.champ === "k");
  assert.equal(k.wins, 2);
  assert.equal(k.withoutGames, 1);
  assert.equal(k.withoutWins, 0);
  assert.ok(k.lift > 0);
});

test("pools from games count each player's champions", () => {
  const p = E.poolsFromGames(games);
  assert.equal(p.Them.Top["Them-Top"].t1.games, 1);
  assert.equal(p.Us.Top["Us-Top"].b1.wins, 1);
});

test("macro profile reads first objectives from the team's side", () => {
  const g = game("9", "m9", 1, "A", "B", ["a1", "a2", "a3", "a4", "a5"], ["b1", "b2", "b3", "b4", "b5"]);
  g.early = { firstBlood: { side: "red", t: 200 }, firstDragon: { side: "blue", t: 400 }, gold: { 600: 500, 900: -300 },
    firstScuttle: { blue: { where: "top", t: 200 }, red: { where: "bot", t: 210 } }, jungleTrail: {}, kills: [[100, "r", 1, 2]] };
  g.macro.blue.grubs = 3; g.macro.red.grubs = 0;
  const a = E.macroProfile([g], "A");
  const b = E.macroProfile([g], "B");
  assert.equal(a.firstBlood.hit, 0);
  assert.equal(b.firstBlood.hit, 1);
  assert.equal(a.gold15, -300);
  assert.equal(b.gold15, 300);
  assert.equal(a.bySide.blue.scuttleTop.hit, 1);
  assert.equal(b.kills[0].ours, true);
});
