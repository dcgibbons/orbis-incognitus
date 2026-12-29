# Orbis Incognitus — Shared Engine Architecture

Reusable TypeScript + Three.js tabletop exploration engine powering a three-episode anthology:

1. **Episode I: Columbus (`1492–1540`)** — `src/episodes/columbus/` *(playable)*
2. **Episode II: Livingstone (`1890–1895`)** — `src/episodes/livingstone/` *(playable)*
3. **Episode III: Before the Ice (`c. 12,000 BCE`)** — `src/episodes/before-the-ice/` *(planned)*

All shared contracts live in [`src/engine/types.ts`](../src/engine/types.ts).

---

## 1. Strict Layer Boundaries

- **Headless simulation** (`src/engine/{core,world,worldgen,sim}/`) contains **zero Three.js and zero DOM imports**, so it runs deterministically in Vitest, Node, or Web Workers.
- **Presentation** (`src/engine/{render,audio,ui}/`) consumes read-only world queries (`WorldQueryLike`), snapshots (`HudSnapshot`), and events (`EngineEvent`).
- **Episodes** (`src/episodes/<id>/`) provide `GameDefinition` data cartridges and world loaders without altering engine internals.
- **Composition root** (`src/main.ts`) wires the active episode, headless simulation, renderer, procedural audio synth, input controller, and UI together.

```mermaid
flowchart TB
  subgraph Episodes["Episodes (src/episodes/)"]
    E1["I · Columbus (playable)"]
    E2["II · Livingstone (planned)"]
    E3["III · Before the Ice (planned)"]
  end

  Contracts["Shared Contracts: src/engine/types.ts"]

  subgraph Headless["Headless Simulation (zero Three.js / DOM)"]
    Core["core/ (SeededRng, EventBus)"]
    World["world/ (WorldMap, fog & dirty chunks)"]
    WorldGen["worldgen/ (4-stage procedural generator)"]
    Sim["sim/ (clock, inventory, journal, logistics, transfer, encounter, campaign, villageScene, saveManager, expedition)"]
  end

  subgraph Presentation["Presentation Layer (Three.js / WebAudio / DOM)"]
    Render["render/ (DioramaRenderer, InteriorDioramaRenderer, chunkMesh, props, partyMesh, camera)"]
    Audio["audio/ (AudioSynth)"]
    UI["ui/ (TitleScreen, HudController, EuropeModal, VillageBar, WaterfrontBar, TransferModal, EncounterModal, ReturnModal, InputController)"]
  end

  Main["src/main.ts"]

  Episodes --> Contracts
  Headless --> Contracts
  Presentation --> Contracts

  Main --> Episodes
  Main --> Headless
  Main --> Presentation
```

## 2. Shared Engine Primitives

| Layer | Directory | Responsibility |
| :--- | :--- | :--- |
| **Contracts** | `src/engine/types.ts` | Frozen types, enums, and interface definitions |
| **Core** | `src/engine/core/` | Seeded Mulberry32 PRNG (with Irwin-Hall `bell()`), typed `EventBus<T>` |
| **World** | `src/engine/world/` | `WorldMap`, fog-of-war (`0..3`), `16×16` dirty chunk tracking, structures |
| **WorldGen** | `src/engine/worldgen/` | Deterministic 4-stage procedural continent, river, biome, mine & settlement generator |
| **Simulation** | `src/engine/sim/` | Calendar/seasons, bulk + discrete inventory, clue diary, logistics, cargo transfers, encounters, campaign scoring, walkable village/quay controllers, saves |
| **Renderer** | `src/engine/render/` | Single-context `WebGLRenderer` driving overworld diorama + village courtyard + harbor waterfront scenes |
| **Audio** | `src/engine/audio/` | Procedural WebAudio sound effects and fanfares (zero external assets) |
| **UI & Input** | `src/engine/ui/` | Safe-DOM (`textContent` / `replaceChildren`) parchment-and-brass UI, keyboard/mouse/gamepad controller |
| **Episodes** | `src/episodes/` | `EPISODES` registry + Episode I–III definitions and loaders |

## 3. Clean-Room Guarantee

- **100% original code, procedural 3D art, procedural WebAudio, and deterministic world generation.**
- Zero external binary/ROM/map assets are bundled into `dist/` or required at runtime.
- `vite.config.ts` sets `base: './'` so production builds deploy cleanly to any static host or GitHub Pages subpath.
