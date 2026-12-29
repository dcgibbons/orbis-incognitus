/**
 * Multi-hop 3-tier rumor & clue graph guiding explorers toward hidden tombs,
 * ruins, landmarks, and major rivers across the interior.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { SeededRng } from '../core/rng.ts';
import { CultureId, FogLevel, type RumorNode, type Settlement } from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';

function cardinalFrom(fx: number, fy: number, tx: number, ty: number): string {
  const dx = tx - fx;
  const dy = ty - fy;
  const ns = dy < -4 ? 'NORTH' : dy > 4 ? 'SOUTH' : '';
  const ew = dx < -4 ? 'WEST' : dx > 4 ? 'EAST' : '';
  if (ns && ew) return `${ns}-${ew}`;
  return ns || ew || 'NEARBY';
}

function quadrantLabel(x: number, y: number, w: number, h: number): string {
  const ns = y < h * 0.5 ? 'northern' : 'southern';
  const ew = x < w * 0.5 ? 'western' : 'eastern';
  return `${ns}-${ew}`;
}

/**
 * Stamps a small circle of FogLevel.RUMORED around a target coordinate
 * without downgrading already explored/visible tiles.
 */
function markRumoredArea(world: WorldMap, cx: number, cy: number, radius: number): void {
  const { width, height, fog } = world.data;
  const r2 = radius * radius;
  let dirty = false;
  for (let dy = -radius; dy <= radius; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      const x = cx + dx;
      if (x < 0 || x >= width) continue;
      const idx = y * width + x;
      if (fog[idx] < FogLevel.RUMORED) {
        fog[idx] = FogLevel.RUMORED;
        dirty = true;
      }
    }
  }
  if (dirty) {
    world.markAllChunksDirty();
  }
}

/**
 * Builds a deterministic 3-tier clue chain across settlements leading from
 * regional landmarks/rivers (Tier 1) -> quadrant bearing (Tier 2) -> exact
 * Hidden Royal Tomb & Interior Ruin locations (Tier 3).
 */
