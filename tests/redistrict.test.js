// Run with: node tests/redistrict.test.js
// Checks the redistricting engine on a synthetic grid and on the real state files.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
global.window = global;
const RE = require("../js/redistrict/engine.js");
const { loadState, unpack } = require("./load-state.js");

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("  ✓ " + name); }
  catch (e) { console.error("  ✗ " + name + "\n    " + (e.stack || e.message)); process.exitCode = 1; }
}

// W x H grid of 1 km squares. Left half leans D, right half leans R.
// group = 3x3 squares, standing in for precincts.
function grid(W, H) {
  const n = W * H, d = { n, pop: [], dem: [], rep: [], area: [], ext: [], county: [], eu: [], ev: [], elen: [], group: [] };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = y * W + x;
    d.pop.push(100);
    const lean = x < W / 2 ? 60 : 40;
    d.dem.push(lean); d.rep.push(100 - lean);
    d.area.push(1e6);
    d.ext.push(1000 * ((x === 0) + (x === W - 1) + (y === 0) + (y === H - 1)));
    d.county.push(Math.floor(x / 5) + 10 * Math.floor(y / 5));
    d.group.push(Math.floor(x / 3) + 100 * Math.floor(y / 3));
    if (x + 1 < W) { d.eu.push(u); d.ev.push(u + 1); d.elen.push(1000); }
    if (y + 1 < H) { d.eu.push(u); d.ev.push(u + W); d.elen.push(1000); }
  }
  return d;
}

function connectedParts(g, assign, k) {
  const seen = new Uint8Array(g.n), parts = new Array(k).fill(0);
  for (let s = 0; s < g.n; s++) {
    if (seen[s]) continue;
    parts[assign[s]]++;
    const q = [s]; seen[s] = 1;
    while (q.length) {
      const x = q.pop();
      for (let j = g.start[x]; j < g.start[x + 1]; j++) {
        const y = g.nbr[j];
        if (!seen[y] && assign[y] === assign[x]) { seen[y] = 1; q.push(y); }
      }
    }
  }
  return parts;
}

function finish(e) {
  let guard = 0;
  while (!e.run(1000)) { if (++guard > 600) throw new Error("did not finish"); }
  return e;
}
function run(g, opts) {
  const e = RE.createEngine(g, Object.assign({ seed: 3, searchSteps: 4000, polishSteps: 8000 }, opts));
  e.init();
  return finish(e);
}

console.log("engine (synthetic 30x30 grid)");
const G = RE.buildGraph(grid(30, 30));

test("neutral run: contiguous, balanced, every unit assigned", () => {
  const e = run(G, { k: 6, mode: "neutral", tol: 0.02 });
  const r = e.report(true);
  assert.strictEqual(r.phase, "done");
  assert.ok(r.contiguity.ok, "contiguity");
  assert.ok(connectedParts(G, e.assign, 6).every((c) => c === 1), "independent BFS check");
  assert.ok(r.maxDev <= 0.02 + 1e-9, "population within tolerance: " + r.maxDev);
  for (let u = 0; u < G.n; u++) assert.ok(e.assign[u] >= 0 && e.assign[u] < 6);
  assert.strictEqual(r.districts.reduce((a, x) => a + x.pop, 0), 90000);
});

test("incremental district stats match a full recompute", () => {
  const e = run(G, { k: 5, mode: "maxD", tol: 0.02 });
  const per = Array.from(e._debug.dPerim), pop = Array.from(e._debug.dPop), comp = e._debug.compSum;
  e._debug.recomputeAll();
  Array.from(e._debug.dPerim).forEach((p, i) => assert.ok(Math.abs(p - per[i]) < 1e-6, "perimeter " + i));
  Array.from(e._debug.dPop).forEach((p, i) => assert.strictEqual(p, pop[i]));
  assert.ok(Math.abs(e._debug.compSum - comp) < 1e-6 * Math.max(1, comp), "compactness sum");
});

test("same seed gives the same map", () => {
  const a = run(G, { k: 4, mode: "neutral", tol: 0.02, seed: 11 });
  const b = run(G, { k: 4, mode: "neutral", tol: 0.02, seed: 11 });
  assert.deepStrictEqual(Array.from(a.assign), Array.from(b.assign));
});

