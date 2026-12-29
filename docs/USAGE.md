# Orbis Incognitus — AI Development Token Usage

Tracking the AI development "cost" (API turns and token usage) for each episode of the **Orbis Incognitus** anthology.

## Cumulative Comparison

| Milestone | Turns | Fresh Input | Cache Read | Output | Non-Cached | Gross Total |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Episode I: *Columbus*** *(engine + game)* | 518 | 6,065,658 | 80,733,273 | 930,651 | 6,996,309 | 87,729,582 |
| **Episode II: *Livingstone*** *(+ music & polish)* | 128 | 1,969,838 | 26,581,807 | 301,373 | 2,271,211 | 28,853,018 |
| **Episode III: *Before the Ice*** *(global wrapX + lens)* | 81 | 1,175,043 | 19,674,963 | 127,163 | 1,302,206 | 20,977,169 |
| **Trilogy Subtotal (Ep I + II + III)** | **727** | **9,210,539** | **126,990,043** | **1,359,187** | **10,569,726** | **137,559,769** |
| **Code Review & Hardening** *(8-pass 3-persona loop)* | 772 | 4,598,359 | 73,013,282 | 473,990 | 5,072,349 | 78,085,631 |
| **Grand Total** | **1,499** | **13,808,898** | **200,003,325** | **1,833,177** | **15,642,075** | **215,645,400** |

- **Overall project cache hit rate:** **93.5%** (`200,003,325` of `213,812,223` prompt tokens served from cache).
- Episode II used **~32%** and Episode III used **~19%** of Episode I's non-cached tokens thanks to the shared engine, 3D diorama renderer, and UI framework.
- The 8-pass full-trilogy code review & hardening loop used **~48%** of the trilogy build's non-cached tokens (`~73%` of Episode I's).

---

## Episode I: Columbus (`1492–1540`) — 2026-12-28

Complete single-day build from empty workspace to a clean-room, deployed TypeScript + Three.js tabletop exploration anthology with zero external art, audio, or map assets.

### Grand Total Summary

| Metric | Coordinator | 18 Swarm Workers | **Grand Total** |
| :--- | ---: | ---: | ---: |
| **Conversations** | 1 | 18 | **19** |
| **API Turns** | 296 | 222 | **518** |
| **Fresh Input Tokens** | 4,334,502 | 1,731,156 | **6,065,658** |
| **Cache Read Tokens** | 66,731,211 | 14,002,062 | **80,733,273** |
| **Output Tokens** | 405,501 | 525,150 | **930,651** |
| **Non-Cached Total** *(fresh + output)* | 4,740,003 | 2,256,306 | **6,996,309** |
| **Gross Total** *(incl. cache reads)* | 71,471,214 | 16,258,368 | **87,729,582** |

- **Overall prompt cache hit rate:** **93.0%** (`80,733,273` of `86,798,931` prompt tokens served from cache).

### Breakdown by Model

| Model / Role | Turns | Fresh Input | Cache Read | Output | Non-Cached | Gross Total |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Gemini Neon High** *(planning & design)* | 107 | 1,639,599 | 19,908,281 | 158,129 | 1,797,728 | 21,706,009 |
| **Gemini Helium High** *(execution & swarm workers)* | 410 | 3,950,216 | 60,824,992 | 767,040 | 4,717,256 | 65,542,248 |
| **Context Compaction** *(checkpoint)* | 1 | 475,843 | 0 | 5,482 | 481,325 | 481,325 |
| **Total** | **518** | **6,065,658** | **80,733,273** | **930,651** | **6,996,309** | **87,729,582** |

### Breakdown by Workstream / Agent

