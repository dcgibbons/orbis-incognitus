import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { SeededRng } from '../src/engine/core/rng.ts';
import {
  MONTH_NAMES,
  SECONDS_PER_WEEK_AT_1X,
  SimulationClock,
} from '../src/engine/sim/clock.ts';
import {
  ExpeditionController,
  computeStepDelay,
} from '../src/engine/sim/expedition.ts';
import { Inventory } from '../src/engine/sim/inventory.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import {
  CultureId,
  FogLevel,
  TerrainId,
  type EngineEvent,
  type WorldMapData,
} from '../src/engine/types.ts';
import { WorldMap, chunkKey } from '../src/engine/world/worldMap.ts';
import { generateProceduralWorld } from '../src/engine/worldgen/generator.ts';
import { COLUMBUS_DEF } from '../src/episodes/columbus/definition.ts';
import { WESTERN_SEA_SEED, loadColumbusWorld } from '../src/episodes/columbus/worldLoader.ts';
import { EPISODES } from '../src/episodes/index.ts';

function makeTestWorld(width = 48, height = 48, wrapX = false): WorldMapData {
  const total = width * height;
  const terrain = new Uint8Array(total);
  const elevation = new Float32Array(total);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  // Fill east half with deep ocean, west half with plains, mountain barrier on top row of land
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (x >= width / 2) {
        terrain[idx] = TerrainId.DEEP_WATER;
        elevation[idx] = -0.6;
      } else if (x === width / 2 - 1) {
        terrain[idx] = y === 10 ? TerrainId.MOUNTAIN : TerrainId.PLAIN;
        elevation[idx] = y === 10 ? 0.7 : 0.2;
      } else {
        terrain[idx] = TerrainId.PLAIN;
        elevation[idx] = 0.22;
      }
    }
  }

  return {
    width,
    height,
    wrapX,
    tileScaleMiles: 7.5,
    terrain,
    elevation,
    riverMask,
    fog,
    settlements: [
      {
        id: 1,
        x: 20,
        y: 20,
        cultureCode: CultureId.PUEBLO,
        cultureName: 'Pueblo Town',
        discovered: false,
        flagsHi: 0,
      },
    ],
    goldMines: [{ id: 0, x: 18, y: 20, discovered: false }],
    rivers: [
      {
        id: 0,
        length: 40,
        riverClass: 'MEDIUM',
        mouth: { x: 22, y: 22, tile: TerrainId.RIVER_EW },
        source: { x: 10, y: 22, tile: TerrainId.RIVER_VERT },
        mouthDiscovered: false,
        sourceDiscovered: false,
      },
    ],
    landmarks: [
      {
        id: 0,
        macroCol: 2,
        macroRow: 2,
        centerX: 20,
        centerY: 20,
        typeId: 1,
        name: 'BROAD PLAINS',
        discovered: false,
      },
    ],
    structures: [],
    sourceLabel: 'Test World',
  };
}

describe('SeededRng', () => {
  it('is deterministic for identical string and number seeds', () => {
    const a = new SeededRng('EL-DORADO-1492');
    const b = new SeededRng('EL-DORADO-1492');
    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());
    expect(seqA).toEqual(seqB);

    const c = new SeededRng(1492);
    const d = new SeededRng(1492);
    expect(c.int(1, 100)).toBe(d.int(1, 100));
  });

  it('produces Irwin-Hall bell() values in [0, 1] clustered around 0.5', () => {
    const rng = new SeededRng('BELL-TEST');
    let sum = 0;
    const n = 2000;
    for (let i = 0; i < n; i++) {
      const v = rng.bell(12);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      sum += v;
    }
    const mean = sum / n;
    expect(mean).toBeGreaterThan(0.47);
    expect(mean).toBeLessThan(0.53);
  });

  it('supports int, range, chance, and pick', () => {
    const rng = new SeededRng(42);
    for (let i = 0; i < 50; i++) {
      const k = rng.int(3, 7);
      expect(k).toBeGreaterThanOrEqual(3);
      expect(k).toBeLessThanOrEqual(7);
      const r = rng.range(-10, 10);
      expect(r).toBeGreaterThanOrEqual(-10);
      expect(r).toBeLessThan(10);
    }
    expect(rng.chance(0)).toBe(false);
    expect(rng.chance(1)).toBe(true);
    expect(['a', 'b', 'c']).toContain(rng.pick(['a', 'b', 'c']));
  });
});

