# Orbis Incognitus

A stylized 3D tabletop exploration anthology built with **TypeScript**, **Three.js**, **Vite**, and procedural **WebAudio** — zero external textures, audio files, or 3D models.

## Episodes

| Episode | Title | Era | Status |
| :---: | :--- | :--- | :---: |
| **I** | **Columbus** | 1492–1540 | **Playable** |
| **II** | **Livingstone** | 1890–1895 | **Playable** |
| **III** | **Before the Ice** | c. 12,000 BCE | Coming Soon |

## Features (Episode I: Columbus)

- **Title & Anthology Menu** — choose between the curated **Western Sea (1492)** chart or any seeded **Uncharted World (World Maker)**, select difficulty (`Novice`, `Journeyman`, `Master`, or `Observer (Demo)`), continue from a saved Pub quest, or import a `.json` save.
- **Walkable Seville Waterfront** — begin in port in 1492 and walk between the **Royal Palace**, **Royal Outfitter**, **Governor's Home**, **Harbor Tavern (Pub)**, and **Flagship Pier**.
- **3D Tabletop Overworld** — seamless zoom from angled low-poly relief diorama to full parchment world chart, seasonal foliage, fog-of-war, hidden-village spotting on `Journeyman`/`Master`, rivers, gold mines, and landmarks.
- **Logistics & Encounters** — provisions, tropical spoilage, polar barriers, mountain/swamp pace hazards, storms, unattended-ship desertion, bearer runaways, fort revolts, atomic cargo/cache transfers, and walkable `28×22` village courtyards with diplomacy, barter, combat, missions, and forts.
- **Static & Self-Contained** — runs 100% client-side with `localStorage` Pub saves and portable `.json` export/import.

## Features (Episode II: Livingstone)

- **Explorer Pack & Hand Slot (`I`)** — carry discrete items (`Folding Canoe`, `Brass Sextant`, `Field Medicine Kit`, trade gifts, specimens, relics), hold one item in hand for contextual village barter or Port turn-ins, and stash heavy gear inside buildable **Cache Huts**.
- **Canoe Navigation & Portage** — paddle smoothly along interior rivers and coastal shallows while carrying a `Folding Canoe`, with portage encumbrance on land when short on bearers.
- **3-Tier Rumor Graph & Compass Bearings (`B`)** — trade preferred items to elders to unlock multi-hop clues pointing to the **Hidden Royal Tomb**, then recover the **Golden Scepter of the Rift** before `1895`.
- **Ports & Ticket Offices (`P`)** — 5 coastal Ports and river depots offering equipment, provisions, bearers, Society relic bounties, steamer/rail fast travel, and `localStorage`/`.json` saves.

## Development

```bash
npm install
npm run dev        # local Vite dev server
npm run typecheck  # tsc --noEmit
npm test           # vitest run
npm run build      # production bundle in dist/
```

## Deploying to GitHub Pages

`vite.config.ts` is pre-configured with `base: './'`, so the contents of `dist/` can be deployed directly to any GitHub Pages root or subpath (for example, embedded in a blog folder).

## Architecture

See [`docs/architecture.md`](./docs/architecture.md) and [`docs/ROADMAP.md`](./docs/ROADMAP.md).