test("exact seat target is reached and kept through the compactness phase", () => {
  const e = run(G, { k: 6, mode: "target", targetD: 2, margin: 2, tol: 0.02 });
  const r = e.report(true);
  assert.ok(r.goal.achieved, r.goal.text);
  assert.strictEqual(r.seats.safeD, 2);
  assert.strictEqual(r.seats.safeR, 4);
  assert.ok(r.contiguity.ok);
});

test("gerrymander: safe seats, then wins, then each district pushed toward the floor", () => {
  const e = run(G, { k: 6, mode: "maxD", margin: 4, tol: 0.02, searchSteps: 6000 });
  const r = e.report(true);
  const m = r.districts.map((d) => 200 * d.share - 100).sort((a, b) => b - a);
  assert.strictEqual(r.gerry.safe, m.filter((x) => x >= 4).length);
  assert.strictEqual(r.gerry.wins, m.filter((x) => x > 0).length);
  assert.deepStrictEqual(r.gerry.margins.map((x) => x.toFixed(6)), m.map((x) => x.toFixed(6)));
  assert.ok(r.gerry.safe >= 1);
  assert.ok(r.gerry.margins.slice(0, r.gerry.safe).every((x) => x >= 4 - 1e-6), "safe seats stay at or above the floor");
  assert.ok(r.contiguity.ok);
});

test("gerrymander: the district-by-district stage never gives back a seat", () => {
  // compare with a run that stops after the seat counts (district stage off via a huge k cap is not
  // exposed, so check the invariant directly: wins after the run >= wins locked during search)
  const e = RE.createEngine(G, { k: 6, mode: "maxR", margin: 4, tol: 0.02, seed: 8, searchSteps: 6000, polishSteps: 6000 });
  e.init();
  let winsSeen = -1;
  while (!e.run(200)) {
    const r = e.report(false);
    if (r.phase !== "search" && winsSeen < 0) winsSeen = r.gerry.wins;
    if (winsSeen >= 0) assert.ok(r.gerry.wins >= winsSeen, "wins dropped");
  }
  assert.ok(e.report(false).gerry.wins >= winsSeen);
});

test("max-D beats max-R in Democratic seats", () => {
  const d = run(G, { k: 6, mode: "maxD", tol: 0.02 }).report(true);
  const r = run(G, { k: 6, mode: "maxR", tol: 0.02 }).report(true);
  assert.ok(d.seats.winD > r.seats.winD, d.seats.winD + " vs " + r.seats.winD);
});

test("ignoring compactness still gives contiguous, balanced districts", () => {
  const e = run(G, { k: 6, mode: "maxD", tol: 0.02, compact: false });
  const r = e.report(true);
  assert.ok(r.contiguity.ok);
  assert.ok(connectedParts(G, e.assign, 6).every((c) => c === 1));
  assert.ok(r.maxDev <= 0.02 + 1e-9);
});

test("many districts: 150 districts on 900 units", () => {
  const e = run(G, { k: 150, mode: "neutral", tol: 0.05 });
  const r = e.report(true);
  assert.ok(r.contiguity.ok);
  assert.strictEqual(new Set(e.assign).size, 150);
});

test("two-stage pipeline (groups, then units) keeps the seat result and contiguity", () => {
  const raw = grid(30, 30);
  const p = RE.createPipeline(G, raw.group, { k: 4, mode: "target", targetD: 1, margin: 2, tol: 0.01, seed: 5, searchSteps: 4000, coarsePolishSteps: 4000, finePolishSteps: 4000 });
  p.init();
  assert.ok(p.useCoarse);
  let guard = 0;
  while (!p.run(1000)) { if (++guard > 600) throw new Error("did not finish"); }
  const r = p.report(true);
  assert.strictEqual(r.stage, "block");
  assert.ok(r.contiguity.ok);
  assert.strictEqual(r.seats.safeD, 1);
  assert.ok(r.maxDev <= 0.01 + 1e-9, String(r.maxDev));
});

// seats away from a 1-for-1 seats-votes line, averaged over statewide shifts of -10..+10
// points under a proportional swing (Harris votes x v/V, Trump votes x (1-v)/(1-V))
function seatGap(r) {
  const sh = r.districts.map((d) => d.share), V = r.stateShare;
  let g = 0, m = 0;
  for (let i = -100; i <= 100; i++) {
    const x = i / 1000, v = V + x, seats = sh.filter((s) => s * v / V > (1 - s) * (1 - v) / (1 - V)).length;
    g += Math.abs(seats - Math.round(r.k * (r.stateShare + x))); m++;
  }
  return g / m;
}

