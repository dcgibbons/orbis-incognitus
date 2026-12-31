/**
 * Frozen shared contracts for the Orbis Incognitus 3-episode exploration engine:
 *   Episode I:   Columbus (1492–1540)
 *   Episode II:  Livingstone (1890–1895)
 *   Episode III: Before the Ice (pre-glacial lost civilizations)
 *
 * Boundary rule: zero Three.js or DOM imports in this file or in
 * src/engine/{core,world,worldgen,sim}/.
 */

export const CHUNK_SIZE = 16;

/** Numeric terrain IDs 0..15. */
export const TerrainId = {
  DEEP_WATER: 0x0,
  MEDIUM_WATER: 0x1,
  SHALLOW_WATER: 0x2,
  RESERVED_3: 0x3,
  RIVER_JUNCTION: 0x4,
  RIVER_EW: 0x5,
  RIVER_BEND_SW: 0x6,
  RIVER_RIGHT: 0x7,
  RIVER_VERT: 0x8,
  RIVER_LEFT: 0x9,
  RIVER_BEND_SE: 0xa,
  PLAIN: 0xb,
  FOREST: 0xc,
  MOUNTAIN: 0xd,
  SWAMP: 0xe,
  VILLAGE: 0xf,
} as const;

export type TerrainIdValue = (typeof TerrainId)[keyof typeof TerrainId];

export type TerrainCategory = 'water' | 'river' | 'land' | 'settlement';

export interface TerrainDef {
  id: number;
  name: string;
  category: TerrainCategory;
  passableShip: boolean;
  passableLand: boolean;
  /** Base movement delay ticks added to pace delay. */
  moveDelay: number;
  /** Base hazard probability per hazard tick (0..1). */
  hazardChanceBase: number;
  /** Base sRGB hex color for Style A tabletop cartography. */
  baseColor: number;
  /** Normalized relief height (0 = sea level, >0 land, <0 bathymetry). */
  elevation: number;
}

/** Culture tier codes ordered by settlement complexity. */
export const CultureId = {
  HUNTING_POOR: 0x0,
  HUNTING_RICH: 0x1,
  FARMING: 0x2,
  PUEBLO: 0x4,
  AZTEC: 0x6,
  INCA: 0x8,
  INCA_CAPITAL: 0x9,
  LOST_CITY: 0xa,
} as const;

export type CultureIdValue = (typeof CultureId)[keyof typeof CultureId];

export type PropStyle =
  | 'hut'
  | 'lodge'
  | 'pueblo'
  | 'pyramid'
  | 'citadel'
  | 'lost';

export interface CultureDef {
  id: number;
  name: string;
  shortLabel: string;
  /** Relative settlement scale/strength factor. */
  scale: number;
  /** Population multiplier (1, 2, or 4). */
  popMultiplier: number;
  colorHex: number;
  propStyle: PropStyle;
}

export interface Settlement {
  id: number;
  x: number;
  y: number;
  cultureCode: number;
  cultureName: string;
  discovered: boolean;
  flagsHi: number;
  hasMission?: boolean;
  hasFort?: boolean;
  name?: string;
  /** Runtime diplomacy & economy state. */
  mood?: number; // 0..7
  alarm?: number; // 0..7 (>=3 blocks trade, <2 free tribute)
  aggression?: number; // 2..7
  missionTier?: number; // 0..3
  foodStock?: number;
  goldStock?: number;
  warriors?: number;
  converted?: boolean;
  subjugated?: boolean;
  eliminated?: boolean;
  visitedCount?: number;
}

export type EncounterPhase = 'approach' | 'trading' | 'resolved';

export interface EncounterState {
  settlementId: number;
  settlementName: string;
  cultureCode: number;
  cultureName: string;
  cultureColorHex: number;
  approachPace: PaceMode;
  mood: number; // 0..7
  alarm: number; // 0..7
  aggression: number; // 2..7
  warriors: number;
  foodStock: number;
  goldStock: number;
  giftsGiven: number;
  amazed: boolean;
  converted: boolean;
  subjugated: boolean;
  eliminated: boolean;
  freeTribute: boolean;
  phase: EncounterPhase;
  hasMission: boolean;
  hasFort: boolean;
  allowConquest: boolean;
  log: string[];
}

