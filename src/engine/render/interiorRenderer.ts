import * as THREE from 'three';
import type {
  PropStyle,
  VillageAgent,
  VillageAgentKind,
  VillageCombatFlash,
  VillageInteriorState,
  WaterfrontBuilding,
  WaterfrontBuildingId,
  WaterfrontState,
} from '../types.ts';
import { PALETTE } from './palette.ts';

function normalizeAngleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function createResourceTracker() {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  return {
    geo<T extends THREE.BufferGeometry>(g: T): T {
      geometries.push(g);
      return g;
    },
    mat<T extends THREE.Material>(m: T): T {
      materials.push(m);
      return m;
    },
    tex<T extends THREE.Texture>(t: T): T {
      textures.push(t);
      return t;
    },
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      geometries.length = 0;
      materials.length = 0;
      textures.length = 0;
    },
  };
}

/** Creates a warm procedural stone-and-earth plaza texture for village courtyards. */
function createCourtyardTexture(cultureColorHex: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Base packed sunlit ochre earth
    ctx.fillStyle = '#c8af84';
    ctx.fillRect(0, 0, size, size);

    // Subtle radial sunlit warmth toward central dais
    const grad = ctx.createRadialGradient(size / 2, size / 2, 24, size / 2, size / 2, size * 0.52);
    grad.addColorStop(0, '#ddc699');
    grad.addColorStop(0.55, '#c7ae80');
    grad.addColorStop(1, '#aa9064');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle stone cobble stipple & pebbles
    for (let i = 0; i < 620; i++) {
      const px = ((i * 97 + 13) % size);
      const py = ((i * 151 + 29) % size);
      const w = 6 + (i % 10);
      const h = 4 + ((i * 3) % 7);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 244, 220, 0.14)' : 'rgba(92, 68, 40, 0.10)';
      ctx.fillRect(px, py, w, h);
    }

    // Concentric ritual flagstone rings around the central dais
    ctx.strokeStyle = 'rgba(110, 82, 48, 0.24)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 118, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(240, 220, 178, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 168, 0, Math.PI * 2);
    ctx.stroke();

    // Worn footpath from south entrance toward the center
    ctx.fillStyle = 'rgba(229, 206, 164, 0.32)';
    ctx.fillRect(size / 2 - 36, size / 2 + 40, 72, size / 2 - 40);

    // Faint culture-colored mosaic inset ring
    const accent = `#${(cultureColorHex & 0xffffff).toString(16).padStart(6, '0')}`;
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 92, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a Mediterranean cobblestone quay texture for the Spain waterfront. */
function createQuayTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#bfb299';
    ctx.fillRect(0, 0, size, size);

    // Warm granite/travertine sett rows
    const rowH = 24;
    for (let row = 0; row < size / rowH; row++) {
      const y = row * rowH;
      const offset = (row % 2) * 20;
      for (let x = -24; x < size + 24; x += 40) {
        const shade = ((row * 31 + x * 7) & 15) - 8;
        ctx.fillStyle = `rgb(${194 + shade}, ${180 + shade}, ${154 + shade})`;
        ctx.fillRect(x + offset + 2, y + 2, 36, rowH - 4);
      }
    }

    // Subtle harbor edge sunlit border wash near bottom (south) edge
    const grad = ctx.createLinearGradient(0, size * 0.78, 0, size);
    grad.addColorStop(0, 'rgba(130, 114, 92, 0)');
    grad.addColorStop(1, 'rgba(84, 72, 54, 0.32)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, size * 0.78, size, size * 0.22);

    // Soft cobblestone plaza medallion in the middle
    ctx.strokeStyle = 'rgba(140, 118, 86, 0.38)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.56, 78, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates an animated Mediterranean harbor water texture. */
function createHarborWaterTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#2d6e82';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(162, 218, 224, 0.22)';
    ctx.lineWidth = 2.5;
    for (let y = 10; y < size; y += 18) {
      ctx.beginPath();
      for (let x = 0; x <= size; x += 8) {
        const wave = Math.sin((x / size) * Math.PI * 4 + y * 0.3) * 3.5;
        if (x === 0) ctx.moveTo(x, y + wave);
        else ctx.lineTo(x, y + wave);
      }
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255, 248, 225, 0.08)';
    for (let i = 0; i < 180; i++) {
      const px = (i * 67) % size;
      const py = (i * 109) % size;
      ctx.fillRect(px, py, 8, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a charming hanging parchment-and-brass building sign sprite texture. */
function createSignLabelTexture(label: string, accentHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const accent = `#${(accentHex & 0xffffff).toString(16).padStart(6, '0')}`;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Aged parchment signboard with rounded border
    const x = 10;
    const y = 8;
    const w = canvas.width - 20;
    const h = canvas.height - 16;
    const r = 10;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();

    ctx.fillStyle = 'rgba(244, 232, 204, 0.96)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#6f4f28';
    ctx.stroke();

    // Inner accent trim bar
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);

    ctx.fillStyle = '#332210';
    ctx.font = 'bold 26px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = label.length > 18 ? `${label.slice(0, 17)}…` : label;
    ctx.fillText(text.toUpperCase(), canvas.width / 2, canvas.height / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Builds a stylized conquistador expedition token with fluttering pennant matching overworld Style A. */
function buildPlayerToken(tracker: ReturnType<typeof createResourceTracker>): {
  root: THREE.Group;
  body: THREE.Group;
  banner: THREE.Mesh;
  ring: THREE.Mesh;
} {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const baseMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.BRASS_BRIGHT,
      roughness: 0.34,
      metalness: 0.78,
      flatShading: true,
    }),
  );
  const cloakMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.EXPLORER_CLOAK,
      roughness: 0.78,
      flatShading: true,
    }),
  );
  const steelMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.EXPLORER_METAL,
      roughness: 0.32,
      metalness: 0.8,
      flatShading: true,
    }),
  );
  const skinMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xe6c199,
      roughness: 0.85,
    }),
  );
  const woodMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.CARAVEL_HULL,
      roughness: 0.86,
    }),
  );
  const flagMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.CARAVEL_FLAG,
      roughness: 0.62,
      side: THREE.DoubleSide,
    }),
  );

  // Brass standing plinth
  const plinth = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.42, 0.48, 0.08, 16)), baseMat);
  plinth.position.y = 0.04;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  body.add(plinth);

  // Conquistador torso & cloak
  const torso = new THREE.Mesh(tracker.geo(new THREE.ConeGeometry(0.24, 0.68, 8)), cloakMat);
  torso.position.set(0.06, 0.42, 0);
  torso.castShadow = true;
  body.add(torso);

  // Breastplate band
  const cuirass = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.16, 0.19, 0.22, 8)), steelMat);
  cuirass.position.set(0.06, 0.52, 0);
  body.add(cuirass);

  const head = new THREE.Mesh(tracker.geo(new THREE.SphereGeometry(0.145, 8, 7)), skinMat);
  head.position.set(0.06, 0.82, 0);
  head.castShadow = true;
  body.add(head);

  // Iconic Morion helmet brim & crest
  const brim = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.20, 0.21, 0.04, 8)), steelMat);
  brim.position.set(0.06, 0.90, 0);
  brim.scale.set(1.25, 1, 0.92);
  const helm = new THREE.Mesh(tracker.geo(new THREE.SphereGeometry(0.145, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)), steelMat);
  helm.position.set(0.06, 0.90, 0);
  const crest = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.24, 0.11, 0.04)), steelMat);
  crest.position.set(0.06, 1.03, 0);
  body.add(brim, helm, crest);

  // Expedition banner pole + crimson pennant
  const pole = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.03, 0.036, 1.75, 6)), woodMat);
  pole.position.set(-0.20, 0.92, -0.16);
  pole.castShadow = true;
  body.add(pole);

  const finial = new THREE.Mesh(tracker.geo(new THREE.OctahedronGeometry(0.08, 0)), baseMat);
  finial.position.set(-0.20, 1.84, -0.16);
  body.add(finial);

  const bannerGeo = tracker.geo(new THREE.PlaneGeometry(0.62, 0.32, 3, 1));
  bannerGeo.translate(-0.31, 0, 0);
  const banner = new THREE.Mesh(bannerGeo, flagMat);
  banner.position.set(-0.20, 1.56, -0.16);
  body.add(banner);

  // Subtle brass foot selection ring
  const ringGeo = tracker.geo(new THREE.RingGeometry(0.54, 0.67, 28));
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = tracker.mat(
    new THREE.MeshBasicMaterial({
      color: PALETTE.BRASS_BRIGHT,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.028;
  root.add(ring);

  return { root, body, banner, ring };
}

/** Builds a small stylized waypoint target marker on the interior floor. */
function buildWaypointMarker(tracker: ReturnType<typeof createResourceTracker>): {
  group: THREE.Group;
  ring: THREE.Mesh;
  pin: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.visible = false;

  const ringGeo = tracker.geo(new THREE.RingGeometry(0.32, 0.44, 24));
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = tracker.mat(
    new THREE.MeshBasicMaterial({
      color: PALETTE.WAYPOINT_GOLD,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.03;

  const pinGeo = tracker.geo(new THREE.OctahedronGeometry(0.18, 0));
  pinGeo.scale(0.85, 1.4, 0.85);
  const pinMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.WAYPOINT_GOLD,
      emissive: 0xb67212,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.8,
      flatShading: true,
    }),
  );
  const pin = new THREE.Mesh(pinGeo, pinMat);
  pin.position.y = 0.55;
  group.add(ring, pin);
  return { group, ring, pin };
}

/** Builds a moored Style A Spanish caravel for the harbor pier. */
function buildHarborCaravel(tracker: ReturnType<typeof createResourceTracker>): {
  group: THREE.Group;
  pennant: THREE.Mesh;
} {
  const group = new THREE.Group();

  const hullMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: PALETTE.CARAVEL_HULL, roughness: 0.78, flatShading: true }),
  );
  const trimMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: PALETTE.CARAVEL_TRIM, roughness: 0.72, flatShading: true }),
  );
  const sailMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.CARAVEL_SAIL,
      roughness: 0.88,
      side: THREE.DoubleSide,
      flatShading: true,
    }),
  );
  const flagMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.CARAVEL_FLAG,
      roughness: 0.65,
      side: THREE.DoubleSide,
    }),
  );
  const lanternMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.LANTERN_GLOW,
      emissive: 0xffb338,
      emissiveIntensity: 1.2,
    }),
  );

  const hull = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(3.2, 0.78, 1.32)), hullMat);
  hull.position.set(0, 0.34, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;
  group.add(hull);

  const prowGeo = tracker.geo(new THREE.ConeGeometry(0.84, 1.25, 4));
  prowGeo.rotateZ(-Math.PI / 2);
  prowGeo.rotateX(Math.PI / 4);
  const prow = new THREE.Mesh(prowGeo, hullMat);
  prow.position.set(2.05, 0.42, 0);
  prow.scale.set(1, 0.78, 0.94);
  prow.castShadow = true;
  group.add(prow);

  const stern = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.18, 0.62, 1.24)), trimMat);
  stern.position.set(-1.05, 0.94, 0);
  stern.castShadow = true;
  group.add(stern);

  const fore = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.84, 0.34, 1.12)), trimMat);
  fore.position.set(1.1, 0.82, 0);
  group.add(fore);

  const spritGeo = tracker.geo(new THREE.CylinderGeometry(0.055, 0.08, 1.5, 6));
  spritGeo.rotateZ(-Math.PI * 0.39);
  const sprit = new THREE.Mesh(spritGeo, trimMat);
  sprit.position.set(2.4, 0.96, 0);
  group.add(sprit);

  const mainMast = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.08, 0.11, 3.6, 7)), trimMat);
  mainMast.position.set(0.18, 2.32, 0);
  mainMast.castShadow = true;
  group.add(mainMast);

  const mizzenMast = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.06, 0.085, 2.4, 6)), trimMat);
  mizzenMast.position.set(-1.05, 2.02, 0);
  group.add(mizzenMast);

  // Main sail billowing slightly
  const mainSailGeo = tracker.geo(
    new THREE.CylinderGeometry(1.25, 1.25, 2.05, 10, 1, true, -Math.PI * 0.36, Math.PI * 0.72),
  );
  mainSailGeo.rotateZ(Math.PI / 2);
  mainSailGeo.rotateY(Math.PI / 2);
  const mainSail = new THREE.Mesh(mainSailGeo, sailMat);
  mainSail.position.set(0.42, 2.52, 0);
  mainSail.scale.set(0.45, 0.95, 1);
  mainSail.castShadow = true;
  group.add(mainSail);

  const crossV = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.05, 0.85, 0.16)), flagMat);
  crossV.position.set(1.01, 2.52, 0);
  const crossH = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.05, 0.16, 0.76)), flagMat);
  crossH.position.set(1.01, 2.62, 0);
  group.add(crossV, crossH);

  // Triangular lateen mizzen sail
  const lateenGeo = tracker.geo(new THREE.ConeGeometry(0.75, 1.35, 3));
  lateenGeo.scale(0.16, 1, 1);
  const lateen = new THREE.Mesh(lateenGeo, sailMat);
  lateen.position.set(-0.92, 2.25, 0);
  lateen.rotation.z = 0.24;
  lateen.castShadow = true;
  group.add(lateen);

  // Mast pennant
  const penGeo = tracker.geo(new THREE.PlaneGeometry(0.95, 0.30, 3, 1));
  penGeo.translate(-0.475, 0, 0);
  const pennant = new THREE.Mesh(penGeo, flagMat);
  pennant.position.set(0.18, 3.98, 0);
  group.add(pennant);

  // Stern lantern
  const lantern = new THREE.Mesh(tracker.geo(new THREE.SphereGeometry(0.16, 7, 6)), lanternMat);
  lantern.position.set(-1.72, 1.38, 0);
  group.add(lantern);

  return { group, pennant };
}

