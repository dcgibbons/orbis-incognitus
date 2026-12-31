import * as THREE from 'three';
import type { EpisodeId } from '../../episodes/index.ts';
import type {
  ActiveSceneMode,
  PropStyle,
  VillageAgent,
  VillageCombatFlash,
  VillageInteriorState,
  WaterfrontBuildingId,
  WaterfrontState,
} from '../types.ts';
import {
  createBillowingSailGeometry,
  createLoftedHullGeometry,
  normalizeCharacterEra,
  type CharacterEra,
} from './characterMesh.ts';
import {
  RiggedCharacterInstance,
  cloneStaticGltf,
  loadGltfCached,
  type CharacterRole,
} from './gltfCharacter.ts';

export interface ThreePortCallbacks {
  onWalkToBuilding(id: WaterfrontBuildingId): void;
  onEnterBuilding(id: WaterfrontBuildingId): void;
}

type VillageTheme = 'forest' | 'citadel' | 'lost';
type PortTheme = 'seville' | 'zanzibar' | 'london';

const EXPLORER_MODELS: Record<CharacterEra, string> = {
  columbus: './models/char_knight.glb',
  livingstone: './models/char_rogue.glb',
  'before-the-ice': './models/char_rogue_hooded.glb',
};

const BUILDING_ICONS: Record<WaterfrontBuildingId, string> = {
  ship: '⚓',
  outfit: '📦',
  palace: '🏛',
  home: '🏠',
  pub: '✦',
};

const PORT_BG: Record<PortTheme, number> = {
  seville: 0xdfd3be,
  zanzibar: 0xd4e2e0,
  london: 0xb9bec2,
};

const PORT_FOG: Record<PortTheme, number> = {
  seville: 0xe6dac5,
  zanzibar: 0xd5e6e4,
  london: 0xbfc5c8,
};

const VILLAGE_BG: Record<VillageTheme, number> = {
  forest: 0x2f4331,
  citadel: 0xcab99c,
  lost: 0x3b352c,
};

const FLASH_COLORS: Record<VillageCombatFlash['kind'], number> = {
  hit: 0xff5a38,
  alarm: 0xff9a38,
  amaze: 0x56eaf0,
  gift: 0xf4cf64,
};

