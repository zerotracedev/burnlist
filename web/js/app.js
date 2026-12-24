// Burnlist's page: loads the data, draws the four tabs, and keeps the draft board.
import * as E from "./engine.js";

const $ = (s, root = document) => root.querySelector(s);
const pct = (x) => (x === null || x === undefined || Number.isNaN(x) ? "–" : `${Math.round(x * 100)}%`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = { games: [], pools: {}, summary: {}, us: "", them: null, length: 5, tab: "scout", game: 0, planToken: 0 };

/** GRID data (local only, licensed for the hackathon) when present; else the public Leaguepedia build. */
async function loadData() {
  const want = new URLSearchParams(location.search).get("data");
  for (const dir of want === "public" ? ["data"] : ["data-grid", "data"]) {
    try {
      const [games, pools, summary] = await Promise.all(["games", "players", "summary"].map((n) => fetch(`${dir}/${n}.json`).then((r) => {
        if (!r.ok) throw new Error(`${dir}/${n}.json: ${r.status}`);
        return r.json();
      })));
      return { games, pools, summary, grid: dir === "data-grid" };
    } catch {
      // fall through to the next source
    }
  }
  throw new Error("No data found");
}

/** Apply the period filter: everything after this works on state.games. */
function applyPeriod() {
  const all = state.allGames;
  state.games = state.period === "all" ? all : all.filter((g) => g.date.startsWith(state.period));
  state.pools = state.grid || state.period !== "all" ? E.poolsFromGames(state.games) : state.filePools;
  state.champs = E.champions(state.allGames);
}

async function load() {
  const { games, pools, summary, grid } = await loadData();
  Object.assign(state, { allGames: games, filePools: pools, summary, grid });
  const params = new URLSearchParams(location.hash.slice(1));
  const years = [...new Set(games.map((g) => g.date.slice(0, 4)))].sort().reverse();
  state.period = params.get("p") || (grid ? years[0] : "all");
  if (grid) {
    $("#period-wrap").hidden = false;
    $("#period").innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join("") + `<option value="all">All (${years.slice().reverse().join("–")})</option>`;
    $("#period").value = state.period;
    $("#period").addEventListener("change", (e) => { state.period = e.target.value; applyPeriod(); fillTeams(); refresh(); });
    $("#source-note").innerHTML = "Data: official GRID esports data, Sky's The Limit 2026 hackathon license, loaded from a local build (<code>pipeline/grid.py</code>), never published.";
  }
  applyPeriod();
  const teams = E.teams(state.games);
  const c9 = teams.find((t) => /cloud9/i.test(t.name))?.name;
  state.us = params.get("us") || c9 || teams[0].name;
  state.them = params.get("vs") || teams.find((t) => t.name !== state.us)?.name;
  state.length = Number(params.get("bo")) === 3 ? 3 : 5;
  state.tab = params.get("tab") || "scout";
  fillTeams();
  $("#length").value = String(state.length);
  $("#us").addEventListener("change", (e) => { state.us = e.target.value; refresh(); });
  $("#them").addEventListener("change", (e) => { state.them = e.target.value; refresh(); });
  $("#length").addEventListener("change", (e) => { state.length = Number(e.target.value); refresh(); });
  for (const b of document.querySelectorAll(".tabs button")) {
    b.addEventListener("click", () => { state.tab = b.dataset.tab; refresh(); });
  }
  const s = summary;
  const leagues = [...new Set(s.events.map((e) => e.split(" - ")[0]))];
  const where = s.events.length > 6 ? `${s.events.length} events (${leagues.map(esc).join(", ")})` : s.events.map(esc).join(" · ");
  $("#dataset").innerHTML = `${grid ? "<strong>GRID official data.</strong> " : ""}${s.games} pro games, ${s.teams} teams, ${esc(s.from)} to ${esc(s.to)}: ${where}. Fearless check: ${s.fearless.multi_game_series} multi-game series, ${s.fearless.series_with_repeats} with a repeated champion.`;
  setupBoard();
  refresh();
}

function fillTeams() {
  const teams = E.teams(state.games);
  for (const id of ["us", "them"]) {
    $(`#${id}`).innerHTML = teams.map((t) => `<option value="${esc(t.name)}">${esc(t.name)} (${t.games})</option>`).join("");
  }
  if (!teams.some((t) => t.name === state.us)) state.us = teams.find((t) => /cloud9/i.test(t.name))?.name || teams[0].name;
  if (!teams.some((t) => t.name === state.them) || state.them === state.us) state.them = teams.find((t) => t.name !== state.us)?.name;
  $("#us").value = state.us;
  $("#them").value = state.them;
}

function refresh() {
  const p = new URLSearchParams({ us: state.us, vs: state.them, bo: state.length, tab: state.tab, ...(state.grid ? { p: state.period } : {}) });
  history.replaceState(null, "", `#${p}`);
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === state.tab));
  for (const t of ["scout", "plan", "board", "macro", "league"]) $(`#tab-${t}`).hidden = t !== state.tab;
  if (state.us === state.them) {
    $(`#tab-${state.tab}`).querySelector("h1").textContent = "Pick two different teams";
    return;
  }
  ({ scout: renderScout, plan: renderPlan, board: renderBoard, macro: renderMacro, league: renderLeague })[state.tab]();
}

// ---------------------------------------------------------------------------------
// Scout

