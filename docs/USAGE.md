# Orbis Incognitus — AI Development Token Usage

Tracking the AI development "cost" (API turns and token usage) for each episode of the **Orbis Incognitus** anthology.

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

## Episode II: Livingstone (`1890–1895`)

*TBD — not yet started.*

---

## Episode III: Before the Ice (`c. 12,000 BCE`)

*TBD — not yet started.*