describe('EventBus', () => {
  it('subscribes, emits, unsubscribes, and clears cleanly', () => {
    const bus = new EventBus<EngineEvent>();
    const received: string[] = [];
    const handler = (ev: Extract<EngineEvent, { type: 'modeChange' }>): void => {
      received.push(ev.mode);
    };
    bus.on('modeChange', handler);
    bus.emit({ type: 'modeChange', mode: 'land', x: 5, y: 5 });
    bus.off('modeChange', handler);
    bus.emit({ type: 'modeChange', mode: 'ship', x: 5, y: 5 });
    expect(received).toEqual(['land']);

    bus.on('modeChange', handler);
    bus.clear();
    bus.emit({ type: 'modeChange', mode: 'canoe', x: 5, y: 5 });
    expect(received).toEqual(['land']);
  });
});

describe('WorldMap', () => {
  it('handles wrapX normalization, bounds, and terrain/fog updates', () => {
    const wrapped = new WorldMap(makeTestWorld(32, 32, true));
    expect(wrapped.normalizeX(-1)).toBe(31);
    expect(wrapped.normalizeX(34)).toBe(2);
    expect(wrapped.inBounds(-5, 10)).toBe(true);
    expect(wrapped.inBounds(5, -1)).toBe(false);

    const clamped = new WorldMap(makeTestWorld(32, 32, false));
    expect(clamped.normalizeX(-5)).toBe(0);
    expect(clamped.normalizeX(99)).toBe(31);
    expect(clamped.inBounds(-1, 10)).toBe(false);

    clamped.consumeDirtyChunks(); // drain initial dirty all
    clamped.setTerrain(5, 5, TerrainId.FOREST);
    expect(clamped.getTerrain(5, 5)).toBe(TerrainId.FOREST);
    expect(clamped.consumeDirtyChunks()).toEqual([chunkKey(0, 0)]);
  });

  it('tracks dirty 16x16 chunks on revealRadius', () => {
    const wm = new WorldMap(makeTestWorld(64, 64, false));
    wm.consumeDirtyChunks();

    const upgraded = wm.revealRadius(16, 16, 3, FogLevel.EXPLORED);
    expect(upgraded).toBeGreaterThan(20);
    const dirty = wm.consumeDirtyChunks();
    expect(dirty).toContain('0,0');
    expect(dirty).toContain('1,1');
    expect(wm.getFog(16, 16)).toBe(FogLevel.EXPLORED);
    expect(wm.consumeDirtyChunks()).toEqual([]);

    // Re-revealing at lower or equal level upgrades nothing
    expect(wm.revealRadius(16, 16, 3, FogLevel.RUMORED)).toBe(0);
    expect(wm.consumeDirtyChunks()).toEqual([]);
  });

  it('maps latitude linearly matching Americas anchors', () => {
    const wm = new WorldMap(makeTestWorld(256, 400, false));
    expect(wm.getLatitudeDeg(0)).toBeGreaterThanOrEqual(58);
    expect(wm.getLatitudeDeg(0)).toBeLessThanOrEqual(66);
    expect(wm.getLatitudeDeg(100)).toBeCloseTo(30, 0);
    expect(wm.getLatitudeDeg(200)).toBeCloseTo(0, 0);
    expect(wm.getLatitudeDeg(399)).toBeGreaterThanOrEqual(-62);
    expect(wm.getLatitudeDeg(399)).toBeLessThanOrEqual(-54);
  });

  it('finds nearest POI and counts discoveries', () => {
    const wm = new WorldMap(makeTestWorld(48, 48, false));
    const nearest = wm.findNearestPoi(18.2, 20.1);
    expect(nearest?.kind).toBe('mine');
    expect(wm.getDiscoveredCounts()).toEqual({
      villages: 0,
      totalVillages: 1,
      mines: 0,
      totalMines: 1,
      rivers: 0,
      totalRivers: 1,
      landmarks: 0,
      totalLandmarks: 1,
    });
  });
});