function renderScout() {
  const { games, pools, them } = state;
  const t = E.tendencies(games, them);
  const ros = E.roster(games, them);
  const top = E.comfortTop(pools, them);
  $("#scout-title").textContent = `Scouting ${them}`;
  $("#scout-record").textContent = `${t.games} games in ${t.series} series, ${t.wins}–${t.games - t.wins} · blue ${t.blue.wins}–${t.blue.games - t.blue.wins}, red ${t.red.wins}–${t.red.games - t.red.wins} · ${t.from} to ${t.to}`;
  // Insights: each a sentence with the games it rests on.
  const shift = E.fearlessShift(games, pools, them);
  const g1 = shift.find((r) => r.game === 1);
  const late = shift.filter((r) => r.game >= 3).reduce((a, r) => ({ comfort: a.comfort + r.comfort, picks: a.picks + r.picks }), { comfort: 0, picks: 0 });
  const leagueLate = state.summary.comfortDecay.filter((r) => r.game >= 3).reduce((a, r) => ({ c: a.c + r.comfortPicks, n: a.n + r.picks }), { c: 0, n: 0 });
  const depth = E.ROLES.map((role) => {
    const p = E.pool(pools, them, role, ros[role]);
    return { role, player: ros[role], p, deep: p.filter((c) => c.games >= 2).length, games: p.reduce((s, c) => s + c.games, 0) };
  }).filter((d) => d.player);
  const thin = [...depth].sort((a, b) => a.deep - b.deep || b.games - a.games)[0];
  const cards = [];
  if (t.firstPickBlue[0] && t.firstPickBlue[0].n >= 3 && t.firstPickBlue[0].n / t.blue.games >= 0.15) {
    cards.push({ big: t.firstPickBlue[0].key, text: `is their most common blue-side first pick`, ev: `${t.firstPickBlue[0].n} of ${t.blue.games} blue games${t.firstPickBlue[1] ? `; next ${t.firstPickBlue[1].key} (${t.firstPickBlue[1].n})` : ""}` });
  }
  if (t.bansAgainst[0]) {
    cards.push({ big: t.bansAgainst[0].key, text: `is what opponents ban against them most`, ev: `${t.bansAgainst[0].n} of ${t.games} games · ${t.bansAgainst.slice(1, 3).map((b) => `${b.key} ${b.n}`).join(", ")}` });
  }
  if (t.phase1Bans[0]) {
    cards.push({ big: t.phase1Bans[0].key, text: `is their go-to first-phase ban`, ev: `${t.phase1Bans[0].n} of ${t.games} games · then ${t.phase1Bans.slice(1, 3).map((b) => `${b.key} ${b.n}`).join(", ")}` });
  }
  if (g1 && late.picks) {
    cards.push({ big: `${pct(g1.share)} → ${pct(late.comfort / late.picks)}`, text: `of their picks are comfort picks in game 1 vs games 3–5`, ev: `${g1.comfort}/${g1.picks} vs ${late.comfort}/${late.picks} picks · league in games 3–5: ${pct(leagueLate.c / leagueLate.n)}` });
  }
  if (thin) {
    cards.push({ big: E.shortName(thin.player), text: `(${thin.role}) has the thinnest pool`, ev: `${thin.deep} champions with 2+ games, out of ${thin.games} games · top: ${thin.p.slice(0, 3).map((c) => `${c.champ} ${c.games}`).join(", ")}` });
  }
  $("#insights").innerHTML = cards.map((c) => `<article class="card"><p class="big">${esc(c.big)}</p><p>${esc(c.text)}</p><p class="ev">${esc(c.ev)}</p></article>`).join("");
  // Pools
  $("#pools").innerHTML = depth.map((d) => {
    const max = d.p[0]?.games || 1;
    return `<div class="pool"><h3><span>${esc(d.role)}</span>${esc(E.shortName(d.player))}</h3>
      <p class="muted">${d.games} games · ${d.p.length} champions · ${d.deep} with 2+</p>
      <ol>${d.p.slice(0, 8).map((c) => `<li class="${top[d.role].includes(c.champ) ? "star" : ""}"><span class="name">${esc(c.champ)}</span><span class="barwrap"><span class="bar" style="width:${(c.games / max) * 100}%"></span></span><span class="num">${c.games}<small>${c.wins}W</small></span></li>`).join("")}</ol></div>`;
  }).join("");
  // Priority tables
  const table = (title, rows, of) => `<table><caption>${esc(title)}</caption><tbody>${rows.slice(0, 6).map((r) => `<tr><td>${esc(r.key)}</td><td class="num">${r.n}</td><td class="num muted">${pct(r.n / of)}</td></tr>`).join("")}</tbody></table>`;
  $("#priority").innerHTML = [
    table(`First pick on blue (${t.blue.games})`, t.firstPickBlue, t.blue.games),
    table(`Their bans, phase 1 (${t.games})`, t.phase1Bans, t.games),
    table(`Their bans, phase 2 (${t.games})`, t.phase2Bans, t.games),
    table(`Banned against them (${t.games})`, t.bansAgainst, t.games),
    table(`Most picked (${t.games})`, t.picks, t.games),
    table(`Role of their first pick (${t.games})`, t.firstRolePicked, t.games),
  ].join("");
  // Fearless shift chart: team vs league.
  const league = Object.fromEntries(state.summary.comfortDecay.map((r) => [r.game, r.share]));
  $("#shift").innerHTML = bars(shift.map((r) => ({ label: `G${r.game}`, a: r.share, b: league[r.game], n: r.picks / 5 })), them, "League");
  // Macro
  const list = E.teamGames(games, them);
  const avg = (f) => { const v = list.map(f).filter((x) => typeof x === "number"); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const m = (side) => (x) => x.g.macro[side === "us" ? x.side : x.other];
  const row = (label, key, digits = 1) => `<tr><td>${label}</td><td class="num">${fmt(avg((x) => m("us")(x)[key]), digits)}</td><td class="num muted">${fmt(avg((x) => m("them")(x)[key]), digits)}</td></tr>`;
  $("#macro").innerHTML = `<table class="macro"><thead><tr><th></th><th>${esc(them)}</th><th>Opponents</th></tr></thead><tbody>
    ${row("Dragons", "dragons")}${row("Void grubs", "grubs")}${row("Rift heralds", "heralds")}${row("Barons", "barons")}${row("Towers", "towers")}${row("Kills", "kills")}
    <tr><td>Game length</td><td class="num">${fmt(avg((x) => x.g.minutes), 1)} min</td><td></td></tr></tbody></table>`;
}

function fmt(x, d = 1) {
  return x === null ? "–" : x.toFixed(d);
}

function bars(rows, aLabel, bLabel) {
  const w = 460, h = 190, pad = 28, bw = (w - pad * 2) / rows.length;
  const y = (v) => h - 24 - (v || 0) * (h - 48);
  let svg = `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="${esc(aLabel)} versus ${esc(bLabel)} by game">`;
  for (const t of [0, 0.25, 0.5]) svg += `<line x1="${pad}" x2="${w - 8}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="2" y="${y(t) + 4}" class="axis">${t * 100}%</text>`;
  rows.forEach((r, i) => {
    const x = pad + i * bw + 6;
    const bwid = (bw - 16) / 2;
    if (r.a !== null && r.a !== undefined) svg += `<rect x="${x}" y="${y(r.a)}" width="${bwid}" height="${y(0) - y(r.a)}" class="a"/><text x="${x + bwid / 2}" y="${y(r.a) - 4}" class="val">${pct(r.a)}</text>`;
    if (r.b !== null && r.b !== undefined) svg += `<rect x="${x + bwid + 2}" y="${y(r.b)}" width="${bwid}" height="${y(0) - y(r.b)}" class="b"/>`;
    svg += `<text x="${x + bwid}" y="${h - 8}" class="axis mid">${r.label}${r.n !== undefined ? ` · ${Math.round(r.n)}g` : ""}</text>`;
  });
  svg += `</svg><p class="legend"><span class="key a"></span>${esc(aLabel)} <span class="key b"></span>${esc(bLabel)}</p>`;
  return svg;
}

// ---------------------------------------------------------------------------------
// Macro (GRID event data only)

const clock = (sec) => (sec === null || sec === undefined ? "–" : `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`);
const signed = (v) => (v === null || v === undefined ? "–" : `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v)).toLocaleString("en-US")}`);

/** An original, schematic Summoner's Rift: lanes, river and bases. Game units 0..15000, y up. */
function minimap(inner, label) {
  const S = 300, m = (v) => (v / 15000) * S;
  return `<svg viewBox="0 0 ${S} ${S}" class="minimap" role="img" aria-label="${esc(label)}">
    <rect width="${S}" height="${S}" rx="10" class="mm-bg"/>
    <path d="M ${m(1300)} ${S - m(1300)} L ${m(13700)} ${S - m(13700)}" class="mm-lane"/>
    <path d="M ${m(1300)} ${S - m(1300)} L ${m(1300)} ${S - m(13700)} L ${m(13700)} ${S - m(13700)}" class="mm-lane"/>
    <path d="M ${m(1300)} ${S - m(1300)} L ${m(13700)} ${S - m(1300)} L ${m(13700)} ${S - m(13700)}" class="mm-lane"/>
    <path d="M ${m(2600)} ${S - m(12400)} L ${m(12400)} ${S - m(2600)}" class="mm-river"/>
    <circle cx="${m(1300)}" cy="${S - m(1300)}" r="16" class="mm-base blue"/><circle cx="${m(13700)}" cy="${S - m(13700)}" r="16" class="mm-base red"/>
    ${inner(m, S)}</svg>`;
}

function trailsSvg(trails) {
  // Dots only: GRID positions arrive with events, so straight lines between them would invent a path.
  return (m, S) => trails.flatMap((tr) => tr.filter(([t]) => t >= 75).map(([t, x, y]) =>
    `<circle cx="${m(x).toFixed(1)}" cy="${(S - m(y)).toFixed(1)}" r="3" class="mm-pt ${t < 150 ? "t1" : "t2"}"><title>${clock(t)}</title></circle>`)).join("");
}

function killsSvg(kills) {
  return (m, S) => kills.map((k) => `<circle cx="${m(k.x).toFixed(1)}" cy="${(S - m(k.y)).toFixed(1)}" r="3.2" class="${k.ours ? "mm-kill" : "mm-death"}"><title>${clock(k.t)}</title></circle>`).join("");
}

function renderMacro() {
  const { games, us, them } = state;
  $("#macro-title").textContent = `Macro context: ${them}`;
  if (!state.grid) {
    $("#macro-record").textContent = "";
    $("#macro-body").innerHTML = `<p class="callout">Macro context needs the official GRID event data (jungle paths, early objectives, kill positions). The data is licensed for the hackathon only and cannot be published, so this public build uses Leaguepedia drafts. Run <code>pipeline/grid.py</code> with a local clone of the GRID starter repository to turn this tab on.</p>`;
    return;
  }
  const m = E.macroProfile(games, them);
  const o = E.macroProfile(games, us);
  const L = E.macroLeague(games);
  $("#macro-record").textContent = `${m.games} games with GRID event data · ${state.period === "all" ? "all seasons" : state.period}`;
  if (!m.games) {
    $("#macro-body").innerHTML = `<p class="muted">No GRID games for ${esc(them)} in this period.</p>`;
    return;
  }
  const r = (x) => `${x.hit}/${x.n}`;
  const cards = [];
  for (const side of ["blue", "red"]) {
    const b = m.bySide[side];
    if (b.scuttleTop.n >= 4) {
      const top = b.scuttleTop.p >= 0.5;
      cards.push({ tag: `Jungle · ${side} side`, big: `${top ? "Top" : "Bot"} scuttle first`, text: `${pct(top ? b.scuttleTop.p : 1 - b.scuttleTop.p)} of ${side}-side games, first scuttle at ${clock(b.scuttleTime)} on average.`,
        ev: `${top ? b.scuttleTop.hit : b.scuttleTop.n - b.scuttleTop.hit} of ${b.scuttleTop.n} games · league: ${pct(L.scuttleTop.p)} top` });
    }
  }
  cards.push({ tag: "First blood", big: pct(m.firstBlood.p), text: `They draw first blood in ${r(m.firstBlood)} games.`, ev: `us: ${pct(o.firstBlood.p)} (${r(o.firstBlood)})` });
  cards.push({ tag: "First dragon", big: pct(m.firstDragon.p), text: `First dragon in ${r(m.firstDragon)} games, at ${clock(m.dragonTime)} on average when they take it.`, ev: `us: ${pct(o.firstDragon.p)}` });
  cards.push({ tag: "Gold at 15", big: signed(m.gold15), text: `Average gold lead at 15:00; ahead in ${pct(m.ahead15.p)} of games.`, ev: `at 10:00: ${signed(m.gold10)} · us at 15:00: ${signed(o.gold15)}` });
  if (m.firstTowerLane[0]) {
    const ft = m.firstTowerLane[0];
    cards.push({ tag: "First tower", big: `${ft.lane[0].toUpperCase()}${ft.lane.slice(1)} lane`, text: `When they take first tower (${r(m.firstTower)}), it is in ${ft.lane} lane ${ft.n} times.`, ev: m.firstTowerLane.map((l) => `${l.lane} ${l.n}`).join(" · ") });
  }
  const row = (name, a, b, fmt) => `<tr><td>${name}</td><td class="num">${fmt(a)}</td><td class="num">${fmt(b)}</td></tr>`;
  const pr = (x) => `${pct(x.p)} <small>${x.hit}/${x.n}</small>`;
  const pre = m.kills.filter((k) => k.t <= 900);
  $("#macro-body").innerHTML = `<div class="cards plan-cards">${cards.map((c) => `<article class="card"><p class="tag">${esc(c.tag)}</p><p class="big">${esc(c.big)}</p><p>${esc(c.text)}</p><p class="ev">${esc(c.ev)}</p></article>`).join("")}</div>
    <div class="maps">
      <figure>${minimap(trailsSvg(m.bySide.blue.trails), "Jungler paths, blue side")}<figcaption><strong>Jungler, 1:15–3:30, blue side</strong> · ${m.bySide.blue.trails.length} games · <span class="key-t1"></span> before 2:30 <span class="key-t2"></span> 2:30–3:30. Positions recorded with GRID events.</figcaption></figure>
      <figure>${minimap(trailsSvg(m.bySide.red.trails), "Jungler paths, red side")}<figcaption><strong>Jungler, 1:15–3:30, red side</strong> · ${m.bySide.red.trails.length} games.</figcaption></figure>
      <figure>${minimap(killsSvg(pre), "Kills before 15 minutes")}<figcaption><strong>Fights before 15:00</strong> · <span class="key-kill"></span> they got the kill (${pre.filter((k) => k.ours).length}) · <span class="key-death"></span> they died (${pre.filter((k) => !k.ours).length}).</figcaption></figure>
    </div>
    <h2>Early game, side by side <span class="hint">from GRID events; first-objective rates over games where it happened</span></h2>
    <table class="mini"><thead><tr><th></th><th>${esc(them)}</th><th>${esc(us)}</th></tr></thead><tbody>
      ${row("First blood", m.firstBlood, o.firstBlood, pr)}
      ${row("First dragon", m.firstDragon, o.firstDragon, pr)}
      ${row("First herald", m.firstHerald, o.firstHerald, pr)}
      ${row("First tower", m.firstTower, o.firstTower, pr)}
      ${row("Void grubs per game", m.grubs, o.grubs, (v) => (v === null ? "–" : v.toFixed(1)))}
      ${row("Gold at 10:00", m.gold10, o.gold10, signed)}
      ${row("Gold at 15:00", m.gold15, o.gold15, signed)}
    </tbody></table>
    <p class="muted">Times are measured from the game start event, so a pause early in a game shifts them slightly. Roles are inferred from starting items and early positions, then fixed to each player's usual role.</p>`;
}

// ---------------------------------------------------------------------------------
// Series plan

/** "How to win the draft": a few actions for us, each backed by a record from the data. */
function renderGamePlan(forecast, deny) {
  const { games, them, length } = state;
  const t = E.tendencies(games, them);
  const rec = (w, n) => `${w}–${n - w}`;
  const cards = [];
  const bans = E.banTargets(games, them).filter((c) => c.lift > 0.05);
  if (bans.length) {
    const b = bans[0];
    cards.push({ tag: "Ban", big: b.champ, text: `${them} are ${rec(b.wins, b.games)} with it and ${rec(b.withoutWins, b.withoutGames)} without it.`,
      ev: `${b.role} · banned in ${b.banned} of ${t.games} of their games${bans[1] ? ` · next: ${bans.slice(1, 3).map((x) => `${x.champ} ${rec(x.wins, x.games)}`).join(", ")}` : ""}` });
  }
  if (deny) {
    cards.push({ tag: "Deny in G1", big: deny.champ, text: `${E.shortName(deny.ourPlayer)} plays it (${plural(deny.ourGames, "game")}); taking it burns it for ${them} all series.`,
      ev: `their ${deny.role.toLowerCase()} comfort in G2–G${length}: ${pct(deny.before)} → ${pct(deny.after)}` });
  } else {
    cards.push({ tag: "Deny in G1", big: "…", text: "Simulating deny picks.", ev: "" });
  }
  const last = forecast[forecast.length - 1];
  const drop = E.ROLES.map((role) => ({ role, from: forecast[0].roles[role].comfort, to: last.roles[role].comfort }))
    .sort((a, b) => (b.from - b.to) - (a.from - a.to))[0];
  const ros = E.roster(games, them);
  cards.push({ tag: "Go long", big: `${E.shortName(ros[drop.role] || drop.role)}`, text: `${drop.role}: comfort falls from ${pct(drop.from)} in game 1 to ${pct(drop.to)} in game ${last.game}. Draft at that role in games 4 and 5, where they are least comfortable.`,
    ev: `from the series forecast, ${forecast.length} games` });
  if (t.phase1Bans[0]) {
    cards.push({ tag: "Expect banned", big: t.phase1Bans[0].key, text: `Their go-to first-phase ban. Don't build game 1 around it.`,
      ev: `${t.phase1Bans[0].n} of ${t.games} games · then ${t.phase1Bans.slice(1, 3).map((b) => `${b.key} ${b.n}`).join(", ")}` });
  }
  if (state.grid) {
    const mp = E.macroProfile(games, them);
    const opening = ["blue", "red"].map((side) => ({ side, ...mp.bySide[side] })).filter((b) => b.scuttleTop.n >= 4)
      .map((b) => ({ ...b, lean: Math.max(b.scuttleTop.p, 1 - b.scuttleTop.p), where: b.scuttleTop.p >= 0.5 ? "top" : "bot" }))
      .sort((x, y) => y.lean - x.lean)[0];
    if (opening && opening.lean >= 0.6) {
      const lane = opening.where === "top" ? "top laner" : "bot lane";
      cards.push({ tag: "Early jungle", big: `${opening.where === "top" ? "Top" : "Bot"} side on ${opening.side}`, text: `Their jungler takes the ${opening.where} scuttle first in ${pct(opening.lean)} of ${opening.side}-side games. Give our ${lane} a champion that survives early pressure there, and ward ${opening.where} river before ${clock(opening.scuttleTime)}.`,
        ev: `${Math.round(opening.lean * opening.scuttleTop.n)} of ${opening.scuttleTop.n} games · GRID events` });
    }
  }
  const bw = t.blue.games ? t.blue.wins / t.blue.games : 0;
  const rw = t.red.games ? t.red.wins / t.red.games : 0;
  if (t.blue.games >= 5 && t.red.games >= 5 && Math.abs(bw - rw) >= 0.08) {
    const weak = bw < rw ? "blue" : "red";
    cards.push({ tag: "Side", big: `Put them on ${weak}`, text: `${them} are ${rec(t[weak].wins, t[weak].games)} on ${weak} and ${rec(t[weak === "blue" ? "red" : "blue"].wins, t[weak === "blue" ? "red" : "blue"].games)} on the other side.`,
      ev: `${t.blue.games} blue games, ${t.red.games} red games` });
  }
  $("#gameplan").innerHTML = cards.map((c) => `<article class="card"><p class="tag">${esc(c.tag)}</p><p class="big">${esc(c.big)}</p><p>${esc(c.text)}</p><p class="ev">${esc(c.ev)}</p></article>`).join("");
}

function renderPlan() {
  const { games, pools, us, them, length } = state;
  $("#plan-title").textContent = `${us} vs ${them}, Bo${length}`;
  const token = ++state.planToken;
  const runs = 1500;
  $("#plan-runs").textContent = `${runs} simulated series.`;
  const forecast = E.simulateSeries({ games, pools, us, them, length, runs });
  const ros = E.roster(games, them);
  const heat = (v) => `background: color-mix(in srgb, var(--hot) ${Math.round(v * 140)}%, var(--panel))`;
  $("#forecast").innerHTML = `<table class="forecast"><thead><tr><th>${esc(them)}</th>${forecast.map((g) => `<th>Game ${g.game}</th>`).join("")}</tr></thead><tbody>
    ${E.ROLES.map((role) => `<tr><th><small>${role}</small>${esc(E.shortName(ros[role] || "?"))}</th>${forecast.map((g) => {
      const c = g.roles[role];
      return `<td style="${heat(c.comfort)}"><strong>${pct(c.comfort)}</strong><span class="likely">${c.likely.map((l) => `${esc(l.champ)} ${pct(l.p)}`).join("<br>")}</span>${c.offPool > 0.25 ? `<em>${pct(c.offPool)} off-pool</em>` : ""}</td>`;
    }).join("")}</tr>`).join("")}</tbody></table>
    <p class="muted">Each cell: chance of a top-3 comfort pick for that role, then the most likely picks. "Off-pool" is the chance the player ends up on a champion they haven't played in this sample.</p>`;
  renderGamePlan(forecast, null);
  $("#deny").innerHTML = `<p class="muted">Simulating each deny pick…</p>`;
  setTimeout(() => {
    if (token !== state.planToken) return;
    const d = E.denyPicks({ games, pools, us, them, length, runs: 700 });
    if (!d.picks.length) {
      $("#deny").innerHTML = `<p class="muted">No overlap: none of ${esc(them)}'s top-3 comfort champions is in our current players' pools.</p>`;
      return;
    }
    const ourRos = E.roster(games, us);
    const solid = d.picks.find((p) => p.ourGames >= 3) || d.picks[0];
    renderGamePlan(forecast, { ...solid, ourPlayer: ourRos[solid.role] });
    $("#deny").innerHTML = `<table class="deny"><thead><tr><th>Pick in G1</th><th>Role</th><th>Our player</th><th>Their games on it</th><th>Their comfort in that role, G2–G${length}</th></tr></thead><tbody>
      ${d.picks.slice(0, 8).map((p) => `<tr><td><strong>${esc(p.champ)}</strong></td><td>${p.role}</td><td>${esc(E.shortName(p.ourPlayer))} <span class="muted">${plural(p.ourGames, "game")}, ${p.ourWins}W</span></td><td class="num">${p.theirGames}</td><td><span class="drop">${pct(p.before)} → ${pct(p.after)}</span></td></tr>`).join("")}
      </tbody></table>
      <p class="callout">Best deny: <strong>${esc(d.picks[0].champ)}</strong>. ${esc(E.shortName(ourRos[d.picks[0].role]))} has ${plural(d.picks[0].ourGames, "game")} on it, and ${esc(them)} played it ${plural(d.picks[0].theirGames, "time")} in ${d.picks[0].role.toLowerCase()}. Taking it in game 1 burns it for the series: their ${d.picks[0].role.toLowerCase()} comfort-pick chance in games 2–${length} falls from ${pct(d.picks[0].before)} to ${pct(d.picks[0].after)}.</p>`;
  }, 30);
}

// ---------------------------------------------------------------------------------
// Draft board

function blankGame() {
  return { ourSide: "blue", steps: [] };
}

function boardKey() {
  return `burnlist.board.${state.us}.${state.them}`;
}

function series() {
  if (!state.board || state.board.key !== boardKey()) {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(boardKey()) || "[]") || []; } catch { saved = []; }
    state.board = { key: boardKey(), games: Array.isArray(saved) && saved.length === 5 ? saved : Array.from({ length: 5 }, blankGame) };
    state.game = 0;
  }
  return state.board.games;
}