test("proportional: the seats-votes curve is pulled toward the 1-for-1 line (no seat count forced)", () => {
  // uneven leans and turnout, so districts can be spread out
  const raw = grid(30, 30);
  for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) {
    const u = y * 30 + x, votes = 50 + ((x * 3 + y * 5) % 7) * 8, lean = (33 + x + ((x * 7 + y * 13) % 11) - 5) / 100;
    raw.dem[u] = votes * lean; raw.rep[u] = votes * (1 - lean);
  }
  const g = RE.buildGraph(raw);
  const o = { k: 7, tol: 0.02, seed: 4, searchSteps: 6000, polishSteps: 8000 };
  const prop = RE.createEngine(g, Object.assign({ mode: "proportional" }, o));
  prop.init();
  let atLock = null;
  while (!prop.steps(20)) { if (atLock == null && prop.phase !== "search") atLock = prop.report(false).curveDev; }
  const r = prop.report(true);
  const plain = run(g, Object.assign({ mode: "target", targetD: r.target.needD }, o)).report(true);
  assert.ok(r.goal.achieved, r.goal.text);
  assert.ok(r.contiguity.ok);
  assert.ok(r.maxDev <= 0.02 + 1e-9);
  assert.ok(r.curveDev <= atLock + 0.25 + 1e-9, "compactness phase kept the curve: " + r.curveDev + " vs " + atLock);
  assert.ok(r.curveDev < plain.curveDev, "closer to the line than seats alone: " + r.curveDev.toFixed(2) + " vs " + plain.curveDev.toFixed(2));
  assert.ok(seatGap(r) <= seatGap(plain), "seats track swings at least as well: " + seatGap(r).toFixed(2) + " vs " + seatGap(plain).toFixed(2));
});

test("proportional, whole-line option: valid map, scored over every vote share", () => {
  const raw = grid(30, 30);
  for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) {
    const u = y * 30 + x, votes = 50 + ((x * 3 + y * 5) % 7) * 8, lean = (15 + 2 * x + ((x * 7 + y * 13) % 11) - 5) / 100;
    raw.dem[u] = votes * lean; raw.rep[u] = votes * (1 - lean);
  }
  const g = RE.buildGraph(raw);
  const o = { k: 7, mode: "proportional", tol: 0.02, seed: 2, searchSteps: 4000, polishSteps: 6000 };
  const whole = run(g, Object.assign({ curve: "whole" }, o)).report(true);
  const weighted = run(g, Object.assign({ curve: "weighted" }, o)).report(true);
  assert.ok(whole.contiguity.ok && whole.maxDev <= 0.02 + 1e-9);
  // the whole-line score also counts the far ends, which no district reaches here, so it's larger
  assert.ok(Number.isFinite(whole.curveDev) && whole.curveDev > weighted.curveDev, whole.curveDev + " vs " + weighted.curveDev);
  // evenly within +/- 20 margin points of the national-adjusted result
  const range = run(g, Object.assign({ curve: "range" }, o)).report(true);
  assert.ok(range.contiguity.ok && range.maxDev <= 0.02 + 1e-9 && Number.isFinite(range.curveDev));
  // the window: +/- 20 margin points (10 points of share) around the national-adjusted center
  const c = range.stateShare + 0.5 - RE.US2024_SHARE;
  assert.ok(Math.abs(range.curveWindow.lo - (c - 0.1)) < 1e-9 && Math.abs(range.curveWindow.hi - (c + 0.1)) < 1e-9, JSON.stringify(range.curveWindow));
  assert.ok(Math.abs(whole.curveWindow.lo) < 1e-9 && Math.abs(whole.curveWindow.hi - 1) < 1e-9);
});