export interface EncounterActionResult {
  ok: boolean;
  headline: string;
  detail: string;
  kind: 'info' | 'peaceful' | 'trade' | 'combat' | 'empire' | 'error';
  state: EncounterState;
  casualties?: number;
  outpostBuilt?: 'FORT' | 'MISSION';
  incaEmpireClaimed?: boolean;
  bearersGained?: number;
}

export interface BarterRequest {
  /** Positive = take from village to expedition; negative = give back to village. */
  foodDelta: number;
  goldDelta: number;
}

export interface GoldMine {
  id: number;
  x: number;
  y: number;
  discovered: boolean;
  worked?: boolean;
}

export interface RiverEndpoint {
  x: number;
  y: number;
  tile: number;
}

export interface RiverRecord {
  id: number;
  length: number;
  riverClass: 'MINOR' | 'MEDIUM' | 'MAJOR';
  mouth: RiverEndpoint;
  source: RiverEndpoint;
  mouthDiscovered: boolean;
  sourceDiscovered: boolean;
}

export interface LandmarkRecord {
  id: number;
  macroCol: number;
  macroRow: number;
  centerX: number;
  centerY: number;
  typeId: number;
  name: string;
  discovered: boolean;
}

export type StructureKind =
  | 'SHIP'
  | 'CACHE'
  | 'FORT'
  | 'MISSION'
  | 'CACHE_HUT'
  | 'TICKET_OFFICE'
  | 'PORT';

export interface CargoPool {
  men: number;
  bearers: number;
  foodWeeks: number;
  goods: number;
  gold: number;
  ships: number;
}

export interface Structure {
  id: string;
  kind: StructureKind;
  x: number;
  y: number;
  label: string;
  /** Whether a ship anchored nearby is protected from desertion. */
  protectsShip?: boolean;
  /** Whether party can store/retrieve goods here. */
  allowsStorage?: boolean;
  /** Whether this hub connects to fast-travel routes (Episodes II & III). */
  allowsFastTravel?: boolean;
  /** Optional beacon marker on world map. */
  hasBeacon?: boolean;
  /** Stored cargo for SHIP, CACHE, FORT, MISSION, or CACHE_HUT structures. */
  cargo?: CargoPool;
  /** Stored discrete items for CACHE_HUT depots (Episodes II & III). */
  items?: InventoryItem[];
  /** Weeks an anchored SHIP has waited unattended without a nearby mission. */
  unattendedWeeks?: number;
}

export type RumorTier = 1 | 2 | 3;

export interface RumorNode {
  id: string;
  tier: RumorTier;
  sourceSettlementId: number;
  targetKind: 'landmark' | 'river' | 'settlement' | 'tomb' | 'ruin';
  targetX: number;
  targetY: number;
  targetLabel: string;
  clueText: string;
  discovered: boolean;
}

export interface FastTravelRoute {
  fromStructureId: string;
  toStructureId: string;
  toLabel: string;
  distanceTiles: number;
  travelWeeks: number;
  fareGold: number;
}

export interface ItemOfferResult {
  accepted: boolean;
  headline: string;
  detail: string;
  goldEarned?: number;
  foodEarned?: number;
  clueUnlocked?: RumorNode | null;
  preferredHint?: string;
  victoryRelicTurnedIn?: boolean;
}

export interface ExplorerHealthState {
  hp: number;
  maxHp: number;
  hasFever: boolean;
  feverWeeks: number;
  restedRecently: boolean;
}

export type FieldSiteKind =
  | 'relic_cache'
  | 'botanical_site'
  | 'abandoned_camp'
  | 'ancient_cairn';

export interface FieldSite {
  id: string;
  kind: FieldSiteKind;
  x: number;
  y: number;
  label: string;
  item: InventoryItem;
  discovered: boolean;
  collected: boolean;
}

export interface PendingItemNegotiation {
  settlementId: number;
  itemId: string;
  itemName: string;
  goldOffer: number;
  foodOffer: number;
  willUnlockClue: boolean;
  bonusItem?: InventoryItem | null;
  chiefQuote: string;
}

export interface LocalVillageGood {
  id: string;
  item: InventoryItem;
  costGold: number;
  sold: boolean;
}

export interface LivingstoneExpeditionStatus {
  relicRecovered: boolean;
  relicTurnedIn: boolean;
  relicName: string;
  tombDiscovered: boolean;
  cluesFound: number;
  totalClues: number;
  deadlineYear: number;
  expired: boolean;
  victory: boolean;
  relicsArchived: number;
  sitesCollected: number;
  totalSites: number;
  health: ExplorerHealthState;
  score: number;
}