function saveBoard() {
  try { localStorage.setItem(boardKey(), JSON.stringify(state.board.games)); } catch { /* storage full or off */ }
}

/** A game's board as bans/picks per side, from its ordered steps. */
function boardGame(g) {
  const out = { bans: { blue: Array(5).fill(null), red: Array(5).fill(null) }, picks: { blue: Array(5).fill(null), red: Array(5).fill(null) } };
  g.steps.forEach((champ, i) => {
    const [side, kind, slot] = E.DRAFT_ORDER[i];
    out[kind === "ban" ? "bans" : "picks"][side][slot] = champ;
  });
  return out;
}

function setupBoard() {
  $("#search").addEventListener("input", renderBoard);
  $("#our-side").addEventListener("change", (e) => { series()[state.game].ourSide = e.target.value; saveBoard(); renderBoard(); });
  $("#undo").addEventListener("click", () => { series()[state.game].steps.pop(); saveBoard(); renderBoard(); });
  $("#reset-game").addEventListener("click", () => { series()[state.game] = blankGame(); saveBoard(); renderBoard(); });
  $("#export").addEventListener("click", async () => {
    const text = seriesNotes();
    try { await navigator.clipboard.writeText(text); $("#export").textContent = "Copied"; } catch { $("#export").textContent = "Copy failed"; }
    setTimeout(() => { $("#export").textContent = "Copy series notes"; }, 1500);
  });
}