test("national adjustment: the 2024 US two-party vote was R+1.5, so a D+10 state centers on D+11.5", () => {
  const usMargin = 100 * (2 * RE.US2024_SHARE - 1);
  assert.ok(Math.abs(usMargin + 1.5) < 0.01, String(usMargin));
  const state = 0.55, center = state + 0.5 - RE.US2024_SHARE; // D+10
  assert.ok(Math.abs(100 * (2 * center - 1) - 11.5) < 0.01);
  // +/- 20 margin points: R+8.5 to D+31.5
  assert.ok(Math.abs(100 * (2 * (center - 0.1) - 1) + 8.5) < 0.01 && Math.abs(100 * (2 * (center + 0.1) - 1) - 31.5) < 0.01);
});

test("required counties (grid): whole counties when they can balance, contiguous, within tolerance", () => {
  // 36 counties of 2,500 people; 4 districts of 22,500 = 9 whole counties each
  const raw = grid(30, 30);
  const p = RE.createPipeline(G, raw.group, { k: 4, mode: "neutral", tol: 0.01, seed: 3, searchSteps: 3000, coarsePolishSteps: 3000, finePolishSteps: 3000, countyRequired: true });
  p.init();
  let guard = 0;
  while (!p.run(1000)) { if (++guard > 900) throw new Error("did not finish"); }
  const r = p.report(true);
  assert.ok(r.contiguity.ok);
  assert.ok(r.maxDev <= 0.01 + 1e-9, String(r.maxDev));
  assert.ok(r.splitCounties <= 3, "split counties: " + r.splitCounties);
});

test("superthinking: cycles keep the best map, never get worse, and stop cleanly", () => {
  const raw = grid(30, 30);
  const e = RE.createEndless(G, raw.group, { k: 6, mode: "maxD", margin: 0, tol: 0.02, seed: 9, searchSteps: 1500, coarsePolishSteps: 1500, finePolishSteps: 1500, endless: true });
  e.init();
  let last = null, improvements = 0;
  for (let i = 0; i < 400 && e.cycle < 6; i++) {
    assert.strictEqual(e.run(200), false, "never finishes on its own");
    const b = e.takeImproved();
    if (b) {
      improvements++;
      if (last) assert.ok(b.report.seats.safeD >= last.report.seats.safeD, "seat count never drops");
      last = b;
    }
  }
  assert.ok(e.cycle >= 6, "ran several cycles");
  assert.ok(improvements >= 1);
  e.stop();
  assert.strictEqual(e.phase, "done");
  const r = e.report(true);
  assert.ok(r.contiguity.ok);
  assert.ok(r.maxDev <= 0.02 + 1e-9);
  assert.strictEqual(r.seats.safeD, last.report.seats.safeD);
  assert.ok(connectedParts(G, e.assignment(), 6).every((c) => c === 1));
});

test("apply new settings to an existing map: starts from it, stays valid", () => {
  const raw = grid(30, 30);
  const base = { k: 5, tol: 0.02, seed: 4, searchSteps: 3000, coarsePolishSteps: 3000, finePolishSteps: 3000 };
  const p1 = RE.createPipeline(G, raw.group, Object.assign({}, base, { mode: "neutral" }));
  p1.init(); while (!p1.run(1000));
  const first = Int32Array.from(p1.assignment());
  // same settings, started from that map: the map barely changes
  const p2 = RE.createPipeline(G, raw.group, Object.assign({}, base, { mode: "neutral", seed: 9, startAssign: first }));
  p2.init(); while (!p2.run(1000));
  const same = p2.assignment().reduce((a, d, u) => a + (d === first[u] ? 1 : 0), 0) / G.n;
  assert.ok(same > 0.6, "kept most of the map: " + same.toFixed(2));
  // new goal on top of it: still contiguous and balanced
  const p3 = RE.createPipeline(G, raw.group, Object.assign({}, base, { mode: "maxR", margin: 2, startAssign: first }));
  p3.init(); while (!p3.run(1000));
  const r = p3.report(true);
  assert.ok(r.contiguity.ok && r.maxDev <= 0.02 + 1e-9);
  // superthinking can start from it too
  const e = RE.createEndless(G, raw.group, Object.assign({}, base, { mode: "neutral", startAssign: first, endless: true }));
  e.init(); e.run(300); e.stop();
  assert.ok(e.report(true).contiguity.ok);
});

