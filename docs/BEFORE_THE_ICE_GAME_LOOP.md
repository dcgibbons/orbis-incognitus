# Episode III: *Before the Ice* (`1920–1939`) — Game Loop Audit & Redesign

Applying the `game-loop-designer` framework to turn **Episode III: *Before the Ice*** from a faithful simulation into a tense, tactile, replayable exploration game — **design doc first, zero code edits until approved.**

---

## 1. Honest Audit of the Current Build

Grounded in the existing implementation: [definition.ts](file:///home/chadwick/Projects/7cities/src/episodes/before-the-ice/definition.ts), [worldLoader.ts](file:///home/chadwick/Projects/7cities/src/episodes/before-the-ice/worldLoader.ts), and [beforeIce.ts](file:///home/chadwick/Projects/7cities/src/engine/sim/beforeIce.ts).

### 5-Minute Core-Verb Test: **FAIL**
Strip away the Star-Tablet counter and score: steering a ship between coordinates, opening a port modal, clicking *Wait 1 Month*, and clicking *Excavate* is **not** fun for five minutes on its own.

### Concrete Red Flags Found in Code

| Red Flag | Current Code Evidence | Why It Feels Flat |
| :--- | :--- | :--- |
| **Binary permission-key upgrades** | `attemptExcavateMegalith()` (`beforeIce.ts:154-162`) checks `site.requiredGearTags` (`excavation`, `survey`, `bathymetry`, `theodolite`, `deep_rig`, `diving_bell`) as static booleans. | Buying gear doesn't change *how* you play — it only turns a red error message green. |
| **Dead resource & fake grant system** | `grantLevel = 1 + Math.floor(credibility / 25)` (`beforeIce.ts:107`, `223`) is displayed and never pays out. All 6 required tools cost `575g` total (`60+55+90+110+120+140`), while each archived specimen pays `90g` (`beforeIce.ts:219`) with no late-game sinks. | Once the 6 tools are bought, funding stops mattering completely. |
| **Spreadsheet modals cover the world** | Star-Atlas (`portModal.ts`), Outfitter (`europeModal.ts`), and Excavate run inside blocking panels; `"Wait 1 Month"` advances the calendar in one click. | The 3D globe and submerged shelves sit frozen behind UI text while play happens in buttons. |
| **Coords handed over verbatim** | Tier 2 myth clues in `buildBeforeIceRumorGraph()` (`beforeIce.ts:369`) literally print `(x, y)` coordinates, required gear, and window. | Zero deduction, zero visual landmark hunting, zero "aha!" discovery moment. |
| **Passive hazards & zero race pressure** | Storms/shallow water fire silent deductions; there is no active rival competing for the 8 sites or the `1939` deadline. | Time feels like a number counting up instead of a chase. |

---

## 2. Redesigned 9-Point Nested Game Loop

### 1. Core Loop (Seconds → 2 min)
> **Ping** the world with an active 3D **Sonar / Survey Pulse** → **Read** returning acoustic echoes & glowing submerged anomalies → **Commit** to a 3-layer **Push-Your-Luck Field Pull** (risk hull/crew/time for bigger finds) → **Reinvest** samples into rigs, specialists, and star-bearings → **Chase** deeper, contested sites ahead of storms and rivals.

- **Primary verb:** **Hold/tap `Space` (or right-click) to fire an expanding 3D Sonar / Geomagnetic Pulse** around your vessel or survey party.
  - Water pulses sweep outward across the `-120 m` seabed, briefly painting drowned ridges, wreck silhouettes, thermal vents, and faint megalithic masonry with pitch-mapped WebAudio echoes (low dull thud = silt, crisp bronze chime = cut stone, urgent double-ping = deep anomaly).
  - Land pulses sweep a brass **Theodolite / Ground-Penetrating** ring that lights up buried walls, geoglyph lines, and horizon star-bearings.
- **Why it passes the 5-minute test:** Moving and pinging becomes a tactile **hot-and-cold treasure hunt** directly on the living 3D diorama — no menus required to enjoy sweeping uncharted shelves and watching lost ridges light up out of the dark.

### 2. Session / Meso Loop (10–20 min)
Each **Chartered Expedition** is a tense out-and-back leg:
1. **Brief & Loadout (1 min):** At London Quay (or a chartered forward base like Cairo, Lima, or Batavia), accept 1–2 World Congress **Field Commissions**, pick **2 Ship Rigs** + **2 Specialist Crew** (later 4), and buy a tight **Coal / Provisions / Hull** buffer.
2. **Outbound Sweep (5–10 min):** Follow intersecting **brass star-bearing arcs** and village rumors across the 3D globe. Ping submerged shelves, weather squalls, and resolve 1–2 quick **Field Dilemmas**.
3. **At-Site Push-Your-Luck Pull (2–4 min):** Engage a non-blocking, world-anchored **3-Layer Dig/Dive Strip** (*Layer 1: Surface Rubbing* → *Layer 2: Deep Core* → *Layer 3: Vault / Trench*). Each pull raises yield & Star-Bearing chance, while ticking up a visible **Hazard Meter** (flooding, cave-in, fever, rival arrival). Bail out safe with partial finds — or risk the hull for the full Star-Tablet.
4. **Return & Debrief (1–2 min):** Limp back to port before coal runs dry or the seasonal window closes. Choose whether to **Donate** specimens (Credibility + Museum Archive + Grant Tier) or **Auction** them (Funding `£` for rigs/coal/repairs).

### 3. Meta / Spiral Loop (Across Voyages & Sessions)
- **Within a campaign (`1920–1939`):** Real **Annual Grant Disbursements** (Credibility unlocks recurring `£` stipends every January), **Forward Base Charters** (opening resupply/drydock/rig-swap hubs closer to target theaters), **Hull Class upgrades**, and a roster of **Recruitable Specialists**.
- **Across runs (`localStorage` Antiquarian Archive):** Persists **Museum Codex discoveries**, **Unlocked Starting Specialists** (e.g., reaching 50 Credibility once lets future campaigns start with the *Archaeo-Astronomer*), and **Expedition Challenge Charters** (Procedural Globe, Aggressive Rival, Tight Budget).
- *Genre note:* No artificial "+3% speed" grind — persistence expands **knowledge, starting specialists, and replay configurations**.

### 4. Economy Design (Sinks First)

| Resource | Tier | Primary **Sinks** (Designed First) | Primary **Faucets** | Intended Pinch Point |
| :--- | :--- | :--- | :--- | :--- |
| **Funding (`£`)** | Soft | Coal & provisions, Hull drydock repairs, Specialist salaries (per voyage), Rig purchases/swaps, Forward Base charters, Bribes/permits in 1933–1939 | **Auctioning** specimens at port, Congress **Commissions**, **Annual Grant** payout each Jan, salvage echoes | Always choosing between *safer logistics* vs. *better capability* |
| **Credibility (`0–100`)** | Scarce / Strategic | Unlocks higher Annual Grant tiers, Congress permits, Advanced Rigs, Specialist recruits, World Congress final hearing | **Donating** specimens (instead of auctioning), decoding Star-Tablets, refuting rival claims | The core **£ vs. Credibility** fork after every voyage |
| **Coal / Provisions / Hull** | Voyage Tension | Consumed by distance, storms, sonar overdrive pings, and pushed dive/dig layers | Port refuel/repair, forward bases, rare wreck salvage, coastal villages | Deciding when to **push one more ping** vs. **turn back now** |
| **Star-Bearings (`0–7` arcs)** | Discovery | Visually cross-intersect on the 3D globe to reveal *The First Dawn Sanctuary* without printing raw `(x, y)` coordinates | Completing Layer 3 of megalith sites, aligning Equinox/Solstice transits | Replaces checklist coordinates with genuine spatial deduction |

Every faucet feeds at least one recurring sink; there is zero dead gold after buying tools.

### 5. Progression System (Vertical + Horizontal)

**Horizontal — Active Ship Rig Slots (Equip 2 of 4+ at port):**
- **Wide-Beam Echo-Sounder:** Doubles sonar radius and highlights shelf contours longer; higher coal draw per pulse.
- **Pressurized Diving Bell:** Unlocks Layer 3 (*Trench/Vault*) at submerged sites; slows max cruising speed.
- **Survey Seaplane:** Launches a brief scout arc over inland fog and geoglyphs (great for Anatolia / Amazon); consumes extra provisions and is grounded during storms.
- **Reinforced Ice-Bow:** Cuts through polar floes and shallow-water grounding hazards; unlocks high-latitude shortcuts.

**Horizontal — Specialist Crew Slots (2 Early → 3 Mid → 4 Late):**
- **Master Diver:** Halves flooding gain on submerged Layer 2–3 pulls; boosts salvage recovery.
- **Archaeo-Astronomer:** Widens Equinox/Solstice alignment windows by ±1 month and sharpens Star-Bearing arc intersections on the globe.
- **Diplomat / Fixer:** Unlocks extra peaceful/bribe options in Field Dilemmas and halves 1933–1939 permit tariffs.
- **Geophysicist:** Reveals acoustic resonance signatures from further away (fewer false-positive pings) and protects against cave-ins.

**How the Three Eras Feel Different:**
- **Early (`1920–1924` — Coastal Pioneer):** Small vessel, 2 crew slots, tight funding, hand-scanning Mediterranean & Atlantic shelves, learning the ping → pull → return rhythm.
- **Mid (`1925–1932` — Global Network):** Forward bases open (Cairo, Lima, Batavia), 3 crew slots, active **AI Rival** appears, Star-Bearing arcs begin crossing the globe.
- **Late (`1933–1939` — Race to First Dawn):** Rising global tensions close certain ports/permits, storms intensify, 4 crew slots, high-stakes submerged **Prime Sanctuary** triangulation race before the 1939 Congress closes.

### 6. Escalation Plan
- **Visible AI Rival (*Von Falkenberg Syndicate*):** A physical dark-hulled vessel with a sweeping searchlight roaming the 3D globe. It follows the same rumor network, races toward discovered sites, and can *strip* Layer 1–2 specimens or lock a site behind a hasty dynamite claim unless you intercept, beat them there, or spend Credibility/Fixer leverage to contest it.
- **Geopolitical Calendar (`1933–1939`):** Regional sea lanes gain naval permit checks, rising insurance/coal costs, and seasonal storm corridors — shifting route planning from shortest line to smartest risk.
- **Multi-Layer Late Sites:** *The First Dawn Sanctuary* chains a surface bathymetry sweep, an underwater diving-bell pull, and a synchronized solstice bearing check inside one high-tension finale.

### 7. Meaningful Choices (Every Cycle)
- **Pre-voyage:** Which **2 Rigs** and **2–4 Specialists** fit the target theater?
- **Mid-voyage:** **2–3 choice Field Dilemmas** (no free lunch — trade hull/coal/time/credibility/crew health).
- **At-site:** Push to Layer 2 or Layer 3, or **Bank & Extract** before the hazard meter breaks?
- **Post-voyage:** **Auction** for immediate `£` (rigs/repairs/coal) vs. **Donate** for Credibility (grants/permits/ending rank)?

### 8. Feedback & Juice Requirements (Part of the Core Verb)
- **3D Sonar / Survey Ring:** Smooth expanding brass/cyan shader ring on ocean & terrain, decaying echo silhouettes that linger 6–8 s, and directional shimmer ticks toward the strongest nearby ping.
- **Pitch-Scaled WebAudio Echoes:** Distinct filtered ping + return resonance for empty seabed, ancient masonry, wrecks, and megalithic vaults (built on existing `AudioSynth`).
- **World-Space Floating Callouts:** Crisp `+£90`, `+12 Cred`, `−1 Hull`, `✦ Bearing Locked!` rising directly above the vessel miniature instead of corner toast spam.
- **Living Globe Sightlines:** Rising woodsmoke over nearby unseen villages, faint turquoise shelf glints under shallow water, drifting squall clouds, wake ribbons, subtle camera micro-zoom on Layer 3 breakthroughs, and the Rival vessel's warm searchlight cone.

### 9. Return Hooks & Loss Banking
- **Next-Unlock Signpost:** London Quay always previews the next reachable Grant Tier, Rig, or Specialist (*"18 Cred to Annual Grant II & Archaeo-Astronomer"*).
- **Loss Banking:** If hull fails or `1939` expires, discovered **Codex entries**, decoded **Star-Bearing lore**, and unlocked **Starting Specialists / Challenge Charters** still save permanently to the **Antiquarian Archive** (`localStorage`).
- **Replay Variety:** Procedural Globe mode reshuffles submerged shelves and megalithic sites with the exact same visual ping-and-triangulate loop.

---

## 3. Data Structures & Phased Implementation Plan

All simulation interfaces stay headless inside `src/engine/sim/` (**zero Three.js or DOM imports**); rendering reads snapshots inside `src/engine/render/`.

```ts
export type ShipRigId =
  | 'wide_echo_sounder'
  | 'diving_bell'
  | 'survey_seaplane'
  | 'reinforced_ice_bow';

export type SpecialistId =
  | 'master_diver'
  | 'archaeo_astronomer'
  | 'fixer'
  | 'geophysicist';

export interface SonarPulseState {
  id: number;
  originX: number;
  originY: number;
  radius: number;
  maxRadius: number;
  medium: 'sea' | 'land';
  echoes: Array<{
    x: number;
    y: number;
    kind: 'shelf' | 'wreck' | 'masonry' | 'megalith' | 'rival';
    strength: number; // 0..1
    revealedAtRadius: number;
  }>;
}

export interface FieldPullSession {
  siteId: string;
  layer: 1 | 2 | 3;          // Surface -> Deep Core -> Vault/Trench
  hazard: number;            // 0..100 (break at 100)
  bankedSpecimens: string[];
  bearingFragmentReady: boolean;
  canPushDeeper: boolean;
  active: boolean;
}

export interface FieldDilemma {
  id: string;
  title: string;
  prompt: string;
  choices: Array<{
    id: string;
    label: string;
    costHint: string;
    requiresSpecialist?: SpecialistId;
    requiresRig?: ShipRigId;
  }>;
}

export interface RivalVesselState {
  id: string;
  name: string;
  x: number;
  y: number;
  targetSiteId: string | null;
  progress: number;          // 0..100 at target site
  claimedSiteIds: string[];
  headingRad: number;
  activeFromYear: number;
}

export interface AntiquarianArchiveV1 {
  version: 1;
  discoveredCodexIds: string[];
  unlockedStartingSpecialists: SpecialistId[];
  bestRankTitle: string;
  completedCampaigns: number;
  challengeModesUnlocked: string[];
}
```

### Phased Build Roadmap

| Phase | Scope | Playtest Gate |
| :--- | :--- | :--- |
| **Phase A — Core Verb Prototype** | **3D Sonar / Survey Pulse** (`Space`/click), WebAudio return echoes, lingering seabed/ruin silhouettes, **world-space floating callouts**, and non-blocking **3-Layer Push-Your-Luck Field Pull** strip. | **5-Minute Test:** Actually play in the browser with rewards muted — is pinging and pulling fun on its own? Tune radius/speed/echoes/risk before moving on. |
| **Phase B — Economy & Loadout Loop** | Working **Annual Grants**, **Donate vs. Auction** port fork, **Coal/Provisions/Hull** voyage pinch point, **2 Ship Rig slots**, **2→4 Specialist slots**, and **Forward Base Charters**. | Verify zero dead currencies and that swapping rigs/specialists noticeably changes a voyage. |
| **Phase C — Geodesic Triangulation & Dilemmas** | Replace raw `(x, y)` clue strings with **visual brass Star-Bearing arcs** intersecting on the 3D globe; add 12–15 **interactive Field Dilemmas** tied to rigs/specialists. | Verify players can deduce *The First Dawn Sanctuary* visually from the globe without reading coordinates. |
| **Phase D — Rival AI, Tension & Archive** | Visible **Von Falkenberg Syndicate** vessel racing on the 3D globe, `1933–1939` geopolitical sea-lane permits/storms, and persistent **`AntiquarianArchiveV1`** (`localStorage`). | End-to-end 1920–1939 run feels like a chase; losing still unlocks something for the next run. |

*(Every phase keeps `src/engine/sim/` DOM/Three.js-free, clean-room, and covered by Vitest unit tests before merging.)*