function burnedBefore(gameIndex) {
  const games = series();
  const out = new Map();
  for (let i = 0; i < gameIndex; i++) {
    const b = boardGame(games[i]);
    for (const side of ["blue", "red"]) {
      const team = side === games[i].ourSide ? state.us : state.them;
      for (const c of b.picks[side]) if (c) out.set(c, { game: i + 1, team });
    }
  }
  return out;
}

function renderBoard() {
  const games = series().slice(0, state.length);
  if (state.game >= state.length) state.game = 0;
  const g = games[state.game];
  const b = boardGame(g);
  const burned = burnedBefore(state.game);
  const used = new Set([...b.bans.blue, ...b.bans.red, ...b.picks.blue, ...b.picks.red].filter(Boolean));
  const side = (s) => (s === g.ourSide ? state.us : state.them);
  $("#our-side").value = g.ourSide;
  $("#game-tabs").innerHTML = games.map((x, i) => `<button type="button" data-g="${i}" aria-pressed="${i === state.game ? "true" : "false"}">G${i + 1}<small>${x.steps.length}/20</small></button>`).join("");
  for (const btn of document.querySelectorAll("#game-tabs button")) btn.addEventListener("click", () => { state.game = Number(btn.dataset.g); renderBoard(); });
  const step = g.steps.length;
  const next = E.DRAFT_ORDER[step];
  const slot = (s, kind, i) => {
    const champ = b[kind === "ban" ? "bans" : "picks"][s][i];
    const idx = E.DRAFT_ORDER.findIndex(([ss, kk, ii]) => ss === s && kk === kind && ii === i);
    const isNext = idx === step;
    return `<li class="${kind} ${isNext ? "next" : ""} ${champ ? "full" : ""}"><span class="step">${idx + 1}</span>${champ ? esc(champ) : isNext ? "← choose" : ""}</li>`;
  };
  $("#draft").innerHTML = ["blue", "red"].map((s) => `<div class="side ${s}"><h3>${esc(side(s))} <small>${s}</small></h3>
    <ol class="bans">${[0, 1, 2, 3, 4].map((i) => slot(s, "ban", i)).join("")}</ol>
    <ol class="picks">${[0, 1, 2, 3, 4].map((i) => slot(s, "pick", i)).join("")}</ol></div>`).join("")
    + `<div class="burned"><h3>Burned before G${state.game + 1} <small>${burned.size}</small></h3><p>${[...burned.entries()].map(([c, w]) => `<span class="chip ${w.team === state.us ? "ours" : "theirs"}" title="G${w.game}, ${esc(w.team)}">${esc(c)}</span>`).join("") || '<span class="muted">Nothing yet. Picks from earlier games land here.</span>'}</p></div>`;
  // Champion grid
  const q = $("#search").value.trim().toLowerCase();
  $("#champ-grid").innerHTML = state.champs.filter((c) => !q || c.toLowerCase().includes(q)).map((c) => {
    const lock = burned.get(c);
    const off = lock || used.has(c);
    return `<button type="button" data-c="${esc(c)}" ${off || !next ? "disabled" : ""} class="${lock ? "lock" : used.has(c) ? "used" : ""}" title="${lock ? `Burned: picked in G${lock.game} by ${esc(lock.team)}` : ""}">${esc(c)}</button>`;
  }).join("");
  for (const btn of document.querySelectorAll("#champ-grid button:not([disabled])")) {
    btn.addEventListener("click", () => { g.steps.push(btn.dataset.c); saveBoard(); $("#search").value = ""; renderBoard(); });
  }
  renderAdvice(g, b, burned, used, next);
}