interface PooledAgentVisual {
  id: string;
  kind: VillageAgentKind;
  group: THREE.Group;
  body: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  spear: THREE.Object3D | null;
  lastYaw: number;
}

interface PooledFlashVisual {
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  pillar: THREE.Mesh;
  pillarMat: THREE.MeshBasicMaterial;
}

interface BuildingVisual {
  id: WaterfrontBuildingId;
  x: number;
  z: number;
  radius: number;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  lanternMat: THREE.MeshStandardMaterial | null;
}

/**
 * Renders the Village Courtyard and Spain Waterfront interiors in Style A
 * (Stylized 3D Diorama / Tabletop Cartography) through DioramaRenderer's
 * single shared THREE.WebGLRenderer — zero second WebGL context.
 */
export class InteriorDioramaRenderer {
  private readonly villageScene = new THREE.Scene();
  private readonly waterfrontScene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;

  private readonly villageEnvGroup = new THREE.Group();
  private readonly villageAgentsGroup = new THREE.Group();
  private readonly villageFlashesGroup = new THREE.Group();
  private readonly waterfrontEnvGroup = new THREE.Group();

  private readonly villageEnvRes = createResourceTracker();
  private readonly villageDynamicRes = createResourceTracker();
  private readonly waterfrontEnvRes = createResourceTracker();
  private readonly waterfrontDynamicRes = createResourceTracker();

  // Village dynamic handles
  private villageCacheKey = '';
  private villageHalfW = 12;
  private villageHalfD = 9;
  private villageCultureColor = 0xb88f5a;
  private villageSunLight: THREE.DirectionalLight;
  private villageDaisRing: THREE.Mesh | null = null;
  private villageDaisRingMat: THREE.MeshBasicMaterial | null = null;
  private villageBraziers: THREE.MeshStandardMaterial[] = [];
  private villagePlayer: ReturnType<typeof buildPlayerToken>;
  private villageWaypoint: ReturnType<typeof buildWaypointMarker>;
  private villagePlayerYaw = 0;
  private villagePlayerInitialized = false;
  private agentVisuals = new Map<string, PooledAgentVisual>();
  private agentSkinMat: THREE.MeshStandardMaterial;
  private flashPool: PooledFlashVisual[] = [];
  private sharedFlashRingGeo: THREE.BufferGeometry;
  private sharedFlashPillarGeo: THREE.BufferGeometry;

  // Waterfront dynamic handles
  private waterfrontCacheKey = '';
  private waterfrontHalfW = 13;
  private waterfrontHalfD = 8;
  private waterfrontWaterTex: THREE.CanvasTexture | null = null;
  private waterfrontCaravel: { group: THREE.Group; pennant: THREE.Mesh } | null = null;
  private waterfrontBuildings: BuildingVisual[] = [];
  private waterfrontPlayer: ReturnType<typeof buildPlayerToken>;
  private waterfrontWaypoint: ReturnType<typeof buildWaypointMarker>;
  private waterfrontPlayerYaw = 0;
  private waterfrontPlayerInitialized = false;

  // Picking helpers
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly pickHit = new THREE.Vector3();
  private readonly pointerNdc = new THREE.Vector2();

  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(38, aspect, 0.5, 200);

    // --- Village Scene Lighting & Rig ---
    this.villageScene.background = new THREE.Color(PALETTE.BACKGROUND);
    this.villageScene.fog = new THREE.Fog(PALETTE.BACKGROUND, 55, 130);
    const vHemi = new THREE.HemisphereLight(0xfff6e2, 0x8f7755, 0.96);
    this.villageScene.add(vHemi);

    this.villageSunLight = new THREE.DirectionalLight(0xfff0d0, 1.55);
    this.villageSunLight.position.set(18, 28, 16);
    this.villageSunLight.castShadow = true;
    this.villageSunLight.shadow.mapSize.set(2048, 2048);
    this.villageSunLight.shadow.camera.near = 2;
    this.villageSunLight.shadow.camera.far = 90;
    const vd = 22;
    this.villageSunLight.shadow.camera.left = -vd;
    this.villageSunLight.shadow.camera.right = vd;
    this.villageSunLight.shadow.camera.top = vd;
    this.villageSunLight.shadow.camera.bottom = -vd;
    this.villageSunLight.shadow.bias = -0.0006;
    this.villageSunLight.shadow.normalBias = 0.03;
    this.villageScene.add(this.villageSunLight);

    const vRim = new THREE.DirectionalLight(0xb7d4e2, 0.36);
    vRim.position.set(-16, 14, -18);
    this.villageScene.add(vRim);

    this.villageEnvGroup.name = 'VillageEnvironment';
    this.villageAgentsGroup.name = 'VillageAgents';
    this.villageFlashesGroup.name = 'VillageFlashes';
    this.villageScene.add(this.villageEnvGroup, this.villageAgentsGroup, this.villageFlashesGroup);

    this.villagePlayer = buildPlayerToken(this.villageDynamicRes);
    this.villageWaypoint = buildWaypointMarker(this.villageDynamicRes);
    this.villageScene.add(this.villagePlayer.root, this.villageWaypoint.group);

    this.agentSkinMat = this.villageDynamicRes.mat(
      new THREE.MeshStandardMaterial({
        color: 0xc28a5e,
        roughness: 0.85,
      }),
    );