describe('SimulationClock', () => {
  it('rolls weeks -> months -> years and honors pause/speed', () => {
    let ticks = 0;
    const clock = new SimulationClock(1492, 1540, 11, () => {
      ticks++;
    });
    expect(MONTH_NAMES[11]).toBe('DEC.');
    expect(clock.getDateLabel()).toBe('DEC. 1492 · WK 1');

    // Advance 4 weeks at 1x -> rolls from DEC. 1492 to JAN. 1493
    const didTick = clock.advance(SECONDS_PER_WEEK_AT_1X * 4 + 0.01);
    expect(didTick).toBe(true);
    expect(ticks).toBe(4);
    expect(clock.getState().year).toBe(1493);
    expect(clock.getState().month).toBe(0);
    expect(clock.getState().week).toBe(0);

    // Pause prevents advancing
    clock.togglePause();
    expect(clock.getState().paused).toBe(true);
    expect(clock.advance(10)).toBe(false);
    expect(clock.getState().year).toBe(1493);

    // Speed 4 unpauses and advances 4x faster
    clock.setSpeed(4);
    expect(clock.getState().paused).toBe(false);
    expect(clock.advance(SECONDS_PER_WEEK_AT_1X + 0.01)).toBe(true);
    expect(clock.getState().week).toBe(0);
    expect(clock.getState().month).toBe(1);
  });

  it('computes hemisphere-aware seasons', () => {
    const clock = new SimulationClock(1492, 1540, 6); // JULY
    expect(clock.getSeason(30)).toBe('summer');
    expect(clock.getSeason(-30)).toBe('winter');

    clock.setMonth(0); // JAN.
    expect(clock.getSeason(30)).toBe('winter');
    expect(clock.getSeason(-30)).toBe('summer');

    clock.setMonth(3); // APR.
    expect(clock.getSeason(10)).toBe('spring');
    expect(clock.getSeason(-10)).toBe('autumn');
  });
});

describe('Inventory & ClueJournal', () => {
  it('supports bulk helpers and discrete item equip/weight tracking', () => {
    const inv = new Inventory(COLUMBUS_DEF.startingInventory);
    expect(inv.getState().gold).toBe(2000);
    expect(inv.spendGold(2500)).toBe(false);
    expect(inv.spendGold(500)).toBe(true);
    expect(inv.getState().gold).toBe(1500);
    inv.addFood(10);
    expect(inv.getState().foodWeeks).toBe(62);
    expect(inv.removeMen(120)).toBe(100);
    expect(inv.getState().men).toBe(0);

    inv.addItem({
      id: 'astrolabe',
      name: 'Brass Astrolabe',
      kind: 'gear',
      weight: 3.5,
      value: 150,
      tags: ['navigation'],
    });
    inv.addItem({
      id: 'diary',
      name: 'Lost Diary',
      kind: 'clue_item',
      weight: 1.5,
      value: 500,
      tags: ['lore'],
    });
    expect(inv.getTotalWeight()).toBeCloseTo(5.0);
    expect(inv.equipItem('missing')).toBe(false);
    expect(inv.equipItem('astrolabe')).toBe(true);
    expect(inv.getEquippedItem()?.id).toBe('astrolabe');
    inv.removeItem('astrolabe');
    expect(inv.getEquippedItem()).toBeNull();
    expect(inv.getTotalWeight()).toBeCloseTo(1.5);
  });

  it('stores ClueJournal entries newest-first', () => {
    const journal = new ClueJournal();
    journal.addEntry({
      dateLabel: 'JAN. 1492 · WK 1',
      category: 'discovery',
      title: 'First',
      detail: 'One',
    });
    journal.addEntry({
      dateLabel: 'FEB. 1492 · WK 2',
      category: 'rumor',
      title: 'Second',
      detail: 'Two',
    });
    const entries = journal.getEntries();
    expect(entries.length).toBe(2);
    expect(entries[0].title).toBe('Second');
    expect(entries[1].title).toBe('First');
    journal.clear();
    expect(journal.getEntries()).toEqual([]);
  });
});