export interface TransferContext {
  targetKind: 'SHIP' | 'CACHE' | 'FORT' | 'MISSION' | 'NEW_CACHE' | 'ANCHOR_SHIP';
  targetStructureId: string | null;
  targetLabel: string;
  expedition: CargoPool;
  target: CargoPool;
  expeditionCapacity: number;
  targetCapacity: number;
  canBoardShip: boolean;
}

export interface TransferResult {
  ok: boolean;
  error?: string;
  structureId?: string | null;
}

export interface ExpeditionReturnSummary {
  reason: 'europe_return' | 'expedition_lost';
  headline: string;
  detail: string;
  year: number;
  monthName: string;
  menSurvived: number;
  shipsSurvived: number;
  goldReturned: number;
  scores: ExpeditionState['scores'];
  discoveredCounts: HudSnapshot['discoveredCounts'];
}

/** 0=Uncharted, 1=Rumored, 2=Explored, 3=Visible */
export type FogState = 0 | 1 | 2 | 3;

export const FogLevel = {
  UNCHARTED: 0 as FogState,
  RUMORED: 1 as FogState,
  EXPLORED: 2 as FogState,
  VISIBLE: 3 as FogState,
} as const;

export interface WorldMapData {
  width: number;
  height: number;
  wrapX: boolean;
  /** Approximate miles per tile (120 mi screen / local scale). */
  tileScaleMiles: number;
  /** Length = width * height, TerrainId values (0..15). */
  terrain: Uint8Array;
  /** Length = width * height, normalized elevation (-1..1). */
  elevation: Float32Array;
  /** Length = width * height, 1 if river tile else 0. */
  riverMask: Uint8Array;
  /** Length = width * height, FogState values (0..3). */
  fog: Uint8Array;
  settlements: Settlement[];
  goldMines: GoldMine[];
  rivers: RiverRecord[];
  landmarks: LandmarkRecord[];
  structures: Structure[];
  fieldSites?: FieldSite[];
  megalithSites?: MegalithSite[];
  sourceLabel: string;
  seed?: string;
}

export type MegalithId =
  | 'anatolia_pillars'
  | 'cappadocia_vault'
  | 'malta_gate'
  | 'sundaland_hill'
  | 'bimini_shelf'
  | 'andean_citadel'
  | 'amazon_geoglyphs'
  | 'first_dawn_sanctuary';

export type CelestialWindow = 'any' | 'equinox' | 'solstice';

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

export interface MegalithSite {
  id: MegalithId;
  name: string;
  region: string;
  x: number;
  y: number;
  submerged: boolean;
  isPrimeSanctuary: boolean;
  requiredGearTags: string[];
  celestialWindow: CelestialWindow;
  tabletName: string;
  loreSummary: string;
  discovered: boolean;
  decoded: boolean;
}

export interface BeforeIceStatus {
  credibility: number;
  grantLevel: number;
  tabletsDecoded: number;
  totalTablets: number;
  triangulated: boolean;
  sanctuaryX: number | null;
  sanctuaryY: number | null;
  keystoneRecovered: boolean;
  congressPresented: boolean;
  bathymetryUnlocked: boolean;
  bathymetryActive: boolean;
  deadlineYear: number;
  expired: boolean;
  victory: boolean;
  rankTitle: string;
  score: number;
  /** Phase B economy & loadout fields (optional for legacy save compatibility). */
  lastGrantYear?: number;
  hull?: number;
  maxHull?: number;
  ownedRigs?: ShipRigId[];
  equippedRigs?: ShipRigId[];
  hiredSpecialists?: SpecialistId[];
  charteredBases?: string[];
}

export type ClockSpeed = 0 | 1 | 2 | 4;
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export interface ClockState {
  year: number;
  month: number; // 0..11 (JAN..DEC)
  week: number; // 0..3 within month
  totalWeeks: number;
  speed: ClockSpeed;
  paused: boolean;
  endYear: number;
}

export interface InventoryItem {
  id: string;
  name: string;
  kind: 'gear' | 'gift' | 'relic' | 'vehicle' | 'clue_item';
  weight: number;
  value: number;
  tags: string[];
}

export interface InventoryState {
  men: number;
  bearers: number;
  foodWeeks: number;
  goods: number;
  gold: number;
  ships: number;
  /** Discrete named items for Episodes II & III. */
  items: InventoryItem[];
  equippedItemId: string | null;
}

