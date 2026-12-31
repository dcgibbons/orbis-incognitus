import * as THREE from 'three';
import { CultureId, FogLevel, TerrainId } from '../types.ts';
import type { FieldSite, GameDefinition, PropStyle, Structure, WorldQueryLike } from '../types.ts';
import { OCEAN_BASE_Y, sampleSmoothTerrainY } from './chunkMesh.ts';
import {
  PALETTE,
  coordJitter,
  getFoliageSeasonalColor,
  getSeasonWeights,
} from './palette.ts';

interface TreeInstance {
  tileX: number;
  tileY: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  scale: number;
  rotY: number;
  latDeg: number;
  jitter: number;
  isConifer: boolean;
}

interface MountainInstance {
  tileX: number;
  tileY: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotY: number;
  elevation: number;
  latDeg: number;
  jitter: number;
}

interface SettlementInstance {
  settlementId: number;
  refIndex: number;
  styleIndex: number;
  tileX: number;
  tileY: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  scale: number;
  rotY: number;
  colorHex: number;
  style: PropStyle;
  isMajor: boolean;
}

interface SpotBeaconEntry {
  settlementId: number;
  group: THREE.Group;
  innerRing: THREE.Mesh;
  innerRingMat: THREE.MeshBasicMaterial;
  outerRing: THREE.Mesh;
  outerRingMat: THREE.MeshBasicMaterial;
  pillar: THREE.Mesh;
  pillarMat: THREE.ShaderMaterial;
  diamond: THREE.Mesh;
  diamondMat: THREE.MeshStandardMaterial;
  phase: number;
}

interface MineInstance {
  tileX: number;
  tileY: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  rotY: number;
}

interface BeaconInstance {
  tileX: number;
  tileY: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  baseScale: number;
  colorHex: number;
  phase: number;
  kind: 'settlement' | 'mine' | 'structure';
  refIndex: number;
  structureId?: string;
}

interface SpecialAura {
  tileX: number;
  tileY: number;
  refIndex: number;
  isLostCity: boolean;
  group: THREE.Group;
  glowMat: THREE.ShaderMaterial;
  shaftMat: THREE.ShaderMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  phase: number;
}

interface AnimatedShip {
  visualRoot: THREE.Group;
  pennant: THREE.Mesh;
  baseY: number;
  phase: number;
}

interface AnimatedMission {
  beacon: THREE.Mesh;
  beaconMat: THREE.MeshBasicMaterial;
  phase: number;
}

interface AnimatedBanner {
  mesh: THREE.Mesh;
  phase: number;
}

interface AnimatedFieldSite {
  id: string;
  tileX: number;
  tileY: number;
  group: THREE.Group;
  marker: THREE.Group;
  beaconMat: THREE.MeshStandardMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  baseY: number;
  phase: number;
  isEmerald: boolean;
}

interface RouteArcEntry {
  fromTx: number;
  fromTy: number;
  toTx: number;
  toTy: number;
  line: THREE.Line;
  mat: THREE.LineDashedMaterial;
  baseOpacity: number;
}

function isFastTravelHub(s: Structure): boolean {
  return Boolean(s.allowsFastTravel || s.kind === 'PORT' || s.kind === 'TICKET_OFFICE');
}

function hubDistance(world: WorldQueryLike, a: Structure, b: Structure): number {
  let dx = Math.abs(b.x - a.x);
  if (world.data.wrapX && dx > world.width * 0.5) {
    dx = world.width - dx;
  }
  return Math.hypot(dx, b.y - a.y);
}

const MISSION_PROTECT_RADIUS = 8;
const SHIP_WARN_UNATTENDED_WEEKS = 20;

function isTileProtectedByMission(world: WorldQueryLike, x: number, y: number): boolean {
  const structures = world.data.structures;
  const wrapX = world.data.wrapX;
  const width = world.width;
  for (let i = 0; i < structures.length; i++) {
    const s = structures[i];
    if (s.kind !== 'MISSION' || s.protectsShip === false) continue;
    let dx = Math.abs(s.x - x);
    if (wrapX && dx > width * 0.5) {
      dx = width - dx;
    }
    const dy = Math.abs(s.y - y);
    if (Math.hypot(dx, dy) <= MISSION_PROTECT_RADIUS) {
      return true;
    }
  }
  return false;
}