function renderAdvice(g, b, burned, used, next) {
  const { games, pools, us, them } = state;
  const gone = new Set([...burned.keys(), ...used]);
  if (!next) {
    $("#advice").innerHTML = `<h3>Draft complete</h3><p class="muted">Go to the next game: everything picked here is burned there.</p>`;
    return;
  }
  const [side, kind] = next;
  const team = side === g.ourSide ? us : them;
  const theirSide = g.ourSide === "blue" ? "red" : "blue";
  const theirRolesLeft = openRoles(b.picks[theirSide], them);
  let html = `<h3>Step ${g.steps.length + 1}: ${esc(team)} ${kind}s</h3>`;
  const predicted = theirRolesLeft.flatMap((role) => E.predictPicks(games, pools, them, role, gone, 3).map((p) => ({ ...p, role })))
    .sort((a, b2) => b2.p - a.p).slice(0, 6);
  if (team === them) {
    html += `<p class="muted">Most likely from ${esc(them)} for roles still open (${theirRolesLeft.join(", ") || "none"}):</p>`;
    html += list(predicted.map((p) => `${esc(p.champ)} <span class="muted">${p.role}</span><span class="num">${pct(p.p)}</span>`));
  } else if (kind === "ban") {
    html += `<p class="muted">Their likely picks that are still open, best ban targets first:</p>`;
    html += list(predicted.map((p) => `${esc(p.champ)} <span class="muted">${p.role}</span><span class="num">${pct(p.p)}</span>`));
  } else {
    const top = E.comfortTop(pools, them);
    const ros = E.roster(games, us);
    const ourRolesLeft = openRoles(b.picks[g.ourSide], us);
    const deny = ourRolesLeft.flatMap((role) => E.pool(pools, us, role, ros[role])
      .filter((c) => top[role].includes(c.champ) && !gone.has(c.champ))
      .map((c) => ({ ...c, role })));
    html += `<p class="muted">Deny picks still open: we play them, they rely on them, and a pick burns them for the series.</p>`;
    html += deny.length ? list(deny.map((c) => `${esc(c.champ)} <span class="muted">${c.role} · ${esc(E.shortName(ros[c.role]))} ${c.games}g</span>`)) : `<p class="muted">None left.</p>`;
    html += `<p class="muted">Our comfort still available:</p>`;
    html += list(ourRolesLeft.map((role) => {
      const left = E.pool(pools, us, role, ros[role]).filter((c) => !gone.has(c.champ)).slice(0, 3);
      return `<span class="muted">${role}</span> ${left.map((c) => esc(c.champ)).join(", ") || "<em>pool empty</em>"}`;
    }));
  }
  $("#advice").innerHTML = html;
}