| Phase / Workstream | Agent | Turns | Fresh Input | Cache Read | Output | Non-Cached | Gross Total |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Coordination & Integration** | Coordinator | 296 | 4,334,502 | 66,731,211 | 405,501 | 4,740,003 | 71,471,214 |
| Core Engine — Architecture & Contracts | `architect` | 7 | 52,910 | 198,401 | 7,163 | 60,073 | 258,474 |
| Core Engine — World & Simulation | `sim-eng` | 14 | 112,216 | 849,114 | 53,852 | 166,068 | 1,015,182 |
| Core Engine — 3D Diorama Renderer | `diorama-eng` | 12 | 92,336 | 562,695 | 52,107 | 144,443 | 707,138 |
| Core Engine — UI & Procedural Audio | `ui-audio-eng` | 8 | 61,982 | 240,913 | 29,769 | 91,751 | 332,664 |
| Rules Research & Formula Verification | `archaeologist` | 42 | 210,164 | 4,550,497 | 45,842 | 256,006 | 4,806,503 |
| Logistics & Transfers — Simulation | `sim-3a` | 14 | 104,176 | 825,329 | 35,197 | 139,373 | 964,702 |
| Logistics & Transfers — Structures Render | `render-3a` | 11 | 89,437 | 534,603 | 17,280 | 106,717 | 641,320 |
| Logistics & Transfers — Modals & HUD | `ui-3a` | 9 | 72,381 | 364,947 | 21,183 | 93,564 | 458,511 |
| Encounters & Diplomacy — Simulation | `sim-3b` | 9 | 94,182 | 497,023 | 31,224 | 125,406 | 622,429 |
| Encounters & Diplomacy — UI | `ui-3b` | 7 | 77,294 | 308,701 | 17,818 | 95,112 | 403,813 |
| Encounters & Diplomacy — Audio & FX | `audio-render-3b` | 9 | 84,378 | 447,801 | 21,899 | 106,277 | 554,078 |
| Campaign Hub & Saves — Simulation | `sim-3c` | 11 | 95,291 | 603,713 | 27,225 | 122,516 | 726,229 |
| Campaign Hub & Saves — Hub UI | `ui-3c` | 8 | 82,864 | 375,913 | 26,761 | 109,625 | 485,538 |
| Campaign Hub & Saves — Audio Cues | `audio-3c` | 5 | 41,436 | 110,992 | 9,338 | 50,774 | 161,766 |
| Parity Pass — Documentation | `docs-3d` | 18 | 92,398 | 877,880 | 18,281 | 110,679 | 988,559 |
| Parity Pass — Interiors & Events Sim | `sim-3d` | 14 | 118,406 | 962,801 | 40,337 | 158,743 | 1,121,544 |
| Parity Pass — Interior 3D Scenes | `render-3d` | 11 | 121,784 | 807,601 | 44,928 | 166,712 | 974,313 |
| Parity Pass — Courtyard & Quay Bars | `ui-3d` | 13 | 127,521 | 883,138 | 24,946 | 152,467 | 1,035,605 |

### What Episode I Delivered

- Reusable headless TypeScript simulation (`core`, `world`, `worldgen`, `sim`) with **zero Three.js or DOM dependencies**
- Deterministic 4-stage procedural world generator (`256×400`, continents, rivers, biomes, mines, landmarks, 200 settlements)
- Single-context **Three.js** Style A tabletop diorama + walkable **Seville Waterfront** (5 distinct buildings) + walkable **village courtyards** (real-time diplomacy, barter, combat, outposts)
- Procedural **WebAudio** sound effects & fanfares (zero external audio files)
- **Title & Anthology Menu** with 3-episode scaffold (`Columbus`, `Livingstone`, `Before the Ice`), `Observer (Demo)` autopilot, `localStorage` Pub saves, and `.json` export/import
- **69 passing unit tests** across 5 Vitest suites, strict clean-room scrub, and **GitHub Pages** deployment workflow (`base: './'`)

*Note: Counts reflect transcript totals captured immediately before writing this document (so the final turn saving `docs/USAGE.md` is not included).*

---

## Episode II: Livingstone (`1890–1895`) — 2026-12-28

Full solo Victorian interior exploration build (MVP + Option A), generative procedural WebAudio & music engine for both Episodes I & II, Episode I & II polish pass (Observer Mode town fix, interior footsteps, Episode II save persistence, clean-room Americas map for Episode I, build/CI cleanup).

### Grand Total Summary

