// Burnlist's analysis engine. Pure functions over the game records in data/games.json:
// no DOM, so the browser and the Node tests run the same code.

export const ROLES = ["Top", "Jungle", "Mid", "Bot", "Support"];

// Pro draft order (Fearless or not): side and slot for each of the 20 steps.
export const DRAFT_ORDER = [
  ["blue", "ban", 0], ["red", "ban", 0], ["blue", "ban", 1], ["red", "ban", 1], ["blue", "ban", 2], ["red", "ban", 2],
  ["blue", "pick", 0], ["red", "pick", 0], ["red", "pick", 1], ["blue", "pick", 1], ["blue", "pick", 2], ["red", "pick", 2],
  ["red", "ban", 3], ["blue", "ban", 3], ["red", "ban", 4], ["blue", "ban", 4],
  ["red", "pick", 3], ["blue", "pick", 3], ["blue", "pick", 4], ["red", "pick", 4],
];

export function shortName(player) {
  return String(player || "").replace(/\s*\(.*\)$/, "");
}

/** Every game a team played, with its side and the opponent. */
export function teamGames(games, team) {
  const out = [];
  for (const g of games) {
    if (g.blue === team || g.red === team) {
      const side = g.blue === team ? "blue" : "red";
      const other = side === "blue" ? "red" : "blue";
      out.push({ g, side, other, opponent: g[other], won: g.winner === side });
    }
  }
  return out;
}

export function teams(games) {
  const count = new Map();
  for (const g of games) {
    for (const t of [g.blue, g.red]) count.set(t, (count.get(t) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, games: n }));
}