export interface ClueEntry {
  id: string;
  dateLabel: string;
  category: 'discovery' | 'rumor' | 'diary' | 'hazard';
  title: string;
  detail: string;
  x?: number;
  y?: number;
}

/** 1=Cautious, 2=Moderate, 3=Reckless. */
export type PaceMode = 1 | 2 | 3;
export type TransportMode = 'ship' | 'land' | 'canoe';

export interface ExpeditionState {
  /** Fractional tile coordinates in [0, width) x [0, height). */
  x: number;
  y: number;
  vx: number;
  vy: number;
  mode: TransportMode;
  pace: PaceMode;
  headingRad: number;
  autopilot: boolean;
  targetX: number | null;
  targetY: number | null;
  inventory: InventoryState;
  /** Score / discovery counters by category. */
  scores: {
    land: number;
    rivers: number;
    natives: number;
    mines: number;
    special: number;
    wealth: number;
  };
  alive: boolean;
  panicked: boolean;
  starvingWeeks: number;
  anchoredShipId: string | null;
  returnedToEurope: boolean;
  peacefulVisits: number;
  hostileActs: number;
  missionsBuilt: number;
  fortsBuilt: number;
  incaEmpireClaimed: boolean;
  health?: ExplorerHealthState;
}

export interface ActionPolicy {
  allowConquest: boolean;
  allowItemInHandBarter: boolean;
  allowFastTravel: boolean;
  allowDiary: boolean;
}

export interface GameDefinition {
  id: string;
  title: string;
  subtitle: string;
  startYear: number;
  endYear: number;
  homePortLatDeg: number;
  homePortCoords: { x: number; y: number };
  startingInventory: InventoryState;
  actionPolicy: ActionPolicy;
  terrains: Record<number, TerrainDef>;
  cultures: Record<number, CultureDef>;
  defaultWidth: number;
  defaultHeight: number;
  wrapX: boolean;
  tileScaleMiles: number;
}

export interface DiscoveryPayload {
  kind: 'village' | 'mine' | 'river_mouth' | 'river_source' | 'landmark' | 'new_world';
  title: string;
  detail: string;
  x: number;
  y: number;
  points: number;
}

export type ActiveSceneMode = 'overworld' | 'village' | 'europe';

export type VillageAgentKind = 'villager' | 'warrior' | 'chief';
export type VillageAgentState = 'idle' | 'wander' | 'approach' | 'flee' | 'hostile' | 'down';

export interface VillageAgent {
  id: string;
  kind: VillageAgentKind;
  x: number;
  z: number;
  vx: number;
  vz: number;
  headingRad: number;
  state: VillageAgentState;
  hp: number;
  maxHp: number;
  cooldown: number;
  homeX: number;
  homeZ: number;
}

export interface VillageCombatFlash {
  id: string;
  x: number;
  z: number;
  kind: 'hit' | 'alarm' | 'amaze' | 'gift';
  age: number;
  duration: number;
}

export interface VillageInteriorState {
  settlementId: number;
  settlementName: string;
  cultureCode: number;
  cultureName: string;
  cultureColorHex: number;
  propStyle: PropStyle;
  halfWidth: number;
  halfDepth: number;
  playerX: number;
  playerZ: number;
  playerHeadingRad: number;
  playerTargetX: number | null;
  playerTargetZ: number | null;
  agents: VillageAgent[];
  flashes: VillageCombatFlash[];
  alarm: number;
  mood: number;
  warriorsAlive: number;
  warriorsInitial: number;
  inCombat: boolean;
  nearChief: boolean;
  amazementActive: boolean;
  amazedTimer: number;
  exited: boolean;
  retreated: boolean;
  exitReason: 'walkout' | 'retreat' | 'victory' | 'defeat' | null;
}

export type WaterfrontBuildingId = 'ship' | 'outfit' | 'palace' | 'home' | 'pub';

export interface WaterfrontBuilding {
  id: WaterfrontBuildingId;
  label: string;
  x: number;
  z: number;
  radius: number;
  colorHex: number;
}

export interface WaterfrontState {
  halfWidth: number;
  halfDepth: number;
  playerX: number;
  playerZ: number;
  playerHeadingRad: number;
  playerTargetX: number | null;
  playerTargetZ: number | null;
  buildings: WaterfrontBuilding[];
  nearbyBuilding: WaterfrontBuildingId | null;
  enteredBuilding: WaterfrontBuildingId | null;
  theme?: 'seville' | 'zanzibar' | 'london';
  portName?: string;
}

