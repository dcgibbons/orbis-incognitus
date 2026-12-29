# Orbis Incognitus — Roadmap

A three-episode tabletop 3D exploration anthology built on one reusable TypeScript + Three.js engine.

| Phase | Episode / Focus | Status | Highlights |
| :--- | :--- | :---: | :--- |
| **Phase 1** | **Shared Engine Core** | ✅ Complete | Headless `core`, `world`, `worldgen` (`256×400` deterministic generator), `sim`, Three.js Style A tabletop diorama, procedural WebAudio, keyboard/mouse/gamepad controls |
| **Phase 2** | **Episode I: Columbus (`1492–1540`)** | ✅ Complete | Title & anthology menu, walkable Seville Waterfront (`Royal Palace`, `Royal Outfitter`, `Governor's Home`, `Harbor Tavern`, `Flagship Pier`), logistics/hazards/cargo transfers, walkable `28×22` village courtyards with diplomacy/barter/skirmishes, Crown ratings & ranks, `localStorage` Pub saves + JSON export/import, `OBSERVER (DEMO)` autopilot |
| **Phase 3** | **Clean-Room Anthology & GitHub Pages Prep** | ✅ Complete | Rebranded as **Orbis Incognitus**, reorganized into `src/episodes/`, scrubbed all text & code comments, `base: './'` static build, clean Git history |
| **Phase 4** | **Episode II: Livingstone (`1890–1895`) + Full Audio** | ✅ Complete | Africa-inspired interior silhouette, 5 walkable 3D colonial Ports/depots (palms & steamboat), 12 discoverable `FieldSite` relic/specimen caches, solo explorer Health/Fever & medicine/rest recovery, two-stage Chief negotiation + Local Goods, 3-tier `RumorGraph` + clickable Diary waypoints, visible steamer/rail route arcs, Royal Geographical Society Medal victory & 1895 epilogue modal, plus fixed global-unlock WebAudio engine with limiter & generative procedural music across Episodes I & II |
| **Phase 5** | **Episode III: Before the Ice** | ⏭ Next | Flagship original pre-glacial lost-civilizations game: cylindrical world wrapping (`wrapX`), sea-level/shelf transitions, ice-sheet biomes, multi-era myth & relic discovery |