| Metric | Coordinator *(delta)* | 4 Swarm Workers | **Grand Total** |
| :--- | ---: | ---: | ---: |
| **Conversations** | 1 | 4 | **5** |
| **API Turns** | 85 | 43 | **128** |
| **Fresh Input Tokens** | 1,550,423 | 419,415 | **1,969,838** |
| **Cache Read Tokens** | 23,516,043 | 3,065,764 | **26,581,807** |
| **Output Tokens** | 165,630 | 135,743 | **301,373** |
| **Non-Cached Total** *(fresh + output)* | 1,716,053 | 555,158 | **2,271,211** |
| **Gross Total** *(incl. cache reads)* | 25,232,096 | 3,620,922 | **28,853,018** |

- **Overall prompt cache hit rate:** **93.1%** (`26,581,807` of `28,551,645` prompt tokens served from cache).

### Breakdown by Model

| Model / Role | Turns | Fresh Input | Cache Read | Output | Non-Cached | Gross Total |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Gemini Neon High** *(planning & design)* | 21 | 632,837 | 4,171,975 | 39,872 | 672,709 | 4,844,684 |
| **Gemini Helium High** *(execution & swarm workers)* | 106 | 1,334,924 | 21,897,024 | 256,713 | 1,591,637 | 23,488,661 |
| **Context Compaction** *(checkpoint)* | 1 | 2,077 | 512,808 | 4,788 | 6,865 | 519,673 |
| **Total** | **128** | **1,969,838** | **26,581,807** | **301,373** | **2,271,211** | **28,853,018** |

### Breakdown by Workstream / Agent

| Phase / Workstream | Agent | Turns | Fresh Input | Cache Read | Output | Non-Cached | Gross Total |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Coordination, Integration & Polish** | Coordinator *(delta)* | 85 | 1,550,423 | 23,516,043 | 165,630 | 1,716,053 | 25,232,096 |
| Full WebAudio & Procedural Music Engine | `audio-full` | 5 | 69,027 | 143,231 | 33,861 | 102,888 | 246,119 |
| Episode II Health, Barter, Rumors & Travel Sim | `sim-ep2` | 17 | 131,488 | 1,323,728 | 42,180 | 173,668 | 1,497,396 |
| Zanzibar Port Quay, Field Sites & Route Arcs 3D | `render-ep2` | 13 | 136,268 | 1,120,639 | 34,912 | 171,180 | 1,291,819 |
| Episode II Modals, Village Bar & HUD Wiring | `ui-ep2` | 8 | 82,632 | 478,166 | 24,790 | 107,422 | 585,588 |

### What Episode II & Polish Pass Delivered

- **Episode II: *Livingstone* (`1890–1895`)** — clean-room Africa-inspired `256×256` interior, 5 coastal/river hubs (`Zanzibar Quay`, `Port Mombasa`, `Cape Landing`, `Congo River Depot`, `Great Rift Station`), 12 discoverable `FieldSite` pickups, solo HP/fever survival, canoe portage, item-in-hand barter, 3-tier rumor graph, fast-travel routes, cache huts, Royal Geographical Society victory
- **Procedural WebAudio & Generative Music** — global unlock, resume queue, limiter, distinct Episode I & II arrangements + ambient beds, and walkable interior footsteps
- **Episode I & II Polish Pass** — Observer Mode autonomous village visits & Seville return loop, Episode II `SaveSnapshotV1` persistence (`fieldSites`, `rumorGraph`, `livingstoneMeta`), auto-enter colonial ports (`hubEntered` with hysteresis), clean-room **Americas & Caribbean** silhouette for *Western Sea (1492)*, sourcemaps disabled (`-3.6 MB`), and split `build`/`deploy` GitHub Pages workflow
- **87 passing unit tests** across 6 Vitest suites

*Note: Counts reflect transcript totals captured immediately before writing this update to `docs/USAGE.md` (exact coordinator delta since `2026-12-29T00:11:19Z` plus the 4 Episode II swarm workers).*

---

## Episode III: Before the Ice (`1920–1939`) — 2026-12-29

Complete solo-coordinator build of the Interwar global archaeological & oceanographic finale (`320×240` `wrapX: true` globe, `−120 m` Glacial Bathymetry Lens, 8 megalithic sites, Star-Tablet triangulation, World Congress victory, London Quay 3D waterfront, Star-Atlas Dossier, and completion pass).

### Grand Total Summary