console.log("state data files");
const EXPECT = {
  TX: { pop: 29145505, seats: 38, share: 0.4305 },
  CA: { pop: 39538223, seats: 52, share: 0.6040 },
  PA: { pop: 13002700, seats: 17, share: 0.4914 },
  FL: { pop: 21538187, seats: 28, share: 0.4339 },
  NC: { pop: 10439388, seats: 14, share: 0.4836 },
  MI: { pop: 10077331, seats: 13, share: 0.4928 },
  VA: { pop: 8631393, seats: 11, share: 0.5295 },
  OH: { pop: 11799448, seats: 15, share: 0.4434 },
  GA: { pop: 10711908, seats: 14, share: 0.4890 },
  NV: { pop: 3104614, seats: 4, share: 0.4844 },
  WI: { pop: 5893718, seats: 8, share: 0.4956 },
  AZ: { pop: 7151502, seats: 9, share: 0.4721 },
  NY: { pop: 20201249, seats: 26, share: 0.5634 },
  IL: { pop: 12812508, seats: 17, share: 0.5556 },
  MN: { pop: 5706494, seats: 8, share: 0.5217 },
  CO: { pop: 5773714, seats: 8, share: 0.5564 },
  OR: { pop: 4237256, seats: 6, share: 0.5743 },
  WA: { pop: 7705281, seats: 10, share: 0.5948 },
  NH: { pop: 1377529, seats: 2, share: 0.5141 },
  MD: { pop: 6177224, seats: 8, share: 0.6475 },
  MA: { pop: 7029917, seats: 9, share: 0.6295 },
  NJ: { pop: 9288994, seats: 12, share: 0.5293 },
  TN: { pop: 6910840, seats: 9, share: 0.3494 },
  IN: { pop: 6785528, seats: 9, share: 0.4034 },
  MO: { pop: 6154913, seats: 8, share: 0.4066 },
  SC: { pop: 5118425, seats: 7, share: 0.4093 },
  AL: { pop: 5024279, seats: 7, share: 0.3457 },
  MT: { pop: 1084225, seats: 2, share: 0.3971 },
  KY: { pop: 4505836, seats: 6, share: 0.3449 },
  LA: { pop: 4657757, seats: 6, share: 0.3882 },
  IA: { pop: 3190369, seats: 4, share: 0.4328 },
  WV: { pop: 1793716, seats: 2, share: 0.2866 },
  NM: { pop: 2117522, seats: 3, share: 0.5307 },
  MS: { pop: 2961279, seats: 4, share: 0.3842 },
  AR: { pop: 3011524, seats: 4, share: 0.3434 },
  CT: { pop: 3605944, seats: 5, share: 0.5738 },
  HI: { pop: 1455271, seats: 2, share: 0.6178 },
  ID: { pop: 1839106, seats: 2, share: 0.3125 },
  KS: { pop: 2937880, seats: 4, share: 0.4179 },
  ME: { pop: 1362359, seats: 2, share: 0.5354 },
  NE: { pop: 1961504, seats: 3, share: 0.3962 },
  RI: { pop: 1097379, seats: 2, share: 0.5708 },
  UT: { pop: 3271616, seats: 4, share: 0.3889 },
};
const loaded = {};
for (const st of Object.keys(EXPECT)) {
  test(st + ": decodes; population matches the 2020 Census exactly", () => {
    loaded[st] = loadState(st);
    const { meta, A } = loaded[st];
    for (const k of Object.keys(meta.arrays)) if (k !== "dv" && k !== "elen") assert.strictEqual(A[k].length, meta.n, k);
    assert.strictEqual(A.dv.length, meta.nEdges);
    assert.strictEqual(A.pop.reduce((a, b) => a + b, 0), EXPECT[st].pop);
    assert.strictEqual(meta.seats, EXPECT[st].seats);
  });
  test(st + ": block graph is connected", () => {
    const g = RE.buildGraph(loaded[st].graph);
    const seen = new Uint8Array(g.n); const q = [0]; seen[0] = 1; let c = 1;
    while (q.length) { const x = q.pop(); for (let j = g.start[x]; j < g.start[x + 1]; j++) if (!seen[g.nbr[j]]) { seen[g.nbr[j]] = 1; c++; q.push(g.nbr[j]); } }
    assert.strictEqual(c, g.n);
  });
  test(st + ": block vote estimates add up to the 2024 precinct results", () => {
    const { meta, graph } = loaded[st];
    const dem = graph.dem.reduce((a, b) => a + b, 0), rep = graph.rep.reduce((a, b) => a + b, 0);
    const pd = meta.precincts.dem.reduce((a, b) => a + b, 0), pr = meta.precincts.rep.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(dem - pd) / pd < 1e-4 && Math.abs(rep - pr) / pr < 1e-4, dem + " / " + pd);
    assert.ok(Math.abs(dem / (dem + rep) - EXPECT[st].share) < 0.003);
  });
  test(st + ": every election's block votes add up to its statewide totals; composite is their average", () => {
    const { meta, A } = loaded[st];
    const list = RE.electionList(meta);
    assert.deepStrictEqual(list.map((e) => e.key), ["2024", "2020", "2016", "2012", "2008", "2004", "2000"]);
    let cd = 0, cr = 0;
    for (const e of list) {
      const v = RE.electionVotes(meta, A, e.key);
      let d = 0, r = 0;
      for (let u = 0; u < meta.n; u++) { d += v.dem[u]; r += v.rep[u]; }
      const t = meta.elections[e.key].totals;
      assert.ok(Math.abs(d - t[0]) / t[0] < 0.01 && Math.abs(r - t[1]) / t[1] < 0.01, e.key + ": " + d + "/" + t[0] + " " + r + "/" + t[1]);
      cd += d; cr += r;
    }
    const c = RE.electionVotes(meta, A, "composite");
    let d = 0, r = 0;
    for (let u = 0; u < meta.n; u++) { d += c.dem[u]; r += c.rep[u]; }
    assert.ok(Math.abs(d - cd / list.length) / d < 1e-6 && Math.abs(r - cr / list.length) / r < 1e-6);
  });
  test(st + ": map images cover every populated block and the tiles exist", () => {
    const { meta } = loaded[st];
    const R = meta.raster;
    const over = unpack("i32", R.overview.data);
    assert.strictEqual(over.length, R.overview.w * R.overview.h);
    for (const t of R.detail.tiles) {
      const r = Math.floor(t / R.detail.cols), c = t % R.detail.cols;
      assert.ok(fs.existsSync(path.join(__dirname, "..", "data", "redistricting", st.toLowerCase(), "t" + r + "_" + c + ".js")), "tile " + r + "," + c);
    }
  });
}