function themeForPropStyle(propStyle: PropStyle): VillageTheme {
  if (propStyle === 'lost') return 'lost';
  if (propStyle === 'pueblo' || propStyle === 'pyramid' || propStyle === 'citadel') {
    return 'citadel';
  }
  return 'forest';
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

interface PooledNpc {
  id: string;
  kind: VillageAgent['kind'];
  wrapper: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  hpGroup: THREE.Group;
  hpFill: THREE.Mesh;
  char: RiggedCharacterInstance | null;
  loading: boolean;
  lastHp: number;
  lastState: VillageAgent['state'];
  yaw: number;
}

interface EmberParticle {
  mesh: THREE.Mesh;
  bx: number;
  bz: number;
  phase: number;
  speed: number;
}

function createQuayCobbleTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Warm mortar base
    ctx.fillStyle = '#8b8170';
    ctx.fillRect(0, 0, size, size);

    const rows = 16;
    const cols = 8;
    const rowH = size / rows;
    const colW = size / cols;
    let seed = 1337;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 1 ? colW * 0.5 : 0;
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + offset;
        const y = r * rowH;
        const pad = 2.5;
        const w = colW - pad * 2;
        const h = rowH - pad * 2;
        const tone = Math.round(188 + (rand() - 0.5) * 34);
        const warm = Math.round(tone - 8 - rand() * 8);
        const cool = Math.round(tone - 22 - rand() * 10);
        ctx.fillStyle = `rgb(${tone}, ${warm}, ${cool})`;

        const rad = 5;
        ctx.beginPath();
        ctx.moveTo(x + pad + rad, y + pad);
        ctx.lineTo(x + pad + w - rad, y + pad);
        ctx.quadraticCurveTo(x + pad + w, y + pad, x + pad + w, y + pad + rad);
        ctx.lineTo(x + pad + w, y + pad + h - rad);
        ctx.quadraticCurveTo(x + pad + w, y + pad + h, x + pad + w - rad, y + pad + h);
        ctx.lineTo(x + pad + rad, y + pad + h);
        ctx.quadraticCurveTo(x + pad, y + pad + h, x + pad, y + pad + h - rad);
        ctx.lineTo(x + pad, y + pad + rad);
        ctx.quadraticCurveTo(x + pad, y + pad, x + pad + rad, y + pad);
        ctx.closePath();
        ctx.fill();

        // Subtle bevel highlight on top edge
        ctx.strokeStyle = `rgba(255, 250, 236, ${(0.18 + rand() * 0.14).toFixed(2)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x + pad + rad, y + pad + 1);
        ctx.lineTo(x + pad + w - rad, y + pad + 1);
        ctx.stroke();

        // Fine stone speckle
        for (let s = 0; s < 3; s++) {
          ctx.fillStyle = `rgba(74, 66, 54, ${(0.06 + rand() * 0.08).toFixed(2)})`;
          ctx.fillRect(
            x + pad + rand() * (w - 3),
            y + pad + rand() * (h - 3),
            2 + rand() * 2,
            2 + rand() * 1.5,
          );
        }
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function angleLerp(current: number, target: number, t: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

/**
 * Full-3D PBR interior stage for both Port Quays (`europe`) and Village Courtyards (`village`)
 * using CC0 KayKit skeletal-rigged animated characters and stylized 3D architecture.
 * Strictly safe DOM (zero innerHTML).
 */
export class ThreeInteriorStage {
  private readonly host: HTMLElement;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly portScene = new THREE.Scene();
  private readonly villageScene = new THREE.Scene();

  private readonly raycaster = new THREE.Raycaster();
  private readonly pickPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly pickHit = new THREE.Vector3();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly projVec = new THREE.Vector3();

  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly texs: THREE.Texture[] = [];
  private readonly clonedPropMats: THREE.Material[] = [];

  private disposed = false;
  private aspect = 16 / 9;
  private containerWidth = 1280;
  private containerHeight = 720;
  private lastElapsed = 0;

  // Shared lazily-loaded ground textures
  private floorTexLoaded = false;
  private sandTex: THREE.Texture | null = null;
  private meadowTex: THREE.Texture | null = null;

  // ---- Port Quay state ----
  private portSun!: THREE.DirectionalLight;
  private portHemi!: THREE.HemisphereLight;
  private portWater!: THREE.Mesh;
  private portWaterMat!: THREE.MeshStandardMaterial;
  private portShipPivot = new THREE.Group();
  private portGroundMat!: THREE.MeshStandardMaterial;
  private portPropsGroup = new THREE.Group();
  private portBuildingRings = new Map<WaterfrontBuildingId, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>();
  private portLabelAnchors = new Map<WaterfrontBuildingId, THREE.Vector3>();
  private portPlayerGroup = new THREE.Group();
  private portPlayerRing!: THREE.Mesh;
  private portPlayerRingMat!: THREE.MeshBasicMaterial;
  private portPlayerModels = new Map<CharacterEra, RiggedCharacterInstance>();
  private portPlayerReq = new Set<CharacterEra>();
  private portActiveEra: CharacterEra = 'columbus';
  private portTheme: PortTheme = 'seville';
  private portPlayerYaw = 0;
  private portLastX = 0;
  private portLastZ = 0;
  private portCallbacks: ThreePortCallbacks | null = null;
  private portInteractive = false;
  private portLabelLayer: HTMLElement;
  private portLabelBtns = new Map<WaterfrontBuildingId, HTMLButtonElement>();
  private portLabelTitles = new Map<WaterfrontBuildingId, HTMLElement>();
  private portLabelSubs = new Map<WaterfrontBuildingId, HTMLElement>();
  private portLastLabelSig = '';

  // ---- Village Courtyard state ----
  private villageSun!: THREE.DirectionalLight;
  private villageHemi!: THREE.HemisphereLight;
  private villageFloorMat!: THREE.MeshStandardMaterial;
  private villageDaisRing!: THREE.Mesh;
  private villageDaisRingMat!: THREE.MeshBasicMaterial;
  private villageArchGroup = new THREE.Group();
  private villageBuiltTheme: VillageTheme | null = null;
  private villageThemeToken = 0;
  private villageTheme: VillageTheme = 'forest';
  private villageBrazierLights: THREE.PointLight[] = [];
  private villageEmbers: EmberParticle[] = [];
  private villageNpcs = new Map<string, PooledNpc>();
  private villageNpcGroup = new THREE.Group();
  private villageFlashGroup = new THREE.Group();
  private villageFlashPool: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  private villagePlayerGroup = new THREE.Group();
  private villagePlayerRing!: THREE.Mesh;
  private villagePlayerRingMat!: THREE.MeshBasicMaterial;
  private villagePlayerModels = new Map<CharacterEra, RiggedCharacterInstance>();
  private villagePlayerReq = new Set<CharacterEra>();
  private villageActiveEra: CharacterEra = 'columbus';
  private villagePlayerYaw = Math.PI;
  private villageLastX = 0;
  private villageLastZ = 9;
  private villageLastFlashCount = 0;
  private villageLastAmazed = false;
  private villageHpBgGeo!: THREE.PlaneGeometry;
  private villageHpBgMat!: THREE.MeshBasicMaterial;
  private villageHpFillGeo!: THREE.PlaneGeometry;
  private villageNpcRingGeo!: THREE.RingGeometry;
  private readonly liveIds = new Set<string>();

  constructor(host: HTMLElement, aspect: number) {
    this.host = host;
    this.aspect = Math.max(0.5, aspect);
    this.containerWidth = Math.max(1, host.clientWidth || window.innerWidth || 1280);
    this.containerHeight = Math.max(1, host.clientHeight || window.innerHeight || 720);

    this.camera = new THREE.PerspectiveCamera(40, this.aspect, 0.2, 180);

    // Compact safe-DOM projected nameplate overlay for the 3D Port Quay
    this.portLabelLayer = createEl('div', 'port3d-labels');
    this.portLabelLayer.hidden = true;
    for (const id of ['ship', 'outfit', 'palace', 'home', 'pub'] as WaterfrontBuildingId[]) {
      const btn = createEl('button', 'port-hotspot port3d-hotspot');
      btn.type = 'button';
      btn.dataset.building = id;
      const pin = createEl('span', 'port-hotspot-pin', BUILDING_ICONS[id]);
      pin.setAttribute('aria-hidden', 'true');
      const textWrap = createEl('span', 'port-hotspot-text');
      const title = createEl('span', 'port-hotspot-title', id.toUpperCase());
      const sub = createEl('span', 'port-hotspot-sub', '');
      sub.hidden = true;
      textWrap.append(title, sub);
      btn.append(pin, textWrap);
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!this.portInteractive || !this.portCallbacks) return;
        const isNear = btn.classList.contains('is-near');
        if (isNear) this.portCallbacks.onEnterBuilding(id);
        else this.portCallbacks.onWalkToBuilding(id);
      });
      this.portLabelBtns.set(id, btn);
      this.portLabelTitles.set(id, title);
      this.portLabelSubs.set(id, sub);
      this.portLabelLayer.appendChild(btn);
    }
    this.host.appendChild(this.portLabelLayer);

    this.buildPortScene();
    this.buildVillageScene();
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.mats.push(m);
    return m;
  }

  public setEnvironment(envTex: THREE.Texture): void {
    this.portScene.environment = envTex;
    this.portScene.environmentIntensity = 0.28;
    this.villageScene.environment = envTex;
    this.villageScene.environmentIntensity = 0.26;
  }

  public setPortCallbacks(cbs: ThreePortCallbacks): void {
    this.portCallbacks = cbs;
  }

  public setInteractive(interactive: boolean): void {
    this.portInteractive = interactive;
    this.portLabelLayer.hidden = !interactive;
  }

  public setAspect(aspect: number): void {
    this.aspect = Math.max(0.5, aspect);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.containerWidth = Math.max(1, this.host.clientWidth || window.innerWidth || 1280);
    this.containerHeight = Math.max(1, this.host.clientHeight || window.innerHeight || 720);
  }

  private ensureFloorTextures(): void {
    if (this.floorTexLoaded || this.disposed) return;
    this.floorTexLoaded = true;
    const loader = new THREE.TextureLoader();
    const loadTiled = (url: string, rx: number, ry: number, assign: (t: THREE.Texture) => void): void => {
      loader.load(url, (tex) => {
        if (this.disposed) {
          tex.dispose();
          return;
        }
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(rx, ry);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        this.texs.push(tex);
        assign(tex);
      });
    };
    loadTiled('./art/tex_sand.jpg', 5, 3, (t) => {
      this.sandTex = t;
      if (this.villageTheme === 'citadel' || this.villageTheme === 'lost') {
        this.villageFloorMat.map = t;
        this.villageFloorMat.needsUpdate = true;
      }
    });
    loadTiled('./art/tex_meadow.jpg', 5, 4, (t) => {
      this.meadowTex = t;
      if (this.villageTheme === 'forest') {
        this.villageFloorMat.map = t;
        this.villageFloorMat.needsUpdate = true;
      }
    });
  }

  private buildPortScene(): void {
    this.portScene.background = new THREE.Color(PORT_BG.seville);
    this.portScene.fog = new THREE.Fog(PORT_FOG.seville, 34, 88);

    this.portHemi = new THREE.HemisphereLight(0xfff5e0, 0x8b7b66, 0.72);
    this.portScene.add(this.portHemi);

    this.portSun = new THREE.DirectionalLight(0xffe9c4, 1.85);
    this.portSun.position.set(16, 26, 18);
    this.portSun.castShadow = true;
    this.portSun.shadow.mapSize.set(2048, 2048);
    this.portSun.shadow.camera.near = 2;
    this.portSun.shadow.camera.far = 70;
    this.portSun.shadow.camera.left = -22;
    this.portSun.shadow.camera.right = 22;
    this.portSun.shadow.camera.top = 18;
    this.portSun.shadow.camera.bottom = -18;
    this.portSun.shadow.bias = -0.0005;
    this.portScene.add(this.portSun);

    const rim = new THREE.DirectionalLight(0xbcd8ea, 0.42);
    rim.position.set(-18, 12, -16);
    this.portScene.add(rim);

    // Cobbled stone harbor quay promenade (west seawall at x=-10.2, south edge at z=7.8)
    const cobbleTex = createQuayCobbleTexture();
    this.texs.push(cobbleTex);
    this.portGroundMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd8cdb8,
        map: cobbleTex,
        roughness: 0.88,
        metalness: 0.04,
      }),
    );
    const quayDeck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(29.2, 1.2, 19.8)), this.portGroundMat);
    quayDeck.position.set(4.4, -0.6, -2.1);
    quayDeck.receiveShadow = true;
    this.portScene.add(quayDeck);

    // Raised stone seawall curbs along south, west, and north back parapet
    const wallMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x9e927c, roughness: 0.86, metalness: 0.06 }),
    );
    const curbSouth = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(29.2, 0.28, 0.65)), wallMat);
    curbSouth.position.set(4.4, 0.1, 7.6);
    curbSouth.castShadow = true;
    curbSouth.receiveShadow = true;
    this.portScene.add(curbSouth);

    const curbWest = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.65, 0.28, 19.8)), wallMat);
    curbWest.position.set(-10.1, 0.1, -2.1);
    curbWest.castShadow = true;
    curbWest.receiveShadow = true;
    this.portScene.add(curbWest);

    const parapetNorth = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(29.2, 0.8, 0.55)), wallMat);
    parapetNorth.position.set(4.4, 0.4, -11.7);
    parapetNorth.castShadow = true;
    parapetNorth.receiveShadow = true;
    this.portScene.add(parapetNorth);

    // Wooden pier jutting west from the seawall over open harbor water
    const woodMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x704c2c, roughness: 0.82, metalness: 0.05 }),
    );
    const pierDeck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(5.6, 0.22, 3.2)), woodMat);
    pierDeck.position.set(-12.6, 0.04, 2.6);
    pierDeck.castShadow = true;
    pierDeck.receiveShadow = true;
    this.portScene.add(pierDeck);
    for (const px of [-15.0, -13.2, -11.4]) {
      for (const pz of [1.2, 4.0]) {
        const post = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.15, 0.17, 1.85, 8)), woodMat);
        post.position.set(px, -0.35, pz);
        post.castShadow = true;
        this.portScene.add(post);
      }
    }

    // Animated sunlit harbor water plane
    this.portWaterMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x227082,
        roughness: 0.18,
        metalness: 0.32,
      }),
    );
    this.portWater = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(140, 120, 1, 1)), this.portWaterMat);
    this.portWater.rotation.x = -Math.PI / 2;
    this.portWater.position.set(-12, -0.55, 8);
    this.portWater.receiveShadow = true;
    this.portScene.add(this.portWater);

    // Bobbing sculpted 3D flagship moored cleanly alongside the south edge of the pier
    this.portShipPivot.position.set(-14.6, -0.35, 5.55);
    this.portShipPivot.rotation.y = Math.PI * 0.06;
    this.portShipPivot.scale.setScalar(0.84);
    this.buildDockedFlagship();
    this.portScene.add(this.portShipPivot);

    // Sculpted waterfront & perimeter lanterns (clear of central walking plaza)
    const lanternPostMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2b2824, roughness: 0.45, metalness: 0.72 }),
    );
    const lanternBrassMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc29c52, roughness: 0.36, metalness: 0.78 }),
    );
    const lanternGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffdf94,
        emissive: 0xffa838,
        emissiveIntensity: 1.4,
        roughness: 0.25,
      }),
    );
    const plinthGeo = this.trackGeo(new THREE.CylinderGeometry(0.16, 0.22, 0.35, 8));
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.06, 2.0, 8));
    const collarGeo = this.trackGeo(new THREE.CylinderGeometry(0.12, 0.12, 0.07, 8));
    const orbGeo = this.trackGeo(new THREE.SphereGeometry(0.16, 10, 8));
    const capGeo = this.trackGeo(new THREE.CylinderGeometry(0.08, 0.22, 0.1, 8));
    for (const [lx, lz] of [[-9.6, 0.2], [-9.6, 5.0], [-2.6, -4.6], [4.6, -4.6], [11.0, 5.6]]) {
      const plinth = new THREE.Mesh(plinthGeo, wallMat);
      plinth.position.set(lx, 0.175, lz);
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      const pole = new THREE.Mesh(poleGeo, lanternPostMat);
      pole.position.set(lx, 1.35, lz);
      pole.castShadow = true;
      const collar = new THREE.Mesh(collarGeo, lanternBrassMat);
      collar.position.set(lx, 2.34, lz);
      const orb = new THREE.Mesh(orbGeo, lanternGlowMat);
      orb.position.set(lx, 2.52, lz);
      const cap = new THREE.Mesh(capGeo, lanternPostMat);
      cap.position.set(lx, 2.71, lz);
      this.portScene.add(plinth, pole, collar, orb, cap);
    }

    // Glowing brass doorway threshold rings + 3D label anchors matching EuropeWaterfrontController
    const coords: Record<WaterfrontBuildingId, { x: number; z: number; anchorX?: number; anchorY: number; anchorZOff: number }> = {
      ship: { x: -11.4, z: 2.6, anchorX: -12.4, anchorY: 3.1, anchorZOff: 0.4 },
      outfit: { x: -6.0, z: -2.6, anchorY: 3.9, anchorZOff: -2.8 },
      palace: { x: 1.4, z: -3.8, anchorY: 5.2, anchorZOff: -3.4 },
      home: { x: 8.0, z: -0.8, anchorX: 7.8, anchorY: 3.8, anchorZOff: -3.0 },
      pub: { x: 12.6, z: 4.6, anchorX: 11.8, anchorY: 4.1, anchorZOff: -3.4 },
    };
    const ringGeo = this.trackGeo(new THREE.RingGeometry(0.82, 1.18, 32));
    ringGeo.rotateX(-Math.PI / 2);
    const innerDiscGeo = this.trackGeo(new THREE.CircleGeometry(0.84, 32));
    innerDiscGeo.rotateX(-Math.PI / 2);
    const innerDiscMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x241c12,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      }),
    );
    for (const id of Object.keys(coords) as WaterfrontBuildingId[]) {
      const c = coords[id];
      const disc = new THREE.Mesh(innerDiscGeo, innerDiscMat);
      disc.position.set(c.x, 0.03, c.z);
      this.portScene.add(disc);
      const mat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xffd966,
          transparent: true,
          opacity: 0.56,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.position.set(c.x, 0.045, c.z);
      this.portScene.add(mesh);
      this.portBuildingRings.set(id, { mesh, mat });
      this.portLabelAnchors.set(id, new THREE.Vector3(c.anchorX ?? c.x, c.anchorY, c.z + c.anchorZOff));
    }

    // Player group + ground compass ring
    const pRingGeo = this.trackGeo(new THREE.RingGeometry(0.55, 0.72, 28));
    pRingGeo.rotateX(-Math.PI / 2);
    this.portPlayerRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffe08a,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.portPlayerRing = new THREE.Mesh(pRingGeo, this.portPlayerRingMat);
    this.portPlayerRing.position.y = 0.05;
    this.portPlayerGroup.add(this.portPlayerRing);
    this.portScene.add(this.portPlayerGroup);

    this.portScene.add(this.portPropsGroup);
    void this.populatePortBuildings();
    this.ensurePortPlayerModel(this.portActiveEra);
  }

  private buildDockedFlagship(): void {
    const hullMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x5c371d, roughness: 0.72 }));
    const deckMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xa2794b, roughness: 0.84 }));
    const sailMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf5ecdb, roughness: 0.88, side: THREE.DoubleSide }));
    const flagMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xa6342a, roughness: 0.65 }));

    const hull = new THREE.Mesh(
      this.trackGeo(createLoftedHullGeometry({ length: 6.4, beam: 2.3, depth: 1.05, sternWidth: 0.78, bowSharpness: 0.8 })),
      hullMat,
    );
    hull.castShadow = true;
    hull.receiveShadow = true;
    const deck = new THREE.Mesh(
      this.trackGeo(createLoftedHullGeometry({ length: 5.8, beam: 1.9, depth: 0.14, sternWidth: 0.78, bowSharpness: 0.75 })),
      deckMat,
    );
    deck.position.y = 1.02;
    const mast = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.11, 0.16, 5.2, 8)), hullMat);
    mast.position.set(0.3, 3.5, 0);
    mast.castShadow = true;
    const sail = new THREE.Mesh(this.trackGeo(createBillowingSailGeometry(3.2, 2.3, 0.7)), sailMat);
    sail.position.set(0.5, 3.5, 0);
    sail.castShadow = true;
    const crossV = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.08, 1.0, 0.24)), flagMat);
    crossV.position.set(1.2, 3.5, 0);
    const crossH = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.08, 0.24, 0.9)), flagMat);
    crossH.position.set(1.2, 3.62, 0);
    this.portShipPivot.add(hull, deck, mast, sail, crossV, crossH);
  }

  private async populatePortBuildings(): Promise<void> {
    const specs: Array<{ url: string; x: number; z: number; rotY: number; scale: number; tint?: number }> = [
      { url: './models/bld_market.glb', x: -6.0, z: -5.8, rotY: 0.16, scale: 2.1 },
      { url: './models/bld_palace.glb', x: 1.4, z: -7.2, rotY: 0.0, scale: 1.92 },
      { url: './models/bld_home.glb', x: 7.8, z: -4.2, rotY: -0.22, scale: 2.45 },
      { url: './models/bld_tavern.glb', x: 12.1, z: 2.0, rotY: -0.52, scale: 2.15 },
      { url: './models/bld_tower.glb', x: -8.8, z: -7.6, rotY: 0.38, scale: 1.85 },
      { url: './models/prop_trees_a.glb', x: -7.6, z: -9.8, rotY: 0.5, scale: 1.75 },
      { url: './models/prop_trees_b.glb', x: -2.2, z: -9.6, rotY: 0.9, scale: 1.85 },
      { url: './models/prop_trees_b.glb', x: 4.8, z: -9.4, rotY: 1.4, scale: 1.75 },
      { url: './models/prop_trees_a.glb', x: 12.8, z: -6.6, rotY: 2.1, scale: 1.85 },
      { url: './models/prop_trees_b.glb', x: 10.0, z: -9.2, rotY: 1.1, scale: 1.7 },
    ];
    for (const s of specs) {
      try {
        const gltf = await loadGltfCached(s.url);
        if (this.disposed) return;
        const { root, clonedMaterials } = cloneStaticGltf(gltf, s.tint !== undefined ? { tintHex: s.tint } : undefined);
        root.position.set(s.x, 0, s.z);
        root.rotation.y = s.rotY;
        root.scale.setScalar(s.scale);
        this.clonedPropMats.push(...clonedMaterials);
        this.portPropsGroup.add(root);
      } catch {
        // Skip gracefully if a prop fails to load
      }
    }
  }

  private ensurePortPlayerModel(era: CharacterEra): void {
    if (this.disposed) return;
    const cached = this.portPlayerModels.get(era);
    if (cached) {
      for (const [k, m] of this.portPlayerModels.entries()) {
        m.root.visible = k === this.portActiveEra;
      }
      return;
    }
    if (this.portPlayerReq.has(era)) return;
    this.portPlayerReq.add(era);

    void loadGltfCached(EXPLORER_MODELS[era])
      .then((gltf) => {
        if (this.disposed) return;
        const inst = new RiggedCharacterInstance(gltf, { role: 'explorer', scale: 0.96 });
        inst.root.visible = this.portActiveEra === era;
        this.portPlayerGroup.add(inst.root);
        this.portPlayerModels.set(era, inst);
      })
      .catch(() => {
        if (!this.disposed) this.portPlayerReq.delete(era);
      });
  }

  private buildVillageScene(): void {
    this.villageScene.background = new THREE.Color(VILLAGE_BG.forest);
    this.villageScene.fog = new THREE.Fog(VILLAGE_BG.forest, 36, 92);

    this.villageHemi = new THREE.HemisphereLight(0xfff1d4, 0x5c4f3d, 0.72);
    this.villageScene.add(this.villageHemi);

    this.villageSun = new THREE.DirectionalLight(0xffe4b8, 1.75);
    this.villageSun.position.set(14, 24, 16);
    this.villageSun.castShadow = true;
    this.villageSun.shadow.mapSize.set(2048, 2048);
    this.villageSun.shadow.camera.near = 2;
    this.villageSun.shadow.camera.far = 70;
    this.villageSun.shadow.camera.left = -20;
    this.villageSun.shadow.camera.right = 20;
    this.villageSun.shadow.camera.top = 18;
    this.villageSun.shadow.camera.bottom = -18;
    this.villageSun.shadow.bias = -0.0005;
    this.villageScene.add(this.villageSun);

    const fill = new THREE.DirectionalLight(0xa4c4df, 0.36);
    fill.position.set(-16, 12, -16);
    this.villageScene.add(fill);

    // Wide ground plane
    this.villageFloorMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb99d6f, roughness: 0.92, metalness: 0.02 }),
    );
    const ground = new THREE.Mesh(this.trackGeo(new THREE.CircleGeometry(36, 48)), this.villageFloorMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.villageScene.add(ground);

    // Inner packed ceremonial stone/earth plaza circle
    const plazaMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd0bc96, roughness: 0.88, metalness: 0.04 }),
    );
    const plaza = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(11.6, 12.2, 0.08, 40)), plazaMat);
    plaza.position.y = 0.02;
    plaza.receiveShadow = true;
    this.villageScene.add(plaza);

    // Stepped circular Chief Dais at (0, 0)
    const daisMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x9b8e78, roughness: 0.8, metalness: 0.08 }),
    );
    const dais1 = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(2.6, 2.9, 0.16, 32)), daisMat);
    dais1.position.y = 0.08;
    dais1.castShadow = true;
    dais1.receiveShadow = true;
    const dais2 = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(1.9, 2.1, 0.16, 32)), daisMat);
    dais2.position.y = 0.22;
    dais2.castShadow = true;
    dais2.receiveShadow = true;
    this.villageScene.add(dais1, dais2);

    // Animated dais aura ring
    const dRingGeo = this.trackGeo(new THREE.RingGeometry(2.65, 3.05, 44));
    dRingGeo.rotateX(-Math.PI / 2);
    this.villageDaisRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf4cf6e,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.villageDaisRing = new THREE.Mesh(dRingGeo, this.villageDaisRingMat);
    this.villageDaisRing.position.y = 0.09;
    this.villageScene.add(this.villageDaisRing);

    // 4 flickering fire braziers + subtle ember particles
    const bowlMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3b3530, roughness: 0.65, metalness: 0.5 }),
    );
    const fireMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffb84c,
        emissive: 0xff7020,
        emissiveIntensity: 1.8,
        roughness: 0.3,
      }),
    );
    const emberGeo = this.trackGeo(new THREE.SphereGeometry(0.06, 6, 5));
    const emberMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0xffc864, transparent: true, opacity: 0.85 }),
    );

    const brazierPos: Array<[number, number]> = [[-6.8, -5.6], [6.8, -5.6], [-7.2, 6.2], [7.2, 6.2]];
    for (const [bx, bz] of brazierPos) {
      const stand = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.32, 0.42, 0.95, 8)), bowlMat);
      stand.position.set(bx, 0.475, bz);
      stand.castShadow = true;
      const flame = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.28, 0.58, 7)), fireMat);
      flame.position.set(bx, 1.18, bz);
      const pt = new THREE.PointLight(0xff9c3e, 5.5, 14, 1.6);
      pt.position.set(bx, 1.65, bz);
      this.villageBrazierLights.push(pt);
      this.villageScene.add(stand, flame, pt);

      for (let i = 0; i < 4; i++) {
        const m = new THREE.Mesh(emberGeo, emberMat);
        m.position.set(bx, 1.3 + i * 0.4, bz);
        this.villageScene.add(m);
        this.villageEmbers.push({
          mesh: m,
          bx,
          bz,
          phase: Math.random() * Math.PI * 2,
          speed: 0.9 + Math.random() * 0.7,
        });
      }
    }

    // Shared NPC HP bar / ring geometries
    this.villageNpcRingGeo = this.trackGeo(new THREE.RingGeometry(0.55, 0.72, 24));
    this.villageNpcRingGeo.rotateX(-Math.PI / 2);
    this.villageHpBgGeo = this.trackGeo(new THREE.PlaneGeometry(0.88, 0.12));
    this.villageHpBgMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x1a1410, side: THREE.DoubleSide }));
    this.villageHpFillGeo = this.trackGeo(new THREE.PlaneGeometry(0.82, 0.08));

    // Pooled 3D expanding flash rings
    const fGeo = this.trackGeo(new THREE.RingGeometry(0.65, 1.0, 32));
    fGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 12; i++) {
      const mat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xffd060,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      const mesh = new THREE.Mesh(fGeo, mat);
      mesh.visible = false;
      this.villageFlashGroup.add(mesh);
      this.villageFlashPool.push({ mesh, mat });
    }

    // Player group + golden ring
    const pRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffe08a,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.villagePlayerRingMat = pRingMat;
    this.villagePlayerRing = new THREE.Mesh(this.villageNpcRingGeo, pRingMat);
    this.villagePlayerRing.position.y = 0.05;
    this.villagePlayerGroup.add(this.villagePlayerRing);

    this.villageScene.add(
      this.villageArchGroup,
      this.villageNpcGroup,
      this.villagePlayerGroup,
      this.villageFlashGroup,
    );
  }

  private clearVillageArch(): void {
    while (this.villageArchGroup.children.length > 0) {
      this.villageArchGroup.remove(this.villageArchGroup.children[0]);
    }
  }

  private async ensureVillageTheme(theme: VillageTheme): Promise<void> {
    if (this.villageBuiltTheme === theme) return;
    this.villageBuiltTheme = theme;
    this.villageTheme = theme;
    const token = ++this.villageThemeToken;

    const bg = VILLAGE_BG[theme];
    this.villageScene.background = new THREE.Color(bg);
    if (this.villageScene.fog instanceof THREE.Fog) {
      this.villageScene.fog.color.setHex(bg);
    }
    if (theme === 'forest') {
      this.villageFloorMat.color.setHex(0xb99d6f);
      if (this.meadowTex) {
        this.villageFloorMat.map = this.meadowTex;
        this.villageFloorMat.needsUpdate = true;
      }
    } else if (theme === 'citadel') {
      this.villageFloorMat.color.setHex(0xd6c6a8);
      if (this.sandTex) {
        this.villageFloorMat.map = this.sandTex;
        this.villageFloorMat.needsUpdate = true;
      }
    } else {
      this.villageFloorMat.color.setHex(0xd8c38c);
      if (this.sandTex) {
        this.villageFloorMat.map = this.sandTex;
        this.villageFloorMat.needsUpdate = true;
      }
    }

    this.clearVillageArch();
    const specs: Array<{ url: string; x: number; z: number; rotY: number; scale: number; tint?: number }> = [];

    if (theme === 'forest') {
      specs.push(
        { url: './models/bld_lodge.glb', x: 0, z: -13.2, rotY: 0, scale: 2.8 },
        { url: './models/bld_home.glb', x: -9.8, z: -9.2, rotY: 0.65, scale: 2.5 },
        { url: './models/bld_home.glb', x: 9.8, z: -9.2, rotY: -0.65, scale: 2.5 },
        { url: './models/bld_home.glb', x: -12.6, z: -2.0, rotY: 1.25, scale: 2.35 },
        { url: './models/bld_home.glb', x: 12.6, z: -2.0, rotY: -1.25, scale: 2.35 },
        { url: './models/prop_fence.glb', x: -5.4, z: -11.4, rotY: 0.25, scale: 1.85 },
        { url: './models/prop_fence.glb', x: 5.4, z: -11.4, rotY: -0.25, scale: 1.85 },
        { url: './models/prop_trees_a.glb', x: -14.8, z: -8.6, rotY: 0.4, scale: 2.3 },
        { url: './models/prop_trees_b.glb', x: 14.8, z: -8.6, rotY: 1.8, scale: 2.3 },
        { url: './models/prop_trees_a.glb', x: -15.4, z: 3.6, rotY: 2.3, scale: 2.0 },
        { url: './models/prop_trees_b.glb', x: 15.4, z: 3.6, rotY: 0.9, scale: 2.0 },
        { url: './models/prop_trees_a.glb', x: -5.6, z: -14.8, rotY: 1.1, scale: 2.2 },
        { url: './models/prop_trees_b.glb', x: 5.6, z: -14.8, rotY: 2.6, scale: 2.2 },
      );
    } else if (theme === 'citadel') {
      specs.push(
        { url: './models/bld_palace.glb', x: 0, z: -14.2, rotY: 0, scale: 2.65, tint: 0xdcc49c },
        { url: './models/bld_tower.glb', x: -9.8, z: -10.8, rotY: 0.5, scale: 2.25, tint: 0xdcc49c },
        { url: './models/bld_tower.glb', x: 9.8, z: -10.8, rotY: -0.5, scale: 2.25, tint: 0xdcc49c },
        { url: './models/prop_wall.glb', x: -5.2, z: -11.8, rotY: 0.15, scale: 2.1, tint: 0xdcc49c },
        { url: './models/prop_wall.glb', x: 5.2, z: -11.8, rotY: -0.15, scale: 2.1, tint: 0xdcc49c },
        { url: './models/prop_wall.glb', x: -13.0, z: -4.2, rotY: 1.35, scale: 2.1, tint: 0xdcc49c },
        { url: './models/prop_wall.glb', x: 13.0, z: -4.2, rotY: -1.35, scale: 2.1, tint: 0xdcc49c },
        { url: './models/prop_trees_b.glb', x: -15.2, z: -9.4, rotY: 0.5, scale: 2.0 },
        { url: './models/prop_trees_b.glb', x: 15.2, z: -9.4, rotY: 1.6, scale: 2.0 },
      );
    } else {
      specs.push(
        { url: './models/bld_palace.glb', x: 0, z: -14.0, rotY: 0, scale: 2.75, tint: 0xf4cf68 },
        { url: './models/bld_tower.glb', x: -10.2, z: -9.6, rotY: 0.5, scale: 2.4, tint: 0xf4cf68 },
        { url: './models/bld_tower.glb', x: 10.2, z: -9.6, rotY: -0.5, scale: 2.4, tint: 0xf4cf68 },
        { url: './models/prop_wall.glb', x: -5.5, z: -11.8, rotY: 0.15, scale: 2.1, tint: 0x3ec0b8 },
        { url: './models/prop_wall.glb', x: 5.5, z: -11.8, rotY: -0.15, scale: 2.1, tint: 0x3ec0b8 },
        { url: './models/prop_trees_a.glb', x: -14.6, z: -4.2, rotY: 0.9, scale: 2.1, tint: 0x62d6c4 },
        { url: './models/prop_trees_a.glb', x: 14.6, z: -4.2, rotY: 2.2, scale: 2.1, tint: 0x62d6c4 },
      );
    }

    for (const s of specs) {
      try {
        const gltf = await loadGltfCached(s.url);
        if (this.disposed || token !== this.villageThemeToken) return;
        const { root, clonedMaterials } = cloneStaticGltf(gltf, s.tint !== undefined ? { tintHex: s.tint } : undefined);
        root.position.set(s.x, 0, s.z);
        root.rotation.y = s.rotY;
        root.scale.setScalar(s.scale);
        this.clonedPropMats.push(...clonedMaterials);
        this.villageArchGroup.add(root);
      } catch {
        // Ignore single missing prop
      }
    }
  }

  private ensureVillagePlayerModel(era: CharacterEra): void {
    if (this.disposed) return;
    const cached = this.villagePlayerModels.get(era);
    if (cached) {
      for (const [k, m] of this.villagePlayerModels.entries()) {
        m.root.visible = k === this.villageActiveEra;
      }
      return;
    }
    if (this.villagePlayerReq.has(era)) return;
    this.villagePlayerReq.add(era);

    void loadGltfCached(EXPLORER_MODELS[era])
      .then((gltf) => {
        if (this.disposed) return;
        const inst = new RiggedCharacterInstance(gltf, { role: 'explorer', scale: 0.92 });
        inst.root.visible = this.villageActiveEra === era;
        this.villagePlayerGroup.add(inst.root);
        this.villagePlayerModels.set(era, inst);
      })
      .catch(() => {
        if (!this.disposed) this.villagePlayerReq.delete(era);
      });
  }

  private ensureVillageNpc(agent: VillageAgent): PooledNpc {
    const existing = this.villageNpcs.get(agent.id);
    if (existing && existing.kind === agent.kind) return existing;
    if (existing) {
      existing.char?.dispose();
      this.villageNpcGroup.remove(existing.wrapper);
      this.villageNpcs.delete(agent.id);
    }

    const wrapper = new THREE.Group();
    const ringMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: agent.kind === 'chief' ? 0xf6cf66 : 0xff5a42,
        transparent: true,
        opacity: agent.kind === 'chief' ? 0.72 : 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const ring = new THREE.Mesh(this.villageNpcRingGeo, ringMat);
    ring.position.y = 0.04;
    wrapper.add(ring);

    const hpGroup = new THREE.Group();
    hpGroup.visible = false;
    hpGroup.position.set(0, 2.35, 0);
    const hpBg = new THREE.Mesh(this.villageHpBgGeo, this.villageHpBgMat);
    const hpFillMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xe64a34, side: THREE.DoubleSide }));
    const hpFill = new THREE.Mesh(this.villageHpFillGeo, hpFillMat);
    hpFill.position.z = 0.01;
    hpGroup.add(hpBg, hpFill);
    wrapper.add(hpGroup);

    this.villageNpcGroup.add(wrapper);

    const npc: PooledNpc = {
      id: agent.id,
      kind: agent.kind,
      wrapper,
      ring,
      ringMat,
      hpGroup,
      hpFill,
      char: null,
      loading: true,
      lastHp: agent.hp,
      lastState: agent.state,
      yaw: agent.headingRad,
    };
    this.villageNpcs.set(agent.id, npc);

    const url =
      agent.kind === 'chief'
        ? './models/char_mage.glb'
        : agent.kind === 'warrior'
          ? './models/char_barbarian.glb'
          : './models/char_rogue.glb';
    const role: CharacterRole = agent.kind;
    const scale = agent.kind === 'chief' ? 1.02 : agent.kind === 'warrior' ? 0.90 : 0.84;

    void loadGltfCached(url)
      .then((gltf) => {
        npc.loading = false;
        if (this.disposed || this.villageNpcs.get(agent.id) !== npc) return;
        const inst = new RiggedCharacterInstance(gltf, { role, scale });
        npc.char = inst;
        npc.wrapper.add(inst.root);
        if (agent.state === 'down') {
          inst.setState('death');
        }
      })
      .catch(() => {
        npc.loading = false;
      });

    return npc;
  }

  public updateWaterfront(state: WaterfrontState, elapsed: number, interactive: boolean): void {
    this.ensureFloorTextures();
    const dt = Math.min(0.1, Math.max(0.001, elapsed - this.lastElapsed));
    this.lastElapsed = elapsed;

    const theme: PortTheme = state.theme ?? 'seville';
    if (theme !== this.portTheme) {
      this.portTheme = theme;
      this.portScene.background = new THREE.Color(PORT_BG[theme]);
      if (this.portScene.fog instanceof THREE.Fog) {
        this.portScene.fog.color.setHex(PORT_FOG[theme]);
      }
      if (theme === 'london') {
        this.portSun.color.setHex(0xffe0b2);
        this.portSun.intensity = 1.45;
        this.portWaterMat.color.setHex(0x284e5c);
        this.portGroundMat.color.setHex(0xaab0b4);
      } else if (theme === 'zanzibar') {
        this.portSun.color.setHex(0xfff0cc);
        this.portSun.intensity = 1.95;
        this.portWaterMat.color.setHex(0x1f8290);
        this.portGroundMat.color.setHex(0xe0d2b6);
      } else {
        this.portSun.color.setHex(0xffe9c4);
        this.portSun.intensity = 1.85;
        this.portWaterMat.color.setHex(0x227082);
        this.portGroundMat.color.setHex(0xd8cdb8);
      }
    }

    const era: CharacterEra =
      theme === 'london' ? 'before-the-ice' : theme === 'zanzibar' ? 'livingstone' : 'columbus';
    if (era !== this.portActiveEra) {
      this.portActiveEra = era;
    }
    this.ensurePortPlayerModel(era);

    // Animate docked flagship & harbor water
    this.portShipPivot.position.y = -0.35 + Math.sin(elapsed * 1.4) * 0.12;
    this.portShipPivot.rotation.z = Math.sin(elapsed * 1.1) * 0.032;
    this.portShipPivot.rotation.x = Math.cos(elapsed * 0.9) * 0.02;

    // Move & animate player explorer (KayKit forward is +Z -> yaw = atan2(dx, dz))
    const dx = state.playerX - this.portLastX;
    const dz = state.playerZ - this.portLastZ;
    const moving = (state.playerTargetX !== null && state.playerTargetZ !== null) || Math.hypot(dx, dz) > 0.004;
    this.portLastX = state.playerX;
    this.portLastZ = state.playerZ;

    const targetYaw = Math.atan2(Math.cos(state.playerHeadingRad), Math.sin(state.playerHeadingRad));
    this.portPlayerYaw = angleLerp(this.portPlayerYaw, targetYaw, 1 - Math.exp(-12 * dt));
    this.portPlayerGroup.position.set(state.playerX, 0.0, state.playerZ);
    const activePlayer = this.portPlayerModels.get(this.portActiveEra);
    if (activePlayer) {
      activePlayer.root.rotation.y = this.portPlayerYaw;
      activePlayer.setState(moving ? 'walk' : 'idle');
      activePlayer.update(dt);
    }
    const pScale = 1.0 + 0.08 * Math.sin(elapsed * 3.0);
    this.portPlayerRing.scale.set(pScale, 1, pScale);

    // Update doorway threshold rings
    for (const b of state.buildings) {
      const entry = this.portBuildingRings.get(b.id);
      if (!entry) continue;
      const isNear = state.nearbyBuilding === b.id;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.5);
      entry.mat.opacity = isNear ? 0.92 : 0.56 + 0.14 * pulse;
      entry.mat.color.setHex(isNear ? 0xffe896 : 0xffd966);
      const s = isNear ? 1.15 + 0.08 * pulse : 1.0;
      entry.mesh.scale.set(s, 1, s);
    }

    // Widened diorama camera framing entire quay, pier, flagship, and roofs cleanly below HUD
    this.camera.position.set(state.playerX * 0.12 - 0.6, 17.2, 26.8);
    this.camera.lookAt(state.playerX * 0.15 - 0.6, 0.8, -1.6);
    this.camera.updateMatrixWorld();

    // Update projected safe-DOM building nameplate pills (clamped inside viewport & clear of HUD)
    this.setInteractive(interactive);
    if (interactive) {
      const sig = `${theme}|${state.nearbyBuilding ?? ''}|${state.buildings.map((b) => b.label).join(',')}`;
      const updateText = sig !== this.portLastLabelSig;
      if (updateText) this.portLastLabelSig = sig;
      for (const b of state.buildings) {
        const btn = this.portLabelBtns.get(b.id);
        const anchor = this.portLabelAnchors.get(b.id);
        if (!btn || !anchor) continue;
        this.projVec.copy(anchor).project(this.camera);
        const rawX = (this.projVec.x * 0.5 + 0.5) * this.containerWidth;
        const rawY = (-this.projVec.y * 0.5 + 0.5) * this.containerHeight;
        const sx = Math.max(82, Math.min(this.containerWidth - 82, rawX));
        const sy = Math.max(76, Math.min(this.containerHeight - 108, rawY));
        btn.style.left = `${sx.toFixed(1)}px`;
        btn.style.top = `${sy.toFixed(1)}px`;
        if (updateText) {
          const isNear = state.nearbyBuilding === b.id;
          const title = this.portLabelTitles.get(b.id);
          const sub = this.portLabelSubs.get(b.id);
          if (title) title.textContent = b.label;
          if (sub) {
            if (isNear) {
              sub.textContent = b.id === 'ship' ? 'E / Enter to Sail' : 'E / Enter';
              sub.hidden = false;
            } else {
              sub.hidden = true;
            }
          }
          btn.classList.toggle('is-near', isNear);
        }
      }
    }
  }

  public updateVillage(state: VillageInteriorState, episodeId: EpisodeId, elapsed: number): void {
    this.ensureFloorTextures();
    const dt = Math.min(0.1, Math.max(0.001, elapsed - this.lastElapsed));
    this.lastElapsed = elapsed;

    this.portLabelLayer.hidden = true;

    const theme = themeForPropStyle(state.propStyle);
    void this.ensureVillageTheme(theme);

    const era = normalizeCharacterEra(episodeId);
    this.villageActiveEra = era;
    this.ensureVillagePlayerModel(era);

    // Dais glow state
    const daisPulse = 0.5 + 0.5 * Math.sin(elapsed * (state.inCombat ? 5.5 : 2.4));
    if (state.inCombat) {
      this.villageDaisRingMat.color.setHex(0xe84836);
      this.villageDaisRingMat.opacity = 0.55 + 0.35 * daisPulse;
    } else if (state.amazementActive) {
      this.villageDaisRingMat.color.setHex(0x56eaf0);
      this.villageDaisRingMat.opacity = 0.58 + 0.32 * daisPulse;
    } else if (state.nearChief) {
      this.villageDaisRingMat.color.setHex(0x6ce29e);
      this.villageDaisRingMat.opacity = 0.62 + 0.28 * daisPulse;
    } else {
      this.villageDaisRingMat.color.setHex(0xf4cf6e);
      this.villageDaisRingMat.opacity = 0.36 + 0.16 * daisPulse;
    }

    // Flicker braziers & rise embers
    for (let i = 0; i < this.villageBrazierLights.length; i++) {
      this.villageBrazierLights[i].intensity = 4.6 + Math.sin(elapsed * 9.0 + i * 2.1) * 1.1;
    }
    for (const e of this.villageEmbers) {
      const t = (elapsed * e.speed + e.phase) % 1.0;
      e.mesh.position.set(
        e.bx + Math.sin(elapsed * 3.0 + e.phase) * 0.28,
        1.25 + t * 1.65,
        e.bz + Math.cos(elapsed * 2.5 + e.phase) * 0.28,
      );
      e.mesh.scale.setScalar(1.0 - t * 0.65);
    }

    // Prune stale pooled NPCs
    this.liveIds.clear();
    for (const a of state.agents) this.liveIds.add(a.id);
    for (const [id, npc] of this.villageNpcs.entries()) {
      if (!this.liveIds.has(id)) {
        npc.char?.dispose();
        this.villageNpcGroup.remove(npc.wrapper);
        this.villageNpcs.delete(id);
      }
    }

    const justAmazed = state.amazementActive && !this.villageLastAmazed;
    this.villageLastAmazed = state.amazementActive;

    // Update all NPCs
    for (const agent of state.agents) {
      const npc = this.ensureVillageNpc(agent);
      const isDown = agent.state === 'down';
      const isHostile = agent.state === 'hostile';
      const speed = Math.hypot(agent.vx, agent.vz);

      npc.wrapper.position.set(agent.x, agent.kind === 'chief' ? 0.30 : 0.0, agent.z);

      let targetYaw = npc.yaw;
      if (!isDown) {
        if (speed > 0.12) {
          targetYaw = Math.atan2(agent.vx, agent.vz);
        } else if (agent.kind === 'chief') {
          targetYaw = Math.atan2(state.playerX - agent.x, state.playerZ - agent.z);
        }
      }
      npc.yaw = angleLerp(npc.yaw, targetYaw, 1 - Math.exp(-10 * dt));

      if (npc.char) {
        npc.char.root.rotation.y = npc.yaw;
        if (isDown) {
          npc.char.setState('death');
        } else {
          if (agent.hp < npc.lastHp) {
            npc.char.triggerOneShot('hit');
          } else if (justAmazed && agent.kind !== 'warrior') {
            npc.char.triggerOneShot('cheer');
          } else if (agent.kind === 'chief' && state.nearChief && npc.lastState !== 'approach') {
            npc.char.triggerOneShot('interact');
          }
          if (isHostile && speed > 0.4) npc.char.setState('run');
          else if (agent.state === 'flee' && speed > 0.3) npc.char.setState('run');
          else if (speed > 0.15) npc.char.setState('walk');
          else npc.char.setState('idle');
        }
        npc.char.update(dt);
      }

      npc.lastHp = agent.hp;
      npc.lastState = agent.state;

      // Ground ring
      if (isDown) {
        npc.ringMat.opacity = 0;
      } else if (agent.kind === 'chief') {
        npc.ringMat.color.setHex(state.nearChief ? 0x6ce29e : 0xf6cf66);
        npc.ringMat.opacity = state.nearChief ? 0.92 : 0.65;
      } else if (isHostile) {
        npc.ringMat.color.setHex(0xff4a36);
        npc.ringMat.opacity = 0.65 + 0.3 * daisPulse;
      } else if (state.amazementActive) {
        npc.ringMat.color.setHex(0x56eaf0);
        npc.ringMat.opacity = 0.62;
      } else {
        npc.ringMat.opacity = 0;
      }

      // Damaged live warrior HP bar
      const showHp = agent.kind === 'warrior' && !isDown && agent.hp < agent.maxHp;
      npc.hpGroup.visible = showHp;
      if (showHp) {
        const pct = Math.max(0.05, Math.min(1, agent.hp / Math.max(1, agent.maxHp)));
        npc.hpFill.scale.x = pct;
        npc.hpFill.position.x = -0.41 * (1 - pct);
        npc.hpGroup.quaternion.copy(this.camera.quaternion);
      }
    }

    // Update player explorer
    const pdx = state.playerX - this.villageLastX;
    const pdz = state.playerZ - this.villageLastZ;
    const pMoving =
      (state.playerTargetX !== null && state.playerTargetZ !== null) || Math.hypot(pdx, pdz) > 0.004;
    this.villageLastX = state.playerX;
    this.villageLastZ = state.playerZ;
    const pTargetYaw = Math.atan2(Math.cos(state.playerHeadingRad), Math.sin(state.playerHeadingRad));
    this.villagePlayerYaw = angleLerp(this.villagePlayerYaw, pTargetYaw, 1 - Math.exp(-12 * dt));
    const playerOnDais = Math.hypot(state.playerX, state.playerZ) < 2.2;
    this.villagePlayerGroup.position.set(state.playerX, playerOnDais ? 0.30 : 0.0, state.playerZ);

    const vPlayer = this.villagePlayerModels.get(this.villageActiveEra);
    if (vPlayer) {
      vPlayer.root.rotation.y = this.villagePlayerYaw;
      if (state.flashes.length > this.villageLastFlashCount && state.inCombat) {
        vPlayer.triggerOneShot('attack');
      }
      vPlayer.setState(pMoving ? (state.inCombat ? 'run' : 'walk') : 'idle');
      vPlayer.update(dt);
    }
    this.villageLastFlashCount = state.flashes.length;
    this.villagePlayerRingMat.color.setHex(state.inCombat ? 0xff785a : 0xffe08a);

    // Expanding 3D combat / alarm / amaze / gift flash rings
    for (let i = 0; i < this.villageFlashPool.length; i++) {
      const slot = this.villageFlashPool[i];
      const f = state.flashes[i];
      if (!f) {
        slot.mesh.visible = false;
        continue;
      }
      const t = Math.min(1, Math.max(0, f.age / Math.max(0.05, f.duration)));
      slot.mesh.visible = true;
      slot.mesh.position.set(f.x, 0.14, f.z);
      slot.mesh.scale.setScalar(0.5 + t * 2.8);
      slot.mat.color.setHex(FLASH_COLORS[f.kind]);
      slot.mat.opacity = (1 - t) * 0.9;
    }

    // Elevated diorama-angle camera framing the entire courtyard & south Explorer cleanly
    this.camera.position.set(state.playerX * 0.15, 16.4, 24.4 + state.playerZ * 0.22);
    this.camera.lookAt(state.playerX * 0.2, 0.5, state.playerZ * 0.15 - 0.6);
    this.camera.updateMatrixWorld();
  }

  public pickFloorPoint(ndcX: number, ndcY: number, mode: ActiveSceneMode): { x: number; z: number } | null {
    if (mode === 'overworld') return null;
    this.pointerNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    if (!this.raycaster.ray.intersectPlane(this.pickPlane, this.pickHit)) return null;
    return { x: this.pickHit.x, z: this.pickHit.z };
  }

  public render(renderer: THREE.WebGLRenderer, mode: ActiveSceneMode): void {
    if (mode === 'europe') {
      renderer.setRenderTarget(null);
      renderer.render(this.portScene, this.camera);
    } else if (mode === 'village') {
      renderer.setRenderTarget(null);
      renderer.render(this.villageScene, this.camera);
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const m of this.portPlayerModels.values()) m.dispose();
    for (const m of this.villagePlayerModels.values()) m.dispose();
    for (const npc of this.villageNpcs.values()) npc.char?.dispose();
    this.portPlayerModels.clear();
    this.villagePlayerModels.clear();
    this.villageNpcs.clear();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    for (const m of this.clonedPropMats) m.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
    this.texs.length = 0;
    this.clonedPropMats.length = 0;
    this.portLabelLayer.remove();
  }
}