export function buildRumorGraph(world: WorldMap, rng: SeededRng): RumorNode[] {
  const { settlements, rivers, landmarks, width, height } = world.data;
  const nodes: RumorNode[] = [];
  if (settlements.length === 0) return nodes;

  const tomb =
    settlements.find((s) => s.cultureCode === CultureId.INCA_CAPITAL) ??
    settlements[settlements.length - 1];
  const ruin = settlements.find(
    (s) => s.cultureCode === CultureId.LOST_CITY && s.id !== tomb.id,
  );

  // Exclude tomb and ruin from clue sources so players hear about them elsewhere.
  const sources: Settlement[] = settlements.filter(
    (s) => s.id !== tomb.id && (!ruin || s.id !== ruin.id),
  );
  if (sources.length === 0) return nodes;

  // Sort by distance from tomb so outer villages hold Tier 1, mid hold Tier 2, near hold Tier 3.
  const sortedByDist = [...sources].sort(
    (a, b) =>
      world.distanceTiles(b.x, b.y, tomb.x, tomb.y) -
      world.distanceTiles(a.x, a.y, tomb.x, tomb.y),
  );

  const tier1Pool = sortedByDist.slice(0, Math.max(1, Math.floor(sortedByDist.length * 0.45)));
  const tier2Pool = sortedByDist.slice(
    Math.floor(sortedByDist.length * 0.45),
    Math.floor(sortedByDist.length * 0.8),
  );
  const tier3Pool = sortedByDist.slice(Math.floor(sortedByDist.length * 0.8));

  const pickSubset = (pool: Settlement[], count: number): Settlement[] => {
    const copy = [...pool];
    const out: Settlement[] = [];
    while (out.length < count && copy.length > 0) {
      const idx = rng.int(0, copy.length - 1);
      out.push(copy.splice(idx, 1)[0]);
    }
    return out;
  };

  let seq = 1;

  // Tier 1: Regional landmarks & river sources (up to 4 clues)
  const tier1Sources = pickSubset(tier1Pool, Math.min(4, tier1Pool.length));
  for (let i = 0; i < tier1Sources.length; i++) {
    const src = tier1Sources[i];
    if (i < landmarks.length) {
      const lm = landmarks[i % landmarks.length];
      const dir = cardinalFrom(src.x, src.y, lm.centerX, lm.centerY);
      nodes.push({
        id: `rumor-${seq++}`,
        tier: 1,
        sourceSettlementId: src.id,
        targetKind: 'landmark',
        targetX: lm.centerX,
        targetY: lm.centerY,
        targetLabel: lm.name,
        clueText: `Travelers speak of ${lm.name} lying ${dir} of here, where old caravan tracks converge.`,
        discovered: false,
      });
    } else if (rivers.length > 0) {
      const r = rivers[i % rivers.length];
      const dir = cardinalFrom(src.x, src.y, r.source.x, r.source.y);
      nodes.push({
        id: `rumor-${seq++}`,
        tier: 1,
        sourceSettlementId: src.id,
        targetKind: 'river',
        targetX: r.source.x,
        targetY: r.source.y,
        targetLabel: `${r.riverClass} River Headwaters`,
        clueText: `Canoemen say a ${r.riverClass.toLowerCase()} river rises to the ${dir} near forgotten stone cairns.`,
        discovered: false,
      });
    }
  }

  // Tier 2: Quadrant & bearing toward the Hidden Royal Tomb / Fabled Ruin (up to 4 clues)
  const tombQuad = quadrantLabel(tomb.x, tomb.y, width, height);
  const tier2Sources = pickSubset(tier2Pool, Math.min(4, tier2Pool.length));
  for (let i = 0; i < tier2Sources.length; i++) {
    const src = tier2Sources[i];
    const target = i === tier2Sources.length - 1 && ruin ? ruin : tomb;
    const isRuin = Boolean(ruin && target.id === ruin.id);
    const dir = cardinalFrom(src.x, src.y, target.x, target.y);
    const quad = isRuin ? quadrantLabel(target.x, target.y, width, height) : tombQuad;
    nodes.push({
      id: `rumor-${seq++}`,
      tier: 2,
      sourceSettlementId: src.id,
      targetKind: isRuin ? 'ruin' : 'tomb',
      targetX: target.x,
      targetY: target.y,
      targetLabel: isRuin ? 'Fabled Interior Ruin' : 'Hidden Royal Tomb',
      clueText: isRuin
        ? `Elders whisper of a Fabled Interior Ruin hidden in the ${quad} highlands, roughly ${dir}.`
        : `Caravan guides swear the Hidden Royal Tomb lies deep in the ${quad} interior, bearing ${dir}.`,
      discovered: false,
    });
  }

  // Tier 3: Exact coordinates of the Hidden Royal Tomb (up to 3 clues)
  const tier3Sources = pickSubset(tier3Pool.length > 0 ? tier3Pool : sortedByDist.slice(-3), 3);
  for (const src of tier3Sources) {
    const dir = cardinalFrom(src.x, src.y, tomb.x, tomb.y);
    nodes.push({
      id: `rumor-${seq++}`,
      tier: 3,
      sourceSettlementId: src.id,
      targetKind: 'tomb',
      targetX: tomb.x,
      targetY: tomb.y,
      targetLabel: tomb.name ?? 'Hidden Royal Tomb',
      clueText: `A trusted elder draws the exact mark of the Hidden Royal Tomb at (${tomb.x}, ${tomb.y}) — head ${dir}!`,
      discovered: false,
    });
  }

  return nodes;
}

/**
 * Unlocks the rumor tied to `settlementId`, or falls back to the next
 * undiscovered rumor of the lowest remaining tier.
 * Marks Tier 3 tomb/ruin targets as FogLevel.RUMORED on the map.
 */
export function querySettlementRumor(
  graph: RumorNode[],
  settlementId: number,
  world: WorldMap,
): RumorNode | null {
  let node = graph.find((n) => n.sourceSettlementId === settlementId && !n.discovered) ?? null;
  if (!node) {
    const undiscovered = graph.filter((n) => !n.discovered);
    if (undiscovered.length === 0) return null;
    undiscovered.sort((a, b) => a.tier - b.tier);
    node = undiscovered[0];
  }

  node.discovered = true;
  const radius = node.tier === 3 ? 6 : node.tier === 2 ? 4 : 3;
  markRumoredArea(world, node.targetX, node.targetY, radius);
  return node;
}

export function countDiscoveredRumors(graph: readonly RumorNode[]): {
  found: number;
  total: number;
} {
  let found = 0;
  for (const n of graph) {
    if (n.discovered) found += 1;
  }
  return { found, total: graph.length };
}