| Metric | Coordinator *(delta)* | Swarm Workers | **Grand Total** |
| :--- | ---: | ---: | ---: |
| **Conversations** | 1 | 0 | **1** |
| **API Turns** | 81 | 0 | **81** |
| **Fresh Input Tokens** | 1,175,043 | 0 | **1,175,043** |
| **Cache Read Tokens** | 19,674,963 | 0 | **19,674,963** |
| **Output Tokens** | 127,163 | 0 | **127,163** |
| **Non-Cached Total** *(fresh + output)* | 1,302,206 | 0 | **1,302,206** |
| **Gross Total** *(incl. cache reads)* | 20,977,169 | 0 | **20,977,169** |

- **Overall prompt cache hit rate:** **94.4%** (`19,674,963` of `20,850,006` prompt tokens served from cache).

### Breakdown by Model

| Model / Role | Turns | Fresh Input | Cache Read | Output | Non-Cached | Gross Total |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Gemini Neon High** *(planning & design)* | 18 | 364,588 | 3,751,667 | 33,232 | 397,820 | 4,149,487 |
| **Gemini Helium High** *(execution)* | 63 | 810,455 | 15,923,296 | 93,931 | 904,386 | 16,827,682 |
| **Total** | **81** | **1,175,043** | **19,674,963** | **127,163** | **1,302,206** | **20,977,169** |

### What Episode III Delivered

- **1920–1939 Global World (`320×240`, `wrapX: true`)** — clean-room continents with navigable **Panama & Suez canals**, **Doggerland / Bimini / Sundaland / Mid-Atlantic** submerged Ice Age shelves, 6 Port Hubs, 8 Megalithic Regions, 12 Field Specimen sites, and procedural globe mode
- **Core Archaeological Loop** — credibility-gated 1920s gear, **Equinox (`MAR/SEP`) / Solstice (`JUN/DEC`)** alignment windows, `5/7` Star-Tablet triangulation unlocking *The First Dawn Sanctuary*, **World Congress** grant/victory ranks, **14-clue myth rumor graph**, **Star-Atlas Dossier** tab, and **Wait 1 Month** season control
- **3D Visuals & Audio** — smooth plateau **`−120 m` Glacial Bathymetry Lens (`G`)**, T-pillar megalith markers & golden triangulation arcs, `wrapX` camera antimeridian snap, distinct **1920s London Quay** waterfront, **`'ancient'` procedural music mode**, sonar ping & solstice chord cues
- **Bug Fixes & Persistence** — fast-travel vessel relocation, megalith auto-discovery on approach, `SaveSnapshotV1` persistence (`megalithsDelta`, `beforeIceMeta`)
- **96 passing unit tests** across 7 Vitest suites

*Note: Counts reflect transcript totals captured immediately before writing this update to `docs/USAGE.md` (exact coordinator delta after the 296 Ep I + 85 Ep II turns).*

---

## Full-Trilogy Code Review & Hardening (8 Passes) — 2026-12-29

Iterative multi-perspective read-only `/code-review-loop` across all 3 episodes (`Staff Engineer`, `Engineering Manager`, and `Performance & Systems`), fixing every verified finding and re-running `tsc`, `vitest`, `vite build`, safe-DOM, and clean-room checks until all 3 reviewers returned **`NO FINDINGS`** on Pass 8.

### Grand Total Summary

| Metric | Coordinator *(delta)* | 24 Review Subagents | **Grand Total** |
| :--- | ---: | ---: | ---: |
| **Conversations** | 1 | 24 | **25** |
| **API Turns** | 124 | 648 | **772** |
| **Fresh Input Tokens** | 998,097 | 3,600,262 | **4,598,359** |
| **Cache Read Tokens** | 32,008,181 | 41,005,101 | **73,013,282** |
| **Output Tokens** | 136,011 | 337,979 | **473,990** |
| **Non-Cached Total** *(fresh + output)* | 1,134,108 | 3,938,241 | **5,072,349** |
| **Gross Total** *(incl. cache reads)* | 33,142,289 | 44,943,342 | **78,085,631** |

- **Overall prompt cache hit rate:** **94.1%** (`73,013,282` of `77,611,641` prompt tokens served from cache).