export type EngineEvent =
  | { type: 'discovery'; payload: DiscoveryPayload }
  | { type: 'hazard'; message: string; x: number; y: number; casualties: number }
  | { type: 'moveStep'; x: number; y: number; terrainId: number; mode: TransportMode }
  | { type: 'modeChange'; mode: TransportMode; x: number; y: number }
  | { type: 'clockTick'; clock: ClockState }
  | { type: 'mapZoom'; zoomNormalized: number; isWorldMap: boolean }
  | { type: 'worldLoaded'; sourceLabel: string; width: number; height: number; seed?: string }
  | { type: 'structuresChanged' }
  | { type: 'alert'; message: string }
  | { type: 'expeditionLost'; summary: ExpeditionReturnSummary }
  | { type: 'europeReturn'; summary: ExpeditionReturnSummary }
  | { type: 'settlementEntered'; settlementId: number }
  | {
      type: 'encounterOutcome';
      headline: string;
      detail: string;
      kind: 'peaceful' | 'combat' | 'empire';
    }
  | { type: 'campaignUpdated'; campaign: CampaignState }
  | { type: 'bearerRunaway'; lostBearers: number; overloaded: boolean; message: string }
  | { type: 'fortRevolt'; settlementId: number; settlementName: string; message: string }
  | { type: 'villageBump'; settlementId: number; alarm: number; message: string }
  | { type: 'hubEntered'; structureId: string }
  | {
      type: 'villageCombatHit';
      settlementId: number;
      target: 'player' | 'warrior';
      damage: number;
      warriorsRemaining: number;
      menRemaining: number;
    };

export type DifficultyLevel = 'novice' | 'journeyman' | 'master';
export type CrownRankIndex = 0 | 1 | 2 | 3 | 4 | 5;

export interface CategoryRatings {
  landPct: number;
  riversPct: number;
  nativesPct: number;
  minesPct: number;
  specialPct: number;
  wealthPct: number;
  overallPct: number;
  netWorthGold: number;
  totalPoints: number;
}

export interface CourtVerdict {
  previousRank: CrownRankIndex;
  newRank: CrownRankIndex;
  rankTitle: string;
  promoted: boolean;
  demoted: boolean;
  jailedMonths: number;
  performanceAdjective: 'POOR' | 'FAIR' | 'GOOD' | 'NOTABLE' | 'SUPERIOR' | 'EXCELLENT';
  nativeTreatment: 'peaceful' | 'neutral' | 'hostile';
  treatmentMessage: string;
  loanGranted: number;
  loanReason: string | null;
  isEndgame1540: boolean;
  isViceroyVictory: boolean;
  ratings: CategoryRatings;
  headline: string;
  detail: string;
}

export interface CampaignState {
  difficulty: DifficultyLevel;
  rank: CrownRankIndex;
  rankTitle: string;
  treasuryGold: number;
  debtGold: number;
  discoveryLoanClaimed: boolean;
  voyageCount: number;
  lastCourtYear: number;
  lastCourtOverallPct: number;
  lastVerdict: CourtVerdict | null;
  inEurope: boolean;
  endgameReached: boolean;
}

export type OutfitterItemKey = 'ships' | 'men' | 'foodWeeks' | 'goods';

export interface OutfitterResult {
  ok: boolean;
  error?: string;
}

export interface SaveSnapshotV1 {
  version: 1;
  savedAtIso: string;
  worldMeta: {
    mode: 'historical' | 'procedural';
    seed?: string;
    sourceLabel: string;
    width: number;
    height: number;
    episodeId?: string;
  };
  /** Run-length encoded fog array: pairs of [value, count]. */
  fogRle: number[];
  exploredMacroTiles: string[];
  settlementsDelta: Array<{
    id: number;
    discovered: boolean;
    hasMission?: boolean;
    hasFort?: boolean;
    mood?: number;
    alarm?: number;
    aggression?: number;
    missionTier?: number;
    foodStock?: number;
    goldStock?: number;
    warriors?: number;
    converted?: boolean;
    subjugated?: boolean;
    eliminated?: boolean;
    visitedCount?: number;
  }>;
  discoveredMineIds: number[];
  workedMineIds?: number[];
  discoveredRiverEndpoints: Array<{ id: number; mouth: boolean; source: boolean }>;
  discoveredLandmarkIds: number[];
  structures: Structure[];
  clock: ClockState;
  expedition: ExpeditionState;
  campaign: CampaignState;
  journal: ClueEntry[];
  charterId?: 'standard' | 'cartographer' | 'diplomat' | 'quartermaster';
  metaFlags?: {
    outcomeRecorded?: boolean;
    cheatUsed?: boolean;
    demoUsed?: boolean;
  };
  fieldSitesDelta?: Array<{ id: string; discovered: boolean; collected: boolean }>;
  discoveredRumorIds?: string[];
  livingstoneMeta?: {
    relicRecovered: boolean;
    relicTurnedIn: boolean;
    relicsArchived: number;
    tombDiscovered: boolean;
    victory: boolean;
    expired: boolean;
  };
  megalithsDelta?: Array<{ id: string; discovered: boolean; decoded: boolean }>;
  beforeIceMeta?: BeforeIceStatus;
}

