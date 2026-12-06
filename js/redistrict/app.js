/* Redistricting simulator page: settings, data loading, worker lifecycle, map + results. */
(function () {
  "use strict";

  const STATES = {
    TX: { name: "Texas", seats: 38 }, CA: { name: "California", seats: 52 }, FL: { name: "Florida", seats: 28 },
    PA: { name: "Pennsylvania", seats: 17 }, NC: { name: "North Carolina", seats: 14 }, MI: { name: "Michigan", seats: 13 },
    VA: { name: "Virginia", seats: 11 }, OH: { name: "Ohio", seats: 15 }, GA: { name: "Georgia", seats: 14 },
    WI: { name: "Wisconsin", seats: 8 }, NV: { name: "Nevada", seats: 4 },
    AZ: { name: "Arizona", seats: 9 }, NY: { name: "New York", seats: 26 }, IL: { name: "Illinois", seats: 17 },
    MN: { name: "Minnesota", seats: 8 }, CO: { name: "Colorado", seats: 8 }, OR: { name: "Oregon", seats: 6 },
    WA: { name: "Washington", seats: 10 }, NH: { name: "New Hampshire", seats: 2 },
    MD: { name: "Maryland", seats: 8 }, MA: { name: "Massachusetts", seats: 9 }, NJ: { name: "New Jersey", seats: 12 },
    TN: { name: "Tennessee", seats: 9 }, IN: { name: "Indiana", seats: 9 }, MO: { name: "Missouri", seats: 8 },
    SC: { name: "South Carolina", seats: 7 }, AL: { name: "Alabama", seats: 7 }, MT: { name: "Montana", seats: 2 },
    KY: { name: "Kentucky", seats: 6 }, LA: { name: "Louisiana", seats: 6 }, IA: { name: "Iowa", seats: 4 },
    WV: { name: "West Virginia", seats: 2 }, NM: { name: "New Mexico", seats: 3 },
    MS: { name: "Mississippi", seats: 4 },
    CT: { name: "Connecticut", seats: 5 }, AR: { name: "Arkansas", seats: 4 }, KS: { name: "Kansas", seats: 4 },
    UT: { name: "Utah", seats: 4 }, NE: { name: "Nebraska", seats: 3 }, HI: { name: "Hawaii", seats: 2 },
    ID: { name: "Idaho", seats: 2 }, ME: { name: "Maine", seats: 2 }, RI: { name: "Rhode Island", seats: 2 },
  };
  // steps for the partisan search; polishing steps per precinct (first stage) and per block (second stage)
  const EFFORT = {
    quick: { search: 8000, coarsePer: 10, finePer: 0.5 },
    standard: { search: 25000, coarsePer: 30, finePer: 2 },
    thorough: { search: 80000, coarsePer: 80, finePer: 6 },
  };
  // Categorical slots for district identity (validated palette, light / dark steps).
  const CAT_LIGHT = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];
  const CAT_DARK = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"];
  // Diverging lean bins (margin in points, Dem minus Rep).
  const LEAN = [
    { min: 30, color: "#184f95", label: "D +30" },
    { min: 15, color: "#2a78d6", label: "D +15" },
    { min: 5, color: "#6da7ec", label: "D +5" },
    { min: 1, color: "#b7d3f6", label: "D +1" },
    { min: -1, color: "var(--lean-mid)", label: "toss-up" },
    { min: -5, color: "#f6c0bb", label: "R +1" },
    { min: -15, color: "#ec8a82", label: "R +5" },
    { min: -30, color: "#d9473f", label: "R +15" },
    { min: -Infinity, color: "#9c2a23", label: "R +30" },
  ];
  const TYPES = { u8: Uint8Array, u32: Uint32Array, i32: Int32Array, u16: Uint16Array, f32: Float32Array, d32: Int32Array };

  const $ = (id) => document.getElementById(id);
  const el = {
    form: $("rd-form"), statline: $("rd-statline"), k: $("rd-k"), kReset: $("rd-k-reset"), kHint: $("rd-k-hint"),
    election: $("rd-election"), electionHint: $("rd-election-hint"), chartSub: $("rd-chart-sub"),
    exactField: $("rd-exact-field"), exactOn: $("rd-exact-on"), exact: $("rd-exact"), exactOut: $("rd-exact-out"), exactWrap: $("rd-exact-wrap"), exactHint: $("rd-exact-hint"),
    curveField: $("rd-curve-field"), rangeNote: $("rd-curve-range-note"), targetField: $("rd-target-field"), target: $("rd-target"), targetOut: $("rd-target-out"), targetOf: $("rd-target-of"),
    marginField: $("rd-margin-field"), margin: $("rd-margin"), marginOut: $("rd-margin-out"), marginLabel: $("rd-margin-label"), marginHint: $("rd-margin-hint"),
    tol: $("rd-tol"), county: $("rd-county"), countyHint: $("rd-county-hint"), effort: $("rd-effort"), seed: $("rd-seed"), seedClear: $("rd-seed-clear"),
    run: $("rd-run"), pause: $("rd-pause"), skip: $("rd-skip"),
    canvas: $("rd-map"), tip: $("rd-tip"), loading: $("rd-loading"), legend: $("rd-legend"),
    phases: $("rd-phases"), bar: $("rd-progress-bar"), statusText: $("rd-status-text"),
    results: $("rd-results"), tiles: $("rd-tiles"), chart: $("rd-chart"), sv: $("rd-sv"), svTip: $("rd-sv-tip"), svLegendWindow: $("rd-sv-legend-window"), legendTarget: $("rd-legend-target"), tbody: document.querySelector("#rd-table tbody"), notes: $("rd-notes"),
    majField: $("rd-maj-field"), counties: $("rd-counties"), demo: $("rd-demo"), colorDemoWrap: $("rd-color-demo-wrap"), table: $("rd-table"), minpp: $("rd-minpp"), minppOut: $("rd-minpp-out"), csv: $("rd-csv"), json: $("rd-json"), png: $("rd-png"),
    superOn: $("rd-super"), live: $("rd-live"), liveWrap: $("rd-live-wrap"),
    apply: $("rd-apply"), applyHint: $("rd-apply-hint"),
  };

  const S = {
    st: null, D: null, map: null, worker: null, running: false, paused: false,
    assign: null, report: null, colorMode: "precinct", prevDistColor: [],
    hoverDistrict: -1, lastDraw: 0, seedUsed: null, workerUrl: null, opts: null,
  };

  // ---------- helpers ----------
  const fmt = (x) => Math.round(x).toLocaleString("en-US");
  const pct = (x, d = 1) => (x * 100).toFixed(d) + "%";
  function marginText(m) { // m = D share - R share, in points
    const a = Math.abs(m);
    if (a < 0.05) return "even";
    return (m > 0 ? "D+" : "R+") + a.toFixed(1);
  }
  function leanIndex(m) { for (let i = 0; i < LEAN.length; i++) if (m >= LEAN[i].min) return i; return LEAN.length - 1; }
  function leanColor(m) { return LEAN[leanIndex(m)].color; }

  // ---------- demographics (voting-age population) ----------
  // show or hide everything demographic; switch the map to "Largest group" when turned on
  function syncDemo(changed) {
    const ok = hasDemo();
    el.demo.disabled = !ok;
    el.demo.parentElement.title = ok ? "Voting-age population: Hispanic (any race), and non-Hispanic White, Black and Asian" : "No demographic data for this state yet";
    const on = ok && el.demo.checked;
    el.colorDemoWrap.hidden = !on;
    if (changed) {
      if (on) { S.colorBeforeDemo = S.colorMode; setColorMode("demo"); }
      else if (S.colorMode === "demo") {
        const prev = S.colorBeforeDemo && S.colorBeforeDemo !== "demo" ? S.colorBeforeDemo : "lean";
        setColorMode(S.assign ? (prev === "precinct" ? "lean" : prev) : "precinct");
      }
    } else if (!on && S.colorMode === "demo") setColorMode(S.assign ? "lean" : "precinct");
    if (S.report) renderResults();
  }
  // Hispanic of any race; White, Black and Asian are non-Hispanic. Black and Asian
  // count anyone who reports that race at all (alone or with another race), as courts
  // do; someone reporting both counts in both, so the shares can top 100% slightly.
  const DEMO = [
    { key: "vapW", name: "White", slot: 6 },
    { key: "vapB", name: "Black", slot: 1 },
    { key: "vapH", name: "Hispanic", slot: 2 },
    { key: "vapA", name: "Asian", slot: 3 },
  ];
  function hasDemo() { return !!(S.D && S.D.A.vap); }
  function demoOn() { return hasDemo() && el.demo.checked; }
  // per-district sums over census blocks: [{ vap, vapW, vapB, vapH, vapA }]
  function districtDemo(k) {
    const A = S.D.A, a = S.assign, out = [];
    for (let d = 0; d < k; d++) out.push({ vap: 0, vapW: 0, vapB: 0, vapH: 0, vapA: 0 });
    if (!a) return out;
    for (let u = 0; u < S.D.n; u++) {
      const o = out[a[u]];
      if (!o) continue;
      o.vap += A.vap[u]; o.vapW += A.vapW[u]; o.vapB += A.vapB[u]; o.vapH += A.vapH[u]; o.vapA += A.vapA[u];
    }
    return out;
  }
  // largest group and its share of adults
  function largestGroup(o) {
    let best = 0;
    for (let g = 1; g < DEMO.length; g++) if (o[DEMO[g].key] > o[DEMO[best].key]) best = g;
    return { g: best, share: o.vap > 0 ? o[DEMO[best].key] / o.vap : 0 };
  }
  // the group's color, lighter when its share is smaller: under 50%, 50-75%, 75%+
  function mixHex(hex, bg, t) {
    const c = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const a = c(hex), b = c(bg);
    return "rgb(" + a.map((x, i) => Math.round(b[i] + (x - b[i]) * t)).join(",") + ")";
  }
  function demoColor(g, share) {
    const cat = (isDark() ? CAT_DARK : CAT_LIGHT)[DEMO[g].slot];
    const bg = isDark() ? "#1d1c1a" : "#ffffff";
    return mixHex(cat, bg, share >= 0.75 ? 1 : share >= 0.5 ? 0.68 : 0.38);
  }
  function demoShares(o) { return DEMO.map((x) => (o.vap > 0 ? o[x.key] / o.vap : 0)); }
  function isDark() {
    const t = document.documentElement.getAttribute("data-theme");
    if (t) return t === "dark";
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function resolveVar(c) { return c.startsWith("var(") ? getComputedStyle(el.canvas).getPropertyValue(c.slice(4, -1)).trim() : c; }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  // ---------- decoding ----------
  function b64bytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function inflate(b64) {
    const stream = new Blob([b64bytes(b64)]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Response(stream).arrayBuffer();
  }
  async function unpack(type, b64) {
    const a = new TYPES[type](await inflate(b64));
    if (type === "d32") for (let i = 1; i < a.length; i++) a[i] += a[i - 1];
    return a;
  }
  // id images are row-delta coded
  async function unpackIds(b64, w) {
    const a = new Uint32Array(await inflate(b64));
    for (let i = 0; i < a.length; i++) if (i % w) a[i] = (a[i] + a[i - 1]) >>> 0;
    return a;
  }

  // ---------- loading data ----------
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  async function loadState(st) {
    stopWorker();
    S.st = st;
    S.assign = null; S.report = null; S.landAssign = null; S.liveAssign = null; S.liveReport = null; S.best = null;
    el.results.hidden = true;
    syncApply();
    el.run.disabled = true;
    el.loading.hidden = false;
    el.loading.innerHTML = '<span class="mono">loading ' + STATES[st].name + ' census blocks…</span>';
    el.statline.textContent = "Loading census blocks…";
    setStatus("idle", 0, "Loading " + STATES[st].name + "…");
    try {
      if (!(window.REDISTRICT_DATA && window.REDISTRICT_DATA[st])) await loadScript("data/redistricting/" + st.toLowerCase() + ".js?v=20261206b");
      if (S.st !== st) return;
      el.loading.innerHTML = '<span class="mono">unpacking…</span>';
      const meta = window.REDISTRICT_DATA[st];
      const names = Object.keys(meta.arrays);
      const arrs = await Promise.all(names.map((k) => unpack(meta.arrays[k][0], meta.arrays[k][1])));
      const A = {};
      names.forEach((k, i) => { A[k] = arrs[i]; });
      const overview = await unpackIds(meta.raster.overview.data, meta.raster.overview.w);
      if (S.st !== st) return;
      onData(st, meta, A, overview);
    } catch (err) {
      el.loading.innerHTML = '<span class="mono">Couldn\'t load the census data (' + escapeHtml(err && err.message || err) + '). This page needs a recent Chrome, Edge, Firefox, or Safari.</span>';
    }
  }

  // required counties: districts drawn entirely inside each county bigger than a district
  function insideShort(r) { return (r.inside || []).reduce((a, x) => a + Math.max(0, x.need - x.got), 0); }
  function insideNote(r) {
    const ins = r.inside;
    if (!ins || !ins.length) return "";
    const counties = S.D.meta.counties;
    return " Districts entirely inside: " + ins.map((x) => escapeHtml(counties[x.county].name) + " " + x.got + (x.got < x.need ? " of " + x.need : "")).join(", ") + ".";
  }
  // ---------- elections ----------
  // names for the selected election ("composite" averages every election)
  function cand() { return (S.D && S.D.cand) || { dem: "Harris", rep: "Trump", key: "2024", label: "2024" }; }
  function fillElections(meta) {
    const list = window.RedistrictEngine.electionList(meta);
    el.election.innerHTML = list.map((e) => '<option value="' + e.key + '">' + e.key + " · " + escapeHtml(e.dem) + " vs. " + escapeHtml(e.rep) + (e.method === "county" ? " (county results)" : "") + "</option>").join("") +
      (list.length > 1 ? '<option value="composite">Composite · average of all ' + list.length + "</option>" : "");
    const want = S.election || "2024";
    el.election.value = [...el.election.options].some((o) => o.value === want) ? want : "2024";
  }
  // block votes, the engine graph and the statewide numbers for the selected election
  function applyElection() {
    const D = S.D, meta = D.meta, A = D.A, RE = window.RedistrictEngine;
    const key = el.election.value || "2024";
    S.election = key;
    const votes = RE.electionVotes(meta, A, key);
    D.graph = RE.prepareGraph(meta, A, votes);
    let dem = 0, rep = 0;
    for (let u = 0; u < meta.n; u++) { dem += votes.dem[u]; rep += votes.rep[u]; }
    D.share = dem / (dem + rep);
    // lean of each block's area: its precinct in 2024 and 2020, its precinct's 2024
    // pattern scaled to its county's result in county-based years
    const bm = new Float32Array(meta.n);
    for (let u = 0; u < meta.n; u++) { const t = votes.dem[u] + votes.rep[u]; bm[u] = t > 0 ? (100 * (votes.dem[u] - votes.rep[u])) / t : 0; }
    D.bmargin = bm;
    const list = RE.electionList(meta), e = list.find((x) => x.key === key);
    D.cand = key === "composite" ? { dem: "Democratic", rep: "Republican", key, label: "Composite", method: "composite" } : { dem: e.dem, rep: e.rep, key, label: key, method: e.method };
    el.electionHint.textContent = key === "composite"
      ? "Each block's Democratic and Republican votes averaged over " + list.map((x) => x.key).sort().join(", ") + "."
      : (e.source ? e.source.charAt(0).toUpperCase() + e.source.slice(1) + "." : "");
    el.chartSub.textContent = (key === "composite" ? "Composite of " + list.length + " presidential elections" : key + " presidential") + ", two-party, weakest to strongest Democratic district";
    syncRangeNote(meta.name, D.share);
    const c = D.cand;
    el.statline.innerHTML = "<strong>" + escapeHtml(meta.name) + "</strong>: " + fmt(meta.n) + " census blocks · " + fmt(D.pop) + " people<br>" + escapeHtml(c.label) + ": " + escapeHtml(c.dem) + " " + pct(D.share) + " · " + escapeHtml(c.rep) + " " + pct(1 - D.share) + " (two-party)";
  }
  function onElectionChange() {
    if (!S.D) return;
    // a new vote set means a new map: the one on screen was scored on the old votes
    stopWorker();
    S.assign = null; S.report = null; S.landAssign = null; S.liveAssign = null; S.liveReport = null; S.best = null;
    el.results.hidden = true;
    applyElection();
    syncK();
    syncApply();
    setColorMode(demoOn() ? "demo" : "precinct");
    setStatus("idle", 0, "Showing " + escapeHtml(cand().label === "Composite" ? "the composite" : cand().label + " results") + ". Pick your settings and press <strong>Draw the map</strong>.");
  }

  function onData(st, meta, A, overview) {
    let pop = 0, populated = 0;
    for (let u = 0; u < meta.n; u++) { pop += A.pop[u]; if (A.pop[u] > 0) populated++; }
    const np = meta.precincts.id.length;
    S.D = { meta, A, overview, raster: meta.raster, graph: null, n: meta.n, pop, populated, share: 0.5, np, colors: new Uint32Array(meta.n) };
    fillElections(meta);
    applyElection();
    if (A.vap) {
      const t = { vap: 0, vapW: 0, vapB: 0, vapH: 0, vapA: 0 };
      for (let u = 0; u < meta.n; u++) { t.vap += A.vap[u]; t.vapW += A.vapW[u]; t.vapB += A.vapB[u]; t.vapH += A.vapH[u]; t.vapA += A.vapA[u]; }
      S.D.demoTotals = t;
    }
    el.k.value = meta.seats;
    el.target.dataset.touched = "";
    syncK();
    // fresh canvas (drops old listeners)
    const fresh = el.canvas.cloneNode(false);
    el.canvas.replaceWith(fresh);
    el.canvas = fresh;
    window.REDISTRICT_TILE = function (tst, r, c, b64) {
      if (tst !== S.st || !S.map) return;
      unpackIds(b64, meta.raster.detail.tile).then((ids) => { if (tst === S.st && S.map) S.map.addTile(r, c, ids); });
    };
    S.map = new window.RedistrictMap(el.canvas, { raster: meta.raster, overview, water: A.water, county: A.county }, {
      onHover: onHover,
      loadTile: (r, c) => loadScript("data/redistricting/" + st.toLowerCase() + "/t" + r + "_" + c + ".js").catch(() => {}),
    });
    S.map.showCounties = el.counties.checked;
    el.loading.hidden = true;
    el.run.disabled = false;
    setColorMode("precinct");
    syncDemo(false);
    if (demoOn()) setColorMode("demo");
    setStatus("idle", 0, "Showing " + (cand().label === "Composite" ? "the composite" : cand().label + " results") + " by precinct. Pick your settings and press <strong>Draw the map</strong>.");
  }

  // ---------- settings ----------
  function mode() { return el.form.elements.mode.value; }
  function kValue() {
    let k = parseInt(el.k.value, 10);
    if (!(k >= 2)) k = 2;
    if (S.D && k > S.D.populated) k = S.D.populated;
    return k;
  }
  // fair share of majority districts: the group's share of adults times the number of
  // districts; "up to" is the most there could be if every district it holds sat
  // just over 50% (twice its share, capped at the number of districts)
  const MAJ = [["W", "vapW"], ["B", "vapB"], ["H", "vapH"], ["A", "vapA"]];
  function fairShares(k) {
    const t = S.D && S.D.demoTotals;
    if (!t || !t.vap) return null;
    return MAJ.map(([g, key]) => { const sh = t[key] / t.vap; return { g, share: sh, fair: sh * k, round: Math.round(sh * k), most: Math.min(k, Math.floor(2 * sh * k + 1e-9)) }; });
  }
  function syncMajority() {
    const k = kValue(), fs = fairShares(k);
    el.majField.hidden = !fs;
    if (!fs) return;
    for (const f of fs) {
      const inp = $("rd-maj-" + f.g);
      inp.max = k;
      if (+inp.value > k) inp.value = k;
      $("rd-maj-" + f.g + "-fair").textContent = "fair share " + f.round + " (" + pct(f.share) + " × " + k + " = " + f.fair.toFixed(1) + ")";
    }
  }
  // what counts as a group's district: "plurality" (largest share) or "majority" (over 50%)
  function majRule() { return el.form.elements.majrule.value === "majority" ? "majority" : "plurality"; }
  function syncMajRule() {
    $("rd-majrule-hint").textContent = majRule() === "majority"
      ? "Target number of districts where each group is more than 50% of adults (voting-age population)."
      : "Target number of districts where each group is the largest group among adults (voting-age population), by any share.";
  }
  function minMajority(k) {
    const o = {};
    for (const [g] of MAJ) o[g] = Math.max(0, Math.min(k, Math.round(+$("rd-maj-" + g).value || 0)));
    return o;
  }
  function syncK() {
    if (!S.D) return;
    syncMajority();
    const real = S.D.meta.seats;
    const k = kValue();
    const ideal = S.D.pop / k;
    let hint = (k === real ? "Real number of U.S. House seats. " : "Real count: " + real + ". ") + "Ideal district: " + fmt(ideal) + " people.";
    if (k >= 500) hint += " Lots of districts: expect a slower run.";
    el.kHint.textContent = hint;
    el.target.max = k;
    if (+el.target.value > k) el.target.value = k;
    if (!el.target.dataset.touched) el.target.value = Math.round(k * S.D.share);
    syncTarget();
    el.exact.max = k;
    if (+el.exact.value > k) el.exact.value = k;
    if (!el.exact.dataset.touched) el.exact.value = Math.round(k * (mode() === "liftR" ? 1 - S.D.share : S.D.share));
    syncExact();
    // show the tolerance in people
    for (const o of el.tol.options) {
      if (o.value === "exact") continue;
      const t = +o.value;
      const people = Math.max(1, Math.round(ideal * t));
      o.textContent = "±" + +(t * 100).toPrecision(2) + "% (±" + fmt(people) + " " + (people === 1 ? "person" : "people") + ")" + (o.dataset.note ? " " + o.dataset.note : "");
    }
    syncApply();
  }
  function syncTarget() {
    const k = +el.target.max, d = +el.target.value;
    el.targetOut.textContent = d + " D – " + (k - d) + " R";
    el.targetOf.textContent = "of " + k;
  }
  // exact seat split for the lift modes: the favored party's seats
  function syncExact() {
    const k = +el.exact.max, v = +el.exact.value, R = mode() === "liftR";
    el.exactOut.textContent = R ? (k - v) + " D – " + v + " R" : v + " D – " + (k - v) + " R";
    el.exactWrap.hidden = el.exactHint.hidden = !el.exactOn.checked;
  }
  function syncMode() {
    const m = mode();
    el.exactField.hidden = m !== "liftD" && m !== "liftR";
    if (S.D && !el.exact.dataset.touched) el.exact.value = Math.round(+el.exact.max * (m === "liftR" ? 1 - S.D.share : S.D.share));
    syncExact();
    el.targetField.hidden = m !== "target";
    el.curveField.hidden = m !== "proportional";
    el.marginField.hidden = m === "neutral" || m === "proportional";
    const lift = m === "liftD" || m === "liftR";
    if (m === "competitive") {
      el.marginLabel.textContent = "Toss-up range";
      el.marginHint.textContent = "A district counts as competitive if its margin in the selected election is within this many points.";
      if (!el.margin.dataset.compTouched) el.margin.value = 5;
    } else if (lift) {
      el.marginLabel.textContent = "Safe-seat floor";
      el.marginHint.textContent = "0 = most wins of any size. Above 0: first as many seats as possible won by at least this many points (selected election); then, with that many locked, the weakest of them is made as strong as it can be, then the next weakest without lowering it, and so on, never dropping below the floor.";
      if (!el.margin.dataset.touched) el.margin.value = 0;
    } else {
      const gerry = m === "maxD" || m === "maxR";
      el.marginLabel.textContent = gerry ? "Safe-seat floor" : "Safe-seat margin";
      el.marginHint.textContent = gerry
        ? "First, as many districts as possible won by at least this many points (selected election). Then, with those locked, as many narrower wins as possible. Then every other district, best first, is pushed as close to this floor as it will go, without giving up a seat. Safe seats can give up surplus votes along the way, but never drop below the floor."
        : "A seat only counts if the winner leads by at least this many points in the selected presidential vote. 0 = any win.";
      if (!el.margin.dataset.touched) el.margin.value = 3;
    }
    syncMargin();
  }
  function syncMargin() {
    const v = +el.margin.value;
    el.marginOut.textContent = mode() === "competitive" ? "±" + v + " pts" : v === 0 ? "any win" : v + "+ pts";
  }

  function buildOpts() {
    const k = kValue();
    el.k.value = k;
    const ef = EFFORT[el.effort.value] || EFFORT.standard;
    let seed = parseInt(el.seed.value, 10);
    if (!Number.isFinite(seed)) seed = Math.floor(Math.random() * 1e9);
    S.seedUsed = seed;
    const m = mode();
    return {
      k, mode: m, seed, effort: el.effort.value, curve: el.form.elements.curve.value, curveShift: 0.5 - window.RedistrictEngine.usShare(S.election || "2024"),
      minPP: +el.minpp.value,
      minMajority: S.D && S.D.demoTotals ? minMajority(k) : null,
      majorityRule: majRule(),
      compact: +el.minpp.value > 0,
      endless: el.superOn.checked,
      // exact: every district within 1 person of the ideal (the ideal is rarely a whole
      // number, so in practice each district is the ideal rounded down or up)
      tol: el.tol.value === "exact" ? (1.5 - 2e-6) / (S.D.pop / k) : +el.tol.value,
      exactPop: el.tol.value === "exact",
      targetD: Math.min(k, +el.target.value),
      exactSeats: (m === "liftD" || m === "liftR") && el.exactOn.checked ? Math.min(k, +el.exact.value) : null,
      margin: m === "competitive" || m === "proportional" ? 0 : +el.margin.value,
      band: m === "competitive" ? +el.margin.value : 5,
      countyWeight: el.county.value === "required" ? 1.5 : +el.county.value,
      countyRequired: el.county.value === "required",
      searchSteps: ef.search,
      coarsePolishSteps: Math.round(ef.coarsePer * S.D.np),
      finePolishSteps: Math.round(ef.finePer * S.D.n),
    };
  }

  // ---------- worker ----------
  function stopWorker() {
    if (S.worker) { S.worker.terminate(); S.worker = null; }
    S.running = false; S.paused = false;
    el.pause.disabled = true; el.skip.disabled = true; el.pause.textContent = "Pause";
    el.skip.textContent = "Skip phase";
    el.run.textContent = S.landAssign ? "Start over" : "Draw the map";
    syncApply();
  }
  // "Apply to this map": rerun with the current settings, starting from the map on
  // screen. Needs the same state and number of districts.
  function syncApply() {
    const has = !!(S.D && S.landAssign && S.report);
    el.apply.hidden = !has;
    el.applyHint.hidden = !has;
    if (!has) return;
    const sameK = kValue() === S.report.k;
    el.apply.disabled = !sameK;
    el.applyHint.textContent = sameK
      ? "Change any setting above, then apply it: the run starts from the districts on the map. Start over draws a new random map instead."
      : "The number of districts changed, so this needs a fresh map: use Start over.";
  }
  function start(fromCurrent) {
    if (!S.D) return;
    const startAssign = fromCurrent && S.landAssign && S.report && kValue() === S.report.k ? Int32Array.from(S.landAssign) : null;
    stopWorker();
    const opts = buildOpts();
    if (startAssign) opts.startAssign = startAssign;
    S.opts = opts;
    if (!S.workerUrl) S.workerUrl = URL.createObjectURL(new Blob([window.RedistrictEngine.workerSource], { type: "text/javascript" }));
    const w = new Worker(S.workerUrl);
    S.worker = w;
    S.running = true;
    if (!startAssign) { S.prevDistColor = []; S.assign = null; S.landAssign = null; S.liveAssign = null; }
    S.best = null;
    el.run.textContent = "Start over";
    el.apply.disabled = true;
    el.pause.disabled = false; el.skip.disabled = false;
    el.skip.textContent = opts.endless ? "Stop & keep best" : "Skip phase";
    el.liveWrap.hidden = !opts.endless;
    setStatus("init", 0, startAssign ? "Starting from your current map with the new settings…" : "Building a random starting map…");
    if (S.colorMode === "precinct") setColorMode("lean");
    w.onmessage = (ev) => onWorker(ev.data);
    w.onerror = (e) => { setStatus("error", 0, "Something went wrong: " + escapeHtml(e.message || "worker error")); stopWorker(); };
    w.postMessage({ cmd: "init", graph: S.D.graph, opts });
  }
  function onWorker(msg) {
    if (msg.type === "error") { setStatus("error", 0, escapeHtml(msg.message)); stopWorker(); return; }
    const final = msg.type === "done";
    S.liveReport = msg.report;
    S.liveAssign = msg.assign;
    // a run that started over on a new map reports the seed it's on now
    if (msg.report && msg.report.seed != null && S.opts && !S.opts.endless) S.seedUsed = msg.report.seed;
    let fresh = false;
    if (msg.best) { S.best = msg.best; fresh = true; }
    // superthinking shows the best map so far unless you're watching the live search
    showLiveOrBest(final);
    if (msg.type === "ready") { S.worker.postMessage({ cmd: "run" }); renderLegend(); }
    const now = performance.now();
    if (final || fresh || msg.type === "ready" || msg.type === "paused" || (S.landAssign === S.liveAssign && now - S.lastDraw > 300)) {
      S.lastDraw = now;
      renderPlan();
      renderResults();
    }
    renderStatus(msg.type);
    if (final) {
      S.running = false;
      el.pause.disabled = true; el.skip.disabled = true;
      el.run.textContent = "Start over";
    }
    syncApply();
  }

  function showLiveOrBest(final) {
    if (S.opts && S.opts.endless && S.best && !final && !el.live.checked) { S.landAssign = S.best.assign; S.report = S.best.report; }
    else { S.landAssign = S.liveAssign; S.report = S.liveReport; }
    // the engine works on land; every census block (water included) follows its land block
    if (S.landAssign && S.expandedFrom !== S.landAssign) {
      S.expanded = window.RedistrictEngine.expandAssign(S.D.graph, S.landAssign, S.expanded && S.expanded.length === S.D.n ? S.expanded : null);
      S.expandedFrom = S.landAssign;
    }
    S.assign = S.landAssign ? S.expanded : null;
  }

  // ---------- status ----------
  function unitWords(stage) {
    return stage === "precinct" ? "precincts" : stage === "county" ? "whole counties" : stage === "refine" ? "whole counties, and precincts in split counties" : "census blocks";
  }
  // UI steps: balance, search, shape (precincts), refine (blocks), verify
  function uiStep(r) {
    if (!r) return "init";
    if (r.phase === "done") return "done";
    if (r.phase === "smooth") return "refine";
    if (r.stage === "precinct" || r.stage === "county" || r.stage === "refine" || !r.useCoarse) {
      if (r.phase === "final") return "refine";
      return r.phase === "shape" || r.phase === "inside" ? "balance" : r.phase;
    }
    if (r.stage === "split") return "balance";
    return "refine";
  }
  const STEP_ORDER = ["init", "balance", "search", "polish", "refine", "done"];
  function setStatus(step, progress, html) {
    const idx = STEP_ORDER.indexOf(step);
    for (const li of el.phases.children) {
      const pi = STEP_ORDER.indexOf(li.dataset.phase);
      li.classList.toggle("is-active", step === li.dataset.phase && step !== "done");
      li.classList.toggle("is-done", idx > pi || step === "done");
    }
    el.bar.style.width = Math.round(progress * 100) + "%";
    el.statusText.innerHTML = html;
  }
  function bestSummary(b) {
    const r = b.report, k = r.k, m = S.opts.mode, mg = S.opts.margin;
    let s;
    if (m === "maxD") s = r.seats.safeD + " Democratic seats" + (mg ? " (won by " + mg + "+)" : "");
    else if (m === "maxR") s = r.seats.safeR + " Republican seats" + (mg ? " (won by " + mg + "+)" : "");
    else if ((m === "liftD" || m === "liftR") && r.gerry) s = r.gerry.wins + (m === "liftD" ? " Democratic" : " Republican") + (r.gerry.floor > 0 && r.gerry.exact == null ? " seats won by " + r.gerry.floor + "+" : " wins") + ", weakest " + (m === "liftD" ? "D+" : "R+") + (r.gerry.wins ? r.gerry.margins[r.gerry.wins - 1] : 0).toFixed(1);
    else if (m === "competitive") s = r.seats.comp + " competitive seats";
    else s = r.seats.winD + " D – " + (k - r.seats.winD) + " R";
    if (m === "proportional") s += ", " + curveGap(r).toFixed(1) + " seats off the 1-for-1 line";
    if (S.opts.compact) s += ", compactness " + r.meanPP.toFixed(3);
    return s + " (cycle " + b.cycle + ")";
  }
  function renderStatus(type) {
    const r = S.opts && S.opts.endless ? S.liveReport : S.report;
    if (!r) return;
    if (S.opts.endless && r.endless) {
      const best = S.best ? bestSummary(S.best) : "none yet";
      let text;
      if (r.phase === "done") {
        const c = r.contiguity;
        text = "<strong>Stopped after " + r.endless.cycle + " cycle" + (r.endless.cycle === 1 ? "" : "s") + ".</strong> Showing the best map: " + escapeHtml(best) + ". " +
          (c && c.ok ? "All " + fmt(r.k) + " districts verified connected over land." : "Contiguity check failed.") + " <span class='muted'>seed " + S.seedUsed + "</span>";
        setStatus("done", 1, text);
      } else {
        const unit = unitWords(r.stage);
        const goalText = r.goal.text ? r.goal.text[0].toLowerCase() + r.goal.text.slice(1) : "";
        const now = type === "paused" ? "paused" : r.stage === "block" && (r.phase === "polish" || r.phase === "final") && r.useCoarse
          ? "refining with census blocks"
          : ({ init: "starting", balance: "balancing population", search: escapeHtml(goalText), polish: "making it compact", shape: "shaping districts before the partisan search", inside: "drawing whole districts inside big counties", final: "final balancing" }[r.phase] || "") + " (moving " + unit + ")";
        text = "<strong>Superthinking · cycle " + r.endless.cycle + "</strong> · best so far: " + escapeHtml(best) + "<br><span class='muted'>Now " + now + ". Press <em>Stop &amp; keep best</em> whenever you like.</span>";
        setStatus(uiStep(r), r.phaseProgress, text);
      }
      el.phases.querySelector('[data-phase="search"]').classList.toggle("is-skipped", S.opts.mode === "neutral");
      el.phases.querySelector('[data-phase="polish"]').classList.toggle("is-skipped", !S.opts.compact);
      return;
    }
    const step = uiStep(r);
    const steps = fmt(r.step) + " steps · " + pct(r.acceptRate, 0) + " of moves accepted";
    const unit = unitWords(r.stage);
    let text;
    if (r.phase === "done") {
      const c = r.contiguity;
      text = (c && c.ok ? "<strong>Done.</strong> All " + fmt(r.k) + " districts verified connected over land, block by block." : "<strong>Done</strong>, but " + (c ? c.broken.length : "?") + " district(s) failed the contiguity check.") + " <span class='muted'>" + steps + " · seed " + S.seedUsed + "</span>";
    } else if (type === "paused") {
      text = "<strong>Paused.</strong> " + escapeHtml(r.goal.text || "") + " <span class='muted'>" + steps + "</span>";
    } else {
      const label = {
        init: "Starting…",
        // block stages: it keeps going until every district is within the tolerance
        balance: r.stage === "block" || r.stage === "split" ? escapeHtml(r.goal.text) + " (moving " + unit + ")…" : "Balancing population (moving " + unit + ")…",
        search: escapeHtml(r.goal.text) + " (moving " + unit + ")…",
        polish: r.stage === "precinct" || r.stage === "county" || r.stage === "refine" ? "Making districts compact, seat result locked (moving " + unit + ")…" : "Smoothing borders and evening out population, block by block…",
        smooth: "Smoothing jagged borders, population kept within the tolerance…",
        final: "Final population balancing, block by block (until every district is within " + (S.opts.exactPop ? "1 person of the ideal" : "±" + (100 * r.userTol).toFixed(r.userTol < 0.0001 ? 3 : r.userTol < 0.001 ? 2 : 1) + "%") + ")…",
      }[r.phase] || "";
      text = label + " <span class='muted'>" + steps + "</span>";
    }
    setStatus(step, r.phase === "done" ? 1 : r.phaseProgress, text);
    el.phases.querySelector('[data-phase="search"]').classList.toggle("is-skipped", S.opts.mode === "neutral");
    el.phases.querySelector('[data-phase="polish"]').classList.toggle("is-skipped", !S.opts.compact);
  }

  // ---------- map coloring ----------
  function computeDistrictColors() {
    // Greedy graph coloring so neighboring districts never share a color;
    // districts keep their previous color when they can (less flicker).
    const g = S.D.graph, a = S.landAssign, k = S.report.k;
    const nb = Array.from({ length: k }, () => new Set());
    for (let i = 0; i < g.eu.length; i++) {
      const x = a[g.eu[i]], y = a[g.ev[i]];
      if (x !== y) { nb[x].add(y); nb[y].add(x); }
    }
    const order = Array.from({ length: k }, (_, i) => i).sort((p, q) => nb[q].size - nb[p].size);
    const col = new Array(k).fill(-1);
    const prev = S.prevDistColor;
    for (const v of order) {
      const used = new Set();
      for (const w of nb[v]) if (col[w] >= 0) used.add(col[w]);
      if (prev[v] != null && prev[v] >= 0 && !used.has(prev[v])) { col[v] = prev[v]; continue; }
      let c = 0;
      while (used.has(c)) c++;
      col[v] = c;
    }
    S.prevDistColor = col;
    return col;
  }
  function districtLabels() {
    const A = S.D.A, a = S.assign, k = S.report.k, n = S.D.n, q = S.D.raster.q;
    const sx = new Float64Array(k), sy = new Float64Array(k), sw = new Float64Array(k);
    // land only, so labels don't land out in a lake
    for (let u = 0; u < n; u++) { if (A.water[u]) continue; const w = A.area[u] + 1; sx[a[u]] += A.x[u] * w; sy[a[u]] += A.y[u] * w; sw[a[u]] += w; }
    const best = new Int32Array(k).fill(-1), bestD = new Float64Array(k).fill(Infinity);
    for (let u = 0; u < n; u++) {
      const d = a[u];
      if (A.water[u] || !sw[d]) continue;
      const dx = A.x[u] - sx[d] / sw[d], dy = A.y[u] - sy[d] / sw[d];
      const dd = dx * dx + dy * dy;
      if (dd < bestD[d]) { bestD[d] = dd; best[d] = u; }
    }
    const out = [];
    for (let d = 0; d < k; d++) if (best[d] >= 0) out.push({ x: A.x[best[d]] * q, y: A.y[best[d]] * q, text: d + 1 });
    return out;
  }
  function renderPlan() {
    if (!S.map) return;
    const D = S.D, A = D.A, n = D.n, colors = D.colors;
    const pack = window.RedistrictMap.packColor;
    const leanPacked = LEAN.map((b) => pack(resolveVar(b.color)));
    if (S.colorMode === "demo" && hasDemo()) {
      if (S.assign) {
        const dd = districtDemo(S.report.k).map((o) => { const lg = largestGroup(o); return pack(demoColor(lg.g, lg.share)); });
        for (let u = 0; u < n; u++) colors[u] = dd[S.assign[u]];
      } else {
        const empty = pack(resolveVar("var(--map-empty)") || "#ddd");
        const cache = new Map();
        for (let u = 0; u < n; u++) {
          if (!A.vap[u]) { colors[u] = empty; continue; }
          const lg = largestGroup({ vap: A.vap[u], vapW: A.vapW[u], vapB: A.vapB[u], vapH: A.vapH[u], vapA: A.vapA[u] });
          const key = lg.g * 3 + (lg.share >= 0.75 ? 2 : lg.share >= 0.5 ? 1 : 0);
          let c = cache.get(key);
          if (c === undefined) { c = pack(demoColor(lg.g, lg.share)); cache.set(key, c); }
          colors[u] = c;
        }
      }
      S.map.setPlan(colors, S.assign, S.assign ? districtLabels() : []);
      return;
    }
    if (S.colorMode === "precinct" || !S.assign) {
      for (let u = 0; u < n; u++) colors[u] = leanPacked[leanIndex(D.bmargin[u])];
      S.map.setPlan(colors, S.assign, S.assign ? districtLabels() : []);
      return;
    }
    const a = S.assign;
    if (S.colorMode === "district") {
      const cols = (isDark() ? CAT_DARK : CAT_LIGHT).map(pack);
      const dc = computeDistrictColors();
      for (let u = 0; u < n; u++) colors[u] = cols[dc[a[u]] % cols.length];
    } else {
      const dl = S.report.districts.map((x) => leanPacked[leanIndex(100 * (2 * x.share - 1))]);
      for (let u = 0; u < n; u++) colors[u] = dl[a[u]];
    }
    S.map.setPlan(colors, a, districtLabels());
  }
  function setColorMode(m) {
    S.colorMode = m;
    for (const inp of document.querySelectorAll("#rd-color input")) inp.checked = inp.value === m;
    renderLegend();
    renderPlan();
  }
  function renderLegend() {
    if (S.colorMode === "demo" && hasDemo()) {
      el.legend.innerHTML = '<span class="rd-legend-title">Largest group, adults' + (S.assign ? " (by district)" : "") + "</span>" +
        DEMO.map((x, g) => '<span class="rd-demo-key"><i style="background:' + demoColor(g, 1) + '"></i>' + x.name + "</span>").join("") +
        '<span class="muted">Lighter = smaller share (under 50%, 50–75%, 75%+).</span>' + countyLegend();
      return;
    }
    if (S.colorMode === "district" && S.assign) {
      el.legend.innerHTML = '<span class="muted">Each color is a district; neighbors always differ. Numbers label each district.</span>' + countyLegend();
      return;
    }
    const what = (S.colorMode === "precinct" || !S.assign ? "Precinct margin, " : "District margin, ") + cand().label;
    const bins = LEAN.slice().reverse();
    el.legend.innerHTML = '<span class="rd-legend-title">' + what + '</span><span class="rd-ramp">' +
      bins.map((b) => '<span class="rd-ramp-cell" style="background:' + b.color + '" title="' + b.label + '"></span>').join("") +
      '</span><span class="rd-ramp-labels"><span>R +30</span><span>even</span><span>D +30</span></span>' + countyLegend();
  }
  function countyLegend() { return el.counties.checked ? '<span class="rd-legend-county">county line</span>' : ""; }

  // ---------- hover ----------
  function blockGeoid(u) {
    const A = S.D.A, m = S.D.meta;
    return m.counties[A.county[u]].fips + String(A.tract[u]).padStart(6, "0") + String(A.block[u]).padStart(4, "0");
  }
  function onHover(u, x, y) {
    const tip = el.tip;
    if (u < 0 || !S.D) {
      tip.hidden = true;
      if (S.hoverDistrict >= 0) { S.hoverDistrict = -1; S.map.highlightDistrict = -1; S.map.draw(); highlightRow(-1); }
      return;
    }
    const D = S.D, A = D.A, m = D.meta, g = D.graph, li = g.attach[u];
    const p = A.precinct[u], c = cand();
    const pd = m.precincts.dem[p], pr = m.precincts.rep[p], pt = pd + pr;
    const county = m.counties[A.county[u]].name;
    const pname = m.precincts.id[p].replace(/^\d{5}-?/, "") || m.precincts.id[p];
    const bm = D.bmargin[u];
    let html = '<div class="rd-tip-h">Block ' + blockGeoid(u) + ' <span class="muted">' + escapeHtml(county) + "</span></div>" +
      '<div class="mono small">' + fmt(A.pop[u]) + " people" + (g.dem[li] + g.rep[li] >= 0.5 ? " · est. " + fmt(g.dem[li]) + " " + escapeHtml(c.dem) + ", " + fmt(g.rep[li]) + " " + escapeHtml(c.rep) : "") + "</div>" +
      (c.key === "2024"
        ? '<div class="mono small muted">Precinct ' + escapeHtml(pname) + ": " + (pt ? "Harris " + pct(pd / pt) + " · Trump " + pct(pr / pt) : "no votes reported") + "</div>"
        : '<div class="mono small muted">' + (c.method === "county" ? "Area estimate (county result, 2024 pattern)" : c.method === "composite" ? "Area, composite" : "Area estimate") + ": " + escapeHtml(c.dem) + " " + pct((100 + bm) / 200) + " · " + escapeHtml(c.rep) + " " + pct((100 - bm) / 200) + "</div>");
    const demoLine = (o) => '<div class="mono small">Adults: ' + DEMO.map((x, g) => x.name + " " + pct(demoShares(o)[g], 0)).join(" · ") + "</div>";
    if (demoOn() && A.vap[u] > 0) html += demoLine({ vap: A.vap[u], vapW: A.vapW[u], vapB: A.vapB[u], vapH: A.vapH[u], vapA: A.vapA[u] });
    let di = -1;
    if (S.assign && S.report) {
      di = S.assign[u];
      const ds = S.report.districts[di];
      if (ds) {
        const mm = 100 * (2 * ds.share - 1);
        html += '<div class="rd-tip-d"><strong>District ' + (di + 1) + "</strong> · " + marginText(mm) + '<div class="mono small">' + fmt(ds.pop) + " people (" + (ds.pop >= S.report.ideal ? "+" : "") + fmt(ds.pop - S.report.ideal) + ") · Polsby–Popper " + ds.pp.toFixed(2) + "</div>" +
          (demoOn() && S.demoByDistrict && S.demoByDistrict[di] ? demoLine(S.demoByDistrict[di]) : "") + "</div>";
      }
    }
    tip.innerHTML = html;
    tip.hidden = false;
    const wrap = tip.parentElement.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = x + 14, top = y + 14;
    if (left + tw > wrap.width - 6) left = Math.max(6, x - tw - 14);
    if (top + th > wrap.height - 6) top = Math.max(6, y - th - 14);
    tip.style.left = left + "px"; tip.style.top = top + "px";
    if (di !== S.hoverDistrict) {
      S.hoverDistrict = di;
      S.map.highlightDistrict = di;
      S.map.draw();
      highlightRow(di);
    }
  }
  function highlightRow(di) {
    for (const tr of el.tbody.children) tr.classList.toggle("is-hl", +tr.dataset.d === di);
    for (const b of el.chart.querySelectorAll("[data-d]")) b.classList.toggle("is-hl", +b.dataset.d === di);
  }

  // ---------- results ----------
  function tile(label, value, sub, cls) {
    return '<div class="card rd-tile ' + (cls || "") + '"><div class="rd-tile-l">' + label + '</div><div class="rd-tile-v">' + value + '</div><div class="rd-tile-s small">' + sub + "</div></div>";
  }
  function renderResults() {
    const r = S.report;
    if (!r) return;
    el.results.hidden = false;
    const k = r.k;
    const dWins = r.seats.winD, rWins = k - dWins;
    const goal = r.goal || {};
    const settled = r.phase === "done" || r.phase === "polish" || r.phase === "final" || r.stage === "block";
    const goalCls = settled ? (goal.achieved ? "is-good" : S.opts.mode === "neutral" ? "" : "is-warn") : "";
    const c = r.contiguity;
    const tiles = [];
    tiles.push(tile("Seats", '<span class="party-d-ink">' + fmt(dWins) + " D</span> – <span class=\"party-r-ink\">" + fmt(rWins) + " R</span>",
      escapeHtml(goal.text || "") + (!r.gerry && S.opts.margin > 0 && S.opts.mode !== "neutral" && S.opts.mode !== "competitive" && S.opts.mode !== "proportional" ? "<br>Safe (" + S.opts.margin + "+ pts): " + r.seats.safeD + " D, " + r.seats.safeR + " R" : ""), goalCls));
    if (r.gerry && r.gerry.lift) tiles.push(tile("Gerrymander result", gerryBars(r), (r.gerry.floor > 0 ? "Seats won by " + r.gerry.floor + "+ were maximized first; then, with that many locked, the weakest of them" : "Wins were maximized first; then, with every win locked, the weakest win") + " was made as strong as it would go; then the next weakest, without lowering the first; and so on up.", "rd-tile-wide"));
    else if (r.gerry) tiles.push(tile("Gerrymander result", gerryBars(r), "Safe seats were maximized first, then wins under the floor; then every other district, best first, was pushed as close to the floor as it would go without giving up a seat. Safe seats could shed surplus votes to help, but never below the floor.", "rd-tile-wide"));
    tiles.push(tile("Vote vs. seats", pct(r.stateShare) + " → " + pct(dWins / k, 0), escapeHtml(cand().dem) + " share of the two-party vote, and of seats"));
    if (c) {
      tiles.push(tile("Contiguity", c.ok ? "✓ all " + fmt(k) : "✗ " + c.broken.length + " broken",
        c.ok
          ? "Every district is one piece over land on each land mass: no part of a district is stranded inside another. Water is only crossed to reach islands or land cut off by water" + (c.water ? " (" + c.water + " district" + (c.water === 1 ? " does" : "s do") + ")" : "") + "."
          : "Districts " + c.broken.slice(0, 10).map((x) => x + 1).join(", ") + " are split" + (c.stray ? " (" + c.stray + " piece" + (c.stray === 1 ? "" : "s") + " stranded inside another district)" : ""), c.ok ? "is-good" : "is-bad"));
    } else {
      tiles.push(tile("Contiguity", "…", "Every move keeps districts connected; the final check runs at the end"));
    }
    const range = r.maxPop - r.minPop;
    const offPeople = r.maxDev * r.ideal;
    tiles.push(tile("Population", S.opts.exactPop ? (offPeople < 1.5 ? "Exact" : "±" + fmt(Math.ceil(offPeople - 1e-6)) + " people") : "±" + pct(r.maxDev, r.maxDev < 0.001 ? 3 : 2),
      "Largest and smallest districts differ by " + fmt(range) + " " + (Math.round(range) === 1 ? "person" : "people") + ". Ideal: " + fmt(r.ideal) + ".", r.maxDev <= r.userTol + 1e-9 ? "" : "is-warn"));
    tiles.push(tile("Compactness", r.meanPP.toFixed(2), "Average Polsby–Popper (1 = circle). Least compact: " + Math.min.apply(null, r.districts.map((x) => x.pp)).toFixed(2) +
      (r.minPP > 0 ? ". Minimum set: " + r.minPP.toFixed(2) + (r.belowMinPP ? " (" + r.belowMinPP + " district" + (r.belowMinPP === 1 ? " is" : "s are") + " below it)" : ", every district meets it") : ""), r.minPP > 0 && r.belowMinPP ? "is-warn" : ""));
    if (r.splitCounties != null) {
      const cr = r.countyRequired;
      tiles.push(tile("County splits", fmt(r.splitCounties), "of " + S.D.meta.counties.length + " counties are split between districts" +
        (cr ? ". Required mode: split as few as it could" + (cr.forced ? "; " + cr.forced + " " + (cr.forced === 1 ? "is" : "are") + " bigger than a district, so " + (cr.forced === 1 ? "it has" : "they have") + " to be split" : "") + ". Every other county is whole." : "") + insideNote(r), cr && !insideShort(r) ? "is-good" : cr ? "is-warn" : ""));
    }
    const eg = r.efficiencyGap;
    tiles.push(tile("Efficiency gap", (Math.abs(eg) < 0.0005 ? "0%" : pct(Math.abs(eg))) + (Math.abs(eg) >= 0.0005 ? (eg > 0 ? " R" : " D") : ""), "Wasted-vote advantage. Above ~7% is a red flag."));
    const mm = r.meanMedian;
    const mins = S.opts.minMajority, anyMin = !!mins && Object.values(mins).some((x) => x > 0), byMaj = S.opts.majorityRule === "majority";
    if ((demoOn() || anyMin) && S.assign && hasDemo()) {
      // largest-group (plurality) districts by group, and majority-minority (non-White over 50%)
      const dd = districtDemo(k), counts = DEMO.map(() => 0);
      let mm = 0;
      for (const o of dd) {
        if (!(o.vap > 0)) continue;
        if (byMaj) DEMO.forEach((x, g) => { if (o[x.key] / o.vap > 0.5) counts[g]++; });
        else counts[largestGroup(o).g]++;
        if ((o.vap - o.vapW) / o.vap > 0.5) mm++;
      }
      const keyOf = { vapW: "W", vapB: "B", vapH: "H", vapA: "A" }, fs = fairShares(k) || [];
      const fairOf = (key) => { const f = fs.find((x) => x.g === keyOf[key]); return f ? f.round : 0; };
      const short = anyMin && DEMO.some((x, g) => counts[g] < (mins[keyOf[x.key]] || 0));
      tiles.push(tile(byMaj ? "Majority districts (adults, over 50%)" : "Largest-group districts (adults)", DEMO.map((x, g) => x.name + " " + counts[g] + (anyMin && mins[keyOf[x.key]] ? " (target " + mins[keyOf[x.key]] + ")" : "")).join(" · "),
        "Fair share: " + DEMO.map((x) => x.name + " " + fairOf(x.key)).join(" · ") + ". " + mm + " majority-minority (non-White adults over 50%). Hispanic is any race; White, Black and Asian are non-Hispanic, with Black and Asian counting anyone who reports that race." +
        (short ? " Not every target was reached; this is as close as it got." : anyMin ? " Every target was reached." : ""), "rd-tile-wide" + (short ? " is-warn" : anyMin ? " is-good" : "")));
    }
    const cg = curveGap(r);
    tiles.push(tile("Seats–votes curve", cg.toFixed(1) + " seats off",
      wholeCurve() ? "Average gap from the 1-for-1 line (each point of vote = one point of seats) over every statewide vote share from 0% to 100%." :
        rangeCurve() ? "Average gap from the 1-for-1 line (each point of vote = one point of seats) over statewide margins from " + marginLabel(rangeWindow(r.stateShare).lo) + " to " + marginLabel(rangeWindow(r.stateShare).hi) + " (±20 margin points around the state's lean in a tied national vote)." : "Average gap from the 1-for-1 line (each point of vote = one point of seats) over statewide shifts of up to 10 points either way (proportional swing).", S.opts.mode === "proportional" && cg < 0.5 ? "is-good" : ""));
    tiles.push(tile("Mean–median", (Math.abs(mm) < 0.0005 ? "0" : (100 * Math.abs(mm)).toFixed(1) + " pts " + (mm < 0 ? "R" : "D")), "Gap between the median and average district. Near 0 is symmetric."));
    el.tiles.innerHTML = tiles.join("");

    renderChart(r);
    renderSV(r);
    renderTable(r);
    el.notes.innerHTML = (r.notes || []).map(escapeHtml).join(" ");
  }

  // safe seats, narrower wins, then every other district's margin, best first
  function gerryBars(r) {
    const g = r.gerry, D = S.opts.mode === "maxD" || S.opts.mode === "liftD";
    const fmtM = (x) => (x >= 0 ? (D ? "D+" : "R+") : (D ? "R+" : "D+")) + Math.abs(x).toFixed(1);
    if (g.lift) {
      const weakest = g.wins ? g.margins[g.wins - 1] : 0, rest = g.margins.slice(g.wins);
      const chips = rest.slice(0, 60).map((m) => '<span class="rd-chip">' + fmtM(m) + "</span>").join("");
      return '<div class="rd-tiers"><div class="rd-tier"><span>' + (g.exact != null ? "Wins (exact " + g.exact + ")" : g.floor > 0 ? "Won by " + g.floor + "+" : "Wins") + "</span><strong>" + fmt(g.wins) + "</strong></div>" +
        (g.exact != null && g.floor > 0 ? '<div class="rd-tier"><span>Won by ' + g.floor + "+</span><strong>" + fmt(g.safe) + "</strong></div>" : "") + '<div class="rd-tier"><span>Weakest win</span><strong>' + (g.wins ? fmtM(weakest) : "–") + "</strong></div></div>" +
        (rest.length ? '<div class="rd-chips"><span class="rd-chips-l">Other districts:</span>' + chips + "</div>" : "");
    }
    const boxes = ['<div class="rd-tier"><span>Won by ' + g.floor + "+</span><strong>" + fmt(g.safe) + "</strong></div>"];
    if (g.floor > 0) boxes.push('<div class="rd-tier"><span>Won by less</span><strong>' + fmt(g.wins - g.safe) + "</strong></div>");
    const rest = g.margins.slice(g.safe);
    const chips = rest.slice(0, 60).map((m) => '<span class="rd-chip ' + (m > 0 ? "is-win" : "") + '">' + fmtM(m) + "</span>").join("") + (rest.length > 60 ? '<span class="rd-chip">+' + (rest.length - 60) + " more</span>" : "");
    return '<div class="rd-tiers">' + boxes.join("") + "</div>" + (rest.length ? '<div class="rd-chips"><span class="rd-chips-l">Every other district, best first:</span>' + chips + "</div>" : "");
  }

  function renderChart(r) {
    const ds = r.districts.slice().sort((a, b) => a.share - b.share);
    const k = ds.length;
    const W = Math.max(280, Math.round(el.chart.clientWidth || 720)), H = W < 520 ? 200 : 240, padL = 40, padR = 10, padT = 10, padB = 24;
    const iw = W - padL - padR, ih = H - padT - padB;
    // proportional maps: the evenly spaced spots that give a 1-for-1 seats-votes curve
    // (district i, weakest first, should flip at a statewide share of 1 - (i + 1/2) / k under a proportional swing)
    const targets = S.opts.mode === "proportional" ? ds.map((d, i) => { const f = 1 - (i + 0.5) / k, V = r.stateShare; return 1 / (1 + ((1 - V) / V) * (f / (1 - f))); }) : null;
    const tMin = targets ? targets[0] : 1, tMax = targets ? targets[k - 1] : 0;
    const lo = Math.max(0, Math.min(0.2, Math.floor(Math.min(ds[0].share, tMin) * 10) / 10)), hi = Math.min(1, Math.max(0.8, Math.ceil(Math.max(ds[k - 1].share, tMax) * 10) / 10));
    const y = (v) => padT + ih - ((v - lo) / (hi - lo)) * ih;
    const slot = iw / k, gap = slot > 4 ? 2 : 0, bw = Math.max(0.5, slot - gap);
    let s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + escapeHtml(cand().dem) + ' share of the two-party vote in each district, sorted">';
    for (let v = lo; v <= hi + 1e-9; v += 0.1) {
      const yy = y(v).toFixed(1);
      s += '<line class="rd-grid' + (Math.abs(v - 0.5) < 1e-9 ? " rd-grid-50" : "") + '" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy + '" y2="' + yy + '"/>';
      s += '<text class="rd-axis" x="' + (padL - 6) + '" y="' + yy + '" text-anchor="end" dominant-baseline="middle">' + Math.round(v * 100) + "%</text>";
    }
    const y50 = y(0.5);
    const interactive = k <= 400;
    ds.forEach((d, i) => {
      const x = padL + i * slot + (slot - bw) / 2;
      const yv = y(d.share);
      const top = Math.min(yv, y50), h = Math.max(1, Math.abs(yv - y50));
      const cls = d.share > 0.5 ? "rd-bar-d" : "rd-bar-r";
      const m = 100 * (2 * d.share - 1);
      const bar = '<rect class="' + cls + '" x="' + x.toFixed(2) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(2) + '" height="' + h.toFixed(1) + '" rx="' + Math.min(3, bw / 3).toFixed(1) + '"/>';
      if (interactive) {
        s += '<g class="rd-barg" data-d="' + d.id + '"><rect class="rd-hit" x="' + (padL + i * slot).toFixed(2) + '" y="' + padT + '" width="' + slot.toFixed(2) + '" height="' + ih + '"/>' + bar +
          "<title>District " + (d.id + 1) + ": " + escapeHtml(cand().dem) + " " + pct(d.share) + " (" + marginText(m) + ")</title></g>";
      } else s += bar;
    });
    if (targets) s += '<polyline class="rd-target-line" points="' + targets.map((t, i) => (padL + (i + 0.5) * slot).toFixed(1) + "," + y(t).toFixed(1)).join(" ") + '"/>';
    el.legendTarget.hidden = !targets;
    const ys = y(r.stateShare).toFixed(1);
    s += '<line class="rd-state-line" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + ys + '" y2="' + ys + '"/>';
    s += '<text class="rd-axis" x="' + padL + '" y="' + (H - 6) + '">weakest D district</text><text class="rd-axis" x="' + (W - padR) + '" y="' + (H - 6) + '" text-anchor="end">strongest D district</text>';
    s += "</svg>";
    el.chart.innerHTML = s;
    S.chartWidth = W;
    for (const g of el.chart.querySelectorAll(".rd-barg")) {
      g.addEventListener("mouseenter", () => { const di = +g.dataset.d; S.map.highlightDistrict = di; S.map.draw(); highlightRow(di); });
      g.addEventListener("mouseleave", () => { S.map.highlightDistrict = -1; S.map.draw(); highlightRow(-1); });
    }
  }

  // ---------- seats-votes curve (proportional swing) ----------
  // To move the statewide Harris share from V (2024) to v, every block's Harris votes
  // are multiplied by v/V and its Trump votes by (1-v)/(1-V). A district with share s
  // then flips to Harris once the statewide share passes flipAt(s, V).
  function flipAt(s, V) { const c = Math.min(1 - 1e-9, Math.max(1e-9, s)); return 1 / (1 + ((1 - V) / V) * (c / (1 - c))); }
  // a district's Harris share once the statewide share is v
  function shareAt(s, V, v) { const a = s * v / V, b = (1 - s) * (1 - v) / (1 - V); return a + b > 0 ? a / (a + b) : 0.5; }
  // Harris seats with the statewide share moved by x from the 2024 result
  function seatsAt(sh, x, V) { let n = 0; for (let i = 0; i < sh.length; i++) if (flipAt(sh[i], V) < V + x) n++; return n; }
  // average seats away from the 1-for-1 line: over swings of -10..+10 points, or,
  // for the whole-line option, over every statewide vote share from 0% to 100%
  function wholeCurve() { return S.opts && S.opts.mode === "proportional" && S.opts.curve === "whole"; }
  // the "range" option: +/- 20 margin points (10 points of share) around the 2024
  // result shifted to a tied national vote
  const RANGE_HALF = 0.1;
  function marginLabel(share) { const m = 100 * (2 * share - 1); return Math.abs(m) < 0.05 ? "even" : (m > 0 ? "D+" : "R+") + Math.abs(m).toFixed(1); }
  function rangeWindow(V) {
    const c = V + 0.5 - window.RedistrictEngine.usShare(S.election || "2024");
    return { center: c, lo: Math.max(0, c - RANGE_HALF), hi: Math.min(1, c + RANGE_HALF) };
  }
  function syncRangeNote(name, V) {
    const w = rangeWindow(V);
    const us = window.RedistrictEngine.usShare(S.election || "2024"), lbl = S.election === "composite" ? "composite" : (S.election || "2024");
    el.rangeNote.textContent = "Centered on the state's " + lbl + " margin shifted to a tied national vote (the US was " + marginLabel(us) + "). " + name + " (" + marginLabel(V) + ") is centered on " + marginLabel(w.center) + ", so every statewide margin from " + marginLabel(w.lo) + " to " + marginLabel(w.hi) + " counts the same.";
  }
  function rangeCurve() { return S.opts && S.opts.mode === "proportional" && S.opts.curve === "range"; }
  function curveGap(r) {
    const sh = r.districts.map((d) => d.share), k = r.k, V = r.stateShare;
    let g = 0, m = 0;
    if (wholeCurve() || rangeCurve()) {
      const w = wholeCurve() ? { lo: 0, hi: 1 } : rangeWindow(V);
      for (let v = w.lo; v <= w.hi + 1e-9; v += 0.001) { g += Math.abs(seatsAt(sh, v - V, V) - Math.round(k * v)); m++; }
    } else {
      for (let i = -100; i <= 100; i++) { const x = i / 1000; g += Math.abs(seatsAt(sh, x, V) - Math.round(k * Math.min(1, Math.max(0, V + x)))); m++; }
    }
    return g / m;
  }
  function renderSV(r) {
    const sh = r.districts.map((d) => d.share), k = r.k, V = r.stateShare;
    const W = Math.max(280, Math.round(el.sv.clientWidth || 720)), H = W < 520 ? 220 : 260, padL = 40, padR = 12, padT = 10, padB = 28;
    const iw = W - padL - padR, ih = H - padT - padB;
    const rw = rangeCurve() ? rangeWindow(V) : null;
    const x0 = wholeCurve() ? 0 : rw ? Math.max(0, rw.lo - 0.05) : Math.max(0, V - 0.25), x1 = wholeCurve() ? 1 : rw ? Math.min(1, rw.hi + 0.05) : Math.min(1, V + 0.25);
    const X = (v) => padL + ((v - x0) / (x1 - x0)) * iw, Y = (n) => padT + ih - (n / k) * ih;
    let s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Democratic seats under a proportional swing, against a 1-for-1 line">';
    // the range option: shade the vote shares that are scored
    if (rw) s += '<rect class="rd-sv-window" x="' + X(rw.lo).toFixed(1) + '" y="' + padT + '" width="' + (X(rw.hi) - X(rw.lo)).toFixed(1) + '" height="' + ih + '"/>';
    el.svLegendWindow.hidden = !rw;
    const step = [1, 2, 5, 10, 20, 25, 50, 100].find((t) => k / t <= 6) || 100;
    for (let n = 0; n <= k; n += step) {
      const yy = Y(n).toFixed(1);
      s += '<line class="rd-grid" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy + '" y2="' + yy + '"/><text class="rd-axis" x="' + (padL - 6) + '" y="' + yy + '" text-anchor="end" dominant-baseline="middle">' + n + "</text>";
    }
    const tick = W < 520 ? 0.1 : 0.05;
    for (let v = Math.ceil(x0 / tick - 1e-9) * tick; v <= x1 + 1e-9; v += tick) {
      const xx = X(v).toFixed(1);
      s += '<line class="rd-grid' + (Math.abs(v - 0.5) < 1e-9 ? " rd-grid-50" : "") + '" x1="' + xx + '" x2="' + xx + '" y1="' + padT + '" y2="' + (padT + ih) + '"/><text class="rd-axis" x="' + xx + '" y="' + (H - 8) + '" text-anchor="middle">' + Math.round(v * 100) + "%</text>";
    }
    s += '<line class="rd-sv-ideal" x1="' + X(x0).toFixed(1) + '" y1="' + Y(k * x0).toFixed(1) + '" x2="' + X(x1).toFixed(1) + '" y2="' + Y(k * x1).toFixed(1) + '"/>';
    // step line: district d flips to Harris once the statewide share passes flipAt(share)
    const flips = sh.map((x) => flipAt(x, V)).filter((f) => f > x0 && f < x1).sort((a, b) => a - b);
    let n = seatsAt(sh, x0 - V, V), pts = X(x0).toFixed(1) + "," + Y(n).toFixed(1);
    for (const f of flips) { const xx = X(f).toFixed(1); pts += " " + xx + "," + Y(n).toFixed(1); n++; pts += " " + xx + "," + Y(n).toFixed(1); }
    pts += " " + X(x1).toFixed(1) + "," + Y(n).toFixed(1);
    s += '<polyline class="rd-sv-line" points="' + pts + '"/>';
    s += '<line class="rd-sv-cross" id="rd-sv-cross" x1="0" x2="0" y1="' + padT + '" y2="' + (padT + ih) + '" visibility="hidden"/>';
    s += '<circle class="rd-sv-dot" cx="' + X(V).toFixed(1) + '" cy="' + Y(r.seats.winD).toFixed(1) + '" r="5"/>';
    s += '<rect class="rd-sv-hit" x="' + padL + '" y="' + padT + '" width="' + iw + '" height="' + ih + '"/>';
    s += "</svg>";
    el.sv.innerHTML = s;
    S.svWidth = W;
    const svg = el.sv.firstChild, cross = svg.querySelector("#rd-sv-cross"), hit = svg.querySelector(".rd-sv-hit"), tip = el.svTip;
    function move(e) {
      const b = svg.getBoundingClientRect(), sc = b.width / W;
      const px = (e.clientX - b.left) / sc;
      const v = Math.min(x1, Math.max(x0, x0 + ((px - padL) / iw) * (x1 - x0))), x = v - V;
      cross.setAttribute("x1", X(v).toFixed(1)); cross.setAttribute("x2", X(v).toFixed(1)); cross.setAttribute("visibility", "visible");
      const seats = seatsAt(sh, x, V), sw = 100 * x;
      const cn = cand();
      tip.innerHTML = '<div class="rd-tip-h">' + escapeHtml(cn.dem) + " " + pct(v) + " statewide</div>" +
        '<div class="mono small muted">' + (Math.abs(sw) < 0.05 ? (cn.label === "Composite" ? "Composite" : cn.label + " result") : escapeHtml(cn.dem) + " votes ×" + (v / V).toFixed(2) + ", " + escapeHtml(cn.rep) + " votes ×" + ((1 - v) / (1 - V)).toFixed(2) + " everywhere") + "</div>" +
        '<div class="mono small">This map: ' + seats + " D, " + (k - seats) + " R</div>" +
        '<div class="mono small">1-for-1 line: ' + (k * v).toFixed(1) + " D</div>";
      tip.hidden = false;
      const wrap = tip.parentElement.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
      let left = e.clientX - wrap.left + 14, top = e.clientY - wrap.top - th - 10;
      if (left + tw > wrap.width - 4) left = Math.max(4, e.clientX - wrap.left - tw - 14);
      if (top < 0) top = e.clientY - wrap.top + 14;
      tip.style.left = left + "px"; tip.style.top = top + "px";
    }
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); });
  }

  function renderTable(r) {
    const demo = demoOn() ? districtDemo(r.k) : null;
    S.demoByDistrict = demo; // reused by the hover box
    el.table.classList.toggle("show-demo", !!demo);
    const rows = r.districts.map((d) => {
      const t = d.dem + d.rep;
      const m = 100 * (2 * d.share - 1);
      const diff = d.pop - r.ideal;
      return '<tr data-d="' + d.id + '"><th scope="row"><span class="rd-dot" style="background:' + leanColor(m) + '"></span>' + (d.id + 1) + "</th>" +
        "<td>" + fmt(d.pop) + "</td><td>" + (diff >= 0 ? "+" : "−") + fmt(Math.abs(diff)) + " <span class='muted'>(" + (d.dev >= 0 ? "+" : "") + pct(d.dev, 3) + ")</span></td>" +
        "<td>" + pct(t ? d.dem / t : 0) + "</td><td>" + pct(t ? d.rep / t : 0) + "</td>" +
        '<td class="' + (m > 0 ? "party-d-ink" : "party-r-ink") + '">' + marginText(m) + "</td>" +
        "<td>" + d.pp.toFixed(2) + "</td><td>" + fmt(d.units) + "</td><td>" + (d.counties == null ? "…" : d.counties) + "</td>" +
        (demo ? demoShares(demo[d.id]).map((x) => '<td class="rd-demo-col">' + pct(x) + "</td>").join("") : "") + "</tr>";
    });
    el.tbody.innerHTML = rows.join("");
    const unitHead = document.querySelector("#rd-table thead th:nth-child(8)");
    if (unitHead) unitHead.textContent = r.stage === "precinct" ? "Precincts" : "Blocks";
  }

  // ---------- exports ----------
  function download(name, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  // Standard block-assignment file: one row per census block.
  function exportCsv() {
    if (!S.assign) return;
    const n = S.D.n, parts = ["GEOID20,District\n"];
    let chunk = "";
    for (let u = 0; u < n; u++) {
      chunk += blockGeoid(u) + "," + (S.assign[u] + 1) + "\n";
      if (chunk.length > 1 << 20) { parts.push(chunk); chunk = ""; }
    }
    parts.push(chunk);
    download(S.st.toLowerCase() + "-dra-block-assignments-seed" + S.seedUsed + ".csv", new Blob(parts, { type: "text/csv" }));
  }
  // The whole map as one JSON file: settings, results, every district's numbers,
  // and the district of every census block (GEOID20 -> district number).
  const GOAL_NAMES = { liftD: "Most Democratic wins, then shore up", liftR: "Most Republican wins, then shore up", neutral: "Fair & compact", proportional: "Proportional", target: "Exact seat split", maxD: "Gerrymander for Democrats", maxR: "Gerrymander for Republicans", competitive: "Competitive" };
  function exportJson() {
    if (!S.assign || !S.report) return;
    const r = S.report, o = S.opts || {}, m = o.mode, k = r.k;
    const round = (x, d) => Math.round(x * Math.pow(10, d)) / Math.pow(10, d);
    const settings = { districts: k, goal: m, goalName: GOAL_NAMES[m] || m };
    if (m === "target") settings.targetDemocraticSeats = o.targetD;
    if (m === "proportional") {
      settings.seatsVotesLine = o.curve === "whole" ? "whole line equally" : o.curve === "range" ? "evenly within ±20 margin points (national-adjusted)" : "weighted around the actual vote";
      if (o.curve === "range") { const w = rangeWindow(r.stateShare); settings.seatsVotesRange = { center: marginLabel(w.center), from: marginLabel(w.lo), to: marginLabel(w.hi), centerHarrisShare: round(w.center, 4), fromHarrisShare: round(w.lo, 4), toHarrisShare: round(w.hi, 4) }; }
    }
    if (m === "maxD" || m === "maxR" || m === "liftD" || m === "liftR") settings.safeSeatFloorPoints = o.margin;
    if (o.minMajority) settings[o.majorityRule === "majority" ? "targetMajorityDistricts" : "targetPluralityDistricts"] = { white: o.minMajority.W, black: o.minMajority.B, hispanic: o.minMajority.H, asian: o.minMajority.A };
    if ((m === "liftD" || m === "liftR") && o.exactSeats != null) settings.exactSeatsForParty = o.exactSeats;
    if (m === "liftD" || m === "liftR") settings.weakestWinMarginPoints = r.gerry && r.gerry.wins ? round(r.gerry.margins[r.gerry.wins - 1], 2) : null;
    else if (m === "target") settings.safeSeatMarginPoints = o.margin;
    if (m === "competitive") settings.tossUpRangePoints = o.band;
    Object.assign(settings, {
      populationTolerance: o.exactPop ? "exact (every district within 1 person of the ideal)" : "±" + round(100 * o.tol, 3) + "%", minimumPolsbyPopper: o.minPP,
      countySplitWeight: o.countyRequired ? "required" : o.countyWeight, effort: o.effort, superthinking: !!o.endless, seed: S.seedUsed,
    });
    const c = r.contiguity;
    const head = {
      type: "redistricting-map", version: 1,
      state: S.st, stateName: STATES[S.st].name,
      createdAt: new Date().toISOString(),
      finished: r.phase === "done",
      data: { population: "2020 Census (PL 94-171), census blocks", votes: cand().key === "composite" ? "composite: each block's votes averaged over every presidential election " + window.RedistrictEngine.electionList(S.D.meta).map((x) => x.key).sort().join(", ") : cand().key + " presidential (" + cand().dem + " vs. " + cand().rep + "): " + ((window.RedistrictEngine.electionList(S.D.meta).find((x) => x.key === cand().key) || {}).source || ""), election: cand().key, units: "2020 census blocks (GEOID20)" },
      settings,
      summary: {
        seats: { democratic: r.seats.winD, republican: k - r.seats.winD },
        goal: (r.goal && r.goal.text) || "",
        harrisShareOfTwoPartyVote: round(r.stateShare, 5),
        idealPopulation: Math.round(r.ideal),
        largestDeviationPercent: round(100 * r.maxDev, 4),
        contiguous: c ? c.ok : null,
        meanPolsbyPopper: round(r.meanPP, 4),
        splitCounties: r.splitCounties,
        efficiencyGapPercent: round(100 * r.efficiencyGap, 2),
        meanMedianPoints: round(100 * r.meanMedian, 2),
        seatsVotesCurveSeatsOff: round(curveGap(r), 2),
      },
      districts: r.districts.map((d) => ({
        district: d.id + 1, population: Math.round(d.pop), deviationPercent: round(100 * d.dev, 4),
        harrisVotes: Math.round(d.dem), trumpVotes: Math.round(d.rep), harrisShare: round(d.share, 5),
        winner: d.share > 0.5 ? "D" : "R", marginPoints: round(100 * (2 * d.share - 1), 2),
        polsbyPopper: round(d.pp, 4), areaSqKm: round(d.area / 1e6, 2), counties: d.counties, blocks: 0,
      })),
    };
    const n = S.D.n;
    for (let u = 0; u < n; u++) head.districts[S.assign[u]].blocks++;
    if (hasDemo()) {
      districtDemo(k).forEach((o, d) => {
        head.districts[d].votingAgePopulation = o.vap;
        head.districts[d].votingAgeShares = { hispanic: round(o.vap ? o.vapH / o.vap : 0, 4), white: round(o.vap ? o.vapW / o.vap : 0, 4), black: round(o.vap ? o.vapB / o.vap : 0, 4), asian: round(o.vap ? o.vapA / o.vap : 0, 4) };
      });
      head.data.demographics = "Voting-age population (2020 P.L. 94-171 table P4): Hispanic of any race; non-Hispanic White alone; non-Hispanic Black and Asian alone or in combination";
    }
    // assignment written in pieces so huge states don't build one giant string
    const parts = [JSON.stringify(head, null, 2).replace(/\n}$/, ',\n  "assignment": {\n')];
    let chunk = "";
    for (let u = 0; u < n; u++) {
      chunk += '    "' + blockGeoid(u) + '": ' + (S.assign[u] + 1) + (u + 1 < n ? ",\n" : "\n");
      if (chunk.length > 1 << 20) { parts.push(chunk); chunk = ""; }
    }
    parts.push(chunk + "  }\n}\n");
    download(S.st.toLowerCase() + "-map-seed" + S.seedUsed + ".json", new Blob(parts, { type: "application/json" }));
  }
  function exportPng() {
    if (!S.map) return;
    S.map.canvas.toBlob((b) => b && download(S.st.toLowerCase() + "-map.png", b));
  }

  // ---------- wiring ----------
  el.form.addEventListener("submit", (e) => { e.preventDefault(); start(false); });
  el.apply.addEventListener("click", () => start(true));
  el.form.elements.state.forEach((r) => r.addEventListener("change", () => loadState(r.value)));
  el.form.elements.mode.forEach((r) => r.addEventListener("change", syncMode));
  el.election.addEventListener("change", onElectionChange);
  el.k.addEventListener("input", syncK);
  el.k.addEventListener("change", () => { el.k.value = kValue(); syncK(); });
  el.kReset.addEventListener("click", () => { if (!S.D) return; el.k.value = S.D.meta.seats; el.target.dataset.touched = ""; syncK(); });
  el.target.addEventListener("input", () => { el.target.dataset.touched = "1"; syncTarget(); });
  el.margin.addEventListener("input", () => { el.margin.dataset[mode() === "competitive" ? "compTouched" : "touched"] = "1"; syncMargin(); });
  el.seedClear.addEventListener("click", () => { el.seed.value = ""; });
  el.pause.addEventListener("click", () => {
    if (!S.worker) return;
    S.paused = !S.paused;
    S.worker.postMessage({ cmd: S.paused ? "pause" : "run" });
    el.pause.textContent = S.paused ? "Resume" : "Pause";
  });
  el.skip.addEventListener("click", () => { if (S.worker) S.worker.postMessage({ cmd: "finish" }); });
  el.live.addEventListener("change", () => { if (!S.liveReport) return; showLiveOrBest(S.liveReport.phase === "done"); renderPlan(); renderResults(); });
  document.querySelectorAll("#rd-color input").forEach((r) => r.addEventListener("change", () => setColorMode(r.value)));
  $("rd-zoom-in").addEventListener("click", () => S.map && S.map.zoomAt(S.map.w / 2, S.map.h / 2, 1.6));
  $("rd-zoom-out").addEventListener("click", () => S.map && S.map.zoomAt(S.map.w / 2, S.map.h / 2, 1 / 1.6));
  $("rd-zoom-reset").addEventListener("click", () => S.map && S.map.resetView());
  el.csv.addEventListener("click", exportCsv);
  // minimum compactness slider: number plus a plain-words label
  function minppWords(v) { return v === 0 ? "Any shape" : v < 0.15 ? "Loose" : v < 0.25 ? "Moderate" : v < 0.35 ? "Compact" : v < 0.5 ? "Very compact" : "Extreme"; }
  const syncMinpp = () => { const v = +el.minpp.value; el.minppOut.textContent = v.toFixed(2) + " · " + minppWords(v); };
  el.minpp.addEventListener("input", syncMinpp);
  for (const r of el.form.elements.majrule) r.addEventListener("change", syncMajRule);
  el.exactOn.addEventListener("change", syncExact);
  el.exact.addEventListener("input", () => { el.exact.dataset.touched = "1"; syncExact(); });
  syncMinpp();
  const syncCountyHint = () => { el.countyHint.hidden = el.county.value !== "required"; };
  el.county.addEventListener("change", syncCountyHint);
  syncCountyHint();
  // county lines on/off (remembered on this device)
  try { const v = localStorage.getItem("rd-counties"); if (v != null) el.counties.checked = v === "1"; } catch (e) {}
  el.counties.addEventListener("change", () => {
    try { localStorage.setItem("rd-counties", el.counties.checked ? "1" : "0"); } catch (e) {}
    if (S.map) { S.map.showCounties = el.counties.checked; S.map.draw(); }
    renderLegend();
  });
  el.json.addEventListener("click", exportJson);
  // demographics on/off (remembered on this device)
  try { el.demo.checked = localStorage.getItem("rd-demo") === "1"; } catch (e) {}
  el.demo.addEventListener("change", () => {
    try { localStorage.setItem("rd-demo", el.demo.checked ? "1" : "0"); } catch (e) {}
    syncDemo(true);
  });
  el.png.addEventListener("click", exportPng);
  el.tbody.addEventListener("mouseover", (e) => {
    const tr = e.target.closest("tr");
    if (!tr || !S.map) return;
    S.map.highlightDistrict = +tr.dataset.d; S.map.draw(); highlightRow(+tr.dataset.d);
  });
  el.tbody.addEventListener("mouseleave", () => { if (S.map) { S.map.highlightDistrict = -1; S.map.draw(); highlightRow(-1); } });
  document.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => { const d = $(b.dataset.open); if (d && d.showModal) d.showModal(); }));
  document.querySelectorAll("dialog").forEach((d) => {
    d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close(); });
  });
  window.addEventListener("resize", () => {
    if (S.report && !el.results.hidden && Math.abs((el.chart.clientWidth || 0) - (S.chartWidth || 0)) > 20) { renderChart(S.report); renderSV(S.report); }
  });
  if (window.matchMedia) window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { renderLegend(); renderPlan(); });

  syncMode();
  renderLegend();
  loadState(el.form.elements.state.value);
})();