describe('Procedural WorldGen', () => {
  it('generates deterministic 256x400 world fast with 200 settlements, 20 mines, paired rivers', () => {
    const t0 = performance.now();
    const worldA = generateProceduralWorld({ seed: 'TEST-SEED-1492', width: 256, height: 400 });
    const elapsedMs = performance.now() - t0;
    const worldB = generateProceduralWorld({ seed: 'TEST-SEED-1492', width: 256, height: 400 });

    expect(elapsedMs).toBeLessThan(1500);
    expect(worldA.width).toBe(256);
    expect(worldA.height).toBe(400);
    expect(worldA.settlements.length).toBe(200);
    expect(worldA.goldMines.length).toBe(20);
    expect(worldA.rivers.length).toBeGreaterThanOrEqual(12);
    expect(worldA.landmarks.length).toBeGreaterThan(0);
    expect(worldA.landmarks.length).toBeLessThanOrEqual(17);

    // Determinism check
    expect(worldA.settlements[0]).toEqual(worldB.settlements[0]);
    expect(worldA.terrain[100 * 256 + 100]).toBe(worldB.terrain[100 * 256 + 100]);

    // Exactly 1 Inca Capital and 1 Lost City
    expect(worldA.settlements.filter((s) => s.cultureCode === CultureId.INCA_CAPITAL).length).toBe(1);
    expect(worldA.settlements.filter((s) => s.cultureCode === CultureId.LOST_CITY).length).toBe(1);

    // All settlements stamped as 0xF
    for (const s of worldA.settlements) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThan(256);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThan(400);
      expect(worldA.terrain[s.y * 256 + s.x]).toBe(TerrainId.VILLAGE);
    }

    // All river endpoints on river tiles with riverMask = 1
    for (const r of worldA.rivers) {
      expect(worldA.riverMask[r.mouth.y * 256 + r.mouth.x]).toBe(1);
      expect(worldA.riverMask[r.source.y * 256 + r.source.x]).toBe(1);
      const mt = worldA.terrain[r.mouth.y * 256 + r.mouth.x];
      const st = worldA.terrain[r.source.y * 256 + r.source.x];
      expect(mt).toBeGreaterThanOrEqual(TerrainId.RIVER_JUNCTION);
      expect(mt).toBeLessThanOrEqual(TerrainId.RIVER_BEND_SE);
      expect(st).toBeGreaterThanOrEqual(TerrainId.RIVER_JUNCTION);
      expect(st).toBeLessThanOrEqual(TerrainId.RIVER_BEND_SE);
    }

    // Atlantic corridor at home port (238, 100) stays open water
    expect(worldA.terrain[100 * 256 + 238]).toBeLessThanOrEqual(TerrainId.SHALLOW_WATER);
  });
});

describe('Orbis Incognitus episodes & Columbus world loader', () => {
  it('registers all 3 anthology episodes with Columbus and Livingstone playable', () => {
    expect(EPISODES.map((e) => e.id)).toEqual(['columbus', 'livingstone', 'before-the-ice']);
    expect(EPISODES[0].status).toBe('playable');
    expect(EPISODES[1].status).toBe('playable');
    expect(EPISODES[2].status).toBe('coming_soon');
    for (const ep of EPISODES) {
      expect(ep.definition.title).toBe('Orbis Incognitus');
    }
  });

  it('loads deterministic Western Sea (1492) world cleanly without external data files', async () => {
    const worldA = await loadColumbusWorld({ mode: 'charted' });
    const worldB = await loadColumbusWorld({ mode: 'historical' });

    expect(worldA.width).toBe(256);
    expect(worldA.height).toBe(400);
    expect(worldA.seed).toBe(WESTERN_SEA_SEED);
    expect(worldA.sourceLabel).toBe('Western Sea (1492)');
    expect(worldA.settlements.length).toBe(200);
    expect(worldA.goldMines.length).toBe(20);
    expect(worldA.rivers.length).toBe(40);
    expect(worldA.terrain[100 * 256 + 238]).toBeLessThanOrEqual(TerrainId.SHALLOW_WATER);
    expect(worldB.terrain).toEqual(worldA.terrain);
  });

  it('shapes Western Sea (1492) as a clean-room Americas & Caribbean silhouette with open Atlantic', async () => {
    const world = await loadColumbusWorld({ mode: 'charted' });
    const countLand = (x0: number, x1: number, y0: number, y1: number): number => {
      let n = 0;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (world.terrain[y * world.width + x] > TerrainId.SHALLOW_WATER) n += 1;
        }
      }
      return n;
    };

    // North America, Central America/Caribbean, and South America all have substantial landmass
    expect(countLand(30, 175, 45, 130)).toBeGreaterThan(2500);
    expect(countLand(90, 175, 135, 200)).toBeGreaterThan(500);
    expect(countLand(115, 200, 210, 355)).toBeGreaterThan(2500);

    // Eastern Atlantic corridor stays open ocean
    expect(countLand(224, 255, 0, world.height - 1)).toBe(0);

    // Geographically placed cultures
    const incaCap = world.settlements.find((s) => s.cultureCode === CultureId.INCA_CAPITAL);
    expect(incaCap).toBeDefined();
    expect(incaCap!.y).toBeGreaterThanOrEqual(210);
    expect(incaCap!.y).toBeLessThanOrEqual(310);

    const aztecs = world.settlements.filter((s) => s.cultureCode === CultureId.AZTEC);
    expect(aztecs.length).toBeGreaterThan(0);
    expect(aztecs.every((s) => s.y >= 145 && s.y <= 200)).toBe(true);
  });
});