/** Merges multiple geometries into a single non-indexed flat-shaded geometry (position + normal only). */
function mergeSimple(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const normalized: THREE.BufferGeometry[] = [];

  for (const part of parts) {
    const g = part.index ? part.toNonIndexed() : part.clone();
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pos = g.getAttribute('position');
    totalVerts += pos.count;
    normalized.push(g);
    part.dispose();
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;

  for (const g of normalized) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    positions.set(pos.array as Float32Array, offset);
    normals.set(norm.array as Float32Array, offset);
    offset += pos.count * 3;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingSphere();
  return merged;
}

function makeTranslated(
  geo: THREE.BufferGeometry,
  tx: number,
  ty: number,
  tz: number,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.BufferGeometry {
  if (sx !== 1 || sy !== 1 || sz !== 1) {
    geo.scale(sx, sy, sz);
  }
  geo.translate(tx, ty, tz);
  return geo;
}

function createConiferCanopyGeo(): THREE.BufferGeometry {
  const c1 = makeTranslated(new THREE.ConeGeometry(0.21, 0.34, 8), 0, 0.23, 0);
  const c2 = makeTranslated(new THREE.ConeGeometry(0.16, 0.29, 8), 0, 0.40, 0);
  c2.rotateY(0.38);
  const c3 = makeTranslated(new THREE.ConeGeometry(0.105, 0.23, 7), 0, 0.56, 0);
  c3.rotateY(0.75);
  return mergeSimple([c1, c2, c3]);
}

function createBroadleafCanopyGeo(): THREE.BufferGeometry {
  const main = makeTranslated(new THREE.IcosahedronGeometry(0.155, 1), 0, 0.34, 0, 1.12, 0.88, 1.06);
  const lobeA = makeTranslated(new THREE.IcosahedronGeometry(0.115, 1), 0.10, 0.28, 0.05, 1.04, 0.86, 1.0);
  const lobeB = makeTranslated(new THREE.IcosahedronGeometry(0.105, 1), -0.09, 0.29, -0.06, 0.98, 0.85, 1.05);
  const crown = makeTranslated(new THREE.IcosahedronGeometry(0.095, 1), -0.01, 0.42, 0.03, 1.08, 0.82, 1.0);
  return mergeSimple([main, lobeA, lobeB, crown]);
}

function createTrunkGeo(): THREE.BufferGeometry {
  return makeTranslated(new THREE.CylinderGeometry(0.025, 0.038, 0.17, 5), 0, 0.085, 0);
}

function createPitchedRoofGeo(width: number, depth: number, height: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(0, height);
  shape.lineTo(hw, 0);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function createSettlementGeo(style: PropStyle): THREE.BufferGeometry {
  switch (style) {
    case 'hut': {
      // Cluster of timber-framed round huts with pitched eaves and courtyard wall
      const wall = makeTranslated(new THREE.BoxGeometry(0.46, 0.04, 0.06), 0, 0.02, 0.16);
      const b1 = makeTranslated(new THREE.CylinderGeometry(0.115, 0.125, 0.10, 10), -0.12, 0.05, -0.04);
      const r1 = makeTranslated(new THREE.ConeGeometry(0.155, 0.16, 10), -0.12, 0.165, -0.04);
      const b2 = makeTranslated(new THREE.CylinderGeometry(0.095, 0.105, 0.09, 10), 0.13, 0.045, 0.06);
      const r2 = makeTranslated(new THREE.ConeGeometry(0.135, 0.14, 10), 0.13, 0.145, 0.06);
      const b3 = makeTranslated(new THREE.BoxGeometry(0.16, 0.085, 0.12), 0.07, 0.0425, -0.14);
      const r3 = makeTranslated(createPitchedRoofGeo(0.20, 0.15, 0.085), 0.07, 0.085, -0.14);
      return mergeSimple([wall, b1, r1, b2, r2, b3, r3]);
    }
    case 'lodge': {
      // Architectural longhouse compound with overhanging pitched gable roofs
      const terrace = makeTranslated(new THREE.BoxGeometry(0.50, 0.035, 0.42), 0, 0.0175, 0);
      const hallA = makeTranslated(new THREE.BoxGeometry(0.32, 0.12, 0.16), -0.05, 0.095, -0.08);
      const roofA = createPitchedRoofGeo(0.21, 0.36, 0.11);
      roofA.rotateY(Math.PI / 2);
      makeTranslated(roofA, -0.05, 0.155, -0.08);
      const hallB = makeTranslated(new THREE.BoxGeometry(0.22, 0.10, 0.14), 0.10, 0.085, 0.11);
      const roofB = createPitchedRoofGeo(0.18, 0.26, 0.09);
      roofB.rotateY(Math.PI / 2);
      makeTranslated(roofB, 0.10, 0.135, 0.11);
      return mergeSimple([terrace, hallA, roofA, hallB, roofB]);
    }
    case 'pueblo': {
      // Terraced adobe courtyard compound with parapet walls & round kiva
      const courtL = makeTranslated(new THREE.BoxGeometry(0.10, 0.09, 0.38), -0.19, 0.045, 0.02);
      const courtR = makeTranslated(new THREE.BoxGeometry(0.10, 0.07, 0.30), 0.19, 0.035, 0.05);
      const low = makeTranslated(new THREE.BoxGeometry(0.42, 0.13, 0.28), -0.01, 0.065, -0.04);
      const mid = makeTranslated(new THREE.BoxGeometry(0.28, 0.11, 0.21), -0.05, 0.185, -0.06);
      const top = makeTranslated(new THREE.BoxGeometry(0.16, 0.10, 0.14), -0.07, 0.29, -0.08);
      const parapet = makeTranslated(new THREE.BoxGeometry(0.18, 0.025, 0.16), -0.07, 0.35, -0.08);
      const kiva = makeTranslated(new THREE.CylinderGeometry(0.08, 0.085, 0.09, 12), 0.10, 0.045, 0.15);
      return mergeSimple([courtL, courtR, low, mid, top, parapet, kiva]);
    }
    case 'pyramid': {
      // Stepped mesoamerican temple precinct with side shrines & central stairway
      const base = makeTranslated(new THREE.BoxGeometry(0.56, 0.04, 0.56), 0, 0.02, 0);
      const t1 = makeTranslated(new THREE.BoxGeometry(0.46, 0.11, 0.46), 0, 0.095, -0.02);
      const t2 = makeTranslated(new THREE.BoxGeometry(0.34, 0.10, 0.34), 0, 0.20, -0.02);
      const t3 = makeTranslated(new THREE.BoxGeometry(0.22, 0.09, 0.22), 0, 0.295, -0.02);
      const shrine = makeTranslated(new THREE.BoxGeometry(0.14, 0.11, 0.13), 0, 0.395, -0.02);
      const roof = makeTranslated(new THREE.BoxGeometry(0.18, 0.032, 0.16), 0, 0.465, -0.02);
      const stairs = makeTranslated(new THREE.BoxGeometry(0.11, 0.32, 0.09), 0, 0.17, 0.22);
      stairs.rotateX(-0.34);
      const annex = makeTranslated(new THREE.BoxGeometry(0.14, 0.09, 0.12), -0.22, 0.085, 0.16);
      const annexRoof = makeTranslated(createPitchedRoofGeo(0.16, 0.14, 0.05), -0.22, 0.13, 0.16);
      return mergeSimple([base, t1, t2, t3, shrine, roof, stairs, annex, annexRoof]);
    }
    case 'citadel': {
      // Terraced stone stronghold with curtain walls, courtyard halls & pitched-roof keep
      const wall = makeTranslated(new THREE.BoxGeometry(0.58, 0.075, 0.48), 0, 0.0375, 0);
      const terrace = makeTranslated(new THREE.BoxGeometry(0.44, 0.11, 0.34), 0, 0.13, -0.02);
      const wingL = makeTranslated(new THREE.BoxGeometry(0.16, 0.18, 0.20), -0.15, 0.20, -0.05);
      const roofL = makeTranslated(createPitchedRoofGeo(0.19, 0.23, 0.07), -0.15, 0.29, -0.05);
      const wingR = makeTranslated(new THREE.BoxGeometry(0.15, 0.15, 0.18), 0.16, 0.185, 0.03);
      const roofR = makeTranslated(createPitchedRoofGeo(0.18, 0.21, 0.065), 0.16, 0.26, 0.03);
      const keep = makeTranslated(new THREE.CylinderGeometry(0.085, 0.105, 0.28, 12), 0.0, 0.31, -0.04);
      const cap = makeTranslated(new THREE.ConeGeometry(0.115, 0.12, 12), 0.0, 0.51, -0.04);
      return mergeSimple([wall, terrace, wingL, roofL, wingR, roofR, keep, cap]);
    }
    case 'lost': {
      // Mythic gilded sanctuary complex with domed rotunda and flanking obelisks
      const dais = makeTranslated(new THREE.CylinderGeometry(0.35, 0.40, 0.08, 16), 0, 0.04, 0);
      const tier = makeTranslated(new THREE.CylinderGeometry(0.24, 0.29, 0.10, 16), 0, 0.13, 0);
      const drum = makeTranslated(new THREE.CylinderGeometry(0.15, 0.17, 0.14, 16), 0, 0.25, 0);
      const dome = makeTranslated(new THREE.SphereGeometry(0.15, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), 0, 0.31, 0);
      const spire = makeTranslated(new THREE.ConeGeometry(0.04, 0.18, 8), 0, 0.52, 0);
      const ob1 = makeTranslated(new THREE.ConeGeometry(0.05, 0.22, 4), 0.26, 0.15, 0.14);
      const ob2 = makeTranslated(new THREE.ConeGeometry(0.05, 0.22, 4), -0.26, 0.15, -0.14);
      const ob3 = makeTranslated(new THREE.ConeGeometry(0.048, 0.19, 4), 0.20, 0.135, -0.22);
      const ob4 = makeTranslated(new THREE.ConeGeometry(0.048, 0.19, 4), -0.20, 0.135, 0.22);
      return mergeSimple([dais, tier, drum, dome, spire, ob1, ob2, ob3, ob4]);
    }
  }
}

function createMineGeo(): THREE.BufferGeometry {
  const base = makeTranslated(new THREE.CylinderGeometry(0.21, 0.24, 0.06, 6), 0, 0.03, 0);
  const c1 = makeTranslated(new THREE.OctahedronGeometry(0.14, 0), 0, 0.16, 0, 0.9, 1.25, 0.9);
  const c2 = makeTranslated(new THREE.OctahedronGeometry(0.10, 0), 0.11, 0.12, 0.07, 0.85, 1.1, 0.85);
  const c3 = makeTranslated(new THREE.OctahedronGeometry(0.09, 0), -0.10, 0.11, -0.05, 0.9, 1.0, 0.9);
  return mergeSimple([base, c1, c2, c3]);
}

function createRadialGlowMaterial(colorHex: number, baseOpacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: baseOpacity },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float dist = length(vUv - 0.5) * 2.0;
        float glow = pow(clamp(1.0 - dist, 0.0, 1.0), 2.1);
        float core = pow(clamp(1.0 - dist * 1.45, 0.0, 1.0), 3.0) * 0.45;
        float alpha = (glow + core) * uOpacity;
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

function createBeaconShaftMaterial(colorHex: number, baseOpacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: baseOpacity },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float fadeTop = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.85);
        float fadeBot = smoothstep(0.0, 0.14, vUv.y);
        float alpha = fadeTop * fadeBot * uOpacity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

/**
 * Manages all instanced low-poly tabletop miniatures:
 * conifers, broadleaf/jungle trees, snow-capped mountain crags,
 * culture-distinct settlements, gold mines, and pulsing discovery beacons.
 */
export class WorldProps {
  readonly group = new THREE.Group();
  readonly structureGroup = new THREE.Group();
  readonly fieldSiteGroup = new THREE.Group();
  readonly routeLineGroup = new THREE.Group();
  readonly megalithGroup = new THREE.Group();
  readonly triangulationGroup = new THREE.Group();
  private readonly specialAuraGroup = new THREE.Group();
  private readonly spotBeaconGroup = new THREE.Group();

  private conifers: TreeInstance[] = [];
  private broadleafs: TreeInstance[] = [];
  private mountains: MountainInstance[] = [];
  private settlementsByStyle = new Map<PropStyle, SettlementInstance[]>();
  private settlementById = new Map<number, SettlementInstance>();
  private spotBeaconById = new Map<number, SpotBeaconEntry>();
  private revealAllVillages = true;
  private spottedVillageIds = new Set<number>();
  private lastWorld: WorldQueryLike | null = null;
  private lastFogEnabled = true;
  private mines: MineInstance[] = [];
  private beacons: BeaconInstance[] = [];
  private specialAuras: SpecialAura[] = [];
  private outpostTileKeys = new Set<string>();
  private lastTimeSeconds = 0;

  private coniferTrunkMesh: THREE.InstancedMesh | null = null;
  private coniferCanopyMesh: THREE.InstancedMesh | null = null;
  private broadTrunkMesh: THREE.InstancedMesh | null = null;
  private broadCanopyMesh: THREE.InstancedMesh | null = null;
  private mountainMesh: THREE.InstancedMesh | null = null;
  private snowCapMesh: THREE.InstancedMesh | null = null;
  private settlementMeshes = new Map<PropStyle, THREE.InstancedMesh>();
  private settlementBaseMesh: THREE.InstancedMesh | null = null;
  private allSettlements: SettlementInstance[] = [];
  private mineMesh: THREE.InstancedMesh | null = null;
  private beaconMesh: THREE.InstancedMesh | null = null;

  private lostMaterial: THREE.MeshStandardMaterial | null = null;
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  private structureGeometries: THREE.BufferGeometry[] = [];
  private structureMaterials: THREE.Material[] = [];
  private animatedShips: AnimatedShip[] = [];
  private animatedMissions: AnimatedMission[] = [];
  private animatedBanners: AnimatedBanner[] = [];

  private spotBeaconGeos: THREE.BufferGeometry[] = [];
  private spotBeaconMats: THREE.Material[] = [];

  private fieldSiteGeos: THREE.BufferGeometry[] = [];
  private fieldSiteMats: THREE.Material[] = [];
  private animatedFieldSites: AnimatedFieldSite[] = [];
  private routeGeos: THREE.BufferGeometry[] = [];
  private routeMats: THREE.Material[] = [];
  private routeArcs: RouteArcEntry[] = [];

  private megalithGeos: THREE.BufferGeometry[] = [];
  private megalithMats: THREE.Material[] = [];
  private megalithEntries: Array<{
    siteId: string;
    x: number;
    y: number;
    submerged: boolean;
    decoded: boolean;
    isPrime: boolean;
    group: THREE.Group;
    ring: THREE.Mesh;
    ringMat: THREE.MeshBasicMaterial;
    phase: number;
  }> = [];
  private lastBathymetryLens = false;
  private lastTriangulated = false;
  private readonly collectedSiteIds = new Set<string>();
  private readonly activeStructureIds = new Set<string>();

  private dummy = new THREE.Object3D();
  private tempColor = new THREE.Color();

  constructor() {
    this.group.name = 'WorldProps';
    this.structureGroup.name = 'DynamicStructures';
    this.specialAuraGroup.name = 'SpecialSettlementAuras';
    this.spotBeaconGroup.name = 'SpottedVillageBeacons';
    this.fieldSiteGroup.name = 'FieldSiteMarkers';
    this.routeLineGroup.name = 'FastTravelRouteLines';
    this.megalithGroup.name = 'MegalithSites';
    this.triangulationGroup.name = 'PrecessionalTriangulationArcs';
    this.group.add(
      this.structureGroup,
      this.specialAuraGroup,
      this.spotBeaconGroup,
      this.fieldSiteGroup,
      this.routeLineGroup,
      this.megalithGroup,
      this.triangulationGroup,
    );
  }

  setWorld(world: WorldQueryLike, gameDef: GameDefinition, fogEnabled: boolean, month: number): void {
    this.clearMeshes();
    this.clearMegaliths();

    this.conifers = [];
    this.broadleafs = [];
    this.mountains = [];
    this.settlementsByStyle = new Map<PropStyle, SettlementInstance[]>();
    this.settlementById.clear();
    this.allSettlements = [];
    this.mines = [];
    this.beacons = [];
    this.outpostTileKeys.clear();
    this.lastWorld = world;
    this.lastFogEnabled = fogEnabled;

    const { width, height } = world;

    // 1. Deterministically populate trees on FOREST tiles and crags on MOUNTAIN tiles.
    for (let y = 0; y < height; y++) {
      const latDeg = world.getLatitudeDeg(y);
      const absLat = Math.abs(latDeg);
      for (let x = 0; x < width; x++) {
        const terrain = world.getTerrain(x, y);
        if (terrain !== TerrainId.FOREST && terrain !== TerrainId.MOUNTAIN) {
          continue;
        }
        const elev = world.getElevation(x, y);

        if (terrain === TerrainId.FOREST) {
          const count = coordJitter(x, y, 31) > 0.38 ? 2 : 1;
          for (let i = 0; i < count; i++) {
            const ox = (coordJitter(x, y, 41 + i * 11) - 0.5) * 0.62;
            const oz = (coordJitter(x, y, 59 + i * 13) - 0.5) * 0.62;
            const j = coordJitter(x, y, 73 + i * 17);
            const scale = 0.72 + j * 0.58;
            const rotY = coordJitter(x, y, 97 + i * 19) * Math.PI * 2;
            // Smooth latitude blend from broadleaf (tropics) to conifer (boreal).
            const coniferProb = Math.max(0, Math.min(1, (absLat - 26) / 22));
            const isConifer = coordJitter(x, y, 131 + i * 23) < coniferProb;
            const wx = x + 0.5 + ox;
            const wz = y + 0.5 + oz;
            const surfY = sampleSmoothTerrainY(world, wx, wz, false);

            const inst: TreeInstance = {
              tileX: x,
              tileY: y,
              worldX: wx,
              worldY: surfY - 0.03,
              worldZ: wz,
              scale,
              rotY,
              latDeg,
              jitter: j,
              isConifer,
            };
            if (isConifer) {
              this.conifers.push(inst);
            } else {
              this.broadleafs.push(inst);
            }
          }
        } else {
          const j = coordJitter(x, y, 151);
          const scaleXZ = 0.78 + j * 0.34;
          const scaleY = 0.55 + Math.max(0, elev) * 0.95 + j * 0.25;
          const wx = x + 0.5 + (coordJitter(x, y, 163) - 0.5) * 0.14;
          const wz = y + 0.5 + (coordJitter(x, y, 179) - 0.5) * 0.14;
          const surfY = sampleSmoothTerrainY(world, wx, wz, false);
          this.mountains.push({
            tileX: x,
            tileY: y,
            worldX: wx,
            worldY: surfY - 0.36,
            worldZ: wz,
            scaleX: scaleXZ,
            scaleY,
            scaleZ: scaleXZ * (0.9 + coordJitter(x, y, 191) * 0.2),
            rotY: coordJitter(x, y, 199) * Math.PI * 2,
            elevation: elev,
            latDeg,
            jitter: j,
          });
        }
      }
    }

    // 2. Settlements grouped by CultureDef.propStyle
    for (let i = 0; i < world.data.settlements.length; i++) {
      const s = world.data.settlements[i];
      const culture = gameDef.cultures[s.cultureCode];
      const style: PropStyle = culture ? culture.propStyle : 'hut';
      const colorHex = culture ? culture.colorHex : 0xb88f5a;
      const scaleFactor = culture ? 0.92 + Math.min(culture.scale, 36) / 68 : 1.0;
      const surfY = sampleSmoothTerrainY(world, s.x + 0.5, s.y + 0.5, false);
      const isIncaCapital = s.cultureCode === CultureId.INCA_CAPITAL;
      const isLostCity = s.cultureCode === CultureId.LOST_CITY;
      const isMajor =
        style === 'pyramid' ||
        style === 'citadel' ||
        style === 'lost' ||
        isIncaCapital ||
        isLostCity;

      const existingList = this.settlementsByStyle.get(style);
      const styleIndex = existingList ? existingList.length : 0;
      const inst: SettlementInstance = {
        settlementId: s.id,
        refIndex: i,
        styleIndex,
        tileX: s.x,
        tileY: s.y,
        worldX: s.x + 0.5,
        worldY: surfY,
        worldZ: s.y + 0.5,
        scale: scaleFactor,
        rotY: coordJitter(s.x, s.y, 211) * Math.PI * 2,
        colorHex,
        style,
        isMajor,
      };
      this.allSettlements.push(inst);
      this.settlementById.set(s.id, inst);
      if (existingList) {
        existingList.push(inst);
      } else {
        this.settlementsByStyle.set(style, [inst]);
      }

      if (isMajor) {
        this.beacons.push({
          tileX: s.x,
          tileY: s.y,
          worldX: s.x + 0.5,
          worldY: surfY + 0.03,
          worldZ: s.y + 0.5,
          baseScale: isLostCity ? 1.38 : isIncaCapital ? 1.18 : 1.0,
          colorHex: isLostCity
            ? 0xffe27a
            : isIncaCapital
              ? PALETTE.LOST_CITY_GOLD
              : colorHex,
          phase: i * 0.7,
          kind: 'settlement',
          refIndex: i,
        });
      }

      if (isIncaCapital || isLostCity) {
        const auraGroup = this.buildSpecialAura(s.x + 0.5, surfY + 0.028, s.y + 0.5, i, isLostCity);
        this.specialAuraGroup.add(auraGroup);
      }
    }

    // 3. Gold Mines
    for (let i = 0; i < world.data.goldMines.length; i++) {
      const m = world.data.goldMines[i];
      const surfY = sampleSmoothTerrainY(world, m.x + 0.5, m.y + 0.5, false);
      this.mines.push({
        tileX: m.x,
        tileY: m.y,
        worldX: m.x + 0.5,
        worldY: surfY + 0.02,
        worldZ: m.y + 0.5,
        rotY: coordJitter(m.x, m.y, 251) * Math.PI * 2,
      });
      this.beacons.push({
        tileX: m.x,
        tileY: m.y,
        worldX: m.x + 0.5,
        worldY: surfY + 0.035,
        worldZ: m.y + 0.5,
        baseScale: 0.92,
        colorHex: PALETTE.GOLD_MINE,
        phase: i * 1.1,
        kind: 'mine',
        refIndex: i,
      });
    }

    // 4. Static structure beacons (home port / ticket office); dynamic structures live in structureGroup.
    for (let i = 0; i < world.data.structures.length; i++) {
      const st = world.data.structures[i];
      if (st.kind !== 'PORT' && st.kind !== 'TICKET_OFFICE') {
        continue;
      }
      const tx = Math.max(0, Math.min(width - 1, Math.floor(st.x)));
      const ty = Math.max(0, Math.min(height - 1, Math.floor(st.y)));
      const surfY = sampleSmoothTerrainY(world, st.x, st.y, false);
      this.beacons.push({
        tileX: tx,
        tileY: ty,
        worldX: st.x,
        worldY: Math.max(0.03, surfY + 0.03),
        worldZ: st.y,
        baseScale: st.kind === 'PORT' ? 1.55 : 0.9,
        colorHex: st.kind === 'PORT' ? PALETTE.HOME_LAT_LINE : PALETTE.BRASS_BRIGHT,
        phase: i * 0.5,
        kind: 'structure',
        refIndex: i,
        structureId: st.id,
      });
    }

    this.buildInstancedMeshes();
    this.buildSpotBeacons();
    this.updateVisibilityAndSeason(world, fogEnabled, month);
  }

  private buildInstancedMeshes(): void {
    const trunkMat = new THREE.MeshStandardMaterial({
      color: PALETTE.TREE_TRUNK,
      roughness: 0.92,
      metalness: 0.02,
      flatShading: true,
    });
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.02,
      flatShading: false,
    });
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.04,
      flatShading: true,
    });
    const snowMat = new THREE.MeshStandardMaterial({
      color: PALETTE.SNOW,
      roughness: 0.78,
      metalness: 0.05,
      flatShading: true,
    });
    const settlementMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.08,
      flatShading: false,
    });
    const baseDiscMat = new THREE.MeshStandardMaterial({
      color: 0xccb68c,
      roughness: 0.92,
      metalness: 0.03,
      flatShading: true,
    });
    const lostMat = new THREE.MeshStandardMaterial({
      color: PALETTE.LOST_CITY_GOLD,
      emissive: 0x9b6d14,
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.88,
      flatShading: true,
    });
    const mineMat = new THREE.MeshStandardMaterial({
      color: PALETTE.GOLD_MINE,
      emissive: 0x6b4708,
      emissiveIntensity: 0.35,
      roughness: 0.3,
      metalness: 0.85,
      flatShading: true,
    });
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.lostMaterial = lostMat;
    this.materials.push(
      trunkMat,
      foliageMat,
      rockMat,
      snowMat,
      settlementMat,
      baseDiscMat,
      lostMat,
      mineMat,
      beaconMat,
    );

    const trunkGeo = createTrunkGeo();
    this.geometries.push(trunkGeo);

    if (this.conifers.length > 0) {
      const canopyGeo = createConiferCanopyGeo();
      this.geometries.push(canopyGeo);
      this.coniferTrunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, this.conifers.length);
      this.coniferCanopyMesh = new THREE.InstancedMesh(canopyGeo, foliageMat, this.conifers.length);
      this.coniferCanopyMesh.castShadow = true;
      this.coniferCanopyMesh.receiveShadow = true;
      this.group.add(this.coniferTrunkMesh, this.coniferCanopyMesh);
    }

    if (this.broadleafs.length > 0) {
      const canopyGeo = createBroadleafCanopyGeo();
      this.geometries.push(canopyGeo);
      this.broadTrunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, this.broadleafs.length);
      this.broadCanopyMesh = new THREE.InstancedMesh(canopyGeo, foliageMat, this.broadleafs.length);
      this.broadCanopyMesh.castShadow = true;
      this.broadCanopyMesh.receiveShadow = true;
      this.group.add(this.broadTrunkMesh, this.broadCanopyMesh);
    }

    // Sculpted heightfield mountains with stratified rock cliffs & alpine snow replace cone crag props.
    // Flat tan chess-piece base discs are removed so settlements sit directly on the terrain.

    for (const [style, list] of this.settlementsByStyle.entries()) {
      const geo = createSettlementGeo(style);
      this.geometries.push(geo);
      const mat = style === 'lost' ? lostMat : settlementMat;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.settlementMeshes.set(style, mesh);
      this.group.add(mesh);
    }

    if (this.mines.length > 0) {
      const mineGeo = createMineGeo();
      this.geometries.push(mineGeo);
      this.mineMesh = new THREE.InstancedMesh(mineGeo, mineMat, this.mines.length);
      this.mineMesh.castShadow = true;
      this.group.add(this.mineMesh);
    }

    if (this.beacons.length > 0) {
      const ringGeo = new THREE.RingGeometry(0.46, 0.58, 20);
      ringGeo.rotateX(-Math.PI / 2);
      this.geometries.push(ringGeo);
      this.beaconMesh = new THREE.InstancedMesh(ringGeo, beaconMat, this.beacons.length);
      this.group.add(this.beaconMesh);
    }
  }

  private isTileVisible(world: WorldQueryLike, x: number, y: number, fogEnabled: boolean): boolean {
    if (!fogEnabled) {
      return true;
    }
    return world.getFog(x, y) !== FogLevel.UNCHARTED;
  }

  private isSettlementSpottedOnly(world: WorldQueryLike, inst: SettlementInstance): boolean {
    if (this.revealAllVillages) return false;
    const settlement = world.data.settlements[inst.refIndex];
    if (!settlement || settlement.discovered) return false;
    return this.spottedVillageIds.has(inst.settlementId);
  }

  private isSettlementShown(
    world: WorldQueryLike,
    inst: SettlementInstance,
    fogEnabled: boolean,
  ): boolean {
    const settlement = world.data.settlements[inst.refIndex];
    if (!settlement) return false;
    const fogOk = this.isTileVisible(world, inst.tileX, inst.tileY, fogEnabled);
    if (this.revealAllVillages || settlement.discovered) {
      return fogOk;
    }
    return this.spottedVillageIds.has(inst.settlementId);
  }

  private clearSpotBeacons(): void {
    while (this.spotBeaconGroup.children.length > 0) {
      this.spotBeaconGroup.remove(this.spotBeaconGroup.children[0]);
    }
    this.spotBeaconById.clear();
    for (const g of this.spotBeaconGeos) g.dispose();
    for (const m of this.spotBeaconMats) m.dispose();
    this.spotBeaconGeos = [];
    this.spotBeaconMats = [];
  }

  private buildSpotBeacons(): void {
    this.clearSpotBeacons();
    if (this.allSettlements.length === 0) return;

    // Shared geometries across all settlement amber signal beacons
    const innerRingGeo = new THREE.RingGeometry(0.42, 0.56, 24);
    innerRingGeo.rotateX(-Math.PI / 2);
    const outerRingGeo = new THREE.RingGeometry(0.68, 0.80, 24);
    outerRingGeo.rotateX(-Math.PI / 2);
    const pillarGeo = new THREE.CylinderGeometry(0.15, 0.27, 2.1, 14, 1, true);
    pillarGeo.translate(0, 1.05, 0);
    const diamondGeo = new THREE.OctahedronGeometry(0.16, 0);
    diamondGeo.scale(0.85, 1.35, 0.85);
    this.spotBeaconGeos.push(innerRingGeo, outerRingGeo, pillarGeo, diamondGeo);

    for (let i = 0; i < this.allSettlements.length; i++) {
      const s = this.allSettlements[i];
      const group = new THREE.Group();
      group.name = `SpotBeacon_${s.settlementId}`;
      group.position.set(s.worldX, s.worldY + 0.04, s.worldZ);
      group.visible = false;

      const innerRingMat = new THREE.MeshBasicMaterial({
        color: 0xffb32c,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const outerRingMat = new THREE.MeshBasicMaterial({
        color: 0xffd56a,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const pillarMat = createBeaconShaftMaterial(0xd99e42, 0.34);
      const diamondMat = new THREE.MeshStandardMaterial({
        color: 0xe6be6a,
        emissive: 0x9e6c1e,
        emissiveIntensity: 0.42,
        roughness: 0.34,
        metalness: 0.78,
        flatShading: true,
      });
      this.spotBeaconMats.push(innerRingMat, outerRingMat, pillarMat, diamondMat);

      const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
      innerRing.position.y = 0.015;
      const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
      outerRing.position.y = 0.01;
      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      const diamond = new THREE.Mesh(diamondGeo, diamondMat);
      diamond.position.y = 1.65;

      group.add(innerRing, outerRing, pillar, diamond);
      this.spotBeaconGroup.add(group);

      this.spotBeaconById.set(s.settlementId, {
        settlementId: s.settlementId,
        group,
        innerRing,
        innerRingMat,
        outerRing,
        outerRingMat,
        pillar,
        pillarMat,
        diamond,
        diamondMat,
        phase: (s.settlementId * 0.67) % (Math.PI * 2),
      });
    }
  }

  private applyVillageVisibility(world: WorldQueryLike, fogEnabled: boolean): void {
    if (this.settlementBaseMesh) {
      for (let i = 0; i < this.allSettlements.length; i++) {
        const s = this.allSettlements[i];
        const visible = this.isSettlementShown(world, s, fogEnabled);
        this.dummy.position.set(s.worldX, s.worldY, s.worldZ);
        this.dummy.rotation.set(0, s.rotY, 0);
        if (visible) {
          const discScale = s.scale * (s.isMajor ? 1.1 : 0.92);
          this.dummy.scale.set(discScale, 1, discScale);
        } else {
          this.dummy.scale.set(0, 0, 0);
        }
        this.dummy.updateMatrix();
        this.settlementBaseMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.settlementBaseMesh.instanceMatrix.needsUpdate = true;
    }

    for (const [style, list] of this.settlementsByStyle.entries()) {
      const mesh = this.settlementMeshes.get(style);
      if (!mesh) continue;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const visible = this.isSettlementShown(world, s, fogEnabled);
        this.dummy.position.set(s.worldX, s.worldY + 0.035, s.worldZ);
        this.dummy.rotation.set(0, s.rotY, 0);
        if (visible) {
          this.dummy.scale.set(s.scale, s.scale, s.scale);
        } else {
          this.dummy.scale.set(0, 0, 0);
        }
        this.dummy.updateMatrix();
        mesh.setMatrixAt(i, this.dummy.matrix);

        if (style !== 'lost') {
          this.tempColor.setHex(s.colorHex);
          mesh.setColorAt(i, this.tempColor);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
    }

    this.updateSpotBeacons(world, this.lastTimeSeconds);
  }

  private updateSpotBeacons(world: WorldQueryLike | null, timeSeconds: number): void {
    for (const [id, entry] of this.spotBeaconById.entries()) {
      const inst = this.settlementById.get(id);
      const show = world !== null && inst !== undefined && this.isSettlementSpottedOnly(world, inst);
      entry.group.visible = show;
      if (!show) continue;

      const wave = 0.5 + 0.5 * Math.sin(timeSeconds * 4.8 + entry.phase);
      const blink = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(timeSeconds * 6.2 + entry.phase), 1.4);

      const innerScale = 0.92 + 0.32 * wave;
      entry.innerRing.scale.set(innerScale, 1, innerScale);
      entry.innerRingMat.opacity = 0.45 + 0.5 * blink;

      const outerCycle = (timeSeconds * 0.9 + entry.phase * 0.16) % 1;
      const outerScale = 0.85 + outerCycle * 1.15;
      entry.outerRing.scale.set(outerScale, 1, outerScale);
      entry.outerRingMat.opacity = (1 - outerCycle) * 0.72;

      entry.pillarMat.uniforms.uOpacity.value = 0.24 + 0.52 * blink;
      entry.pillar.scale.set(0.92 + 0.18 * wave, 0.9 + 0.22 * wave, 0.92 + 0.18 * wave);

      entry.diamond.position.y = 1.62 + Math.sin(timeSeconds * 3.8 + entry.phase) * 0.18;
      entry.diamond.rotation.y = timeSeconds * 2.4 + entry.phase;
      entry.diamondMat.emissiveIntensity = 0.28 + 0.36 * blink;
    }
  }

  /**
   * Controls settlement visibility for difficulty levels:
   * - `revealAll = true` (Novice): all villages render normally (subject to fog).
   * - `revealAll = false` (Journeyman/Master): hide undiscovered villages unless in `spottedIds`;
   *   spotted-but-undiscovered villages render with a pulsing amber signal beacon ring and pillar.
   */
  setVillageVisibility(revealAll: boolean, spottedIds?: ReadonlySet<number>): void {
    let changed = revealAll !== this.revealAllVillages;
    const nextSize = spottedIds ? spottedIds.size : 0;
    if (!changed && nextSize !== this.spottedVillageIds.size) {
      changed = true;
    }
    if (!changed && spottedIds) {
      for (const id of spottedIds) {
        if (!this.spottedVillageIds.has(id)) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;

    this.revealAllVillages = revealAll;
    this.spottedVillageIds.clear();
    if (spottedIds) {
      for (const id of spottedIds) {
        this.spottedVillageIds.add(id);
      }
    }

    if (this.lastWorld) {
      this.applyVillageVisibility(this.lastWorld, this.lastFogEnabled);
      this.updateBeacons(this.lastWorld, this.lastFogEnabled, this.lastTimeSeconds);
    }
  }

  /**
   * Efficiently refreshes prop visibility under fog-of-war and seasonal colors/snow caps
   * without re-scanning the entire world terrain grid.
   */
  updateVisibilityAndSeason(world: WorldQueryLike, fogEnabled: boolean, month: number): void {
    this.lastWorld = world;
    this.lastFogEnabled = fogEnabled;
    const updateTrees = (
      list: TreeInstance[],
      trunkMesh: THREE.InstancedMesh | null,
      canopyMesh: THREE.InstancedMesh | null,
    ) => {
      if (!trunkMesh || !canopyMesh) return;
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const visible = this.isTileVisible(world, t.tileX, t.tileY, fogEnabled);
        this.dummy.position.set(t.worldX, t.worldY, t.worldZ);
        this.dummy.rotation.set(0, t.rotY, 0);
        if (visible) {
          this.dummy.scale.set(t.scale, t.scale, t.scale);
        } else {
          this.dummy.scale.set(0, 0, 0);
        }
        this.dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, this.dummy.matrix);
        canopyMesh.setMatrixAt(i, this.dummy.matrix);

        const c = getFoliageSeasonalColor(t.latDeg, month, t.jitter, t.isConifer);
        this.tempColor.setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace);
        canopyMesh.setColorAt(i, this.tempColor);
      }
      trunkMesh.instanceMatrix.needsUpdate = true;
      canopyMesh.instanceMatrix.needsUpdate = true;
      if (canopyMesh.instanceColor) {
        canopyMesh.instanceColor.needsUpdate = true;
      }
    };

    updateTrees(this.conifers, this.coniferTrunkMesh, this.coniferCanopyMesh);
    updateTrees(this.broadleafs, this.broadTrunkMesh, this.broadCanopyMesh);

    if (this.mountainMesh && this.snowCapMesh) {
      for (let i = 0; i < this.mountains.length; i++) {
        const m = this.mountains[i];
        const visible = this.isTileVisible(world, m.tileX, m.tileY, fogEnabled);
        const season = getSeasonWeights(m.latDeg, month);

        this.dummy.position.set(m.worldX, m.worldY, m.worldZ);
        this.dummy.rotation.set(0, m.rotY, 0);
        if (visible) {
          this.dummy.scale.set(m.scaleX, m.scaleY, m.scaleZ);
        } else {
          this.dummy.scale.set(0, 0, 0);
        }
        this.dummy.updateMatrix();
        this.mountainMesh.setMatrixAt(i, this.dummy.matrix);

        // Warm slate/terracotta tint by latitude
        const warm = Math.max(0, Math.min(1, 1 - (Math.abs(m.latDeg) - 10) / 38));
        this.tempColor.setRGB(
          0.49 + warm * 0.14 + m.jitter * 0.05,
          0.45 + warm * 0.07 + m.jitter * 0.04,
          0.41 + m.jitter * 0.04,
          THREE.SRGBColorSpace,
        );
        this.mountainMesh.setColorAt(i, this.tempColor);

        // Apex-anchored snow cap grows smoothly downward from peak summit with zero rock poking through.
        const snowScore = m.elevation * 0.72 + season.snowLineFactor * 0.65 - 0.64;
        const capFactor = visible && snowScore > 0 ? Math.min(1.08, 0.42 + snowScore * 0.92) : 0;
        if (capFactor > 0) {
          this.dummy.position.set(m.worldX, m.worldY + 1.072 * m.scaleY, m.worldZ);
          this.dummy.scale.set(
            m.scaleX * (0.94 * capFactor + 0.12),
            m.scaleY * capFactor,
            m.scaleZ * (0.94 * capFactor + 0.12),
          );
        } else {
          this.dummy.scale.set(0, 0, 0);
        }
        this.dummy.updateMatrix();
        this.snowCapMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.mountainMesh.instanceMatrix.needsUpdate = true;
      this.snowCapMesh.instanceMatrix.needsUpdate = true;
      if (this.mountainMesh.instanceColor) {
        this.mountainMesh.instanceColor.needsUpdate = true;
      }
    }

    this.applyVillageVisibility(world, fogEnabled);

    if (this.mineMesh) {
      for (let i = 0; i < this.mines.length; i++) {
        const m = this.mines[i];
        const visible = this.isTileVisible(world, m.tileX, m.tileY, fogEnabled);
        this.dummy.position.set(m.worldX, m.worldY, m.worldZ);
        this.dummy.rotation.set(0, m.rotY, 0);
        this.dummy.scale.set(visible ? 1 : 0, visible ? 1 : 0, visible ? 1 : 0);
        this.dummy.updateMatrix();
        this.mineMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.mineMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.beaconMesh) {
      for (let i = 0; i < this.beacons.length; i++) {
        const b = this.beacons[i];
        this.tempColor.setHex(b.colorHex);
        this.beaconMesh.setColorAt(i, this.tempColor);
      }
      if (this.beaconMesh.instanceColor) {
        this.beaconMesh.instanceColor.needsUpdate = true;
      }
    }

    this.refreshStructures(world, fogEnabled);
    this.refreshFieldSitesAndRoutes(world, fogEnabled);
  }

  private buildSpecialAura(
    worldX: number,
    worldY: number,
    worldZ: number,
    refIndex: number,
    isLostCity: boolean,
  ): THREE.Group {
    const tileX = Math.floor(worldX);
    const tileY = Math.floor(worldZ);
    const group = new THREE.Group();
    group.name = isLostCity ? 'Aura_LOST_CITY' : 'Aura_INCA_CAPITAL';
    group.position.set(worldX, worldY, worldZ);

    const auraColor = isLostCity ? 0xffe47a : 0xf4c34f;

    // Soft velvety radial golden glow disc on the diorama ground
    const discRadius = isLostCity ? 1.55 : 1.18;
    const discGeo = new THREE.PlaneGeometry(discRadius * 2, discRadius * 2);
    discGeo.rotateX(-Math.PI / 2);
    const glowMat = createRadialGlowMaterial(auraColor, isLostCity ? 0.58 : 0.34);
    const glowDisc = new THREE.Mesh(discGeo, glowMat);
    glowDisc.position.y = 0.02;
    group.add(glowDisc);

    // Subtle rising golden light shaft so the landmark reads immediately across the map
    const shaftHeight = isLostCity ? 2.15 : 1.35;
    const shaftTop = isLostCity ? 0.58 : 0.44;
    const shaftBot = isLostCity ? 0.42 : 0.32;
    const shaftGeo = new THREE.CylinderGeometry(shaftTop, shaftBot, shaftHeight, 18, 1, true);
    shaftGeo.translate(0, shaftHeight * 0.5, 0);
    const shaftMat = createBeaconShaftMaterial(auraColor, isLostCity ? 0.28 : 0.14);
    const shaft = new THREE.Mesh(shaftGeo, shaftMat);
    group.add(shaft);

    // Delicate counter-pulsing outer golden halo ring (suppressed if a MISSION/FORT sits on this tile)
    const ringGeo = new THREE.RingGeometry(
      isLostCity ? 0.82 : 0.68,
      isLostCity ? 0.96 : 0.78,
      28,
    );
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: isLostCity ? 0xfff0a6 : PALETTE.LOST_CITY_GOLD,
      transparent: true,
      opacity: isLostCity ? 0.76 : 0.46,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.026;
    group.add(ringMesh);

    this.geometries.push(discGeo, shaftGeo, ringGeo);
    this.materials.push(glowMat, shaftMat, ringMat);

    this.specialAuras.push({
      tileX,
      tileY,
      refIndex,
      isLostCity,
      group,
      glowMat,
      shaftMat,
      ringMesh,
      ringMat,
      phase: refIndex * 0.85,
    });

    return group;
  }

  private trackStructGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.structureGeometries.push(g);
    return g;
  }

  private trackStructMat<T extends THREE.Material>(m: T): T {
    this.structureMaterials.push(m);
    return m;
  }

  private clearStructures(): void {
    while (this.structureGroup.children.length > 0) {
      this.structureGroup.remove(this.structureGroup.children[0]);
    }
    for (const g of this.structureGeometries) {
      g.dispose();
    }
    for (const m of this.structureMaterials) {
      m.dispose();
    }
    this.structureGeometries = [];
    this.structureMaterials = [];
    this.animatedShips = [];
    this.animatedMissions = [];
    this.animatedBanners = [];
  }

  /**
   * Rebuilds dynamic structure miniatures inside `structureGroup` without touching
   * static terrain props (trees, mountains, settlements, mines).
   */
  refreshStructures(world: WorldQueryLike, fogEnabled: boolean): void {
    this.clearStructures();
    this.outpostTileKeys.clear();

    const structures = world.data.structures;
    const { width, height } = world;

    for (let i = 0; i < structures.length; i++) {
      const st = structures[i];
      if (st.kind === 'MISSION' || st.kind === 'FORT') {
        const tx = Math.max(0, Math.min(width - 1, Math.floor(st.x)));
        const ty = Math.max(0, Math.min(height - 1, Math.floor(st.y)));
        this.outpostTileKeys.add(`${tx},${ty}`);
      }
    }

    for (let i = 0; i < structures.length; i++) {
      const st = structures[i];
      if (st.kind === 'PORT' || st.kind === 'TICKET_OFFICE') {
        continue;
      }

      const tx = Math.max(0, Math.min(width - 1, Math.floor(st.x)));
      const ty = Math.max(0, Math.min(height - 1, Math.floor(st.y)));
      if (!this.isTileVisible(world, tx, ty, fogEnabled)) {
        continue;
      }

      const surfY = sampleSmoothTerrainY(world, st.x, st.y, false);
      const phase = coordJitter(tx, ty, 313 + i * 7) * Math.PI * 2;
      const rotY = coordJitter(tx, ty, 347 + i * 11) * Math.PI * 2;

      if (st.kind === 'SHIP') {
        const seaY = Math.max(surfY, OCEAN_BASE_Y) + 0.015;
        const unprotectedWarning =
          (st.unattendedWeeks ?? 0) >= SHIP_WARN_UNATTENDED_WEEKS &&
          !isTileProtectedByMission(world, st.x, st.y);
        const shipObj = this.buildMooredShipMiniature(unprotectedWarning, phase, rotY);
        shipObj.position.set(st.x, seaY, st.y);
        this.structureGroup.add(shipObj);
      } else if (st.kind === 'CACHE' || st.kind === 'CACHE_HUT') {
        const cacheObj = this.buildCacheMiniature(phase, rotY);
        cacheObj.position.set(st.x, Math.max(0.01, surfY), st.y);
        this.structureGroup.add(cacheObj);
      } else if (st.kind === 'FORT') {
        const fortObj = this.buildFortMiniature(phase, rotY);
        fortObj.position.set(st.x, Math.max(0.01, surfY), st.y);
        this.structureGroup.add(fortObj);
      } else if (st.kind === 'MISSION') {
        const missionObj = this.buildMissionMiniature(phase, rotY);
        missionObj.position.set(st.x, Math.max(0.01, surfY), st.y);
        this.structureGroup.add(missionObj);
      }
    }

    this.updateBeacons(world, fogEnabled, this.lastTimeSeconds);
  }

  private buildMooredShipMiniature(
    unprotectedWarning: boolean,
    phase: number,
    rotY: number,
  ): THREE.Group {
    const root = new THREE.Group();
    root.name = 'Structure_SHIP';

    const visualRoot = new THREE.Group();
    visualRoot.rotation.y = rotY;
    root.add(visualRoot);

    const hullMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_HULL,
        roughness: 0.8,
        metalness: 0.05,
        flatShading: true,
      }),
    );
    const trimMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_TRIM,
        roughness: 0.72,
        metalness: 0.08,
        flatShading: true,
      }),
    );
    const sailMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_SAIL,
        roughness: 0.9,
        flatShading: true,
      }),
    );
    const flagMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_FLAG,
        roughness: 0.68,
        side: THREE.DoubleSide,
        flatShading: true,
      }),
    );
    const brassMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.BRASS_BRIGHT,
        roughness: 0.3,
        metalness: 0.82,
        flatShading: true,
      }),
    );
    const ringMat = this.trackStructMat(
      new THREE.MeshBasicMaterial({
        color: unprotectedWarning ? 0xe89a2c : PALETTE.BRASS_BRIGHT,
        transparent: true,
        opacity: unprotectedWarning ? 0.9 : 0.72,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    // Flat brass/amber anchor mooring ring at sea level (stays steady while hull bobs)
    const ringGeo = this.trackStructGeo(new THREE.RingGeometry(0.52, 0.64, 24));
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.03;
    root.add(ring);

    // Small brass mooring anchor stud near bow edge
    const anchorGeo = this.trackStructGeo(new THREE.TorusGeometry(0.06, 0.018, 6, 10));
    const anchor = new THREE.Mesh(anchorGeo, brassMat);
    anchor.position.set(0.54, 0.07, 0);
    anchor.rotation.x = Math.PI / 2;
    root.add(anchor);

    // Hull + pointed prow + raised quarterdeck
    const hull = new THREE.Mesh(this.trackStructGeo(new THREE.BoxGeometry(0.76, 0.2, 0.31)), hullMat);
    hull.position.set(0, 0.1, 0);
    hull.castShadow = true;
    visualRoot.add(hull);

    const prowGeo = this.trackStructGeo(new THREE.ConeGeometry(0.19, 0.3, 4));
    prowGeo.rotateZ(-Math.PI / 2);
    prowGeo.rotateX(Math.PI / 4);
    const prow = new THREE.Mesh(prowGeo, hullMat);
    prow.position.set(0.49, 0.12, 0);
    prow.scale.set(1, 0.75, 0.92);
    prow.castShadow = true;
    visualRoot.add(prow);

    const stern = new THREE.Mesh(this.trackStructGeo(new THREE.BoxGeometry(0.26, 0.14, 0.29)), trimMat);
    stern.position.set(-0.26, 0.24, 0);
    stern.castShadow = true;
    visualRoot.add(stern);

    // Main mast + yardarm + furled cream sail bundle
    const mast = new THREE.Mesh(
      this.trackStructGeo(new THREE.CylinderGeometry(0.02, 0.028, 0.82, 6)),
      trimMat,
    );
    mast.position.set(0.05, 0.56, 0);
    mast.castShadow = true;
    visualRoot.add(mast);

    const yard = new THREE.Mesh(
      this.trackStructGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 5)),
      trimMat,
    );
    yard.rotation.x = Math.PI / 2;
    yard.position.set(0.09, 0.66, 0);
    visualRoot.add(yard);

    const furledSail = new THREE.Mesh(
      this.trackStructGeo(new THREE.CylinderGeometry(0.055, 0.06, 0.46, 7)),
      sailMat,
    );
    furledSail.rotation.x = Math.PI / 2;
    furledSail.position.set(0.11, 0.63, 0);
    furledSail.castShadow = true;
    visualRoot.add(furledSail);

    // Small crimson mast pennant
    const penGeo = this.trackStructGeo(new THREE.PlaneGeometry(0.22, 0.08, 2, 1));
    penGeo.translate(-0.11, 0, 0);
    const pennant = new THREE.Mesh(penGeo, flagMat);
    pennant.position.set(0.05, 0.94, 0);
    visualRoot.add(pennant);

    this.animatedShips.push({ visualRoot, pennant, baseY: 0, phase });
    return root;
  }

  private buildCacheMiniature(phase: number, rotY: number): THREE.Group {
    const root = new THREE.Group();
    root.name = 'Structure_CACHE';
    root.rotation.y = rotY;

    const crateMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0x8d6338,
        roughness: 0.86,
        flatShading: true,
      }),
    );
    const darkWoodMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.TREE_TRUNK,
        roughness: 0.9,
        flatShading: true,
      }),
    );
    const tarpMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0xe3d2ad,
        roughness: 0.88,
        side: THREE.DoubleSide,
        flatShading: true,
      }),
    );
    const flagMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0xc26c2d,
        roughness: 0.72,
        side: THREE.DoubleSide,
        flatShading: true,
      }),
    );

    // Stacked wooden supply crates
    const c1 = new THREE.Mesh(this.trackStructGeo(new THREE.BoxGeometry(0.24, 0.16, 0.2)), crateMat);
    c1.position.set(-0.08, 0.08, 0.04);
    c1.castShadow = true;
    c1.receiveShadow = true;
    const c2 = new THREE.Mesh(this.trackStructGeo(new THREE.BoxGeometry(0.18, 0.14, 0.18)), crateMat);
    c2.position.set(0.13, 0.07, -0.05);
    c2.rotation.y = 0.28;
    c2.castShadow = true;
    const c3 = new THREE.Mesh(this.trackStructGeo(new THREE.BoxGeometry(0.16, 0.12, 0.15)), darkWoodMat);
    c3.position.set(-0.06, 0.22, 0.03);
    c3.rotation.y = -0.35;
    c3.castShadow = true;
    root.add(c1, c2, c3);

    // Folded canvas tarp draped over the side
    const tarpGeo = this.trackStructGeo(new THREE.ConeGeometry(0.22, 0.16, 4));
    tarpGeo.rotateY(Math.PI / 4);
    const tarp = new THREE.Mesh(tarpGeo, tarpMat);
    tarp.position.set(0.06, 0.08, 0.12);
    tarp.scale.set(1.15, 0.9, 0.8);
    tarp.castShadow = true;
    root.add(tarp);

    // Small wooden stake flag
    const stake = new THREE.Mesh(
      this.trackStructGeo(new THREE.CylinderGeometry(0.015, 0.02, 0.56, 5)),
      darkWoodMat,
    );
    stake.position.set(-0.18, 0.28, -0.14);
    stake.castShadow = true;
    root.add(stake);

    const flagGeo = this.trackStructGeo(new THREE.PlaneGeometry(0.2, 0.11, 2, 1));
    flagGeo.translate(0.1, 0, 0);
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(-0.18, 0.5, -0.14);
    root.add(flag);

    this.animatedBanners.push({ mesh: flag, phase });
    return root;
  }

  private buildFortMiniature(phase: number, rotY: number): THREE.Group {
    const root = new THREE.Group();
    root.name = 'Structure_FORT';
    root.rotation.y = rotY;

    const timberMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0x7a5130,
        roughness: 0.88,
        flatShading: true,
      }),
    );
    const roofMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c3c24,
        roughness: 0.84,
        flatShading: true,
      }),
    );
    const groundMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0xb99d70,
        roughness: 0.94,
        flatShading: true,
      }),
    );
    const crimsonMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0xa62e24,
        roughness: 0.65,
        side: THREE.DoubleSide,
        flatShading: true,
      }),
    );
    const goldMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.BRASS_BRIGHT,
        roughness: 0.3,
        metalness: 0.84,
        flatShading: true,
      }),
    );

    // Compact packed-earth courtyard plinth
    const plinth = new THREE.Mesh(
      this.trackStructGeo(new THREE.BoxGeometry(0.7, 0.05, 0.7)),
      groundMat,
    );
    plinth.position.y = 0.025;
    plinth.receiveShadow = true;
    root.add(plinth);

    // Square timber palisade walls
    const wallLen = 0.62;
    const wallH = 0.24;
    const wallT = 0.06;
    const wallPositions: Array<[number, number, number, number]> = [
      [0, -0.28, wallLen, wallT],
      [0, 0.28, wallLen, wallT],
      [-0.28, 0, wallT, wallLen],
      [0.28, 0, wallT, wallLen],
    ];
    for (const [wx, wz, sx, sz] of wallPositions) {
      const wall = new THREE.Mesh(
        this.trackStructGeo(new THREE.BoxGeometry(sx, wallH, sz)),
        timberMat,
      );
      wall.position.set(wx, 0.05 + wallH * 0.5, wz);
      wall.castShadow = true;
      wall.receiveShadow = true;
      root.add(wall);
    }

    // Corner palisade log posts
    const postGeo = this.trackStructGeo(new THREE.CylinderGeometry(0.05, 0.055, 0.31, 6));
    const postCoords: Array<[number, number]> = [
      [-0.28, -0.28],
      [0.28, -0.28],
      [-0.28, 0.28],
      [0.28, 0.28],
    ];
    for (const [px, pz] of postCoords) {
      const post = new THREE.Mesh(postGeo, roofMat);
      post.position.set(px, 0.2, pz);
      post.castShadow = true;
      root.add(post);
    }

    // Raised corner watchtower with pitched roof
    const tower = new THREE.Mesh(
      this.trackStructGeo(new THREE.BoxGeometry(0.24, 0.44, 0.24)),
      timberMat,
    );
    tower.position.set(0.2, 0.27, -0.2);
    tower.castShadow = true;
    root.add(tower);

    const towerRoofGeo = this.trackStructGeo(new THREE.ConeGeometry(0.2, 0.17, 4));
    towerRoofGeo.rotateY(Math.PI / 4);
    const towerRoof = new THREE.Mesh(towerRoofGeo, roofMat);
    towerRoof.position.set(0.2, 0.57, -0.2);
    towerRoof.castShadow = true;
    root.add(towerRoof);

    // Tall flagpole + fluttering crimson/gold banner
    const pole = new THREE.Mesh(
      this.trackStructGeo(new THREE.CylinderGeometry(0.016, 0.02, 0.42, 5)),
      roofMat,
    );
    pole.position.set(0.2, 0.78, -0.2);
    root.add(pole);

    const finial = new THREE.Mesh(this.trackStructGeo(new THREE.OctahedronGeometry(0.04, 0)), goldMat);
    finial.position.set(0.2, 1.0, -0.2);
    root.add(finial);

    const bannerGroup = new THREE.Group();
    const bannerGeo = this.trackStructGeo(new THREE.PlaneGeometry(0.28, 0.15, 2, 1));
    bannerGeo.translate(0.14, 0, 0);
    const banner = new THREE.Mesh(bannerGeo, crimsonMat);
    banner.position.set(0.2, 0.89, -0.2);
    const stripeGeo = this.trackStructGeo(new THREE.PlaneGeometry(0.28, 0.036, 1, 1));
    stripeGeo.translate(0.14, 0, 0.004);
    const stripe = new THREE.Mesh(stripeGeo, goldMat);
    banner.add(stripe);
    bannerGroup.add(banner);
    root.add(bannerGroup);

    this.animatedBanners.push({ mesh: banner, phase });
    return root;
  }

  private clearFieldSitesAndRoutes(): void {
    while (this.fieldSiteGroup.children.length > 0) {
      this.fieldSiteGroup.remove(this.fieldSiteGroup.children[0]);
    }
    for (const g of this.fieldSiteGeos) g.dispose();
    for (const m of this.fieldSiteMats) m.dispose();
    this.fieldSiteGeos = [];
    this.fieldSiteMats = [];
    this.animatedFieldSites = [];

    while (this.routeLineGroup.children.length > 0) {
      this.routeLineGroup.remove(this.routeLineGroup.children[0]);
    }
    for (const g of this.routeGeos) g.dispose();
    for (const m of this.routeMats) m.dispose();
    this.routeGeos = [];
    this.routeMats = [];
    this.routeArcs = [];
  }

  /**
   * Rebuilds uncollected FieldSite relic/cache markers and dashed golden/teal
   * elevated fast-travel arcs connecting PORT/TICKET_OFFICE hubs.
   */
  refreshFieldSitesAndRoutes(world: WorldQueryLike, fogEnabled: boolean): void {
    this.clearFieldSitesAndRoutes();
    this.buildFieldSites(world);
    this.buildFastTravelRoutes(world);
    this.updateFieldSites(world, fogEnabled, this.lastTimeSeconds);
    this.updateRoutes(world, fogEnabled);
  }

  private buildFieldSites(world: WorldQueryLike): void {
    const sites: FieldSite[] | undefined = world.data.fieldSites;
    if (!sites || sites.length === 0) return;

    const { width, height } = world;
    const plinthGeo = new THREE.CylinderGeometry(0.24, 0.28, 0.06, 6);
    const ringGeo = new THREE.RingGeometry(0.32, 0.42, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const obeliskGeo = new THREE.OctahedronGeometry(0.14, 0);
    obeliskGeo.scale(0.75, 1.85, 0.75);
    const crateGeo = new THREE.BoxGeometry(0.24, 0.18, 0.2);
    const gemGeo = new THREE.OctahedronGeometry(0.1, 0);
    this.fieldSiteGeos.push(plinthGeo, ringGeo, obeliskGeo, crateGeo, gemGeo);

    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x8f7752,
      roughness: 0.75,
      metalness: 0.25,
      flatShading: true,
    });
    const crateMat = new THREE.MeshStandardMaterial({
      color: 0x9c6e3b,
      roughness: 0.8,
      metalness: 0.15,
      flatShading: true,
    });
    this.fieldSiteMats.push(plinthMat, crateMat);

    for (let i = 0; i < sites.length; i++) {
      const site = sites[i];
      if (site.collected) continue;

      const tx = Math.max(0, Math.min(width - 1, Math.floor(site.x)));
      const ty = Math.max(0, Math.min(height - 1, Math.floor(site.y)));
      const surfY = sampleSmoothTerrainY(world, site.x, site.y, false);
      const isEmerald = site.kind === 'botanical_site' || site.kind === 'ancient_cairn';
      const primaryColor = isEmerald ? 0x45d9a8 : 0xeab94b;
      const emissiveColor = isEmerald ? 0x127858 : 0x8f5f0c;

      const group = new THREE.Group();
      group.name = `FieldSite_${site.id}`;
      group.position.set(site.x, Math.max(0.02, surfY + 0.02), site.y);

      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.y = 0.03;
      plinth.receiveShadow = true;
      group.add(plinth);

      const ringMat = new THREE.MeshBasicMaterial({
        color: primaryColor,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.y = 0.02;
      group.add(ringMesh);

      const marker = new THREE.Group();
      const beaconMat = new THREE.MeshStandardMaterial({
        color: primaryColor,
        emissive: emissiveColor,
        emissiveIntensity: 0.72,
        roughness: 0.22,
        metalness: 0.78,
        flatShading: true,
      });
      this.fieldSiteMats.push(ringMat, beaconMat);

      if (isEmerald) {
        const obelisk = new THREE.Mesh(obeliskGeo, beaconMat);
        obelisk.position.y = 0.34;
        obelisk.castShadow = true;
        marker.add(obelisk);
      } else {
        const crate = new THREE.Mesh(crateGeo, crateMat);
        crate.position.y = 0.15;
        crate.castShadow = true;
        const gem = new THREE.Mesh(gemGeo, beaconMat);
        gem.position.y = 0.38;
        gem.castShadow = true;
        marker.add(crate, gem);
      }

      group.add(marker);
      this.fieldSiteGroup.add(group);

      this.animatedFieldSites.push({
        id: site.id,
        tileX: tx,
        tileY: ty,
        group,
        marker,
        beaconMat,
        ringMesh,
        ringMat,
        baseY: 0,
        phase: coordJitter(tx, ty, 419 + i * 13) * Math.PI * 2,
        isEmerald,
      });
    }
  }

  private buildFastTravelRoutes(world: WorldQueryLike): void {
    const hubs = world.data.structures.filter(isFastTravelHub);
    if (hubs.length < 2) return;

    const edgeKeys = new Set<string>();
    const edges: Array<[number, number]> = [];
    const addEdge = (a: number, b: number) => {
      if (a === b) return;
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      const key = `${lo}:${hi}`;
      if (edgeKeys.has(key)) return;
      edgeKeys.add(key);
      edges.push([lo, hi]);
    };

    // 1. Connect each hub to its 2 nearest hubs (plus local steamer chain between PORTs)
    const portIndices: number[] = [];
    for (let i = 0; i < hubs.length; i++) {
      if (hubs[i].kind === 'PORT') portIndices.push(i);
      const neighbors = hubs
        .map((other, j) => ({ j, dist: hubDistance(world, hubs[i], other) }))
        .filter((e) => e.j !== i)
        .sort((x, y) => x.dist - y.dist);
      const k = Math.min(2, neighbors.length);
      for (let n = 0; n < k; n++) {
        addEdge(i, neighbors[n].j);
      }
    }

    if (portIndices.length >= 2) {
      for (const pi of portIndices) {
        const portNeighbors = portIndices
          .filter((pj) => pj !== pi)
          .map((pj) => ({ j: pj, dist: hubDistance(world, hubs[pi], hubs[pj]) }))
          .sort((x, y) => x.dist - y.dist);
        const k = Math.min(2, portNeighbors.length);
        for (let n = 0; n < k; n++) {
          addEdge(pi, portNeighbors[n].j);
        }
      }
    }

    // 2. Ensure the entire hub graph is connected via shortest bridge edges
    const parent = hubs.map((_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };
    for (const [a, b] of edges) union(a, b);

    const allPairs: Array<{ a: number; b: number; dist: number }> = [];
    for (let i = 0; i < hubs.length; i++) {
      for (let j = i + 1; j < hubs.length; j++) {
        allPairs.push({ a: i, b: j, dist: hubDistance(world, hubs[i], hubs[j]) });
      }
    }
    allPairs.sort((x, y) => x.dist - y.dist);
    for (const p of allPairs) {
      if (find(p.a) !== find(p.b)) {
        addEdge(p.a, p.b);
        union(p.a, p.b);
      }
    }

    const { width, height } = world;
    const anchorGeo = new THREE.SphereGeometry(0.14, 7, 6);
    this.routeGeos.push(anchorGeo);
    const steamerAnchorMat = new THREE.MeshBasicMaterial({ color: 0x4ed9cc });
    const stationAnchorMat = new THREE.MeshBasicMaterial({ color: 0xf0c95e });
    this.routeMats.push(steamerAnchorMat, stationAnchorMat);

    for (const [ia, ib] of edges) {
      const ha = hubs[ia];
      const hb = hubs[ib];

      const ax = Math.max(0, Math.min(width - 1, Math.floor(ha.x)));
      const ay = Math.max(0, Math.min(height - 1, Math.floor(ha.y)));
      const bx = Math.max(0, Math.min(width - 1, Math.floor(hb.x)));
      const by = Math.max(0, Math.min(height - 1, Math.floor(hb.y)));

      const surfA = Math.max(0.05, sampleSmoothTerrainY(world, ha.x, ha.y, false));
      const surfB = Math.max(0.05, sampleSmoothTerrainY(world, hb.x, hb.y, false));

      const wrapDx = world.data.wrapX
        ? ((hb.x - ha.x + width * 1.5) % width) - width * 0.5
        : hb.x - ha.x;
      const mx = ((ha.x + wrapDx * 0.5) % width + width) % width;
      const my = Math.max(0, Math.min(height - 1, (ha.y + hb.y) * 0.5));
      const surfMid = Math.max(0.05, sampleSmoothTerrainY(world, mx, my, false));

      const dist = hubDistance(world, ha, hb);
      const apexBoost = Math.min(7.5, Math.max(1.3, dist * 0.14));
      const apexY = Math.max(surfA, surfB, surfMid) + apexBoost;

      const isSteamer = ha.kind === 'PORT' && hb.kind === 'PORT';
      const baseOpacity = isSteamer ? 0.85 : 0.82;
      const lineMat = new THREE.LineDashedMaterial({
        color: isSteamer ? 0x4ed9cc : 0xf0c95e,
        dashSize: isSteamer ? 1.1 : 0.85,
        gapSize: isSteamer ? 0.65 : 0.55,
        transparent: true,
        opacity: baseOpacity,
        depthWrite: false,
      });
      this.routeMats.push(lineMat);

      const lines = this.addWrappedBezierArc(
        world,
        this.routeLineGroup,
        this.routeGeos,
        lineMat,
        ha.x,
        surfA + 0.34,
        ha.y,
        hb.x,
        surfB + 0.34,
        hb.y,
        apexY,
        28,
        true,
      );
      if (lines.length === 0) continue;

      const dotMat = isSteamer ? steamerAnchorMat : stationAnchorMat;
      const dotA = new THREE.Mesh(anchorGeo, dotMat);
      dotA.position.set(ha.x, surfA + 0.34, ha.y);
      const dotB = new THREE.Mesh(anchorGeo, dotMat);
      dotB.position.set(hb.x, surfB + 0.34, hb.y);
      lines[0].add(dotA);
      lines[lines.length - 1].add(dotB);

      for (const segLine of lines) {
        this.routeArcs.push({
          fromTx: ax,
          fromTy: ay,
          toTx: bx,
          toTy: by,
          line: segLine,
          mat: lineMat,
          baseOpacity,
        });
      }
    }
  }

  private addWrappedBezierArc(
    world: WorldQueryLike,
    targetGroup: THREE.Group,
    geoStore: THREE.BufferGeometry[],
    mat: THREE.LineBasicMaterial | THREE.LineDashedMaterial,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    apexY: number,
    segments: number,
    dashed: boolean,
  ): THREE.Line[] {
    const wrapDx = world.data.wrapX
      ? ((bx - ax + world.width * 1.5) % world.width) - world.width * 0.5
      : bx - ax;
    const start = new THREE.Vector3(ax, ay, az);
    const end = new THREE.Vector3(ax + wrapDx, by, bz);
    const mid = new THREE.Vector3((start.x + end.x) * 0.5, apexY, (start.z + end.z) * 0.5);
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const rawPts = curve.getPoints(segments);
    const out: THREE.Line[] = [];
    const emit = (pts: THREE.Vector3[]): void => {
      if (pts.length < 2) return;
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      geoStore.push(geo);
      const line = new THREE.Line(geo, mat);
      if (dashed) line.computeLineDistances();
      targetGroup.add(line);
      out.push(line);
    };

    if (world.data.wrapX && Math.abs(bx - ax) > world.width * 0.5) {
      let seg: THREE.Vector3[] = [];
      for (const p of rawPts) {
        const wx = ((p.x % world.width) + world.width) % world.width;
        const wp = new THREE.Vector3(wx, p.y, p.z);
        if (seg.length > 0 && Math.abs(wp.x - seg[seg.length - 1].x) > world.width * 0.5) {
          emit(seg);
          seg = [wp];
        } else {
          seg.push(wp);
        }
      }
      emit(seg);
    } else {
      emit(rawPts);
    }
    return out;
  }

  private updateFieldSites(world: WorldQueryLike | null, fogEnabled: boolean, timeSeconds: number): void {
    if (this.animatedFieldSites.length === 0) return;
    const siteList = world?.data.fieldSites;
    this.collectedSiteIds.clear();
    if (siteList && siteList.length > 0) {
      for (let j = 0; j < siteList.length; j++) {
        if (siteList[j].collected) this.collectedSiteIds.add(siteList[j].id);
      }
    }
    for (let i = 0; i < this.animatedFieldSites.length; i++) {
      const entry = this.animatedFieldSites[i];
      if (!world) {
        entry.group.visible = false;
        continue;
      }
      if (this.collectedSiteIds.has(entry.id)) {
        entry.group.visible = false;
        continue;
      }
      const fog = fogEnabled ? world.getFog(entry.tileX, entry.tileY) : FogLevel.VISIBLE;
      if (fog === FogLevel.UNCHARTED) {
        entry.group.visible = false;
        continue;
      }
      entry.group.visible = true;
      const isRumored = fog === FogLevel.RUMORED;
      const wave = 0.5 + 0.5 * Math.sin(timeSeconds * (isRumored ? 2.0 : 3.4) + entry.phase);

      entry.marker.position.y = entry.baseY + Math.sin(timeSeconds * 2.6 + entry.phase) * 0.08;
      entry.marker.rotation.y = timeSeconds * 1.15 + entry.phase;

      if (isRumored) {
        // Fainter bronze glint for rumored sites
        entry.beaconMat.color.setHex(0xd4a44a);
        entry.beaconMat.emissive.setHex(0x6b4a0d);
        entry.beaconMat.emissiveIntensity = 0.25 + 0.2 * wave;
        entry.ringMat.color.setHex(0xc99c4a);
        entry.ringMat.opacity = 0.22 + 0.16 * wave;
        const rs = 0.88 + 0.12 * wave;
        entry.ringMesh.scale.set(rs, 1, rs);
      } else {
        entry.beaconMat.color.setHex(entry.isEmerald ? 0x4fb898 : 0xdcb464);
        entry.beaconMat.emissive.setHex(entry.isEmerald ? 0x165e48 : 0x734e16);
        entry.beaconMat.emissiveIntensity = 0.32 + 0.24 * wave;
        entry.ringMat.color.setHex(entry.isEmerald ? 0x4fb898 : 0xdcb464);
        entry.ringMat.opacity = 0.34 + 0.24 * wave;
        const rs = 0.94 + 0.2 * wave;
        entry.ringMesh.scale.set(rs, 1, rs);
      }
    }
  }

  private updateRoutes(world: WorldQueryLike | null, fogEnabled: boolean): void {
    for (let i = 0; i < this.routeArcs.length; i++) {
      const arc = this.routeArcs[i];
      if (!world) {
        arc.line.visible = false;
        continue;
      }
      if (!fogEnabled) {
        arc.line.visible = true;
        arc.mat.opacity = arc.baseOpacity;
        continue;
      }
      const fogA = world.getFog(arc.fromTx, arc.fromTy);
      const fogB = world.getFog(arc.toTx, arc.toTy);
      if (fogA === FogLevel.UNCHARTED && fogB === FogLevel.UNCHARTED) {
        arc.line.visible = false;
      } else if (fogA !== FogLevel.UNCHARTED && fogB !== FogLevel.UNCHARTED) {
        arc.line.visible = true;
        arc.mat.opacity = arc.baseOpacity;
      } else {
        arc.line.visible = true;
        arc.mat.opacity = arc.baseOpacity * 0.35;
      }
    }
  }

  private buildMissionMiniature(phase: number, rotY: number): THREE.Group {
    const root = new THREE.Group();
    root.name = 'Structure_MISSION';
    root.rotation.y = rotY;

    const adobeMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4ede0,
        roughness: 0.86,
        flatShading: true,
      }),
    );
    const roofMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0xbd5d3b,
        roughness: 0.82,
        flatShading: true,
      }),
    );
    const goldMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.LOST_CITY_GOLD,
        emissive: 0x8a6112,
        emissiveIntensity: 0.35,
        roughness: 0.28,
        metalness: 0.88,
        flatShading: true,
      }),
    );
    const plinthMat = this.trackStructMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9c9a8,
        roughness: 0.92,
        flatShading: true,
      }),
    );
    const beaconMat = this.trackStructMat(
      new THREE.MeshBasicMaterial({
        color: 0xf5d67a,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    // Courtyard plinth
    const plinth = new THREE.Mesh(
      this.trackStructGeo(new THREE.CylinderGeometry(0.42, 0.46, 0.05, 8)),
      plinthMat,
    );
    plinth.position.y = 0.025;
    plinth.receiveShadow = true;
    root.add(plinth);

    // Whitewashed adobe nave
    const nave = new THREE.Mesh(
      this.trackStructGeo(new THREE.BoxGeometry(0.5, 0.26, 0.32)),
      adobeMat,
    );
    nave.position.set(-0.04, 0.18, 0);
    nave.castShadow = true;
    nave.receiveShadow = true;
    root.add(nave);

    // Terracotta pitched roof
    const naveRoofGeo = this.trackStructGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.54, 3));
    naveRoofGeo.rotateZ(Math.PI / 2);
    const naveRoof = new THREE.Mesh(naveRoofGeo, roofMat);
    naveRoof.position.set(-0.04, 0.39, 0);
    naveRoof.scale.set(1, 0.72, 1.0);
    naveRoof.castShadow = true;
    root.add(naveRoof);

    // Bell steeple tower
    const steeple = new THREE.Mesh(
      this.trackStructGeo(new THREE.BoxGeometry(0.18, 0.48, 0.18)),
      adobeMat,
    );
    steeple.position.set(0.2, 0.29, 0);
    steeple.castShadow = true;
    root.add(steeple);

    const steepleRoofGeo = this.trackStructGeo(new THREE.ConeGeometry(0.145, 0.14, 4));
    steepleRoofGeo.rotateY(Math.PI / 4);
    const steepleRoof = new THREE.Mesh(steepleRoofGeo, roofMat);
    steepleRoof.position.set(0.2, 0.6, 0);
    steepleRoof.castShadow = true;
    root.add(steepleRoof);

    // Small golden cross atop steeple
    const crossV = new THREE.Mesh(
      this.trackStructGeo(new THREE.BoxGeometry(0.03, 0.18, 0.03)),
      goldMat,
    );
    crossV.position.set(0.2, 0.74, 0);
    const crossH = new THREE.Mesh(
      this.trackStructGeo(new THREE.BoxGeometry(0.03, 0.03, 0.11)),
      goldMat,
    );
    crossH.position.set(0.2, 0.76, 0);
    root.add(crossV, crossH);

    // Soft pulsing sanctuary beacon ring
    const ringGeo = this.trackStructGeo(new THREE.RingGeometry(0.5, 0.64, 24));
    ringGeo.rotateX(-Math.PI / 2);
    const beacon = new THREE.Mesh(ringGeo, beaconMat);
    beacon.position.y = 0.035;
    root.add(beacon);

    this.animatedMissions.push({ beacon, beaconMat, phase });
    return root;
  }

  private updateBeacons(world: WorldQueryLike, fogEnabled: boolean, timeSeconds: number): void {
    if (this.beaconMesh) {
      this.activeStructureIds.clear();
      for (let sIdx = 0; sIdx < world.data.structures.length; sIdx++) {
        this.activeStructureIds.add(world.data.structures[sIdx].id);
      }
      for (let i = 0; i < this.beacons.length; i++) {
        const b = this.beacons[i];
        let show = b.kind === 'structure';
        if (b.kind === 'settlement') {
          const s = world.data.settlements[b.refIndex];
          const suppressedByOutpost = this.outpostTileKeys.has(`${b.tileX},${b.tileY}`);
          const allowedByDifficulty = Boolean(
            s && (this.revealAllVillages || s.discovered || this.spottedVillageIds.has(s.id)),
          );
          show =
            !suppressedByOutpost &&
            allowedByDifficulty &&
            Boolean(s && (s.discovered || (!fogEnabled && b.baseScale > 1.2)));
        } else if (b.kind === 'mine') {
          const m = world.data.goldMines[b.refIndex];
          show = Boolean(m && (m.discovered || !fogEnabled));
        } else if (b.kind === 'structure' && b.structureId) {
          show = this.activeStructureIds.has(b.structureId);
        }
        if (show && fogEnabled && world.getFog(b.tileX, b.tileY) === FogLevel.UNCHARTED) {
          show = false;
        }

        this.dummy.position.set(b.worldX, b.worldY, b.worldZ);
        this.dummy.rotation.set(0, 0, 0);
        if (show) {
          const pulse = 1 + 0.22 * Math.sin(timeSeconds * 2.4 + b.phase);
          const s = b.baseScale * pulse;
          this.dummy.scale.set(s, 1, s);
        } else {
          this.dummy.scale.set(0, 0, 0);
        }
        this.dummy.updateMatrix();
        this.beaconMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.beaconMesh.instanceMatrix.needsUpdate = true;
    }

    for (let i = 0; i < this.specialAuras.length; i++) {
      const aura = this.specialAuras[i];
      const s = world.data.settlements[aura.refIndex];
      const allowedByDifficulty = Boolean(
        s && (this.revealAllVillages || s.discovered || this.spottedVillageIds.has(s.id)),
      );
      const visible =
        allowedByDifficulty &&
        Boolean(s && (s.discovered || !fogEnabled)) &&
        (!fogEnabled || world.getFog(aura.tileX, aura.tileY) !== FogLevel.UNCHARTED);
      aura.group.visible = visible;
      if (!visible) continue;

      const suppressedByOutpost = this.outpostTileKeys.has(`${aura.tileX},${aura.tileY}`);
      const speed = aura.isLostCity ? 2.8 : 1.9;
      const wave = 0.5 + 0.5 * Math.sin(timeSeconds * speed + aura.phase);
      const shimmer = 0.5 + 0.5 * Math.sin(timeSeconds * (speed * 1.45) + aura.phase * 1.7);

      aura.glowMat.uniforms.uOpacity.value = aura.isLostCity
        ? 0.44 + 0.28 * wave
        : 0.24 + 0.16 * wave;
      aura.shaftMat.uniforms.uOpacity.value = aura.isLostCity
        ? 0.18 + 0.14 * shimmer
        : 0.09 + 0.07 * shimmer;

      aura.ringMesh.visible = !suppressedByOutpost;
      if (!suppressedByOutpost) {
        const ringScale = aura.isLostCity
          ? 0.94 + 0.26 * (1 - wave)
          : 0.95 + 0.18 * (1 - wave);
        aura.ringMesh.scale.set(ringScale, 1, ringScale);
        aura.ringMat.opacity = aura.isLostCity
          ? 0.42 + 0.36 * wave
          : 0.26 + 0.24 * wave;
      }
    }
  }

  /** Lightweight per-frame animation for pulsing beacon rings, spotted village amber beacons, dynamic structures, and golden Lost City shimmer. */
  update(world: WorldQueryLike | null, fogEnabled: boolean, timeSeconds: number): void {
    this.lastTimeSeconds = timeSeconds;
    if (world) {
      this.lastWorld = world;
      this.lastFogEnabled = fogEnabled;
    }
    if (this.lostMaterial) {
      this.lostMaterial.emissiveIntensity = 0.42 + 0.28 * Math.sin(timeSeconds * 3.1);
    }
    if (world) {
      this.updateBeacons(world, fogEnabled, timeSeconds);
    }
    this.updateSpotBeacons(world ?? this.lastWorld, timeSeconds);
    this.updateFieldSites(world ?? this.lastWorld, fogEnabled, timeSeconds);
    this.updateRoutes(world ?? this.lastWorld, fogEnabled);
    this.updateMegaliths(world ?? this.lastWorld, fogEnabled, timeSeconds);

    for (let i = 0; i < this.animatedShips.length; i++) {
      const ship = this.animatedShips[i];
      ship.visualRoot.position.y = ship.baseY + Math.sin(timeSeconds * 2.1 + ship.phase) * 0.028;
      ship.visualRoot.rotation.x = Math.sin(timeSeconds * 1.65 + ship.phase) * 0.04;
      ship.visualRoot.rotation.z = Math.cos(timeSeconds * 1.9 + ship.phase) * 0.025;
      ship.pennant.rotation.y = Math.sin(timeSeconds * 5.8 + ship.phase) * 0.22;
    }

    for (let i = 0; i < this.animatedMissions.length; i++) {
      const m = this.animatedMissions[i];
      const s = 1 + 0.22 * Math.sin(timeSeconds * 2.2 + m.phase);
      m.beacon.scale.set(s, 1, s);
      m.beaconMat.opacity = 0.42 + 0.28 * (0.5 + 0.5 * Math.sin(timeSeconds * 2.2 + m.phase));
    }

    for (let i = 0; i < this.animatedBanners.length; i++) {
      const b = this.animatedBanners[i];
      b.mesh.rotation.y = Math.sin(timeSeconds * 4.8 + b.phase) * 0.18;
    }
  }

  private clearMeshes(): void {
    for (let i = this.group.children.length - 1; i >= 0; i--) {
      const child = this.group.children[i];
      if (
        child !== this.structureGroup &&
        child !== this.specialAuraGroup &&
        child !== this.spotBeaconGroup &&
        child !== this.fieldSiteGroup &&
        child !== this.routeLineGroup &&
        child !== this.megalithGroup &&
        child !== this.triangulationGroup
      ) {
        this.group.remove(child);
      }
    }
    while (this.specialAuraGroup.children.length > 0) {
      this.specialAuraGroup.remove(this.specialAuraGroup.children[0]);
    }
    this.specialAuras = [];
    this.clearSpotBeacons();
    for (const g of this.geometries) {
      g.dispose();
    }
    for (const m of this.materials) {
      m.dispose();
    }
    this.geometries = [];
    this.materials = [];
    this.coniferTrunkMesh = null;
    this.coniferCanopyMesh = null;
    this.broadTrunkMesh = null;
    this.broadCanopyMesh = null;
    this.mountainMesh = null;
    this.snowCapMesh = null;
    this.settlementBaseMesh = null;
    this.settlementMeshes.clear();
    this.mineMesh = null;
    this.beaconMesh = null;
    this.lostMaterial = null;
  }

  private clearMegaliths(): void {
    while (this.megalithGroup.children.length > 0) {
      this.megalithGroup.remove(this.megalithGroup.children[0]);
    }
    while (this.triangulationGroup.children.length > 0) {
      this.triangulationGroup.remove(this.triangulationGroup.children[0]);
    }
    for (const g of this.megalithGeos) g.dispose();
    for (const m of this.megalithMats) m.dispose();
    this.megalithGeos = [];
    this.megalithMats = [];
    this.megalithEntries = [];
  }

  /** Renders Episode III Megalithic T-pillars/monoliths and golden Precessional Triangulation arcs. */
  refreshMegaliths(
    world: WorldQueryLike,
    fogEnabled: boolean,
    bathymetryLens: boolean,
    triangulated: boolean,
  ): void {
    this.clearMegaliths();
    this.lastBathymetryLens = bathymetryLens;
    this.lastTriangulated = triangulated;
    const sites = world.data.megalithSites;
    if (!sites || sites.length === 0) return;

    const plinthGeo = new THREE.CylinderGeometry(0.46, 0.56, 0.22, 6);
    const pillarGeo = new THREE.BoxGeometry(0.16, 0.72, 0.12);
    const lintelGeo = new THREE.BoxGeometry(0.46, 0.12, 0.16);
    const ringGeo = new THREE.RingGeometry(0.55, 0.76, 20);
    ringGeo.rotateX(-Math.PI / 2);
    this.megalithGeos.push(plinthGeo, pillarGeo, lintelGeo, ringGeo);

    const landStoneMat = new THREE.MeshStandardMaterial({
      color: 0xd0c2a2,
      roughness: 0.78,
      metalness: 0.08,
    });
    const decodedStoneMat = new THREE.MeshStandardMaterial({
      color: 0xf0c95e,
      emissive: 0x8f6218,
      emissiveIntensity: 0.45,
      roughness: 0.45,
      metalness: 0.35,
    });
    const submergedStoneMat = new THREE.MeshStandardMaterial({
      color: 0x62c7c2,
      emissive: 0x1d686b,
      emissiveIntensity: 0.48,
      roughness: 0.42,
      metalness: 0.25,
    });
    this.megalithMats.push(landStoneMat, decodedStoneMat, submergedStoneMat);

    for (let i = 0; i < sites.length; i++) {
      const site = sites[i];
      const surfY = Math.max(0.04, sampleSmoothTerrainY(world, site.x + 0.5, site.y + 0.5, bathymetryLens));
      const liftY = site.submerged && bathymetryLens ? Math.max(surfY, 0.2) : surfY;

      const grp = new THREE.Group();
      grp.position.set(site.x + 0.5, liftY, site.y + 0.5);

      const mat = site.decoded
        ? decodedStoneMat
        : site.submerged
          ? submergedStoneMat
          : landStoneMat;
      const plinth = new THREE.Mesh(plinthGeo, mat);
      plinth.position.y = 0.11;
      grp.add(plinth);

      // Iconic pair of T-shaped megalith pillars + capstone lintel
      const pL = new THREE.Mesh(pillarGeo, mat);
      pL.position.set(-0.18, 0.48, 0);
      const pR = new THREE.Mesh(pillarGeo, mat);
      pR.position.set(0.18, 0.48, 0);
      const cap = new THREE.Mesh(lintelGeo, mat);
      cap.position.set(0, 0.88, 0);
      grp.add(pL, pR, cap);

      if (site.isPrimeSanctuary) {
        grp.scale.set(1.35, 1.35, 1.35);
      }

      const ringMat = new THREE.MeshBasicMaterial({
        color: site.decoded ? 0xf6d56f : site.submerged ? 0x5ee0d7 : 0xe5b85c,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.megalithMats.push(ringMat);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.06;
      grp.add(ring);

      this.megalithGroup.add(grp);
      this.megalithEntries.push({
        siteId: site.id,
        x: site.x,
        y: site.y,
        submerged: site.submerged,
        decoded: site.decoded,
        isPrime: site.isPrimeSanctuary,
        group: grp,
        ring,
        ringMat,
        phase: i * 0.9,
      });
    }

    // Golden Precessional Triangulation Arcs from decoded sites to Prime Sanctuary
    if (triangulated) {
      const prime = sites.find((s) => s.isPrimeSanctuary);
      if (prime) {
        const arcMat = new THREE.LineBasicMaterial({
          color: 0xf4cf58,
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
        });
        this.megalithMats.push(arcMat);
        for (const site of sites) {
          if (!site.decoded || site.isPrimeSanctuary) continue;
          const wrapDx = world.data.wrapX
            ? ((prime.x - site.x + world.width * 1.5) % world.width) - world.width * 0.5
            : prime.x - site.x;
          const dist = Math.hypot(wrapDx, prime.y - site.y);
          const apexY = Math.min(18, 4 + dist * 0.14);
          this.addWrappedBezierArc(
            world,
            this.triangulationGroup,
            this.megalithGeos,
            arcMat,
            site.x + 0.5,
            0.9,
            site.y + 0.5,
            prime.x + 0.5,
            1.2,
            prime.y + 0.5,
            apexY,
            32,
            false,
          );
        }
      }
    }

    this.updateMegaliths(world, fogEnabled, this.lastTimeSeconds);
  }

  private updateMegaliths(
    world: WorldQueryLike | null,
    fogEnabled: boolean,
    timeSeconds: number,
  ): void {
    if (!world || this.megalithEntries.length === 0) return;
    for (const entry of this.megalithEntries) {
      const fog = fogEnabled ? world.getFog(entry.x, entry.y) : FogLevel.VISIBLE;
      const visible =
        !fogEnabled ||
        entry.decoded ||
        (entry.isPrime && this.lastTriangulated) ||
        (entry.submerged && this.lastBathymetryLens && fog !== FogLevel.UNCHARTED) ||
        fog >= FogLevel.RUMORED;
      entry.group.visible = visible;
      if (!visible) continue;
      const wave = 0.5 + 0.5 * Math.sin(timeSeconds * 2.4 + entry.phase);
      const s = 0.94 + 0.24 * wave;
      entry.ring.scale.set(s, 1, s);
      entry.ringMat.opacity = 0.42 + 0.42 * wave;
    }
  }

  dispose(): void {
    this.clearMeshes();
    this.clearStructures();
    this.clearFieldSitesAndRoutes();
    this.clearMegaliths();
  }
}
