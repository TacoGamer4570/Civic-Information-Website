# ballot/decoded — 2027 voter guide

A nonpartisan voter guide for the **2027 U.S. statewide elections**.

1. Pick your state.
2. Answer 22 policy questions. You get two scores:
   - **Economy:** −10 (left) to +10 (right)
   - **Social issues:** +10 (liberal) to −10 (conservative)
3. Get matched against every statewide race on your 2027 ballot (governor, down-ballot offices like agriculture or insurance commissioner, state supreme court seats, judicial retention votes, and ballot measures), then see a suggested ballot you can print or share.

Everything runs in the browser. There's no backend, no build step, and no tracking.

## Run it

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

Then visit http://localhost:8000. It also works as-is on GitHub Pages: Settings → Pages → deploy from the main branch, root folder.

## Tests

```bash
node tests/scoring.test.js
node tests/redistrict.test.js
```

Covers the scoring math, matching, share-link encoding, and data integrity (valid ranges, sources on every candidate, known question ids).

## What's covered (as of Nov 5, 2026)

| State | 2027 statewide races |
|---|---|
| Kentucky | Governor/Lt. Gov, Attorney General, Secretary of State, Auditor, Treasurer, Agriculture Commissioner |
| Louisiana | Governor, Lt. Governor, Attorney General, Secretary of State, Treasurer, Agriculture, Insurance |
| Mississippi | Governor, Lt. Governor, Secretary of State, Attorney General, Auditor, Treasurer, Insurance, Agriculture |
| Wisconsin | Supreme Court (April 6) |
| Pennsylvania | Supreme Court open seat + retention votes for Todd and Mundy |
| Ohio | Proposed data-center ban amendment (still gathering signatures) |
| TX, WA, CO, ME, NJ, VA | "Watch" states: measures possible, nothing set yet |
| Everyone else | No statewide races scheduled; you still get your scores |

Most fields aren't final yet. Every candidate is tagged **running**, **expected to run**, **exploring**, or **undecided**.

## Redistricting simulator

`redistricting.html` draws maps for **California, Texas, Florida, New York, Illinois, Pennsylvania, Ohio, Georgia, North Carolina, Michigan, New Jersey, Virginia, Washington, Arizona, Indiana, Massachusetts, Tennessee, Colorado, Maryland, Minnesota, Missouri, Wisconsin, Alabama, South Carolina, Kentucky, Louisiana, Oregon, Iowa, Mississippi, Connecticut, Arkansas, Kansas, Utah, Nevada, New Mexico, Nebraska, Montana, New Hampshire, West Virginia, Hawaii, Idaho, Maine, and Rhode Island** with Markov chain Monte Carlo, built from **2020 Census blocks** (from 15k in HI to 669k in TX):