// Independent check from the raw census data: within each district, land blocks
// connect through land borders, plus the links for land cut off by water. No other
// crossing of water counts.
function landContiguous(st, blockAssign, k) {
  const { meta, A } = loaded[st];
  const n = meta.n, parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const join = (a, b) => { if (A.water[a] || A.water[b] || blockAssign[a] !== blockAssign[b]) return; parent[find(a)] = find(b); };
  let e = 0;
  for (let u = 0; u < n; u++) for (let j = 0; j < A.deg[u]; j++, e++) join(u, u + A.dv[e]); // includes old zero-length island links
  const br = meta.landBridges;
  for (let i = 0; i < br.length; i += 2) join(br[i], br[i + 1]);
  const roots = new Array(k).fill(null).map(() => new Set());
  for (let u = 0; u < n; u++) if (!A.water[u]) roots[blockAssign[u]].add(find(u));
  if (!roots.every((r) => r.size === 1)) return false;
  // stricter: on each land mass, each district is a single piece over land
  // (no part of a district stranded inside another, reachable only across water)
  const mp = new Int32Array(n), lp = new Int32Array(n);
  for (let i = 0; i < n; i++) { mp[i] = i; lp[i] = i; }
  const f2 = (p, x) => { while (p[x] !== x) { p[x] = p[p[x]]; x = p[x]; } return x; };
  e = 0;
  for (let u = 0; u < n; u++) for (let j = 0; j < A.deg[u]; j++, e++) {
    const v = u + A.dv[e];
    if (A.water[u] || A.water[v] || A.elen[e] === 0) continue;
    mp[f2(mp, u)] = f2(mp, v);
    if (blockAssign[u] === blockAssign[v]) lp[f2(lp, u)] = f2(lp, v);
  }
  const piece = new Map();
  for (let u = 0; u < n; u++) {
    if (A.water[u]) continue;
    const key = blockAssign[u] + "|" + f2(mp, u), p = f2(lp, u);
    if (!piece.has(key)) piece.set(key, p); else if (piece.get(key) !== p) return false;
  }
  return true;
}