export function champions(games) {
  const set = new Set();
  for (const g of games) {
    for (const side of ["blue", "red"]) {
      for (const c of g.bans[side]) if (c) set.add(c);
      for (const p of g.picks[side]) set.add(p.champ);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** The latest player in each role for a team, from its most recent game. */
export function roster(games, team) {
  const list = teamGames(games, team);
  const out = {};
  for (let i = list.length - 1; i >= 0 && Object.keys(out).length < 5; i--) {
    const { g, side } = list[i];
    for (const role of ROLES) {
      if (!out[role] && g.players?.[side]?.[role]) out[role] = g.players[side][role];
    }
  }
  return out;
}

/** A player's champion pool, most played first: [{champ, games, wins, last}]. */
export function pool(pools, team, role, player) {
  const champs = pools?.[team]?.[role]?.[player] || {};
  return Object.entries(champs)
    .map(([champ, c]) => ({ champ, games: c.games, wins: c.wins, last: c.last }))
    .sort((a, b) => b.games - a.games || b.wins - a.wins || b.last.localeCompare(a.last));
}

function tally(list) {
  const m = new Map();
  for (const x of list) if (x) m.set(x, (m.get(x) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key, n]) => ({ key, n }));
}

/**
 * Pick/ban tendencies for one team, each with its sample size.
 */
export function tendencies(games, team) {
  const list = teamGames(games, team);
  const blue = list.filter((x) => x.side === "blue");
  const red = list.filter((x) => x.side === "red");
  const firstPickBlue = tally(blue.map((x) => x.g.picks.blue[0].champ));
  const phase1Bans = tally(list.flatMap((x) => x.g.bans[x.side].slice(0, 3)));
  const phase2Bans = tally(list.flatMap((x) => x.g.bans[x.side].slice(3)));
  const bansAgainst = tally(list.flatMap((x) => x.g.bans[x.other]));
  const picks = tally(list.flatMap((x) => x.g.picks[x.side].map((p) => p.champ)));
  const firstRolePicked = tally(list.map((x) => x.g.picks[x.side][0].role));
  const byGame = {};
  for (const x of list) {
    const n = Math.min(x.g.game, 5);
    byGame[n] = byGame[n] || { games: 0, wins: 0 };
    byGame[n].games += 1;
    byGame[n].wins += x.won ? 1 : 0;
  }
  return {
    games: list.length,
    wins: list.filter((x) => x.won).length,
    blue: { games: blue.length, wins: blue.filter((x) => x.won).length },
    red: { games: red.length, wins: red.filter((x) => x.won).length },
    series: new Set(list.map((x) => x.g.match)).size,
    firstPickBlue, phase1Bans, phase2Bans, bansAgainst, picks, firstRolePicked, byGame,
    from: list[0]?.g.date, to: list[list.length - 1]?.g.date,
  };
}

/** Top-3 comfort champions per role for a team (all its players in that role). */
export function comfortTop(pools, team, n = 3) {
  const out = {};
  for (const role of ROLES) {
    const merged = new Map();
    for (const champs of Object.values(pools?.[team]?.[role] || {})) {
      for (const [champ, c] of Object.entries(champs)) merged.set(champ, (merged.get(champ) || 0) + c.games);
    }
    out[role] = [...merged.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([c]) => c);
  }
  return out;
}

/**
 * How a team's drafts shift with the game number in a series: share of its picks that
 * are a top-3 comfort champion of that role, per game number.
 */
export function fearlessShift(games, pools, team) {
  const top = comfortTop(pools, team);
  const rows = {};
  for (const { g, side } of teamGames(games, team)) {
    const n = Math.min(g.game, 5);
    rows[n] = rows[n] || { game: n, comfort: 0, picks: 0, newChamps: 0 };
    for (const p of g.picks[side]) {
      rows[n].picks += 1;
      if (top[p.role]?.includes(p.champ)) rows[n].comfort += 1;
    }
  }
  return Object.values(rows).sort((a, b) => a.game - b.game).map((r) => ({ ...r, share: r.picks ? r.comfort / r.picks : null }));
}

// ---------------------------------------------------------------------------------
// The pick model and the Fearless series simulation.

/** A small deterministic random generator, so a forecast can be repeated exactly. */
export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

function weighted(entries, random) {
  let total = 0;
  for (const [, w] of entries) total += w;
  if (total <= 0) return null;
  let r = random() * total;
  for (const [key, w] of entries) {
    r -= w;
    if (r <= 0) return key;
  }
  return entries[entries.length - 1][0];
}

/**
 * Pick weights for one role of one team. A champion the current player played counts
 * three times; one another player of the team played in that role counts once; and
 * every champion played in that role anywhere in the sample gets a small share, so a
 * player whose pool runs out still has somewhere to go.
 */
export function roleWeights(games, pools, team, role, player) {
  const w = new Map();
  for (const [p, champs] of Object.entries(pools?.[team]?.[role] || {})) {
    for (const [champ, c] of Object.entries(champs)) {
      w.set(champ, (w.get(champ) || 0) + c.games * (p === player ? 3 : 1));
    }
  }
  const league = new Map();
  let total = 0;
  for (const g of games) {
    for (const side of ["blue", "red"]) {
      for (const p of g.picks[side]) {
        if (p.role === role) {
          league.set(p.champ, (league.get(p.champ) || 0) + 1);
          total += 1;
        }
      }
    }
  }
  for (const [champ, n] of league) w.set(champ, (w.get(champ) || 0) + (n / total) * 6);
  return w;
}

export function banWeights(games, team) {
  const w = new Map();
  for (const { g, side } of teamGames(games, team)) {
    for (const c of g.bans[side]) if (c) w.set(c, (w.get(c) || 0) + 1);
  }
  return w;
}

/**
 * Simulate a Fearless series many times.
 *
 * Options: games, pools, us, them, length (3 or 5), runs, seed, burned and lockedPicks.
 *   burned      champions already out of the series before game 1 (e.g. a what-if)
 *   forcePick   {game, team, champ}: one team picks this champion in that game
 * :return: per game and role of "them": share of runs where the pick was a top-3
 *   comfort champion, share where the player had never played it, and the most likely
 *   picks.
 */
export function simulateSeries(opts) {
  const { games, pools, us, them, length = 5, runs = 1000, seed = 7, forcePick = null } = opts;
  const random = rng(seed);
  const sides = [us, them];
  const ros = { [us]: roster(games, us), [them]: roster(games, them) };
  const top = comfortTop(pools, them);
  const weights = {};
  for (const t of sides) {
    weights[t] = {};
    for (const role of ROLES) weights[t][role] = [...roleWeights(games, pools, t, role, ros[t][role]).entries()];
  }
  const bans = { [us]: [...banWeights(games, us).entries()], [them]: [...banWeights(games, them).entries()] };
  const playerPool = {};
  for (const role of ROLES) playerPool[role] = new Set(Object.keys(pools?.[them]?.[role]?.[ros[them][role]] || {}));
  const stats = [];
  for (let n = 1; n <= length; n++) {
    stats.push(Object.fromEntries(ROLES.map((r) => [r, { comfort: 0, offPool: 0, picks: new Map() }])));
  }
  for (let run = 0; run < runs; run++) {
    const burned = new Set(opts.burned || []);
    for (let n = 1; n <= length; n++) {
      const out = new Set(burned);
      // Each team bans five champions it usually bans that are still pickable.
      for (const t of sides) {
        let left = 5;
        let tries = 0;
        while (left > 0 && tries < 40) {
          tries += 1;
          const c = weighted(bans[t].filter(([k]) => !out.has(k)), random);
          if (!c) break;
          out.add(c);
          left -= 1;
        }
      }
      const picked = {};
      // Alternate roles between the teams so neither always gets first choice.
      const order = [];
      for (const role of ROLES) {
        order.push([sides[n % 2], role], [sides[(n + 1) % 2], role]);
      }
      for (const [t, role] of order) {
        let champ = null;
        if (forcePick && forcePick.game === n && forcePick.team === t && forcePick.role === role && !out.has(forcePick.champ)) {
          champ = forcePick.champ;
        } else {
          champ = weighted(weights[t][role].filter(([k]) => !out.has(k)), random);
        }
        if (!champ) continue;
        out.add(champ);
        burned.add(champ);
        picked[`${t}|${role}`] = champ;
      }
      for (const role of ROLES) {
        const champ = picked[`${them}|${role}`];
        if (!champ) continue;
        const cell = stats[n - 1][role];
        if (top[role].includes(champ)) cell.comfort += 1;
        if (!playerPool[role].has(champ)) cell.offPool += 1;
        cell.picks.set(champ, (cell.picks.get(champ) || 0) + 1);
      }
    }
  }
  return stats.map((byRole, i) => ({
    game: i + 1,
    roles: Object.fromEntries(ROLES.map((role) => {
      const c = byRole[role];
      return [role, {
        comfort: c.comfort / runs,
        offPool: c.offPool / runs,
        likely: [...c.picks.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([champ, k]) => ({ champ, p: k / runs })),
      }];
    })),
  }));
}

/** Mean comfort share over games from–to of a forecast, for all roles or one. */
export function meanComfort(forecast, from = 1, to = forecast.length, roles = ROLES) {
  let sum = 0;
  let n = 0;
  for (const g of forecast) {
    if (g.game < from || g.game > to) continue;
    for (const role of roles) {
      sum += g.roles[role].comfort;
      n += 1;
    }
  }
  return n ? sum / n : 0;
}

/**
 * Fearless "deny picks": champions in the opponent's comfort top 3 that a Cloud9 player
 * in the same role also plays. Picking one in game 1 removes it for both teams for the
 * rest of the series. Each is scored by how much it lowers the opponent's expected
 * comfort in games 2 to length, from simulations with and without it.
 */
export function denyPicks(opts) {
  const { games, pools, us, them, length = 5, runs = 600 } = opts;
  const top = comfortTop(pools, them);
  const ros = roster(games, us);
  const base = simulateSeries({ ...opts, runs, seed: 11 });
  const baseLater = meanComfort(base, 2, length);
  const out = [];
  for (const role of ROLES) {
    const mine = pool(pools, us, role, ros[role]);
    for (const champ of top[role]) {
      const our = mine.find((c) => c.champ === champ);
      if (!our) continue;
      const sim = simulateSeries({ ...opts, runs, seed: 11, forcePick: { game: 1, team: us, role, champ } });
      const before = meanComfort(base, 2, length, [role]);
      const after = meanComfort(sim, 2, length, [role]);
      out.push({
        role, champ,
        ourPlayer: ros[role], ourGames: our.games, ourWins: our.wins,
        theirGames: Object.values(pools[them][role]).reduce((s, champs) => s + (champs[champ]?.games || 0), 0),
        before, after, drop: before - after,
      });
    }
  }
  return { baseline: baseLater, picks: out.sort((a, b) => b.drop - a.drop) };
}

/**
 * The opponent's most likely next picks for a role, given what is gone.
 */
export function predictPicks(games, pools, team, role, unavailable, k = 5) {
  const ros = roster(games, team);
  const w = [...roleWeights(games, pools, team, role, ros[role]).entries()].filter(([c]) => !unavailable.has(c));
  const total = w.reduce((s, [, x]) => s + x, 0) || 1;
  return w.sort((a, b) => b[1] - a[1]).slice(0, k).map(([champ, x]) => ({ champ, p: x / total }));
}

/**
 * Ban targets with evidence: champions the team wins more with than without.
 * Win rates are smoothed toward 50% (2 wins in 4 virtual games) so a 3-0 record does not
 * outrank a 12-4 one. Returns the record with it, without it, and how often it was banned.
 */
export function banTargets(games, team, minGames = 4) {
  const tg = teamGames(games, team);
  const champs = new Map();
  for (const { g, side, won } of tg) {
    for (const p of g.picks[side]) {
      const c = champs.get(p.champ) || { champ: p.champ, role: p.role, games: 0, wins: 0 };
      c.games += 1;
      c.wins += won ? 1 : 0;
      champs.set(p.champ, c);
    }
  }
  const totalWins = tg.filter((x) => x.won).length;
  const smooth = (w, n) => (w + 2) / (n + 4);
  const out = [];
  for (const c of champs.values()) {
    if (c.games < minGames) continue;
    const withoutGames = tg.length - c.games;
    const withoutWins = totalWins - c.wins;
    const banned = tg.filter(({ g }) => g.bans.blue.includes(c.champ) || g.bans.red.includes(c.champ)).length;
    out.push({ ...c, withoutGames, withoutWins, banned, lift: smooth(c.wins, c.games) - smooth(withoutWins, withoutGames) });
  }
  return out.sort((a, b) => b.lift - a.lift || b.games - a.games);
}

/** Player pools (team -> role -> player -> champion -> {games, wins, last}) from game records. */
export function poolsFromGames(games) {
  const pools = {};
  for (const g of games) {
    for (const side of ["blue", "red"]) {
      const names = g.players?.[side] || {};
      for (const p of g.picks[side]) {
        const player = names[p.role];
        if (!player) continue;
        const cell = (((pools[g[side]] ??= {})[p.role] ??= {})[player] ??= {})[p.champ] ??= { games: 0, wins: 0, last: "" };
        cell.games += 1;
        cell.wins += g.winner === side ? 1 : 0;
        if (g.date > cell.last) cell.last = g.date;
      }
    }
  }
  return pools;
}

const rate = (hit, n) => ({ hit, n, p: n ? hit / n : null });
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * Early-game profile of a team from GRID games (records with an `early` block).
 * Gold is from the team's point of view (positive = ahead). Times are game seconds.
 */
export function macroProfile(games, team) {
  const tg = teamGames(games, team).filter((x) => x.g.early);
  const out = { games: tg.length, bySide: {} };
  const firsts = (key) => rate(tg.filter((x) => x.g.early[key]?.side === x.side).length, tg.filter((x) => x.g.early[key]).length);
  out.firstBlood = firsts("firstBlood");
  out.firstDragon = firsts("firstDragon");
  out.firstHerald = firsts("firstHerald");
  out.firstTower = firsts("firstTower");
  const sign = (x) => (x.side === "blue" ? 1 : -1);
  out.gold10 = mean(tg.map((x) => sign(x) * (x.g.early.gold?.["600"] ?? 0)));
  out.gold15 = mean(tg.map((x) => sign(x) * (x.g.early.gold?.["900"] ?? 0)));
  out.ahead15 = rate(tg.filter((x) => sign(x) * (x.g.early.gold?.["900"] ?? 0) > 0).length, tg.length);
  out.grubs = mean(tg.map((x) => x.g.macro[x.side].grubs));
  out.dragonTime = mean(tg.map((x) => x.g.early.firstDragon).filter((d, i) => d && d.side === tg[i].side).map((d) => d.t));
  const lanes = {};
  for (const x of tg) {
    const t = x.g.early.firstTower;
    if (t && t.side === x.side && t.lane) lanes[t.lane] = (lanes[t.lane] || 0) + 1;
  }
  out.firstTowerLane = Object.entries(lanes).sort((a, b) => b[1] - a[1]).map(([lane, n]) => ({ lane, n }));
  for (const side of ["blue", "red"]) {
    const s = tg.filter((x) => x.side === side);
    const sc = s.map((x) => x.g.early.firstScuttle?.[side]).filter(Boolean);
    out.bySide[side] = {
      games: s.length,
      scuttleTop: rate(sc.filter((c) => c.where === "top").length, sc.length),
      scuttleTime: mean(sc.map((c) => c.t)),
      trails: s.map((x) => x.g.early.jungleTrail?.[side]).filter((t) => t?.length),
    };
  }
  out.kills = tg.flatMap((x) => (x.g.early.kills || []).map(([t, s, px, py]) => ({ t, ours: s === x.side[0], x: px, y: py })));
  return out;
}

/** League average of the same early numbers, over every team in the games. */
export function macroLeague(games) {
  const withEarly = games.filter((g) => g.early);
  const share = (key) => rate(withEarly.filter((g) => g.early[key]?.side === "blue").length, withEarly.filter((g) => g.early[key]).length);
  const sc = withEarly.flatMap((g) => ["blue", "red"].map((s) => g.early.firstScuttle?.[s]).filter(Boolean));
  return { games: withEarly.length, blueFirstBlood: share("firstBlood"), blueFirstDragon: share("firstDragon"), scuttleTop: rate(sc.filter((c) => c.where === "top").length, sc.length) };
}