    this.sharedFlashRingGeo = this.villageDynamicRes.geo(new THREE.RingGeometry(0.45, 0.65, 28));
    this.sharedFlashRingGeo.rotateX(-Math.PI / 2);
    this.sharedFlashPillarGeo = this.villageDynamicRes.geo(
      new THREE.CylinderGeometry(0.48, 0.6, 1.6, 18, 1, true),
    );
    this.sharedFlashPillarGeo.translate(0, 0.8, 0);

    // --- Waterfront Scene Lighting & Rig ---
    this.waterfrontScene.background = new THREE.Color(PALETTE.BACKGROUND);
    this.waterfrontScene.fog = new THREE.Fog(PALETTE.BACKGROUND, 58, 140);
    const wHemi = new THREE.HemisphereLight(0xfff8e8, 0x7e8a90, 0.98);
    this.waterfrontScene.add(wHemi);

    const wSun = new THREE.DirectionalLight(0xfff2d8, 1.6);
    wSun.position.set(20, 30, 18);
    wSun.castShadow = true;
    wSun.shadow.mapSize.set(2048, 2048);
    wSun.shadow.camera.near = 2;
    wSun.shadow.camera.far = 95;
    const wd = 26;
    wSun.shadow.camera.left = -wd;
    wSun.shadow.camera.right = wd;
    wSun.shadow.camera.top = wd;
    wSun.shadow.camera.bottom = -wd;
    wSun.shadow.bias = -0.0006;
    wSun.shadow.normalBias = 0.03;
    this.waterfrontScene.add(wSun);

    const wRim = new THREE.DirectionalLight(0x9ecbe0, 0.4);
    wRim.position.set(-18, 16, -16);
    this.waterfrontScene.add(wRim);

    this.waterfrontEnvGroup.name = 'WaterfrontEnvironment';
    this.waterfrontScene.add(this.waterfrontEnvGroup);

