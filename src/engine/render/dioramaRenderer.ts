import * as THREE from 'three';
import { CHUNK_SIZE } from '../types.ts';
import type {
  ActiveSceneMode,
  ExpeditionState,
  GameDefinition,
  VillageInteriorState,
  WaterfrontState,
  WorldQueryLike,
} from '../types.ts';
import { DioramaCameraController } from './camera.ts';
import { OCEAN_BASE_Y, buildChunkGeometry } from './chunkMesh.ts';
import { InteriorDioramaRenderer } from './interiorRenderer.ts';
import { PALETTE } from './palette.ts';
import { PartyMesh } from './partyMesh.ts';
import { WorldProps } from './props.ts';
import { SonarOverlay } from './sonarOverlay.ts';
import type { SonarBearingHint, SonarEcho, SonarPulseState } from '../sim/fieldOps.ts';

export interface DioramaRendererOptions {
  fogEnabled?: boolean;
  month?: number;
}

/** Procedural subtle cartographic ocean wave/parchment wash texture. */
function createOceanTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = PALETTE.OCEAN_BASE_CANVAS_A;
    ctx.fillRect(0, 0, size, size);

    // Soft overlapping wash bands like hand-tinted watercolor oceans
    ctx.strokeStyle = 'rgba(135, 195, 205, 0.12)';
    ctx.lineWidth = 2;
    for (let y = 8; y < size; y += 16) {
      ctx.beginPath();
      for (let x = 0; x <= size; x += 8) {
        const wave = Math.sin((x / size) * Math.PI * 4 + y * 0.25) * 3.2;
        if (x === 0) ctx.moveTo(x, y + wave);
        else ctx.lineTo(x, y + wave);
      }
      ctx.stroke();
    }

    // Subtle secondary diagonal stipple/wash
    ctx.fillStyle = 'rgba(255, 245, 220, 0.04)';
    for (let i = 0; i < 420; i++) {
      const px = ((i * 73) % size);
      const py = ((i * 137) % size);
      const r = (i % 3) + 1;
      ctx.fillRect(px, py, r, r);
    }

    // Very faint cartographic cross-hatching lines
    ctx.strokeStyle = 'rgba(220, 205, 168, 0.05)';
    ctx.lineWidth = 1;
    for (let i = 0; i < size; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Procedural ornate brass-and-ink compass rose medallion texture. */
function createCompassRoseTexture(): THREE.CanvasTexture {
  const size = 256;
  const cx = size / 2;
  const cy = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Outer brass circles
    ctx.strokeStyle = 'rgba(227, 190, 96, 0.65)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 98, 0, Math.PI * 2);
    ctx.stroke();

    // 16 fine rhumb ticks
    ctx.strokeStyle = 'rgba(227, 190, 96, 0.35)';
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 40, cy + Math.sin(a) * 40);
      ctx.lineTo(cx + Math.cos(a) * 116, cy + Math.sin(a) * 116);
      ctx.stroke();
    }

    // 4 intercardinal points
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.fillStyle = 'rgba(180, 138, 66, 0.65)';
      ctx.beginPath();
      ctx.moveTo(0, -76);
      ctx.lineTo(13, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(92, 66, 30, 0.72)';
      ctx.beginPath();
      ctx.moveTo(0, -76);
      ctx.lineTo(-13, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 4 cardinal points (North tipped vermilion)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.fillStyle = i === 0 ? 'rgba(194, 84, 50, 0.88)' : 'rgba(232, 200, 118, 0.82)';
      ctx.beginPath();
      ctx.moveTo(0, -104);
      ctx.lineTo(17, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(105, 76, 32, 0.85)';
      ctx.beginPath();
      ctx.moveTo(0, -104);
      ctx.lineTo(-17, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Center brass stud
    ctx.fillStyle = 'rgba(227, 190, 96, 0.9)';
    ctx.beginPath();
    ctx.arc(cx, cy, 10, 0, Math.PI * 2);
    ctx.fill();

    // Cardinal letters
    ctx.fillStyle = 'rgba(245, 226, 172, 0.92)';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', cx, 13);
    ctx.fillText('S', cx, size - 13);
    ctx.fillText('E', size - 12, cy);
    ctx.fillText('W', 12, cy);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Style A — Stylized 3D Diorama / Tabletop Cartography Three.js renderer.
 */
export class DioramaRenderer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private fog: THREE.Fog;
  private cameraController: DioramaCameraController;

  private sunLight: THREE.DirectionalLight;
  private readonly baseSunColor = new THREE.Color(0xfff0d0);
  private readonly hazardFlashColor = new THREE.Color(0xd96236);
  private readonly baseSunIntensity = 1.55;
  private readonly hazardPulseDuration = 0.35;
  private hazardPulseRemaining = 0;
  private hazardFlashActive = false;
  private tempSunColor = new THREE.Color();

  private terrainGroup = new THREE.Group();
  private tabletopGroup = new THREE.Group();
  private props = new WorldProps();
  private sonarOverlay = new SonarOverlay();
  private partyMesh = new PartyMesh();
  private readonly projVec = new THREE.Vector3();
  private interiorRenderer: InteriorDioramaRenderer;
  private sceneMode: ActiveSceneMode = 'overworld';

  private chunkMaterial: THREE.MeshStandardMaterial;
  private chunkMeshes = new Map<string, THREE.Mesh>();

  private oceanTexture: THREE.CanvasTexture;
  private oceanMaterial: THREE.MeshStandardMaterial | null = null;
  private compassTexture: THREE.CanvasTexture;

  private tabletopGeometries: THREE.BufferGeometry[] = [];
  private tabletopMaterials: THREE.Material[] = [];

  private world: WorldQueryLike | null = null;
  private gameDef: GameDefinition | null = null;
  private expedition: ExpeditionState | null = null;

  private fogEnabled: boolean;
  private month: number;
  private bathymetryLens = false;
  private triangulated = false;
  private lastShadowHalf = -1;
  private elapsedSeconds = 0;

  private pendingFullRebuild = false;
  private pendingPropsRefresh = false;
  private pendingPartySnap = true;

  private raycaster = new THREE.Raycaster();
  private pickPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.2);
  private pickHit = new THREE.Vector3();
  private pointerNdc = new THREE.Vector2();

  constructor(container: HTMLElement, options?: DioramaRendererOptions) {
    this.container = container;
    this.fogEnabled = options?.fogEnabled ?? true;
    this.month = options?.month ?? 0;

    const width = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, container.clientHeight || window.innerHeight || 720);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.BACKGROUND);
    this.fog = new THREE.Fog(PALETTE.BACKGROUND, 520, 1380);
    this.scene.fog = this.fog;

    this.cameraController = new DioramaCameraController(width / height);
    this.interiorRenderer = new InteriorDioramaRenderer(width / height);

    // Museum sunlit lighting rig
    const hemiLight = new THREE.HemisphereLight(0xfff6e3, 0x907b5d, 0.96);
    this.scene.add(hemiLight);

    this.sunLight = new THREE.DirectionalLight(this.baseSunColor, this.baseSunIntensity);
    this.sunLight.position.set(180, 220, 135);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 650;
    const d = 55;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const rimLight = new THREE.DirectionalLight(0xbad6e2, 0.34);
    rimLight.position.set(-140, 110, -120);
    this.scene.add(rimLight);

    this.chunkMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.03,
      flatShading: true,
    });

    this.oceanTexture = createOceanTexture();
    this.compassTexture = createCompassRoseTexture();

    this.terrainGroup.name = 'TerrainChunks';
    this.tabletopGroup.name = 'TabletopEnvironment';

    this.scene.add(this.tabletopGroup);
    this.scene.add(this.terrainGroup);
    this.scene.add(this.props.group);
    this.scene.add(this.sonarOverlay.group);
    this.scene.add(this.partyMesh.group);
    this.scene.add(this.partyMesh.waypointGroup);
  }

  private clearChunks(): void {
    for (const mesh of this.chunkMeshes.values()) {
      this.terrainGroup.remove(mesh);
      mesh.geometry.dispose();
    }
    this.chunkMeshes.clear();
  }

  private clearTabletop(): void {
    while (this.tabletopGroup.children.length > 0) {
      this.tabletopGroup.remove(this.tabletopGroup.children[0]);
    }
    for (const g of this.tabletopGeometries) g.dispose();
    for (const m of this.tabletopMaterials) m.dispose();
    this.tabletopGeometries = [];
    this.tabletopMaterials = [];
    this.oceanMaterial = null;
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.tabletopGeometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.tabletopMaterials.push(m);
    return m;
  }

  private buildTabletopEnvironment(world: WorldQueryLike, gameDef: GameDefinition): void {
    this.clearTabletop();

    const { width, height } = world;
    const cx = width * 0.5;
    const cz = height * 0.5;

    // 1. Shared subtle animated ocean base plane
    this.oceanTexture.repeat.set(Math.max(4, width / 28), Math.max(4, height / 28));
    const oceanGeo = this.trackGeo(new THREE.PlaneGeometry(width, height));
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.oceanTexture,
        color: 0xffffff,
        roughness: 0.55,
        metalness: 0.08,
      }),
    );
    this.oceanMaterial = oceanMat;
    const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    oceanMesh.position.set(cx, OCEAN_BASE_Y, cz);
    oceanMesh.receiveShadow = true;
    this.tabletopGroup.add(oceanMesh);

    // 2. Dark walnut wooden tabletop plinth beneath & framing the map
    const plinthPad = 7.5;
    const plinthH = 3.2;
    const plinthGeo = this.trackGeo(
      new THREE.BoxGeometry(width + plinthPad * 2, plinthH, height + plinthPad * 2),
    );
    const plinthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.WOOD_PLINTH,
        roughness: 0.72,
        metalness: 0.08,
      }),
    );
    const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
    plinthMesh.position.set(cx, -plinthH * 0.5 - 0.30, cz);
    plinthMesh.receiveShadow = true;
    this.tabletopGroup.add(plinthMesh);

    // Inner recessed dark vellum trough rim
    const railMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.BRASS,
        roughness: 0.34,
        metalness: 0.78,
      }),
    );
    const railH = 0.65;
    const railT = 1.65;
    const railY = 0.02;

    const northRail = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(width + railT * 2, railH, railT)), railMat);
    northRail.position.set(cx, railY, -railT * 0.5);
    const southRail = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(width + railT * 2, railH, railT)), railMat);
    southRail.position.set(cx, railY, height + railT * 0.5);
    const westRail = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(railT, railH, height)), railMat);
    westRail.position.set(-railT * 0.5, railY, cz);
    const eastRail = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(railT, railH, height)), railMat);
    eastRail.position.set(width + railT * 0.5, railY, cz);
    northRail.receiveShadow = true;
    southRail.receiveShadow = true;
    westRail.receiveShadow = true;
    eastRail.receiveShadow = true;
    this.tabletopGroup.add(northRail, southRail, westRail, eastRail);

    // Outer brass trim studs at the four corners
    const studMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.BRASS_BRIGHT,
        roughness: 0.25,
        metalness: 0.88,
      }),
    );
    const studGeo = this.trackGeo(new THREE.CylinderGeometry(1.4, 1.8, 0.9, 8));
    const corners: Array<[number, number]> = [
      [-railT * 1.1, -railT * 1.1],
      [width + railT * 1.1, -railT * 1.1],
      [-railT * 1.1, height + railT * 1.1],
      [width + railT * 1.1, height + railT * 1.1],
    ];
    for (const [sx, sz] of corners) {
      const stud = new THREE.Mesh(studGeo, studMat);
      stud.position.set(sx, railY + 0.16, sz);
      this.tabletopGroup.add(stud);
    }

    // 3. Subtle brass/ink latitude & longitude graticule lines
    const lineY = 0.135; // floats barely above fog parchment & ocean shoals
    const gratPositions: number[] = [];

    // Longitude lines every 32 tiles
    for (let x = 32; x < width; x += 32) {
      gratPositions.push(x, lineY, 0, x, lineY, height);
    }
    // Latitude lines every 15° based on world.getLatitudeDeg
    const minLat = Math.ceil(world.getLatitudeDeg(height - 1) / 15) * 15;
    const maxLat = Math.floor(world.getLatitudeDeg(0) / 15) * 15;
    const findRowForLat = (targetLat: number): number | null => {
      const latTop = world.getLatitudeDeg(0);
      const latBot = world.getLatitudeDeg(height - 1);
      const denom = latBot - latTop;
      if (Math.abs(denom) < 1e-4) return null;
      const t = (targetLat - latTop) / denom;
      if (t < 0 || t > 1) return null;
      return t * (height - 1);
    };

    for (let lat = minLat; lat <= maxLat; lat += 15) {
      const z = findRowForLat(lat);
      if (z === null) continue;
      gratPositions.push(0, lineY, z, width, lineY, z);
    }

    if (gratPositions.length > 0) {
      const gratGeo = this.trackGeo(new THREE.BufferGeometry());
      gratGeo.setAttribute('position', new THREE.Float32BufferAttribute(gratPositions, 3));
      const gratMat = this.trackMat(
        new THREE.LineBasicMaterial({
          color: PALETTE.GRATICULE_LINE,
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
        }),
      );
      this.tabletopGroup.add(new THREE.LineSegments(gratGeo, gratMat));
    }

    // Highlighted 30°N (gameDef.homePortLatDeg) Home Port latitude line in warm vermilion-brass!
    const homeRow = findRowForLat(gameDef.homePortLatDeg);
    if (homeRow !== null) {
      const homeLineGeo = this.trackGeo(new THREE.PlaneGeometry(width, 0.42));
      homeLineGeo.rotateX(-Math.PI / 2);
      const homeLineMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: PALETTE.HOME_LAT_LINE,
          transparent: true,
          opacity: 0.62,
          depthWrite: false,
        }),
      );
      const homeStrip = new THREE.Mesh(homeLineGeo, homeLineMat);
      homeStrip.position.set(cx, lineY + 0.015, homeRow);
      this.tabletopGroup.add(homeStrip);
    }

    // Equator (0°) subtle dashed/double brass accent
    const eqRow = findRowForLat(0);
    if (eqRow !== null) {
      const eqGeo = this.trackGeo(new THREE.PlaneGeometry(width, 0.28));
      eqGeo.rotateX(-Math.PI / 2);
      const eqMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: PALETTE.BRASS_BRIGHT,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        }),
      );
      const eqStrip = new THREE.Mesh(eqGeo, eqMat);
      eqStrip.position.set(cx, lineY + 0.01, eqRow);
      this.tabletopGroup.add(eqStrip);
    }

    // 4. Ornate compass rose medallion resting in the open Atlantic / corner sea
    const roseSize = Math.min(width, height) * 0.13;
    const roseGeo = this.trackGeo(new THREE.PlaneGeometry(roseSize, roseSize));
    roseGeo.rotateX(-Math.PI / 2);
    const roseMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: this.compassTexture,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    );
    const roseMesh = new THREE.Mesh(roseGeo, roseMat);
    const roseX = Math.min(width - roseSize * 0.75, Math.max(roseSize * 0.75, width * 0.84));
    const roseZ = Math.min(height - roseSize * 0.75, Math.max(roseSize * 0.75, height * 0.48));
    roseMesh.position.set(roseX, OCEAN_BASE_Y + 0.04, roseZ);
    this.tabletopGroup.add(roseMesh);
  }

  private rebuildChunk(cx: number, cy: number): void {
    if (!this.world) return;
    const key = `${cx},${cy}`;
    const existing = this.chunkMeshes.get(key);
    const result = buildChunkGeometry(this.world, cx, cy, {
      fogEnabled: this.fogEnabled,
      month: this.month,
      bathymetryLens: this.bathymetryLens,
    });

    if (!result.hasGeometry || !result.geometry) {
      if (existing) {
        this.terrainGroup.remove(existing);
        existing.geometry.dispose();
        this.chunkMeshes.delete(key);
      }
      return;
    }

    if (existing) {
      existing.geometry.dispose();
      existing.geometry = result.geometry;
    } else {
      const mesh = new THREE.Mesh(result.geometry, this.chunkMaterial);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.terrainGroup.add(mesh);
      this.chunkMeshes.set(key, mesh);
    }
  }

  private rebuildAllChunks(): void {
    if (!this.world) return;
    this.clearChunks();
    const chunksX = Math.ceil(this.world.width / CHUNK_SIZE);
    const chunksY = Math.ceil(this.world.height / CHUNK_SIZE);
    for (let cy = 0; cy < chunksY; cy++) {
      for (let cx = 0; cx < chunksX; cx++) {
        this.rebuildChunk(cx, cy);
      }
    }
    this.pendingFullRebuild = false;
  }

  setWorld(
    world: WorldQueryLike,
    gameDef: GameDefinition,
    options?: { bathymetryLens?: boolean },
  ): void {
    this.world = world;
    this.gameDef = gameDef;
    if (options?.bathymetryLens !== undefined) this.bathymetryLens = options.bathymetryLens;
    this.cameraController.setWorldBounds(world.width, world.height);
    this.buildTabletopEnvironment(world, gameDef);
    this.rebuildAllChunks();
    this.props.setWorld(world, gameDef, this.fogEnabled, this.month);
    this.sonarOverlay.clear();
    this.pendingPropsRefresh = false;
    this.pendingFullRebuild = false;
    this.pendingPartySnap = true;

    const startX = this.expedition ? this.expedition.x : gameDef.homePortCoords.x;
    const startZ = this.expedition ? this.expedition.y : gameDef.homePortCoords.y;
    this.cameraController.focusOn(startX, startZ, true);
  }

  updateDirtyChunks(chunkKeys: string[]): void {
    if (!this.world || chunkKeys.length === 0) return;
    const chunksX = Math.ceil(this.world.width / CHUNK_SIZE);
    const chunksY = Math.ceil(this.world.height / CHUNK_SIZE);

    for (const key of chunkKeys) {
      const comma = key.indexOf(',');
      if (comma < 0) continue;
      const cx = Number.parseInt(key.slice(0, comma), 10);
      const cy = Number.parseInt(key.slice(comma + 1), 10);
      if (Number.isNaN(cx) || Number.isNaN(cy) || cx < 0 || cy < 0 || cx >= chunksX || cy >= chunksY) {
        continue;
      }
      this.rebuildChunk(cx, cy);
    }
    this.pendingPropsRefresh = true;
  }

  setFogEnabled(enabled: boolean): void {
    if (this.fogEnabled === enabled) return;
    this.fogEnabled = enabled;
    this.pendingFullRebuild = true;
    this.pendingPropsRefresh = true;
  }

  setMonth(month: number): void {
    const wrapped = ((month % 12) + 12) % 12;
    if (this.month === wrapped) return;
    this.month = wrapped;
    this.pendingFullRebuild = true;
    this.pendingPropsRefresh = true;
  }

  setParty(expedition: ExpeditionState): void {
    this.expedition = expedition;
    if (this.pendingPartySnap) {
      this.cameraController.focusOn(expedition.x, expedition.y, true);
      this.pendingPartySnap = false;
    }
  }

  applyCameraInput(
    panDelta?: { x: number; y: number },
    zoomDelta?: number,
    toggleMap?: boolean,
  ): void {
    if (toggleMap) {
      this.cameraController.toggleWorldMap();
    }
    if (zoomDelta !== undefined && zoomDelta !== 0) {
      this.cameraController.applyZoomDelta(zoomDelta);
    }
    if (panDelta && (panDelta.x !== 0 || panDelta.y !== 0)) {
      this.cameraController.applyPanDelta(panDelta.x, panDelta.y);
    }
  }

  pickWorldTile(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.world) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.cameraController.camera);
    const hit = this.raycaster.ray.intersectPlane(this.pickPlane, this.pickHit);
    if (!hit) return null;

    const tx = Math.floor(hit.x);
    const ty = Math.floor(hit.z);
    if (tx < 0 || tx >= this.world.width || ty < 0 || ty >= this.world.height) {
      return null;
    }
    return { x: tx, y: ty };
  }

  getZoomState(): { zoomNormalized: number; isWorldMap: boolean } {
    return this.cameraController.getZoomState();
  }

  /** Rebuilds dynamic structure miniatures (ships, caches, forts, missions), field site markers, megaliths, and fast-travel route lines without rebuilding static terrain. */
  refreshStructures(): void {
    if (!this.world) return;
    this.props.refreshStructures(this.world, this.fogEnabled);
    this.props.refreshFieldSitesAndRoutes(this.world, this.fogEnabled);
    this.props.refreshMegaliths(this.world, this.fogEnabled, this.bathymetryLens, this.triangulated);
  }

  /** Toggles the −120 m Glacial Bathymetry Lens overlay for Episode III (rebuilds terrain chunks & submerged megaliths). */
  setBathymetryLens(enabled: boolean): void {
    if (this.bathymetryLens === enabled) return;
    this.bathymetryLens = enabled;
    if (this.world) {
      this.pendingFullRebuild = true;
      this.props.refreshMegaliths(this.world, this.fogEnabled, this.bathymetryLens, this.triangulated);
    }
  }

  /** Updates MegalithSite markers and glowing Precessional Triangulation arcs to the Prime Sanctuary. */
  refreshMegaliths(triangulated: boolean): void {
    this.triangulated = triangulated;
    if (!this.world) return;
    this.props.refreshMegaliths(this.world, this.fogEnabled, this.bathymetryLens, this.triangulated);
  }

  /** Updates active 3D Sonar / Survey Pulse rings, echo blips, and bearing chevron. */
  syncSonarOverlay(
    pulses: readonly SonarPulseState[],
    echoes: readonly SonarEcho[],
    bearingHint: SonarBearingHint | null,
  ): void {
    const px = this.expedition ? this.expedition.x : 0;
    const py = this.expedition ? this.expedition.y : 0;
    this.sonarOverlay.sync(pulses, echoes, this.world, px, py, bearingHint, this.elapsedSeconds);
  }

  /** Projects a 3D world point to container-relative CSS pixel coordinates without allocating. */
  projectWorldToScreen(
    worldX: number,
    worldY: number,
    worldZ: number,
  ): { x: number; y: number; visible: boolean } {
    const w = this.container.clientWidth || window.innerWidth || 1280;
    const h = this.container.clientHeight || window.innerHeight || 720;
    this.projVec.set(worldX, worldY, worldZ).project(this.cameraController.camera);
    const inFront = this.projVec.z >= -1 && this.projVec.z <= 1;
    return {
      x: (this.projVec.x * 0.5 + 0.5) * w,
      y: (-this.projVec.y * 0.5 + 0.5) * h,
      visible: inFront && this.projVec.x >= -1.15 && this.projVec.x <= 1.15 && this.projVec.y >= -1.15 && this.projVec.y <= 1.15,
    };
  }

  /** Triggers a brief (~0.35s) subtle camera micro-shake and warm amber-crimson directional flash. */
  triggerHazardPulse(): void {
    this.hazardPulseRemaining = this.hazardPulseDuration;
  }

  setSceneMode(mode: ActiveSceneMode): void {
    this.sceneMode = mode;
  }

  getSceneMode(): ActiveSceneMode {
    return this.sceneMode;
  }

  setVillageVisibility(revealAll: boolean, spottedIds?: ReadonlySet<number>): void {
    this.props.setVillageVisibility(revealAll, spottedIds);
  }

  updateVillageScene(state: VillageInteriorState, elapsed: number): void {
    this.interiorRenderer.syncVillage(state, elapsed);
  }

  updateWaterfrontScene(state: WaterfrontState, elapsed: number): void {
    this.interiorRenderer.syncWaterfront(state, elapsed);
  }

  pickInteriorPoint(clientX: number, clientY: number): { x: number; z: number } | null {
    if (this.sceneMode === 'overworld') return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    return this.interiorRenderer.pickFloorPoint(ndcX, ndcY, this.sceneMode);
  }

  render(dtSeconds: number): void {
    const dt = Math.min(Math.max(dtSeconds, 0), 0.1);
    this.elapsedSeconds += dt;

    if (this.sceneMode === 'village' || this.sceneMode === 'europe') {
      this.interiorRenderer.render(this.renderer, this.sceneMode);
      return;
    }

    if (this.world && this.pendingFullRebuild) {
      this.rebuildAllChunks();
    }
    if (this.world && this.pendingPropsRefresh) {
      this.props.updateVisibilityAndSeason(this.world, this.fogEnabled, this.month);
      this.pendingPropsRefresh = false;
    }

    // Subtle animated ocean shimmer/drift
    if (this.oceanMaterial) {
      this.oceanTexture.offset.x = (this.elapsedSeconds * 0.012) % 1;
      this.oceanTexture.offset.y = Math.sin(this.elapsedSeconds * 0.15) * 0.04;
    }

    const followX = this.expedition
      ? this.expedition.x
      : this.gameDef
        ? this.gameDef.homePortCoords.x
        : (this.world?.width ?? 256) * 0.5;
    const followZ = this.expedition
      ? this.expedition.y
      : this.gameDef
        ? this.gameDef.homePortCoords.y
        : (this.world?.height ?? 400) * 0.5;

    this.cameraController.update(dt, followX, followZ);
    const zoomState = this.cameraController.getZoomState();

    // Expand distance haze dynamically so full Tabletop World Chart stays crisp
    const dist = this.cameraController.getCurrentDistance();
    this.fog.near = Math.max(220, dist * 1.45);
    this.fog.far = Math.max(900, dist * 3.1);

    // Keep shadow frustum tightly fitted around the camera focus for crisp local diorama shadows
    const focus = this.cameraController.getFocusPoint();
    const shadowHalf = Math.max(30, Math.min(220, dist * 0.72));
    this.sunLight.position.set(focus.x + 110, 175, focus.z + 80);
    this.sunLight.target.position.set(focus.x, 0, focus.z);
    if (Math.abs(shadowHalf - this.lastShadowHalf) > 0.5) {
      this.lastShadowHalf = shadowHalf;
      this.sunLight.shadow.camera.left = -shadowHalf;
      this.sunLight.shadow.camera.right = shadowHalf;
      this.sunLight.shadow.camera.top = shadowHalf;
      this.sunLight.shadow.camera.bottom = -shadowHalf;
      this.sunLight.shadow.camera.updateProjectionMatrix();
    }

    if (this.hazardPulseRemaining > 0) {
      const t = this.hazardPulseRemaining / this.hazardPulseDuration;
      const env = t * t;
      this.hazardPulseRemaining = Math.max(0, this.hazardPulseRemaining - dt);

      this.tempSunColor.copy(this.baseSunColor).lerp(this.hazardFlashColor, env * 0.65);
      this.sunLight.color.copy(this.tempSunColor);
      this.sunLight.intensity = this.baseSunIntensity + env * 0.55;

      const shakeAmp = Math.max(0.18, Math.min(1.4, dist * 0.0085)) * env;
      this.cameraController.camera.position.x += Math.sin(this.elapsedSeconds * 58) * shakeAmp;
      this.cameraController.camera.position.y += Math.cos(this.elapsedSeconds * 71) * shakeAmp * 0.55;
      this.cameraController.camera.position.z += Math.sin(this.elapsedSeconds * 63 + 1.3) * shakeAmp;
      this.hazardFlashActive = true;
    } else if (this.hazardFlashActive) {
      this.sunLight.color.copy(this.baseSunColor);
      this.sunLight.intensity = this.baseSunIntensity;
      this.hazardFlashActive = false;
    }

    if (this.expedition) {
      this.partyMesh.update(
        this.expedition,
        this.world,
        this.fogEnabled,
        zoomState.zoomNormalized,
        dt,
        this.elapsedSeconds,
      );
    }

    this.props.update(this.world, this.fogEnabled, this.elapsedSeconds);
    this.renderer.render(this.scene, this.cameraController.camera);
  }

  resize(): void {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 720);
    this.cameraController.setAspect(width / height);
    this.interiorRenderer.setAspect(width / height);
    this.renderer.setSize(width, height, false);
  }

  dispose(): void {
    this.hazardPulseRemaining = 0;
    this.hazardFlashActive = false;
    this.sunLight.color.copy(this.baseSunColor);
    this.sunLight.intensity = this.baseSunIntensity;
    this.world = null;
    this.gameDef = null;
    this.expedition = null;
    this.clearChunks();
    this.clearTabletop();
    this.props.dispose();
    this.sonarOverlay.dispose();
    this.partyMesh.dispose();
    this.interiorRenderer.dispose();
    this.chunkMaterial.dispose();
    this.oceanTexture.dispose();
    this.compassTexture.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