// Independent check from the raw census data: sliver blocks (under 30 m wide on
// average: road and rail strips) never hold a district together on the same piece
// of solid land. They may still carry it across to other land when they are the
// only land in between (a river crossing). Returns the number of violations.
function noSliverLinks(st, blockAssign) {
  const { meta, A } = loaded[st];
  const n = meta.n, per = Float64Array.from(A.ext, Number);
  let e = 0;
  for (let u = 0; u < n; u++) for (let j = 0; j < A.deg[u]; j++, e++) { const v = u + A.dv[e]; per[u] += A.elen[e]; per[v] += A.elen[e]; }
  const land = (u) => !A.water[u];
  const solid = (u) => land(u) && per[u] > 0 && (200 * A.area[u]) / per[u] >= 30;
  const mk = () => { const p = new Int32Array(n); for (let i = 0; i < n; i++) p[i] = i; return p; };
  const mp = mk(), dp = mk(), sg = mk();
  const f = (p, x) => { while (p[x] !== x) { p[x] = p[p[x]]; x = p[x]; } return x; };
  const nb = [];
  e = 0;
  for (let u = 0; u < n; u++) for (let j = 0; j < A.deg[u]; j++, e++) {
    const v = u + A.dv[e];
    if (A.elen[e] === 0 || !land(u) || !land(v)) continue;
    if (solid(u) && solid(v)) { mp[f(mp, u)] = f(mp, v); if (blockAssign[u] === blockAssign[v]) dp[f(dp, u)] = f(dp, v); }
    else if (blockAssign[u] === blockAssign[v]) { if (!solid(u) && !solid(v)) sg[f(sg, u)] = f(sg, v); else nb.push(solid(u) ? [v, u] : [u, v]); }
  }
  // each group of same-district slivers joins solid land of that district only
  // across different pieces of solid land
  const touch = new Map();
  for (const [s0, b] of nb) { const g = f(sg, s0); if (!touch.has(g)) touch.set(g, []); touch.get(g).push(b); }
  for (const bs of touch.values()) {
    const byMass = new Map();
    for (const b of bs) { const m = f(mp, b); if (!byMass.has(m)) byMass.set(m, b); }
    for (const b of bs) for (const [m, c] of byMass) if (m !== f(mp, b)) dp[f(dp, b)] = f(dp, c);
  }
  // pieces of a district on one piece of solid land, beyond the first
  const first = new Map(), extra = new Set();
  for (let u = 0; u < n; u++) {
    if (!solid(u)) continue;
    const key = blockAssign[u] + "|" + f(mp, u), p = f(dp, u);
    if (!first.has(key)) first.set(key, p); else if (first.get(key) !== p) extra.add(p);
  }
  return extra.size;
}

test("PA: a quick real run gives districts connected over land, within ±0.1%", () => {
  const { graph } = loaded.PA;
  const g = RE.buildGraph(graph);
  const p = RE.createPipeline(g, graph.group, { k: 17, mode: "proportional", margin: 0, tol: 0.001, seed: 2, searchSteps: 4000, coarsePolishSteps: 30000, finePolishSteps: 100000 });
  p.init();
  while (!p.run(5000));
  const r = p.report(true);
  assert.ok(r.contiguity.ok);
  assert.ok(r.maxDev <= 0.001 + 1e-9, String(r.maxDev));
  const blocks = RE.expandAssign(graph, p.assignment());
  assert.ok(landContiguous("PA", blocks, 17), "land-only contiguity");
  assert.strictEqual(noSliverLinks("PA", blocks), 0, "no district held together by sliver blocks");
  assert.ok(r.meanPP > 0.1 && r.meanPP < 1, "compactness in a sane range: " + r.meanPP);
});

test("MI: districts connect over land; the Upper Peninsula only through its water link", () => {
  const { graph } = loaded.MI;
  const g = RE.buildGraph(graph);
  const p = RE.createPipeline(g, graph.group, { k: 13, mode: "neutral", tol: 0.005, seed: 3, searchSteps: 2000, coarsePolishSteps: 20000, finePolishSteps: 50000 });
  p.init();
  while (!p.run(5000));
  assert.ok(p.report(true).contiguity.ok);
  const blocks = RE.expandAssign(graph, p.assignment());
  assert.ok(landContiguous("MI", blocks, 13));
  assert.strictEqual(noSliverLinks("MI", blocks), 0, "no district held together by sliver blocks");
});