describe('ExpeditionController', () => {
  it('computes step delay with 1.5x diagonal penalty', () => {
    expect(computeStepDelay(1, 0, false, 'land')).toBe(6);
    expect(computeStepDelay(2, 4, false, 'land')).toBe(8);
    expect(computeStepDelay(2, 4, true, 'land')).toBe(12);
  });

  it('transitions smoothly ship -> land on walkable coast, blocks coastal mountain, reveals fog, scores discoveries', () => {
    const worldData = makeTestWorld(48, 48, false);
    const world = new WorldMap(worldData);
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const def = {
      ...COLUMBUS_DEF,
      homePortCoords: { x: 25, y: 20 },
    };

    const emitted: EngineEvent[] = [];
    events.onAny((ev) => emitted.push(ev));

    const ctrl = new ExpeditionController(world, def, events, journal, clock);
    expect(ctrl.state.mode).toBe('ship');
    expect(ctrl.state.x).toBe(25);
    expect(ctrl.state.y).toBe(20);
    expect(world.getFog(25, 20)).toBe(FogLevel.EXPLORED);

    // Steer west onto coast (x=23, y=20) -> auto disembark to land
    ctrl.update(0.45, -1, 0);
    expect(ctrl.state.mode).toBe('land');
    expect(Math.floor(ctrl.state.x)).toBeLessThanOrEqual(23);
    expect(emitted.some((e) => e.type === 'modeChange' && e.mode === 'land')).toBe(true);

    // Walk west via waypoint to discover settlement (20,20), landmark (macro 2,2), and gold mine (18,20)
    ctrl.setWaypoint(18, 20);
    for (let i = 0; i < 15; i++) {
      ctrl.update(0.2);
    }
    expect(worldData.settlements[0].discovered).toBe(true);
    expect(worldData.goldMines[0].discovered).toBe(true);
    expect(worldData.landmarks[0].discovered).toBe(true);
    expect(ctrl.state.scores.mines).toBe(250);
    expect(ctrl.state.scores.special).toBe(100);
    expect(ctrl.state.scores.natives).toBeGreaterThan(50);
    expect(journal.getEntries().length).toBeGreaterThanOrEqual(3);

    const hud = ctrl.buildHudSnapshot(true, false, false);
    expect(hud.discoveredCounts.villages).toBe(1);
    expect(hud.discoveredCounts.mines).toBe(1);
    expect(hud.discoveredCounts.landmarks).toBe(1);

    // Re-spawn ship right east of coastal mountain (24, 10) -> blocked from sailing onto mountain
    ctrl.setWorld(world);
    ctrl.state.x = 24;
    ctrl.state.y = 10;
    ctrl.state.mode = 'ship';
    ctrl.update(0.4, -1, 0);
    expect(ctrl.state.x).toBe(24);
    expect(ctrl.state.mode).toBe('ship');
  });
});