- **Population:** exact 2020 Census block counts (P.L. 94-171).
- **Votes:** pick any presidential election from 2000 to 2024, or a **composite** that averages each block's Democratic and Republican votes over all seven. Block votes are estimates; statewide totals match the official results to within 1%.
  - **2024:** results by precinct ([NYT](https://github.com/nytimes/presidential-precinct-map-2024)), split to the blocks inside each precinct by voting-age population.
  - **2020:** results by precinct ([NYT](https://github.com/TheUpshot/presidential-precinct-map-2020)), split the same way. Where a county's precincts are more than 3% off its official result (all of AL, LA and VA; most of KY and MO), its blocks are scaled to the official county result ([tonmcg](https://github.com/tonmcg/US_County_Level_Election_Results_08-24)).
  - **2000–2016:** official county results ([MIT Election Data and Science Lab](https://github.com/MEDSL/county-returns)), spread over each county's blocks with a proportional swing of the 2024 block estimates (every block's Democratic votes times one factor and Republican votes times another, so the county adds up exactly). Within-county patterns are therefore 2024's.
- **Map:** block adjacency and shared-border lengths straight from the Census's TIGER/Line topology Districts must connect **over land**: water blocks are left out of the search, and only land cut off by water (islands, Michigan's Upper Peninsula, Virginia's Eastern Shore...) is linked to any other land within 3 km across the water (Manhattan to the Bronx, Brooklyn and Queens, and so on), or to the nearest land if none is that close. Water blocks follow the land next to them and still count toward district shapes, plus "id images" of each state (each pixel = the block under it) for fast drawing, with sharper tiles loaded on zoom.

You choose any number of districts (2 up to one per populated block) and a goal: fair & compact, proportional (a seats–votes curve as close as possible to the 1-for-1 line, under a proportional swing where every block's Democratic and Republican votes are scaled by the factors that move the state to each vote share, scored weighted around the actual vote, evenly within ±20 margin points of the state's lean in a tied national vote (using that election's national result), or over the whole line equally), an exact seat split, a max-Democratic or max-Republican gerrymander, or as many competitive seats as possible. County lines can be ignored, preferred, or **required**: in required mode it splits as few counties as it can (at most about one per district link, plus counties bigger than a district), draws as many districts entirely inside each county bigger than a district as fit (every resident of those districts lives in the county; only the leftover, too small for a district of its own, joins a district outside the county; counted per side where a river with no land link cuts a county in two, like Duval County, FL; drawn first, then locked, and relaxed only if population can't be balanced otherwise), then edits districts only by moving whole counties and shifting lines inside counties that are already split. Turn on **Demographics** to see each district's voting-age makeup (Hispanic of any race; non-Hispanic White; non-Hispanic Black and Asian alone or in combination, as courts count them) and color the map by largest group; target counts of districts where White, Black, Hispanic or Asian adults are the largest group, or (with the toggle) an outright majority over 50% (with each group's fair share for the state and number of districts), are worked toward first (as close as the map allows) and then locked; `tools/redistricting/demographics.py` adds those counts to the state files from the census P.L. 94-171 table P4. You also set a safe-seat margin, population tolerance (down to ±0.001%, or exact: every district within 1 person of the ideal), how hard to avoid county splits, and whether to keep districts compact or ignore compactness entirely (districts are always contiguous either way).

The chain runs in a Web Worker:

1. **Balance population.**
2. **Hit the partisan goal.** For gerrymander goals the safe-seat margin is a floor: first as many districts as possible won by at least that much; then, with that count locked, as many wins under the floor as possible; then, one district at a time from the best down, each is pushed as close to the floor as it will go and locked, never giving up a seat. Safe seats are floored, not frozen: they can shed surplus votes during this step but never drop below the floor.
3. **Make it compact.** The seat result is locked while the chain improves Polsby–Popper scores. Skipped, and compactness left out of every score, when you choose *Ignore compactness*.
4. **Refine with census blocks.** Steps 1–3 move whole precincts (aggregated from blocks) for speed; then the map switches to individual blocks to balance population tightly and smooth borders, seat result still locked. With very many districts (fewer than 8 precincts each), every step runs on blocks.

After a map is drawn, **Apply to this map** reruns with whatever settings you've changed, starting from the districts on screen; **Start over** draws a fresh random map. (Changing the number of districts or the state needs a fresh map.)

**Superthinking** runs that whole sequence in cycles, forever, until you press *Stop & keep best*. Each cycle is scored against the best map so far (first your goal, then compactness, or population balance if compactness is ignored; only maps within your tolerance and fully contiguous count). Most cycles start from the best map and push further, with gerrymander goals always aiming one seat higher and later cycles searching harder. Every fourth cycle restarts from a fresh random map. The map shows the best result so far, or the live search if you tick *Watch the live search*.

Moves are ReCom (merge two districts, cut a random spanning tree into equal halves) and single-unit flips that are only allowed when the district stays connected. Every district is checked at the block level at the end: on each land mass it must be one piece connected over land (no part of a district stranded inside another and reachable only across water); every move enforces the same rule. The **Export for Dave's Redistricting (DRA)** button saves a standard block-assignment CSV (`GEOID20,District`, every 2020 census block), which DRA imports into a new map for the same state (it also works in Districtr and most other tools). **Download map (JSON)** saves the whole map in one file: the settings (goal, seats, tolerance, seed, ...), the summary results, each district's population, votes, margin and compactness, and an `assignment` object mapping every block's GEOID20 to its district.

### Rebuilding the data

The files in `data/redistricting/` are generated (about 320 MB). To rebuild them (downloads ~3 GB from `int.nyt.com` and `www2.census.gov`; Texas needs the most memory):

```bash
pip install shapely pyproj numpy scipy geopandas rasterio
python3 tools/redistricting/build_data.py TX CA PA FL NC MI VA OH GA NV WI AZ NY IL MN CO OR WA NH MD MA NJ TN IN MO SC AL MT KY LA IA WV NM MS AR CT HI ID KS ME NE RI UT
python3 tools/redistricting/elections.py   # adds 2000-2020 to every state file (~1 GB download)
```

## Project layout

```
index.html              page shell + methodology dialog
redistricting.html      redistricting simulator page
js/redistrict/engine.js MCMC engine (runs in a Web Worker and in node)
js/redistrict/map.js    canvas precinct/district map
js/redistrict/app.js    simulator UI
data/redistricting/     generated census-block data (<state>.js + <state>/ map tiles)
tools/redistricting/    data build script
css/styles.css          all styles (light/dark, mobile, print-the-ballot)
js/data/questions.js    the 22 quiz questions
js/data/elections.js    states, races, candidates, measures, sources  ← update this
js/scoring.js           scores, matching, yes/no logic, share links
js/app.js               UI
tests/scoring.test.js   node tests (voter guide)
tests/redistrict.test.js node tests (redistricting engine + data)
tests/load-state.js     node helper that decodes a state file
```

## Updating race data

Everything lives in `js/data/elections.js`. Each candidate looks like:

```js
{
  name: "Jane Doe", party: "D" | "R" | "NP",
  role: "State Senator",
  status: "declared" | "expected" | "exploring" | "undecided",
  econ: -4,          // -10 left .. +10 right
  social: 3,         // +10 liberal .. -10 conservative
  confidence: "high" | "medium" | "low",
  summary: "One or two neutral sentences about their record/platform.",
  stances: { s1: 2, e5: -2 },   // optional: how they'd answer quiz questions (-2..+2)
  sources: [{ label: "Outlet", url: "https://..." }]
}
```

Ballot measures and retention votes use `type: "measure"` or `"retention"` with `yes` / `no` positions, plus optional `linked` quiz questions. Bump `UPDATED` at the top of the file whenever you change data, then run the tests.

### Placement guidelines

- Base placements on record (votes, official actions, signed laws), then platform, then party. Set `confidence` to match.
- Only add `stances` you can back with a source.
- Write summaries neutrally: what they did or said, not whether it was good.

## How matching works

- **Your score** on each axis is the weighted average of your answers (starred questions count double, skipped ones don't count), scaled to ±10.
- **Candidate match** = closeness on the 2D map, blended with question-by-question agreement when we know a candidate's specific stances (up to 45% weight).
- **Yes/no races** compare where a yes vote and a no vote land, plus any directly linked question.
- Results within 3 points are flagged as a close call. Matches under 50% are flagged as weak, and a lone candidate under 50% isn't filled in on the ballot.

The placements are editorial estimates, not endorsements. The site says so throughout and shows sources and confidence for every one.