### Breakdown by Model

| Model / Role | Turns | Fresh Input | Cache Read | Output | Non-Cached | Gross Total |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Gemini Neon High** *(planning & review)* | 19 | 287,972 | 3,829,251 | 18,060 | 306,032 | 4,135,283 |
| **Gemini Helium High** *(execution & 24 reviewers)* | 752 | 4,306,432 | 68,673,989 | 450,559 | 4,756,991 | 73,430,980 |
| **Context Compaction** *(checkpoint)* | 1 | 3,955 | 510,042 | 5,371 | 9,326 | 519,368 |
| **Total** | **772** | **4,598,359** | **73,013,282** | **473,990** | **5,072,349** | **78,085,631** |

### Breakdown by Review Pass

| Workstream / Pass | Agents | Turns | Fresh Input | Cache Read | Output | Non-Cached | Gross Total |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Coordination, Fixes & Verification** | Coordinator *(delta)* | 124 | 998,097 | 32,008,181 | 136,011 | 1,134,108 | 33,142,289 |
| Pass 1 *(initial full-trilogy audit)* | 3 | 89 | 1,490,549 | 15,387,616 | 53,450 | 1,543,999 | 16,931,615 |
| Pass 2 *(cargo, saves & UI guards)* | 3 | 153 | 503,499 | 9,986,054 | 64,338 | 567,837 | 10,553,891 |
| Pass 3 *(Perf `NO FINDINGS`; ship IDs & staging)* | 3 | 112 | 450,637 | 5,225,621 | 44,458 | 495,095 | 5,720,716 |
| Pass 4 *(modal open order & atomic commit)* | 3 | 94 | 330,976 | 4,090,471 | 46,087 | 377,063 | 4,467,534 |
| Pass 5 *(rebuild dedupe & contention UX)* | 3 | 93 | 322,188 | 3,811,785 | 50,750 | 372,938 | 4,184,723 |
| Pass 6 *(Perf `NO FINDINGS`; fog reset & title guard)* | 3 | 45 | 236,930 | 1,579,951 | 44,645 | 281,575 | 1,861,526 |
| Pass 7 *(EM + Perf `NO FINDINGS`; 1-line cleanup)* | 3 | 38 | 178,119 | 668,668 | 24,706 | 202,825 | 871,493 |
| Pass 8 *(3/3 `NO FINDINGS` — clean exit)* | 3 | 24 | 87,364 | 254,935 | 9,545 | 96,909 | 351,844 |

### What the 8-Pass Review Loop Delivered

- **Cross-episode safety & architecture:** decoupled `barterItems.ts` / `beforeIce.ts` from `src/episodes/*`, enforced `worldMeta.episodeId` + `!snapshot.worldMeta` guard order, protected `prime_keystone` & `star_tablet` from accidental port sale, fixed `ANCHOR_SHIP` cargo conservation (`SHIP`/`CACHE` creation + `nextShipId(world)`), and added `fogEnabled` reset on save import
- **Save/restore atomicity & zero side-effect leaks:** added `ExpeditionController` `{ skipInitialScan?: boolean }`, isolated staging `EventBus`, `predecodedFog` RLE reuse, post-commit `clock.setState` + `syncClockCursor()`, and `loadingEpisode` guards across `loadEpisodeFresh`, `applyImportedSnapshot`, `openTitleMenu`, and `ReturnModal`
- **UI & rendering polish:** fixed `europeModal.open()` ordering & `pubBanner` staleness, London Quay signage/buildings & `WaterfrontBar`, Ep III end-screen cards, `lastShadowHalf` cache, `clearMegaliths()`, `addWrappedBezierArc()`, and eliminated 2×–3× chunk/prop/megalith rebuilds on save restore
- **100 passing unit tests** across 7 Vitest suites (`+4` regression tests covering `worldMeta`, `nextShipId` 2-ship collision, `skipInitialScan`, and `predecodedFog`), clean production build (`zero .js.map`), safe-DOM clean, and clean-room clean

*Note: Counts reflect transcript totals captured immediately before writing this update to `docs/USAGE.md` (exact coordinator delta after turn 462 plus all 24 read-only review subagent transcripts).*