test("IA, required counties: few splits, contiguous over land, no new splits after the split stage", () => {
  const { meta, A, graph } = loaded.IA;
  const g = RE.buildGraph(graph);
  const p = RE.createPipeline(g, graph.group, { k: 4, mode: "neutral", tol: 0.005, seed: 1, searchSteps: 8000, coarsePolishSteps: 10 * meta.precincts.id.length, finePolishSteps: Math.round(0.5 * graph.n), countyRequired: true });
  p.init();
  let afterSplit = -1;
  while (!p.run(2000)) { if (afterSplit < 0 && (p.stage === "refine" || p.stage === "block")) afterSplit = p._engines.engB.report(false).countySplits; }
  const r = p.report(true);
  assert.ok(r.contiguity.ok);
  assert.ok(r.maxDev <= 0.005 + 1e-9, String(r.maxDev));
  assert.ok(r.splitCounties <= 3, "split counties: " + r.splitCounties + " (4 districts usually need at most 3)");
  assert.ok(r.countySplits <= afterSplit, "county pieces went up after the split stage: " + afterSplit + " -> " + r.countySplits);
  const blocks = RE.expandAssign(graph, p.assignment());
  assert.ok(landContiguous("IA", blocks, 4), "land-only contiguity, block by block");
  // independent count from the census blocks: counties whose people live in more than one district
  const seen = new Map(), split = new Set();
  for (let u = 0; u < meta.n; u++) { if (!A.pop[u]) continue; const c = A.county[u]; if (!seen.has(c)) seen.set(c, blocks[u]); else if (seen.get(c) !== blocks[u]) split.add(c); }
  assert.ok(split.size <= r.splitCounties, "populated split counties " + split.size + " vs engine " + r.splitCounties);
});

test("NV, required counties: Clark County holds as many whole districts as fit (2), the rest joins one outside", () => {
  const { meta, A, graph } = loaded.NV;
  const g = RE.buildGraph(graph);
  const p = RE.createPipeline(g, graph.group, { k: 4, mode: "neutral", tol: 0.005, seed: 1, searchSteps: 8000, coarsePolishSteps: 10 * meta.precincts.id.length, finePolishSteps: Math.round(0.5 * graph.n), countyRequired: true, countyWeight: 1.5 });
  p.init();
  while (!p.run(2000));
  const r = p.report(true);
  assert.ok(r.contiguity.ok && r.maxDev <= 0.005 + 1e-9, String(r.maxDev));
  const clark = meta.counties.findIndex((c) => c.name === "Clark County");
  assert.deepStrictEqual(r.inside.map((x) => [x.county, x.need, x.got]), [[clark, 2, 2]]);
  // independent count from the census blocks: districts whose residents all live in Clark
  const blocks = RE.expandAssign(graph, p.assignment());
  const inC = new Float64Array(4), tot = new Float64Array(4);
  for (let u = 0; u < meta.n; u++) { tot[blocks[u]] += A.pop[u]; if (A.county[u] === clark) inC[blocks[u]] += A.pop[u]; }
  let whole = 0, partial = 0;
  for (let d = 0; d < 4; d++) { if (inC[d] === tot[d]) whole++; else if (inC[d] > 0) partial++; }
  assert.strictEqual(whole, 2, "districts entirely in Clark");
  assert.strictEqual(partial, 1, "districts with only part of Clark");
});

test("TX: keeps balancing until every district is within ±0.001% (about ±7 people)", () => {
  const { graph } = loaded.TX;
  const g = RE.buildGraph(graph);
  const p = RE.createPipeline(g, graph.group, { k: 38, mode: "maxR", margin: 0, tol: 0.00001, seed: 1, searchSteps: 4000, coarsePolishSteps: 30000, finePolishSteps: 100000 });
  p.init();
  while (!p.run(5000));
  const r = p.report(true);
  assert.ok(r.maxDev <= 0.00001 + 1e-12, "worst district ±" + (100 * r.maxDev).toFixed(4) + "%");
  assert.ok(r.contiguity.ok);
  assert.ok(!r.notes.some((x) => /Couldn't reach/.test(x)), r.notes.join(" "));
});

console.log("\n" + passed + " passed" + (process.exitCode ? ", some FAILED" : ""));