/** Roles a team hasn't filled yet, guessing each pick's role from that team's pools. */
function openRoles(picks, team) {
  const left = new Set(E.ROLES);
  for (const champ of picks.filter(Boolean)) {
    let best = null;
    let bestGames = -1;
    for (const role of left) {
      const n = Object.values(state.pools?.[team]?.[role] || {}).reduce((s, ch) => s + (ch[champ]?.games || 0), 0);
      if (n > bestGames) { best = role; bestGames = n; }
    }
    if (best) left.delete(best);
  }
  return [...left];
}

function list(items) {
  return `<ol class="advice-list">${items.map((x) => `<li>${x}</li>`).join("")}</ol>`;
}

function seriesNotes() {
  const lines = [`${state.us} vs ${state.them} (Bo${state.length}) — Burnlist notes`];
  series().slice(0, state.length).forEach((g, i) => {
    if (!g.steps.length) return;
    const b = boardGame(g);
    const theirs = g.ourSide === "blue" ? "red" : "blue";
    lines.push(`\nG${i + 1} (${state.us} ${g.ourSide})`);
    lines.push(`  Our bans: ${b.bans[g.ourSide].filter(Boolean).join(", ")}`);
    lines.push(`  Their bans: ${b.bans[theirs].filter(Boolean).join(", ")}`);
    lines.push(`  Our picks: ${b.picks[g.ourSide].filter(Boolean).join(", ")}`);
    lines.push(`  Their picks: ${b.picks[theirs].filter(Boolean).join(", ")}`);
  });
  const burned = burnedBefore(state.length);
  lines.push(`\nBurned for the rest of the series: ${[...burned.keys()].join(", ") || "none"}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------
// League

function renderLeague() {
  const d = state.summary.comfortDecay;
  $("#decay").innerHTML = `<p class="lede">Across ${state.summary.games} games, the share of picks that are a team's top-3 comfort champion for the role falls with every game of a Fearless series:</p>`
    + bars(d.map((r) => ({ label: `G${r.game}`, a: r.share, b: null, n: r.picks / 10 })), "All teams", "")
    + `<table class="decay"><thead><tr><th>Game</th><th>Comfort picks</th><th>All picks</th><th>Share</th></tr></thead><tbody>${d.map((r) => `<tr><td>G${r.game}</td><td class="num">${r.comfortPicks}</td><td class="num">${r.picks}</td><td class="num">${pct(r.share)}</td></tr>`).join("")}</tbody></table>`;
  const f = state.summary.fearless;
  $("#league-facts").innerHTML = `<p><strong>${f.series_with_repeats}</strong> of ${f.multi_game_series} multi-game series in the sample repeat a champion, which confirms these events used Fearless Draft. ${state.grid ? "Source: official GRID event data, built locally" : `Data fetched ${esc(state.summary.fetched)} from Leaguepedia`}.</p>
    <p>Why it matters for prep: by game 3, most picks come from outside a team's comfort zone. The deeper team wins the late games, and a champion you take away in the first game stays taken.</p>`;
  const m = state.summary.winModel;
  if (m) {
    const e = m.evaluation;
    const row = (name, r) => `<tr><td>${name}</td><td class="num">${pct(r.accuracy)}</td><td class="num">${r.brier.toFixed(3)}</td><td class="num">${r.logloss.toFixed(3)}</td></tr>`;
    $("#winmodel").innerHTML = `<p class="lede">A live win-probability bar is easy to draw and hard to earn. We trained a logistic model on what was known before each game: team Elo, each player's games on their champion, and the champion's league win rate. Trained on the first ${e.train} games in date order and tested on the last ${e.test.games}:</p>
      <table class="mini"><thead><tr><th>Model</th><th>Accuracy</th><th>Brier</th><th>Log loss</th></tr></thead><tbody>
      ${row("Draft + Elo", e.test)}${row("Elo only", e.eloOnly)}${row("Blue side always wins", e.blueSideOnly)}</tbody></table>
      <p class="muted">Lower Brier and log loss are better. ${e.test.logloss < e.eloOnly.logloss - 0.005
        ? "Here the draft features add a little over team strength alone."
        : `The draft features add nothing measurable over team strength (Elo) alone${e.eloOnly.logloss < e.blueSideOnly.logloss ? ", which is what carries the model" : ", and on this test set even Elo does not beat the side baseline"}.`} A meter that moves with every pick would be showing noise, so Burnlist shows records with their sample sizes instead. The model is in <code>pipeline/winmodel.py</code>.</p>`;
  }
}

load().catch((error) => {
  document.querySelector("main").innerHTML = `<p class="error">Couldn't load the data: ${esc(error.message)}</p>`;
});