export interface InputCommand {
  dx: number;
  dy: number;
  pace?: PaceMode;
  togglePause?: boolean;
  speed?: ClockSpeed;
  toggleMap?: boolean;
  toggleFog?: boolean;
  toggleDiary?: boolean;
  clickWorld?: { x: number; y: number };
  panDelta?: { x: number; y: number };
  zoomDelta?: number;
}

export interface WorldQueryLike {
  readonly data: WorldMapData;
  readonly width: number;
  readonly height: number;
  getTerrain(x: number, y: number): number;
  getElevation(x: number, y: number): number;
  getFog(x: number, y: number): FogState;
  getLatitudeDeg(y: number): number;
  findNearestPoi(x: number, y: number): {
    label: string;
    x: number;
    y: number;
    distTiles: number;
    kind: 'village' | 'mine' | 'landmark' | 'river';
  } | null;
}

export interface HudSnapshot {
  gameTitle: string;
  sourceLabel: string;
  year: number;
  month: number;
  monthName: string;
  week: number;
  season: Season;
  speed: ClockSpeed;
  paused: boolean;
  pace: PaceMode;
  mode: TransportMode;
  x: number;
  y: number;
  latitudeDeg: number;
  terrainId: number;
  terrainName: string;
  depthOrElevLabel: string;
  inventory: InventoryState;
  nearestPoi: {
    label: string;
    distMiles: number;
    kind: 'village' | 'mine' | 'landmark' | 'river';
  } | null;
  discoveredCounts: {
    villages: number;
    totalVillages: number;
    mines: number;
    totalMines: number;
    rivers: number;
    totalRivers: number;
    landmarks: number;
    totalLandmarks: number;
  };
  fogEnabled: boolean;
  isWorldMap: boolean;
  audioMuted: boolean;
  musicMuted: boolean;
  entries: ClueEntry[];
  alive: boolean;
  panicked: boolean;
  anchoredShip: {
    id: string;
    x: number;
    y: number;
    unattendedWeeks: number;
    protectedByMission: boolean;
  } | null;
  nearbyStructure: Structure | null;
  canOpenTransfer: boolean;
  canBoardShip: boolean;
  carryLoad: { used: number; capacity: number };
  scores: ExpeditionState['scores'];
  nearbySettlement: {
    id: number;
    name: string;
    cultureName: string;
    hasMission: boolean;
    hasFort: boolean;
  } | null;
  canEnterVillage: boolean;
  canAskBearers: boolean;
  rankTitle: string;
  treasuryGold: number;
  difficulty: DifficultyLevel;
  hasPubSave: boolean;
  inEurope: boolean;
  sceneMode: ActiveSceneMode;
  isSpottingVillages: boolean;
  spottedVillageCount: number;
  demoMode: boolean;
  episodeId: string;
  allowConquest: boolean;
  allowItemInHandBarter: boolean;
  allowFastTravel: boolean;
  equippedItemName: string | null;
  packItemCount: number;
  burdenedWithCanoe: boolean;
  nearbyPort: Structure | null;
  nearbyCacheHut: Structure | null;
  nearbyFieldSite: FieldSite | null;
  explorerHealth: ExplorerHealthState | null;
  livingstoneStatus: LivingstoneExpeditionStatus | null;
  beforeIceStatus: BeforeIceStatus | null;
  nearbyMegalith: MegalithSite | null;
  nearbyQuarry: GoldMine | null;
  bathymetryActive: boolean;
  celestialSeasonLabel: string | null;
  tipsEnabled?: boolean;
}