    this.waterfrontPlayer = buildPlayerToken(this.waterfrontDynamicRes);
    this.waterfrontWaypoint = buildWaypointMarker(this.waterfrontDynamicRes);
    this.waterfrontScene.add(this.waterfrontPlayer.root, this.waterfrontWaypoint.group);
  }

  private applyCameraForMode(mode: 'village' | 'europe'): void {
    if (mode === 'village') {
      const span = Math.max(this.villageHalfW * 1.15, this.villageHalfD * 1.55, 10);
      this.camera.position.set(0, span * 1.28, span * 1.65);
      this.camera.lookAt(0, 0.4, -0.4);
    } else {
      const span = Math.max(this.waterfrontHalfW * 1.1, this.waterfrontHalfD * 1.65, 11);
      this.camera.position.set(0, span * 1.32, span * 1.62);
      this.camera.lookAt(0, 0.5, 0.6);
    }
    this.camera.updateMatrixWorld();
  }

  // =========================================================================
  // VILLAGE COURTYARD
  // =========================================================================

  private clearVillageEnvironment(): void {
    while (this.villageEnvGroup.children.length > 0) {
      this.villageEnvGroup.remove(this.villageEnvGroup.children[0]);
    }
    this.villageEnvRes.dispose();
    this.villageDaisRing = null;
    this.villageDaisRingMat = null;
    this.villageBraziers = [];
  }

  private clearVillageAgents(): void {
    while (this.villageAgentsGroup.children.length > 0) {
      this.villageAgentsGroup.remove(this.villageAgentsGroup.children[0]);
    }
    for (const v of this.agentVisuals.values()) {
      v.bodyMat.dispose();
      v.accentMat.dispose();
      v.ringMat.dispose();
      v.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    }
    this.agentVisuals.clear();
  }

  private rebuildVillageEnvironment(state: VillageInteriorState): void {
    this.clearVillageEnvironment();
    this.clearVillageAgents();
    this.villageHalfW = state.halfWidth;
    this.villageHalfD = state.halfDepth;
    this.villageCultureColor = state.cultureColorHex;
    const hw = state.halfWidth;
    const hd = state.halfDepth;
    const res = this.villageEnvRes;

    // 1. Walnut tabletop plinth & burnished brass trim frame
    const plinthPad = 2.6;
    const plinthH = 1.5;
    const plinth = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + plinthPad * 2, plinthH, hd * 2 + plinthPad * 2)),
      res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.WOOD_PLINTH, roughness: 0.72, metalness: 0.08 })),
    );
    plinth.position.y = -plinthH * 0.5 - 0.14;
    plinth.receiveShadow = true;
    this.villageEnvGroup.add(plinth);

    const floorSlab = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + 1.4, 0.28, hd * 2 + 1.4)),
      res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.CLIFF_STRATA, roughness: 0.9, flatShading: true })),
    );
    floorSlab.position.y = -0.15;
    floorSlab.receiveShadow = true;
    this.villageEnvGroup.add(floorSlab);

    // Brass trim rails
    const brassMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.BRASS, roughness: 0.34, metalness: 0.78 }),
    );
    const studMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.BRASS_BRIGHT, roughness: 0.24, metalness: 0.88 }),
    );
    const railT = 0.45;
    const railH = 0.22;
    const rails: Array<[number, number, number, number]> = [
      [0, -hd - 0.9, hw * 2 + 2.25, railT],
      [0, hd + 0.9, hw * 2 + 2.25, railT],
      [-hw - 0.9, 0, railT, hd * 2 + 1.4],
      [hw + 0.9, 0, railT, hd * 2 + 1.4],
    ];
    for (const [rx, rz, rw, rd] of rails) {
      const rail = new THREE.Mesh(res.geo(new THREE.BoxGeometry(rw, railH, rd)), brassMat);
      rail.position.set(rx, -0.02, rz);
      rail.receiveShadow = true;
      this.villageEnvGroup.add(rail);
    }

    const studGeo = res.geo(new THREE.CylinderGeometry(0.32, 0.38, 0.34, 8));
    const corners: Array<[number, number]> = [
      [-hw - 1.1, -hd - 1.1],
      [hw + 1.1, -hd - 1.1],
      [-hw - 1.1, hd + 1.1],
      [hw + 1.1, hd + 1.1],
    ];
    for (const [cx, cz] of corners) {
      const stud = new THREE.Mesh(studGeo, studMat);
      stud.position.set(cx, 0.04, cz);
      this.villageEnvGroup.add(stud);
    }

    // 2. Stylized courtyard stone/earth surface at y = 0
    const courtyardTex = res.tex(createCourtyardTexture(state.cultureColorHex));
    const floorGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.2, hd * 2 + 1.2));
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(
      floorGeo,
      res.mat(new THREE.MeshStandardMaterial({ map: courtyardTex, roughness: 0.92, metalness: 0.02 })),
    );
    floor.position.y = 0;
    floor.receiveShadow = true;
    this.villageEnvGroup.add(floor);

    // 3. Exit / retreat threshold markers along all perimeter edges + prominent south gate
    const exitMarkerMat = res.mat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.HOME_LAT_LINE,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    const southEdgeGeo = res.geo(new THREE.PlaneGeometry(4.2, 0.28));
    southEdgeGeo.rotateX(-Math.PI / 2);
    const southEdge = new THREE.Mesh(southEdgeGeo, exitMarkerMat);
    southEdge.position.set(0, 0.015, hd - 0.14);
    this.villageEnvGroup.add(southEdge);

    // Dashed subtle perimeter boundary markers along west/east/north/south edges
    const dashGeo = res.geo(new THREE.PlaneGeometry(0.95, 0.14));
    dashGeo.rotateX(-Math.PI / 2);
    for (let x = -hw + 1.2; x <= hw - 1.2; x += 2.4) {
      if (Math.abs(x) < 2.2) continue; // leave south main gateway open
      const sDash = new THREE.Mesh(dashGeo, exitMarkerMat);
      sDash.position.set(x, 0.012, hd - 0.12);
      const nDash = new THREE.Mesh(dashGeo, exitMarkerMat);
      nDash.position.set(x, 0.012, -hd + 0.12);
      this.villageEnvGroup.add(sDash, nDash);
    }
    const vDashGeo = res.geo(new THREE.PlaneGeometry(0.14, 0.95));
    vDashGeo.rotateX(-Math.PI / 2);
    for (let z = -hd + 1.2; z <= hd - 1.2; z += 2.4) {
      const wDash = new THREE.Mesh(vDashGeo, exitMarkerMat);
      wDash.position.set(-hw + 0.12, 0.012, z);
      const eDash = new THREE.Mesh(vDashGeo, exitMarkerMat);
      eDash.position.set(hw - 0.12, 0.012, z);
      this.villageEnvGroup.add(wDash, eDash);
    }

    // Two low carved entry posts flanking the south exit path
    const postMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x6b472a, roughness: 0.86, flatShading: true }),
    );
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.18, 0.24, 1.55, 7)), postMat);
      post.position.set(side * 2.55, 0.775, hd - 0.35);
      post.castShadow = true;
      this.villageEnvGroup.add(post);

      const capMat = res.mat(
        new THREE.MeshStandardMaterial({
          color: 0xffb347,
          emissive: 0xd96e14,
          emissiveIntensity: 0.95,
          roughness: 0.3,
        }),
      );
      this.villageBraziers.push(capMat);
      const ember = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.19, 7, 6)), capMat);
      ember.position.set(side * 2.55, 1.66, hd - 0.35);
      this.villageEnvGroup.add(ember);
    }

    // 4. Central raised dais with glowing gold Chief ring
    const daisBaseMat = res.mat(
      new THREE.MeshStandardMaterial({
        color: state.propStyle === 'lost' ? PALETTE.LOST_CITY_GOLD : 0xd5c09b,
        roughness: state.propStyle === 'lost' ? 0.32 : 0.84,
        metalness: state.propStyle === 'lost' ? 0.72 : 0.06,
        flatShading: true,
      }),
    );
    const daisOuter = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(2.15, 2.38, 0.14, 16)), daisBaseMat);
    daisOuter.position.y = 0.07;
    daisOuter.receiveShadow = true;
    daisOuter.castShadow = true;
    const daisInner = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.45, 1.62, 0.12, 16)), daisBaseMat);
    daisInner.position.y = 0.18;
    daisInner.receiveShadow = true;
    this.villageEnvGroup.add(daisOuter, daisInner);

    const daisRingGeo = res.geo(new THREE.RingGeometry(2.24, 2.58, 36));
    daisRingGeo.rotateX(-Math.PI / 2);
    const daisRingMat = res.mat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.LOST_CITY_GOLD,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const daisRing = new THREE.Mesh(daisRingGeo, daisRingMat);
    daisRing.position.y = 0.025;
    this.villageEnvGroup.add(daisRing);
    this.villageDaisRing = daisRing;
    this.villageDaisRingMat = daisRingMat;

    // 5. Culture-matched perimeter architecture around north/east/west edges
    this.buildVillageArchitecture(state.propStyle, state.cultureColorHex, hw, hd);
  }

  private buildVillageArchitecture(
    style: PropStyle,
    cultureColorHex: number,
    hw: number,
    hd: number,
  ): void {
    const res = this.villageEnvRes;
    const accentMat = res.mat(
      new THREE.MeshStandardMaterial({ color: cultureColorHex, roughness: 0.78, flatShading: true }),
    );
    const wallMat = res.mat(
      new THREE.MeshStandardMaterial({
        color:
          style === 'pueblo'
            ? 0xd6b084
            : style === 'pyramid' || style === 'citadel'
              ? 0xb5aa96
              : style === 'lost'
                ? PALETTE.LOST_CITY_GOLD
                : 0xc29e70,
        roughness: style === 'lost' ? 0.3 : 0.88,
        metalness: style === 'lost' ? 0.84 : 0.04,
        flatShading: true,
      }),
    );
    const roofMat = res.mat(
      new THREE.MeshStandardMaterial({
        color: style === 'hut' || style === 'lodge' ? 0x9c7b42 : 0x7d6546,
        roughness: 0.9,
        flatShading: true,
      }),
    );
    const darkDoorMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x382819, roughness: 0.95 }),
    );
    const woodMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.TREE_TRUNK, roughness: 0.9, flatShading: true }),
    );
    const foliageMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x3d6e35, roughness: 0.86, flatShading: true }),
    );

    const addBrazier = (x: number, z: number) => {
      const stand = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.18, 0.28, 0.65, 6)), woodMat);
      stand.position.set(x, 0.325, z);
      stand.castShadow = true;
      const fireMat = res.mat(
        new THREE.MeshStandardMaterial({
          color: 0xffbc42,
          emissive: 0xe66e14,
          emissiveIntensity: 1.05,
        }),
      );
      this.villageBraziers.push(fireMat);
      const flame = new THREE.Mesh(res.geo(new THREE.ConeGeometry(0.22, 0.42, 6)), fireMat);
      flame.position.set(x, 0.84, z);
      this.villageEnvGroup.add(stand, flame);
    };

    const addTree = (x: number, z: number, scale = 1) => {
      const trunk = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.14, 0.2, 1.1, 6)), woodMat);
      trunk.position.set(x, 0.55 * scale, z);
      trunk.scale.setScalar(scale);
      trunk.castShadow = true;
      const crown = new THREE.Mesh(res.geo(new THREE.IcosahedronGeometry(0.85, 0)), foliageMat);
      crown.position.set(x, 1.48 * scale, z);
      crown.scale.set(scale * 1.1, scale * 0.92, scale * 1.1);
      crown.castShadow = true;
      this.villageEnvGroup.add(trunk, crown);
    };

    const addHut = (x: number, z: number, rotY: number, scale = 1) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      g.scale.setScalar(scale);
      const base = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.15, 1.24, 1.05, 8)), wallMat);
      base.position.y = 0.525;
      base.castShadow = true;
      base.receiveShadow = true;
      const roof = new THREE.Mesh(res.geo(new THREE.ConeGeometry(1.52, 1.42, 8)), roofMat);
      roof.position.y = 1.72;
      roof.castShadow = true;
      const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.45, 0.68, 0.2)), darkDoorMat);
      door.position.set(0, 0.34, 1.12);
      g.add(base, roof, door);
      this.villageEnvGroup.add(g);
    };

    const addLodge = (x: number, z: number, rotY: number, length = 3.8) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(length, 1.35, 1.85)), wallMat);
      body.position.y = 0.675;
      body.castShadow = true;
      body.receiveShadow = true;
      const roofGeo = res.geo(new THREE.CylinderGeometry(1.22, 1.22, length + 0.35, 4));
      roofGeo.rotateZ(Math.PI / 2);
      roofGeo.rotateX(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 1.72;
      roof.scale.set(1, 0.62, 1.05);
      roof.castShadow = true;
      const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.65, 0.85, 0.16)), darkDoorMat);
      door.position.set(0, 0.425, 0.92);
      const band = new THREE.Mesh(res.geo(new THREE.BoxGeometry(length + 0.08, 0.22, 1.9)), accentMat);
      band.position.y = 1.18;
      g.add(body, roof, door, band);
      this.villageEnvGroup.add(g);
    };

    const addPuebloBlock = (x: number, z: number, rotY: number, tiers = 2) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      const low = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.8, 1.35, 2.2)), wallMat);
      low.position.y = 0.675;
      low.castShadow = true;
      low.receiveShadow = true;
      g.add(low);
      const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.52, 0.78, 0.14)), darkDoorMat);
      door.position.set(-0.6, 0.39, 1.1);
      g.add(door);
      if (tiers >= 2) {
        const mid = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.5, 1.15, 1.65)), wallMat);
        mid.position.set(0.2, 1.92, -0.15);
        mid.castShadow = true;
        g.add(mid);
        const stripe = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.56, 0.18, 1.7)), accentMat);
        stripe.position.set(0.2, 2.38, -0.15);
        g.add(stripe);
      }
      if (tiers >= 3) {
        const top = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.5, 0.95, 1.25)), wallMat);
        top.position.set(0.4, 2.95, -0.25);
        top.castShadow = true;
        g.add(top);
      }
      // Roof beam vigas
      const vigaGeo = res.geo(new THREE.CylinderGeometry(0.06, 0.06, 2.55, 5));
      vigaGeo.rotateX(Math.PI / 2);
      for (let i = -1.3; i <= 1.3; i += 0.65) {
        const viga = new THREE.Mesh(vigaGeo, woodMat);
        viga.position.set(i, 1.22, 0);
        g.add(viga);
      }
      this.villageEnvGroup.add(g);
    };

    const northZ = -hd + 0.9;
    const westX = -hw + 0.9;
    const eastX = hw - 0.9;

    if (style === 'hut') {
      addHut(-5.8, northZ, 0.25, 1.15);
      addHut(0, northZ - 0.2, 0, 1.35);
      addHut(5.8, northZ, -0.25, 1.15);
      addHut(westX, -1.8, Math.PI * 0.48, 1.0);
      addHut(eastX, -1.8, -Math.PI * 0.48, 1.0);
      addHut(westX, 3.2, Math.PI * 0.35, 0.9);
      addHut(eastX, 3.2, -Math.PI * 0.35, 0.9);
      addBrazier(-2.6, northZ + 1.8);
      addBrazier(2.6, northZ + 1.8);
      addTree(-8.6, northZ + 0.2, 1.05);
      addTree(8.6, northZ + 0.2, 1.05);
    } else if (style === 'lodge') {
      addLodge(0, northZ - 0.1, 0, 5.2);
      addLodge(westX + 0.1, -0.8, Math.PI / 2, 3.9);
      addLodge(eastX - 0.1, -0.8, -Math.PI / 2, 3.9);
      addHut(-6.8, northZ + 0.6, 0.3, 0.95);
      addHut(6.8, northZ + 0.6, -0.3, 0.95);
      addBrazier(-3.4, northZ + 1.9);
      addBrazier(3.4, northZ + 1.9);
      addTree(-8.8, 3.5, 1.1);
      addTree(8.8, 3.5, 1.1);
    } else if (style === 'pueblo') {
      addPuebloBlock(-4.4, northZ - 0.1, 0, 3);
      addPuebloBlock(4.4, northZ - 0.1, 0, 2);
      addPuebloBlock(westX + 0.1, 0.6, Math.PI / 2, 2);
      addPuebloBlock(eastX - 0.1, 0.6, -Math.PI / 2, 2);
      // Circular ceremonial kiva at north center
      const kiva = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.55, 1.65, 0.85, 12)), wallMat);
      kiva.position.set(0, 0.425, northZ + 0.5);
      kiva.castShadow = true;
      this.villageEnvGroup.add(kiva);
      addBrazier(-1.9, northZ + 1.9);
      addBrazier(1.9, northZ + 1.9);
    } else if (style === 'pyramid') {
      // Grand stepped Aztec ziggurat centerpiece at north edge
      const py = new THREE.Group();
      py.position.set(0, 0, northZ - 0.4);
      const t1 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(6.8, 1.05, 4.4)), wallMat);
      t1.position.y = 0.525;
      t1.castShadow = true;
      const t2 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(5.1, 0.98, 3.4)), wallMat);
      t2.position.y = 1.54;
      t2.castShadow = true;
      const t3 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.4, 0.9, 2.4)), wallMat);
      t3.position.y = 2.48;
      t3.castShadow = true;
      const shrine = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.85, 1.25, 1.6)), wallMat);
      shrine.position.y = 3.55;
      shrine.castShadow = true;
      const band = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.98, 0.34, 1.72)), accentMat);
      band.position.y = 4.1;
      const stairs = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.45, 3.3, 1.2)), wallMat);
      stairs.position.set(0, 1.5, 2.1);
      stairs.rotation.x = -0.52;
      py.add(t1, t2, t3, shrine, band, stairs);
      this.villageEnvGroup.add(py);

      // Flanking stone shrines & braziers
      addPuebloBlock(westX + 0.1, 0.4, Math.PI / 2, 1);
      addPuebloBlock(eastX - 0.1, 0.4, -Math.PI / 2, 1);
      addBrazier(-2.2, northZ + 2.3);
      addBrazier(2.2, northZ + 2.3);
      addTree(-7.6, northZ + 0.8, 1.15);
      addTree(7.6, northZ + 0.8, 1.15);
    } else if (style === 'citadel') {
      // Terraced Inca ashlar stronghold
      const gate = new THREE.Group();
      gate.position.set(0, 0, northZ - 0.15);
      const wallL = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.2, 2.3, 1.5)), wallMat);
      wallL.position.set(-2.6, 1.15, 0);
      wallL.castShadow = true;
      const wallR = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.2, 2.3, 1.5)), wallMat);
      wallR.position.set(2.6, 1.15, 0);
      wallR.castShadow = true;
      const lintel = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.4, 0.72, 1.6)), wallMat);
      lintel.position.set(0, 2.25, 0);
      const keep = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(1.2, 1.45, 3.6, 8)), wallMat);
      keep.position.set(0, 1.8, -1.2);
      keep.castShadow = true;
      const cap = new THREE.Mesh(res.geo(new THREE.ConeGeometry(1.38, 1.1, 8)), accentMat);
      cap.position.set(0, 4.15, -1.2);
      gate.add(wallL, wallR, lintel, keep, cap);
      this.villageEnvGroup.add(gate);

      addLodge(westX + 0.1, 0.2, Math.PI / 2, 4.2);
      addLodge(eastX - 0.1, 0.2, -Math.PI / 2, 4.2);
      addBrazier(-1.9, northZ + 1.8);
      addBrazier(1.9, northZ + 1.8);
    } else {
      // Mythic Lost City gleaming golden sanctuary & obelisks
      const sanct = new THREE.Group();
      sanct.position.set(0, 0, northZ - 0.25);
      const base = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(3.1, 3.6, 0.85, 8)), wallMat);
      base.position.y = 0.425;
      base.castShadow = true;
      const mid = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(2.1, 2.5, 1.0, 8)), wallMat);
      mid.position.y = 1.35;
      mid.castShadow = true;
      const spire = new THREE.Mesh(res.geo(new THREE.OctahedronGeometry(1.55, 0)), wallMat);
      spire.position.y = 3.25;
      spire.scale.set(0.75, 1.65, 0.75);
      spire.castShadow = true;
      sanct.add(base, mid, spire);
      this.villageEnvGroup.add(sanct);

      const obGeo = res.geo(new THREE.ConeGeometry(0.45, 3.2, 4));
      const obCoords: Array<[number, number]> = [
        [-5.6, northZ + 0.6],
        [5.6, northZ + 0.6],
        [westX + 0.2, -0.5],
        [eastX - 0.2, -0.5],
        [westX + 0.2, 3.8],
        [eastX - 0.2, 3.8],
      ];
      for (const [ox, oz] of obCoords) {
        const ob = new THREE.Mesh(obGeo, wallMat);
        ob.position.set(ox, 1.6, oz);
        ob.castShadow = true;
        this.villageEnvGroup.add(ob);
      }
      addBrazier(-2.8, northZ + 2.1);
      addBrazier(2.8, northZ + 2.1);
    }
  }

  private createAgentVisual(agent: VillageAgent, cultureColorHex: number): PooledAgentVisual {
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);

    const isChief = agent.kind === 'chief';
    const isWarrior = agent.kind === 'warrior';
    const scale = isChief ? 1.24 : isWarrior ? 1.04 : 0.94;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: isChief ? 0xf5cb5c : isWarrior ? 0x9c4a32 : cultureColorHex,
      roughness: isChief ? 0.35 : 0.78,
      metalness: isChief ? 0.45 : 0.05,
      flatShading: true,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: isChief ? 0xd93f2b : isWarrior ? 0xefe3c2 : 0xdcc49a,
      roughness: 0.72,
      flatShading: true,
    });
    const torso = new THREE.Mesh(
      new THREE.ConeGeometry(0.24 * scale, 0.62 * scale, 7),
      bodyMat,
    );
    torso.position.y = 0.34 * scale;
    torso.castShadow = true;
    body.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.145 * scale, 8, 7), this.agentSkinMat);
    head.position.y = 0.72 * scale;
    head.castShadow = true;
    body.add(head);

    let spear: THREE.Object3D | null = null;
    if (isChief) {
      // Regal feathered headdress + golden staff
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.12, 8), bodyMat);
      crown.position.y = 0.88 * scale;
      body.add(crown);
      for (let i = -2; i <= 2; i++) {
        const feather = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.03), accentMat);
        feather.position.set(i * 0.07, 1.04 * scale, -0.04);
        feather.rotation.z = -i * 0.22;
        body.add(feather);
      }
      const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 1.38, 6), bodyMat);
      staff.position.set(0.30, 0.68, 0.08);
      staff.castShadow = true;
      body.add(staff);
    } else if (isWarrior) {
      // Headband crest, shield, and spear
      const crest = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.24), accentMat);
      crest.position.set(0, 0.90 * scale, 0);
      body.add(crest);

      const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.04, 10), accentMat);
      shield.rotation.z = Math.PI / 2;
      shield.position.set(-0.22, 0.44, 0.14);
      body.add(shield);

      const spearGroup = new THREE.Group();
      spearGroup.position.set(0.24, 0.48, 0.05);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 1.18, 5), accentMat);
      shaft.position.y = 0.22;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.18, 4), bodyMat);
      tip.position.y = 0.86;
      spearGroup.add(shaft, tip);
      spearGroup.rotation.x = 0.22;
      body.add(spearGroup);
      spear = spearGroup;
    }

    const ringGeo = new THREE.RingGeometry(0.34, 0.44, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: isChief ? PALETTE.LOST_CITY_GOLD : cultureColorHex,
      transparent: true,
      opacity: isChief ? 0.85 : 0.45,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.025;
    group.add(ring);

    this.villageAgentsGroup.add(group);
    return {
      id: agent.id,
      kind: agent.kind,
      group,
      body,
      bodyMat,
      accentMat,
      ring,
      ringMat,
      spear,
      lastYaw: -agent.headingRad,
    };
  }

  private getOrCreateFlash(index: number): PooledFlashVisual {
    if (index < this.flashPool.length) {
      return this.flashPool[index];
    }
    const group = new THREE.Group();
    const ringMat = this.villageDynamicRes.mat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const pillarMat = this.villageDynamicRes.mat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const ring = new THREE.Mesh(this.sharedFlashRingGeo, ringMat);
    ring.position.y = 0.04;
    const pillar = new THREE.Mesh(this.sharedFlashPillarGeo, pillarMat);
    group.add(ring, pillar);
    this.villageFlashesGroup.add(group);

    const visual: PooledFlashVisual = { group, ring, ringMat, pillar, pillarMat };
    this.flashPool.push(visual);
    return visual;
  }

  syncVillage(state: VillageInteriorState, elapsed: number): void {
    const key = `${state.settlementId}:${state.propStyle}:${state.cultureColorHex}:${state.halfWidth}:${state.halfDepth}`;
    if (key !== this.villageCacheKey) {
      this.villageCacheKey = key;
      this.rebuildVillageEnvironment(state);
      this.villagePlayerInitialized = false;
    }

    // Subtle mood/alarm lighting cue
    if (state.inCombat || state.alarm >= 5) {
      this.villageSunLight.color.setHex(0xffd6b0);
      this.villageSunLight.intensity = 1.62;
    } else if (state.amazementActive) {
      this.villageSunLight.color.setHex(0xfff4cc);
      this.villageSunLight.intensity = 1.72;
    } else {
      this.villageSunLight.color.setHex(0xfff0d0);
      this.villageSunLight.intensity = 1.55;
    }

    // Flicker braziers gently
    for (let i = 0; i < this.villageBraziers.length; i++) {
      this.villageBraziers[i].emissiveIntensity = 0.88 + 0.28 * Math.sin(elapsed * 7.5 + i * 1.9);
    }

    // Central raised dais glowing gold Chief ring
    if (this.villageDaisRing && this.villageDaisRingMat) {
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * (state.nearChief ? 4.6 : 2.5));
      const scale = state.nearChief ? 1.04 + 0.09 * pulse : 0.98 + 0.05 * pulse;
      this.villageDaisRing.scale.set(scale, 1, scale);
      if (state.amazementActive) {
        this.villageDaisRingMat.color.setHex(0x66f0df);
        this.villageDaisRingMat.opacity = 0.72 + 0.26 * pulse;
      } else if (state.inCombat) {
        this.villageDaisRingMat.color.setHex(0xe85a3c);
        this.villageDaisRingMat.opacity = 0.65 + 0.3 * pulse;
      } else {
        this.villageDaisRingMat.color.setHex(PALETTE.LOST_CITY_GOLD);
        this.villageDaisRingMat.opacity = (state.nearChief ? 0.82 : 0.56) + 0.2 * pulse;
      }
    }

    // Update player expedition token
    const pYaw = -state.playerHeadingRad;
    if (!this.villagePlayerInitialized) {
      this.villagePlayerYaw = pYaw;
      this.villagePlayerInitialized = true;
    } else {
      this.villagePlayerYaw += normalizeAngleDelta(this.villagePlayerYaw, pYaw) * 0.25;
    }
    const pMoving = state.playerTargetX !== null && state.playerTargetZ !== null;
    this.villagePlayer.root.position.set(state.playerX, 0, state.playerZ);
    this.villagePlayer.body.rotation.y = this.villagePlayerYaw;
    this.villagePlayer.body.position.y = pMoving ? Math.abs(Math.sin(elapsed * 9.5)) * 0.14 : 0;
    this.villagePlayer.banner.rotation.y = Math.sin(elapsed * 5.2) * 0.22;
    const pRingScale = 1 + 0.08 * Math.sin(elapsed * 3.1);
    this.villagePlayer.ring.scale.set(pRingScale, 1, pRingScale);

    // Waypoint target marker
    if (state.playerTargetX !== null && state.playerTargetZ !== null) {
      this.villageWaypoint.group.visible = true;
      this.villageWaypoint.group.position.set(state.playerTargetX, 0, state.playerTargetZ);
      this.villageWaypoint.pin.position.y = 0.52 + Math.sin(elapsed * 4.5) * 0.12;
      this.villageWaypoint.pin.rotation.y = elapsed * 2.4;
      const wpScale = 0.92 + 0.22 * Math.sin(elapsed * 4.2);
      this.villageWaypoint.ring.scale.set(wpScale, 1, wpScale);
    } else {
      this.villageWaypoint.group.visible = false;
    }

    // Sync pooled villager/warrior/chief meshes
    const seenIds = new Set<string>();
    for (let i = 0; i < state.agents.length; i++) {
      const a = state.agents[i];
      seenIds.add(a.id);
      let vis = this.agentVisuals.get(a.id);
      if (!vis) {
        vis = this.createAgentVisual(a, this.villageCultureColor);
        this.agentVisuals.set(a.id, vis);
      }
      vis.group.visible = true;
      const onDais = a.kind === 'chief' && Math.hypot(a.x, a.z) < 1.5;
      vis.group.position.set(a.x, onDais ? 0.24 : 0, a.z);

      const targetYaw = -a.headingRad;
      vis.lastYaw += normalizeAngleDelta(vis.lastYaw, targetYaw) * 0.22;
      vis.body.rotation.y = vis.lastYaw;

      const phase = i * 1.37;
      if (a.state === 'down') {
        vis.body.rotation.z = Math.PI * 0.48;
        vis.body.rotation.x = 0;
        vis.body.position.y = 0.14;
        vis.bodyMat.color.setHex(0x6b6257);
        vis.bodyMat.emissive.setHex(0x000000);
        vis.bodyMat.emissiveIntensity = 0;
        vis.ring.visible = false;
        if (vis.spear) vis.spear.rotation.x = 1.1;
      } else {
        vis.body.rotation.z = 0;
        vis.ring.visible = true;
        const baseColor =
          a.kind === 'chief' ? 0xf5cb5c : a.kind === 'warrior' ? 0x9c4a32 : this.villageCultureColor;
        vis.bodyMat.color.setHex(baseColor);

        if (a.state === 'hostile') {
          vis.body.rotation.x = 0.18;
          vis.body.position.y = Math.abs(Math.sin(elapsed * 11 + phase)) * 0.16;
          vis.bodyMat.emissive.setHex(0xc9301e);
          vis.bodyMat.emissiveIntensity = 0.35 + 0.25 * Math.sin(elapsed * 9 + phase);
          vis.ringMat.color.setHex(0xe83b28);
          vis.ringMat.opacity = 0.72 + 0.25 * Math.sin(elapsed * 8 + phase);
          if (vis.spear) vis.spear.rotation.x = 0.95 + Math.sin(elapsed * 12 + phase) * 0.2;
        } else if (a.state === 'flee') {
          vis.body.rotation.x = -0.14;
          vis.body.position.y = Math.abs(Math.sin(elapsed * 12.5 + phase)) * 0.18;
          vis.bodyMat.emissive.setHex(0x000000);
          vis.bodyMat.emissiveIntensity = 0;
          vis.ringMat.color.setHex(0x9bc4d9);
          vis.ringMat.opacity = 0.5;
          if (vis.spear) vis.spear.rotation.x = 0.05;
        } else if (a.state === 'approach') {
          vis.body.rotation.x = 0.08;
          vis.body.position.y = Math.abs(Math.sin(elapsed * 7.5 + phase)) * 0.1;
          vis.bodyMat.emissive.setHex(0x4d3a10);
          vis.bodyMat.emissiveIntensity = 0.18;
          vis.ringMat.color.setHex(a.kind === 'chief' ? PALETTE.LOST_CITY_GOLD : 0xf2c96b);
          vis.ringMat.opacity = 0.72;
          if (vis.spear) vis.spear.rotation.x = 0.3;
        } else if (a.state === 'wander') {
          vis.body.rotation.x = 0;
          vis.body.position.y = Math.abs(Math.sin(elapsed * 6 + phase)) * 0.07;
          vis.bodyMat.emissive.setHex(0x000000);
          vis.bodyMat.emissiveIntensity = 0;
          vis.ringMat.color.setHex(a.kind === 'chief' ? PALETTE.LOST_CITY_GOLD : this.villageCultureColor);
          vis.ringMat.opacity = a.kind === 'chief' ? 0.85 : 0.42;
          if (vis.spear) vis.spear.rotation.x = 0.2;
        } else {
          vis.body.rotation.x = 0;
          vis.body.position.y = Math.sin(elapsed * 2.5 + phase) * 0.025;
          vis.bodyMat.emissive.setHex(0x000000);
          vis.bodyMat.emissiveIntensity = 0;
          vis.ringMat.color.setHex(a.kind === 'chief' ? PALETTE.LOST_CITY_GOLD : this.villageCultureColor);
          vis.ringMat.opacity = a.kind === 'chief' ? 0.85 : 0.38;
          if (vis.spear) vis.spear.rotation.x = 0.18;
        }
      }
    }
    for (const [id, vis] of this.agentVisuals.entries()) {
      if (!seenIds.has(id)) {
        vis.group.visible = false;
      }
    }

    // Combat / amaze / gift expanding & fading flash rings
    const flashes: VillageCombatFlash[] = state.flashes;
    for (let i = 0; i < flashes.length; i++) {
      const f = flashes[i];
      const vis = this.getOrCreateFlash(i);
      const t = Math.max(0, Math.min(1, f.duration > 0 ? f.age / f.duration : 1));
      vis.group.visible = true;
      vis.group.position.set(f.x, 0, f.z);

      const color =
        f.kind === 'hit'
          ? 0xe03d2b
          : f.kind === 'alarm'
            ? 0xf0a629
            : f.kind === 'amaze'
              ? 0x5be8da
              : 0xf5cb5c;
      const ringScale = 0.7 + t * 2.6;
      vis.ring.scale.set(ringScale, 1, ringScale);
      vis.ringMat.color.setHex(color);
      vis.ringMat.opacity = (1 - t) * 0.9;

      const pillarScale = 0.5 + t * 1.4;
      vis.pillar.scale.set(pillarScale, 0.7 + (1 - t) * 0.8, pillarScale);
      vis.pillarMat.color.setHex(color);
      vis.pillarMat.opacity = (1 - t) * 0.36;
    }
    for (let i = flashes.length; i < this.flashPool.length; i++) {
      this.flashPool[i].group.visible = false;
    }
  }

  // =========================================================================
  // SPAIN WATERFRONT
  // =========================================================================

  private clearWaterfrontEnvironment(): void {
    while (this.waterfrontEnvGroup.children.length > 0) {
      this.waterfrontEnvGroup.remove(this.waterfrontEnvGroup.children[0]);
    }
    this.waterfrontEnvRes.dispose();
    this.waterfrontWaterTex = null;
    this.waterfrontCaravel = null;
    this.waterfrontBuildings = [];
  }

  private rebuildWaterfrontEnvironment(state: WaterfrontState): void {
    this.clearWaterfrontEnvironment();
    this.waterfrontHalfW = state.halfWidth;
    this.waterfrontHalfD = state.halfDepth;
    const hw = state.halfWidth;
    const hd = state.halfDepth;
    const res = this.waterfrontEnvRes;

    const harborDepth = 8.5;
    const totalDepth = hd * 2 + harborDepth;
    const centerZ = harborDepth * 0.5;

    // 1. Walnut tabletop plinth framing both stone quay and harbor water
    const plinthPad = 2.6;
    const plinthH = 1.6;
    const plinth = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + plinthPad * 2, plinthH, totalDepth + plinthPad * 2)),
      res.mat(new THREE.MeshStandardMaterial({ color: PALETTE.WOOD_PLINTH, roughness: 0.72, metalness: 0.08 })),
    );
    plinth.position.set(0, -plinthH * 0.5 - 0.55, centerZ);
    plinth.receiveShadow = true;
    this.waterfrontEnvGroup.add(plinth);

    // Brass rim around the harbor diorama
    const brassMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.BRASS, roughness: 0.34, metalness: 0.78 }),
    );
    const railT = 0.45;
    const railH = 0.24;
    const rails: Array<[number, number, number, number]> = [
      [0, -hd - 1.1, hw * 2 + 2.6, railT],
      [0, hd + harborDepth + 1.1, hw * 2 + 2.6, railT],
      [-hw - 1.1, centerZ, railT, totalDepth + 1.8],
      [hw + 1.1, centerZ, railT, totalDepth + 1.8],
    ];
    for (const [rx, rz, rw, rd] of rails) {
      const rail = new THREE.Mesh(res.geo(new THREE.BoxGeometry(rw, railH, rd)), brassMat);
      rail.position.set(rx, -0.4, rz);
      this.waterfrontEnvGroup.add(rail);
    }

    // 2. Harbor water plane on south side
    const waterTex = res.tex(createHarborWaterTexture());
    waterTex.repeat.set(3.5, 1.5);
    this.waterfrontWaterTex = waterTex;
    const waterGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.8, harborDepth + 2.0));
    waterGeo.rotateX(-Math.PI / 2);
    const waterMesh = new THREE.Mesh(
      waterGeo,
      res.mat(
        new THREE.MeshStandardMaterial({
          map: waterTex,
          color: 0xffffff,
          roughness: 0.42,
          metalness: 0.14,
        }),
      ),
    );
    waterMesh.position.set(0, -0.42, hd + harborDepth * 0.5);
    waterMesh.receiveShadow = true;
    this.waterfrontEnvGroup.add(waterMesh);

    // 3. Stone quay plinth (y = 0 playable top surface)
    const quaySideMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x8f826d, roughness: 0.9, flatShading: true }),
    );
    const quaySlab = new THREE.Mesh(
      res.geo(new THREE.BoxGeometry(hw * 2 + 1.6, 0.72, hd * 2 + 1.4)),
      quaySideMat,
    );
    quaySlab.position.set(0, -0.37, 0);
    quaySlab.receiveShadow = true;
    quaySlab.castShadow = true;
    this.waterfrontEnvGroup.add(quaySlab);

    const quayTex = res.tex(createQuayTexture());
    const quayTopGeo = res.geo(new THREE.PlaneGeometry(hw * 2 + 1.6, hd * 2 + 1.4));
    quayTopGeo.rotateX(-Math.PI / 2);
    const quayTop = new THREE.Mesh(
      quayTopGeo,
      res.mat(new THREE.MeshStandardMaterial({ map: quayTex, roughness: 0.88, metalness: 0.03 })),
    );
    quayTop.position.y = 0;
    quayTop.receiveShadow = true;
    this.waterfrontEnvGroup.add(quayTop);

    // Stone sea-wall coping bollards along south quay edge
    const bollardMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x5c5244, roughness: 0.82, flatShading: true }),
    );
    for (let x = -hw + 1.5; x <= hw - 1.5; x += 4.2) {
      const bollard = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.18, 0.24, 0.52, 7)), bollardMat);
      bollard.position.set(x, 0.26, hd + 0.42);
      bollard.castShadow = true;
      this.waterfrontEnvGroup.add(bollard);
    }

    // 4. Locate ship building so pier + anchored caravel align naturally
    const shipBldg = state.buildings.find((b) => b.id === 'ship');
    const pierX = shipBldg ? shipBldg.x : -hw * 0.55;

    const timberMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x7a5434, roughness: 0.88, flatShading: true }),
    );
    const pierDeck = new THREE.Mesh(res.geo(new THREE.BoxGeometry(2.6, 0.22, 6.2)), timberMat);
    pierDeck.position.set(pierX, -0.06, hd + 3.4);
    pierDeck.castShadow = true;
    pierDeck.receiveShadow = true;
    this.waterfrontEnvGroup.add(pierDeck);

    // Pier timber pilings
    for (const px of [-1.05, 1.05]) {
      for (const pz of [1.2, 3.4, 5.8]) {
        const pile = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.14, 0.16, 1.2, 6)), timberMat);
        pile.position.set(pierX + px, -0.25, hd + pz);
        pile.castShadow = true;
        this.waterfrontEnvGroup.add(pile);
      }
    }

    // Anchored Spanish caravel gently floating beside the pier
    const caravel = buildHarborCaravel(res);
    caravel.group.position.set(Math.min(hw - 3.2, pierX + 4.4), -0.36, hd + 4.5);
    caravel.group.rotation.y = 0.22;
    this.waterfrontEnvGroup.add(caravel.group);
    this.waterfrontCaravel = caravel;

    // 5. Build the 5 charming stylized waterfront buildings
    for (const b of state.buildings) {
      this.buildWaterfrontBuilding(b, hd);
    }
  }

  private buildWaterfrontBuilding(b: WaterfrontBuilding, _hd: number): void {
    const res = this.waterfrontEnvRes;
    const g = new THREE.Group();
    g.position.set(b.x, 0, b.z);

    const creamMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0xf0e6d2, roughness: 0.86, flatShading: true }),
    );
    const roofTileMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0xb8593a, roughness: 0.84, flatShading: true }),
    );
    const timberMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x6f4a2b, roughness: 0.88, flatShading: true }),
    );
    const accentMat = res.mat(
      new THREE.MeshStandardMaterial({ color: b.colorHex, roughness: 0.72, flatShading: true }),
    );
    const doorMat = res.mat(
      new THREE.MeshStandardMaterial({ color: 0x422b18, roughness: 0.9 }),
    );
    const goldMat = res.mat(
      new THREE.MeshStandardMaterial({ color: PALETTE.BRASS_BRIGHT, roughness: 0.28, metalness: 0.85 }),
    );
    const lanternMat = res.mat(
      new THREE.MeshStandardMaterial({
        color: 0xffd26a,
        emissive: 0xff9e2c,
        emissiveIntensity: 0.55,
      }),
    );

    let signY = 4.6;
    const doorOffsetZ = 1.85;

    if (b.id === 'ship') {
      // Maritime boathouse & crane derrick
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.4, 2.35, 2.7)), timberMat);
      body.position.y = 1.175;
      body.castShadow = true;
      body.receiveShadow = true;
      const roof = new THREE.Mesh(res.geo(new THREE.ConeGeometry(2.65, 1.35, 4)), roofTileMat);
      roof.position.y = 3.0;
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1.22, 1, 0.96);
      roof.castShadow = true;
      const trim = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.52, 0.24, 2.8)), accentMat);
      trim.position.y = 2.22;
      // Hoist crane arm
      const cranePost = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.1, 0.12, 3.0, 6)), timberMat);
      cranePost.position.set(2.05, 1.5, 0.85);
      const craneArm = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.5, 0.16, 0.16)), timberMat);
      craneArm.position.set(2.6, 2.85, 0.85);
      craneArm.rotation.z = -0.18;
      g.add(body, roof, trim, cranePost, craneArm);
      signY = 4.55;
    } else if (b.id === 'outfit') {
      // Provisioner storefront with maritime teal awning, crates & sailcloth bale
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.3, 2.25, 2.5)), creamMat);
      body.position.y = 1.125;
      body.castShadow = true;
      body.receiveShadow = true;
      const roof = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.55, 0.35, 2.75)), accentMat);
      roof.position.y = 2.4;
      roof.castShadow = true;
      const awning = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.2, 0.12, 1.15)), accentMat);
      awning.position.set(0, 1.52, 1.65);
      awning.rotation.x = 0.28;
      awning.castShadow = true;
      const crate1 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.62, 0.56, 0.58)), timberMat);
      crate1.position.set(-1.15, 0.28, 1.65);
      crate1.castShadow = true;
      const crate2 = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.5, 0.44, 0.5)), timberMat);
      crate2.position.set(1.15, 0.22, 1.6);
      crate2.rotation.y = 0.35;
      const sailBaleGeo = res.geo(new THREE.CylinderGeometry(0.24, 0.24, 0.78, 8));
      sailBaleGeo.rotateZ(Math.PI / 2);
      const sailBale = new THREE.Mesh(
        sailBaleGeo,
        res.mat(new THREE.MeshStandardMaterial({ color: 0xf4ebd6, roughness: 0.92, flatShading: true })),
      );
      sailBale.position.set(-1.08, 0.78, 1.62);
      sailBale.rotation.y = 0.2;
      sailBale.castShadow = true;
      g.add(body, roof, awning, crate1, crate2, sailBale);
      signY = 3.85;
    } else if (b.id === 'palace') {
      // Grand Royal Palace with portico columns, red carpet & gilded dome
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.4, 2.95, 2.9)), creamMat);
      body.position.y = 1.475;
      body.castShadow = true;
      body.receiveShadow = true;
      const cornice = new THREE.Mesh(res.geo(new THREE.BoxGeometry(4.7, 0.28, 3.15)), goldMat);
      cornice.position.y = 3.04;
      const dome = new THREE.Mesh(
        res.geo(new THREE.SphereGeometry(1.15, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5)),
        accentMat,
      );
      dome.position.y = 3.15;
      dome.castShadow = true;
      const spire = new THREE.Mesh(res.geo(new THREE.OctahedronGeometry(0.24, 0)), goldMat);
      spire.position.y = 4.48;
      const carpetGeo = res.geo(new THREE.PlaneGeometry(1.4, 1.8));
      carpetGeo.rotateX(-Math.PI / 2);
      const carpet = new THREE.Mesh(
        carpetGeo,
        res.mat(new THREE.MeshBasicMaterial({ color: 0xa62c22 })),
      );
      carpet.position.set(0, 0.015, 2.05);
      for (const cx of [-1.25, -0.55, 0.55, 1.25]) {
        const col = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.14, 0.16, 2.25, 8)), creamMat);
        col.position.set(cx, 1.125, 1.62);
        col.castShadow = true;
        g.add(col);
      }
      g.add(body, cornice, dome, spire, carpet);
      signY = 5.45;
    } else if (b.id === 'home') {
      // Cozy Andalusian villa with clay tile roof & cypress tree
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.0, 2.15, 2.4)), creamMat);
      body.position.y = 1.075;
      body.castShadow = true;
      body.receiveShadow = true;
      const roofGeo = res.geo(new THREE.CylinderGeometry(1.8, 1.8, 3.25, 4));
      roofGeo.rotateZ(Math.PI / 2);
      roofGeo.rotateX(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofTileMat);
      roof.position.y = 2.65;
      roof.scale.set(1, 0.62, 1.04);
      roof.castShadow = true;
      const balcony = new THREE.Mesh(res.geo(new THREE.BoxGeometry(1.35, 0.12, 0.55)), accentMat);
      balcony.position.set(0, 1.55, 1.38);
      // Cypress beside villa
      const cyTrunk = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.12, 0.14, 0.7, 6)), timberMat);
      cyTrunk.position.set(1.9, 0.35, 0.8);
      const cyCrown = new THREE.Mesh(
        res.geo(new THREE.ConeGeometry(0.45, 2.45, 7)),
        res.mat(new THREE.MeshStandardMaterial({ color: 0x355c33, roughness: 0.9, flatShading: true })),
      );
      cyCrown.position.set(1.9, 1.75, 0.8);
      cyCrown.castShadow = true;
      g.add(body, roof, balcony, cyTrunk, cyCrown);
      signY = 4.3;
    } else {
      // Mariner's Pub: half-timbered tavern with chimney & outdoor barrel table
      const body = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.3, 2.35, 2.55)), creamMat);
      body.position.y = 1.175;
      body.castShadow = true;
      body.receiveShadow = true;
      const beam = new THREE.Mesh(res.geo(new THREE.BoxGeometry(3.38, 0.24, 2.62)), timberMat);
      beam.position.y = 1.32;
      const roof = new THREE.Mesh(res.geo(new THREE.ConeGeometry(2.55, 1.35, 4)), accentMat);
      roof.position.y = 3.0;
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1.2, 1, 0.94);
      roof.castShadow = true;
      const chimney = new THREE.Mesh(
        res.geo(new THREE.BoxGeometry(0.55, 1.6, 0.55)),
        res.mat(new THREE.MeshStandardMaterial({ color: 0x8a7d6d, roughness: 0.9, flatShading: true })),
      );
      chimney.position.set(-1.1, 3.0, -0.5);
      chimney.castShadow = true;
      const barrel = new THREE.Mesh(res.geo(new THREE.CylinderGeometry(0.32, 0.34, 0.72, 8)), timberMat);
      barrel.position.set(1.2, 0.36, 1.72);
      barrel.castShadow = true;
      g.add(body, beam, roof, chimney, barrel);
      signY = 4.5;
    }

    // Common doorway & warm lantern
    const door = new THREE.Mesh(res.geo(new THREE.BoxGeometry(0.82, 1.25, 0.16)), doorMat);
    door.position.set(0, 0.625, 1.3);
    const lantern = new THREE.Mesh(res.geo(new THREE.SphereGeometry(0.15, 7, 6)), lanternMat);
    lantern.position.set(0.62, 1.35, 1.48);
    g.add(door, lantern);

    // Canvas-textured hanging signage label sprite above building
    const signTex = res.tex(createSignLabelTexture(b.label, b.colorHex));
    const signMat = res.mat(new THREE.SpriteMaterial({ map: signTex, transparent: true }));
    const sign = new THREE.Sprite(signMat);
    sign.position.set(0, signY, 0.3);
    sign.scale.set(3.7, 1.04, 1);
    g.add(sign);

    // Glowing doorway ring (brightens when player is nearby)
    const ringGeo = res.geo(new THREE.RingGeometry(0.75, 1.02, 28));
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = res.mat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.BRASS_BRIGHT,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0.03, doorOffsetZ);
    g.add(ring);

    this.waterfrontEnvGroup.add(g);
    this.waterfrontBuildings.push({
      id: b.id,
      x: b.x,
      z: b.z,
      radius: b.radius,
      ring,
      ringMat,
      lanternMat,
    });
  }

  syncWaterfront(state: WaterfrontState, elapsed: number): void {
    const bSig = state.buildings.map((b) => `${b.id}@${b.x},${b.z}`).join('|');
    const key = `${state.halfWidth}:${state.halfDepth}:${bSig}`;
    if (key !== this.waterfrontCacheKey) {
      this.waterfrontCacheKey = key;
      this.rebuildWaterfrontEnvironment(state);
      this.waterfrontPlayerInitialized = false;
    }

    // Gentle harbor water shimmer
    if (this.waterfrontWaterTex) {
      this.waterfrontWaterTex.offset.x = (elapsed * 0.035) % 1;
      this.waterfrontWaterTex.offset.y = Math.sin(elapsed * 0.35) * 0.05;
    }

    // Gently rock the anchored Spanish caravel
    if (this.waterfrontCaravel) {
      this.waterfrontCaravel.group.position.y = -0.36 + Math.sin(elapsed * 1.9) * 0.09;
      this.waterfrontCaravel.group.rotation.x = Math.sin(elapsed * 1.4) * 0.032;
      this.waterfrontCaravel.group.rotation.z = Math.cos(elapsed * 1.7) * 0.028;
      this.waterfrontCaravel.pennant.rotation.y = Math.sin(elapsed * 4.8) * 0.24;
    }

    // Highlight glowing doorway rings & lanterns (brighter for nearbyBuilding)
    for (let i = 0; i < this.waterfrontBuildings.length; i++) {
      const bv = this.waterfrontBuildings[i];
      const isNear = state.nearbyBuilding === bv.id;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * (isNear ? 5.2 : 2.1) + i * 0.9);
      const scale = isNear ? 1.15 + 0.14 * pulse : 0.96 + 0.06 * pulse;
      bv.ring.scale.set(scale, 1, scale);
      bv.ringMat.color.setHex(isNear ? 0xffe066 : PALETTE.BRASS_BRIGHT);
      bv.ringMat.opacity = isNear ? 0.78 + 0.22 * pulse : 0.32 + 0.18 * pulse;
      if (bv.lanternMat) {
        bv.lanternMat.emissiveIntensity = isNear ? 1.25 + 0.35 * pulse : 0.5 + 0.15 * pulse;
      }
    }

    // Smoothly position & rotate player token
    const pYaw = -state.playerHeadingRad;
    if (!this.waterfrontPlayerInitialized) {
      this.waterfrontPlayerYaw = pYaw;
      this.waterfrontPlayerInitialized = true;
    } else {
      this.waterfrontPlayerYaw += normalizeAngleDelta(this.waterfrontPlayerYaw, pYaw) * 0.25;
    }
    const pMoving = state.playerTargetX !== null && state.playerTargetZ !== null;
    this.waterfrontPlayer.root.position.set(state.playerX, 0, state.playerZ);
    this.waterfrontPlayer.body.rotation.y = this.waterfrontPlayerYaw;
    this.waterfrontPlayer.body.position.y = pMoving ? Math.abs(Math.sin(elapsed * 9.5)) * 0.14 : 0;
    this.waterfrontPlayer.banner.rotation.y = Math.sin(elapsed * 5.2) * 0.22;
    const pRingScale = 1 + 0.08 * Math.sin(elapsed * 3.0);
    this.waterfrontPlayer.ring.scale.set(pRingScale, 1, pRingScale);

    // Waypoint marker
    if (state.playerTargetX !== null && state.playerTargetZ !== null) {
      this.waterfrontWaypoint.group.visible = true;
      this.waterfrontWaypoint.group.position.set(state.playerTargetX, 0, state.playerTargetZ);
      this.waterfrontWaypoint.pin.position.y = 0.52 + Math.sin(elapsed * 4.5) * 0.12;
      this.waterfrontWaypoint.pin.rotation.y = elapsed * 2.4;
      const wpScale = 0.92 + 0.22 * Math.sin(elapsed * 4.2);
      this.waterfrontWaypoint.ring.scale.set(wpScale, 1, wpScale);
    } else {
      this.waterfrontWaypoint.group.visible = false;
    }
  }

  // =========================================================================
  // SHARED RENDER / PICK / RESIZE / DISPOSE
  // =========================================================================

  pickFloorPoint(
    ndcX: number,
    ndcY: number,
    mode: 'village' | 'europe',
  ): { x: number; z: number } | null {
    this.applyCameraForMode(mode);
    this.pointerNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.floorPlane, this.pickHit);
    if (!hit) return null;

    const hw = mode === 'village' ? this.villageHalfW : this.waterfrontHalfW;
    const hd = mode === 'village' ? this.villageHalfD : this.waterfrontHalfD;
    const margin = mode === 'village' ? 3.5 : 2.5;
    if (Math.abs(hit.x) > hw + margin || Math.abs(hit.z) > hd + margin) {
      return null;
    }
    return { x: hit.x, z: hit.z };
  }

  render(renderer: THREE.WebGLRenderer, mode: 'village' | 'europe'): void {
    this.applyCameraForMode(mode);
    renderer.render(mode === 'village' ? this.villageScene : this.waterfrontScene, this.camera);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = Math.max(0.1, aspect);
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.clearVillageEnvironment();
    this.clearVillageAgents();
    this.villageDynamicRes.dispose();
    this.flashPool = [];

    this.clearWaterfrontEnvironment();
    this.waterfrontDynamicRes.dispose();
  }
}
