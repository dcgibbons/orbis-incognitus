import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CHUNK_SIZE } from '../types.ts';
import type {
  ActiveSceneMode,
  ExpeditionState,
  GameDefinition,
  VillageInteriorState,
  WaterfrontState,
  WorldQueryLike,
} from '../types.ts';
import type { EpisodeId } from '../../episodes/index.ts';
import { ThreeInteriorStage, type ThreePortCallbacks } from './threeInteriorStage.ts';
import { AtmosphereLayer } from './atmosphere.ts';
import { DioramaCameraController } from './camera.ts';
import {
  OCEAN_BASE_Y,
  buildChunkGeometry,
  fillFogDataTexture,
  fillHeightDataTexture,
} from './chunkMesh.ts';
import {
  createOceanShaderMaterial,
  getOceanThemeForEpisode,
  updateOceanUniforms,
} from './oceanShader.ts';
import { PALETTE } from './palette.ts';
import { PartyMesh } from './partyMesh.ts';
import { WorldProps } from './props.ts';
import { SonarOverlay } from './sonarOverlay.ts';
import { createTerrainMaterial, updateTerrainUniforms } from './terrainShader.ts';
import type { SonarBearingHint, SonarEcho, SonarPulseState } from '../sim/fieldOps.ts';

/** Razor-sharp micro-contrast + warm sunlit highlight / cool shadow filmic curve + soft vignette (zero blur!). */
const CINEMATIC_DIORAMA_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uSharpness: { value: 0.24 },
    uVignette: { value: 0.18 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uSharpness;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec4 col = texture2D(tDiffuse, vUv);

      // Subtle unsharp-mask micro-contrast keeps painted PBR textures & ink contours crisp
      vec3 blur = (
        texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb +
        texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb +
        texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb +
        texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb
      ) * 0.25;
      vec3 rgb = col.rgb + (col.rgb - blur) * uSharpness;

      // Subtle filmic shadow/highlight separation (display sRGB space after OutputPass)
      rgb = clamp(rgb, 0.0, 1.0);
      rgb = mix(rgb, rgb * rgb * (3.0 - 2.0 * rgb), 0.10);
      rgb *= vec3(1.015, 1.0, 0.985);

      // Soft warm cartographic vignette around outer edges
      vec2 vc = vUv - 0.5;
      float vig = smoothstep(0.42, 0.92, length(vc * vec2(1.16, 1.0)));
      rgb *= 1.0 - vig * uVignette;

      gl_FragColor = vec4(rgb, col.a);
    }
  `,
};

export interface DioramaRendererOptions {
  fogEnabled?: boolean;
  month?: number;
}

/** Procedural tileable terrain relief micro-bump map for handcrafted tabletop grain. */
function createTerrainBumpTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2400; i++) {
      const px = (i * 73 + (i >> 3) * 19) % size;
      const py = (i * 137 + (i >> 2) * 31) % size;
      const shade = 92 + ((i * 53) % 74);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(px, py, (i % 3) + 1, (i % 2) + 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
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
  private hemiLight: THREE.HemisphereLight;
  private baseSunColor = new THREE.Color(0xfff0d0);
  private readonly hazardFlashColor = new THREE.Color(0xd96236);
  private baseSunIntensity = 1.42;
  private readonly baseBgColor = new THREE.Color(0x2a231c);
  private readonly bathyBgColor = new THREE.Color(0x0d1a24);
  private readonly currentBgColor = new THREE.Color(0x2a231c);
  private readonly hazardPulseDuration = 0.35;
  private hazardPulseRemaining = 0;
  private hazardFlashActive = false;
  private tempSunColor = new THREE.Color();

  private terrainGroup = new THREE.Group();
  private tabletopGroup = new THREE.Group();
  private props = new WorldProps();
  private atmosphere = new AtmosphereLayer();
  private sonarOverlay = new SonarOverlay();
  private partyMesh = new PartyMesh();
  private interiorStage: ThreeInteriorStage;
  private readonly projVec = new THREE.Vector3();
  private readonly projResult = { x: 0, y: 0, visible: false };
  private containerWidth = 1280;
  private containerHeight = 720;
  private sceneMode: ActiveSceneMode = 'overworld';
  private pbrLoadStarted = false;
  private disposed = false;

  private chunkMaterial: THREE.MeshStandardMaterial;
  private terrainBumpTexture: THREE.CanvasTexture;
  private envRenderTarget: THREE.WebGLRenderTarget;
  private composer: EffectComposer;
  private composerRT: THREE.WebGLRenderTarget;
  private gtaoPass: GTAOPass;
  private bloomPass: UnrealBloomPass;
  private dioramaPass: ShaderPass;
  private chunkMeshes = new Map<string, THREE.Mesh>();

  private meadowTex: THREE.Texture | null = null;
  private cliffTex: THREE.Texture | null = null;
  private sandTex: THREE.Texture | null = null;
  private parchmentTex: THREE.Texture | null = null;
  private pbrTexturesReady = 0;

  private fogDataTex: THREE.DataTexture | null = null;
  private fogDataBytes: Uint8Array | null = null;
  private heightDataTex: THREE.DataTexture | null = null;
  private heightDataBytes: Uint8Array | null = null;

  private oceanShaderMat: THREE.ShaderMaterial | null = null;
  private compassTexture: THREE.CanvasTexture;
  private bathySmooth = 0;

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
    this.containerWidth = width;
    this.containerHeight = height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x2a231c);
    this.fog = new THREE.Fog(0x2a231c, 520, 1380);
    this.scene.fog = this.fog;

    this.cameraController = new DioramaCameraController(width / height);
    this.interiorStage = new ThreeInteriorStage(container, width / height);

    // Museum PBR environment reflections via RoomEnvironment + PMREM
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    pmrem.dispose();
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.20;
    this.interiorStage.setEnvironment(this.envRenderTarget.texture);

    this.hemiLight = new THREE.HemisphereLight(0xfff6e3, 0x907b5d, 0.38);
    this.scene.add(this.hemiLight);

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

    const rimLight = new THREE.DirectionalLight(0xbad6e2, 0.20);
    rimLight.position.set(-140, 110, -120);
    this.scene.add(rimLight);

    this.terrainBumpTexture = createTerrainBumpTexture();
    this.chunkMaterial = createTerrainMaterial(this.terrainBumpTexture, null);

    this.compassTexture = createCompassRoseTexture();

    // EffectComposer post-processing pipeline: Render -> GTAO -> HDR Bloom -> Output (ACES + sRGB) -> Crisp Micro-Contrast/Vignette
    const dpr = this.renderer.getPixelRatio();
    const rtW = Math.max(1, Math.floor(width * dpr));
    const rtH = Math.max(1, Math.floor(height * dpr));
    this.composerRT = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: THREE.HalfFloatType,
      samples: 0,
    });
    this.composer = new EffectComposer(this.renderer, this.composerRT);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.composer.addPass(new RenderPass(this.scene, this.cameraController.camera));
    this.gtaoPass = new GTAOPass(this.scene, this.cameraController.camera, width, height);
    this.gtaoPass.blendIntensity = 0.58;
    this.gtaoPass.updateGtaoMaterial({
      radius: 1.4,
      distanceExponent: 1.6,
      thickness: 1.5,
      scale: 1.0,
      samples: 12,
      distanceFallOff: 0.9,
    });
    this.composer.addPass(this.gtaoPass);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.16, 0.32, 1.18);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.dioramaPass = new ShaderPass(CINEMATIC_DIORAMA_SHADER);
    this.dioramaPass.uniforms.uResolution.value.set(rtW, rtH);
    this.composer.addPass(this.dioramaPass);

    this.terrainGroup.name = 'TerrainChunks';
    this.tabletopGroup.name = 'TabletopEnvironment';

    this.scene.add(this.tabletopGroup);
    this.scene.add(this.terrainGroup);
    this.scene.add(this.props.group);
    this.scene.add(this.atmosphere.group);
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

  private loadPbrTextures(): void {
    const loader = new THREE.TextureLoader();
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    let settled = 0;
    const maybeBind = (): void => {
      settled++;
      if (this.disposed || settled < 4 || this.pbrTexturesReady === 0) return;
      const hasAllTerrain = Boolean(this.meadowTex && this.cliffTex && this.sandTex && this.parchmentTex);
      if (hasAllTerrain) {
        updateTerrainUniforms(this.chunkMaterial, {
          meadowTex: this.meadowTex,
          cliffTex: this.cliffTex,
          sandTex: this.sandTex,
          parchmentTex: this.parchmentTex,
          hasTextures: true,
        });
      } else {
        // Release unused terrain textures on partial failure; keep parchmentTex if loaded for ocean fog.
        this.meadowTex?.dispose();
        this.cliffTex?.dispose();
        this.sandTex?.dispose();
        this.meadowTex = null;
        this.cliffTex = null;
        this.sandTex = null;
      }
      if (this.oceanShaderMat && this.parchmentTex) {
        this.oceanShaderMat.uniforms.uParchmentTex.value = this.parchmentTex;
        this.oceanShaderMat.uniforms.uHasParchment.value = 1;
      }
    };
    const loadOne = (url: string, assign: (t: THREE.Texture) => void): void => {
      loader.load(
        url,
        (tex) => {
          if (this.disposed) {
            tex.dispose();
            return;
          }
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = maxAniso;
          tex.needsUpdate = true;
          assign(tex);
          this.pbrTexturesReady++;
          maybeBind();
        },
        undefined,
        () => {
          maybeBind();
        },
      );
    };
    loadOne('./art/tex_meadow.jpg', (t) => (this.meadowTex = t));
    loadOne('./art/tex_cliff.jpg', (t) => (this.cliffTex = t));
    loadOne('./art/tex_sand.jpg', (t) => (this.sandTex = t));
    loadOne('./art/tex_parchment.jpg', (t) => (this.parchmentTex = t));
  }

  private disposeDataTextures(): void {
    if (this.fogDataTex) {
      this.fogDataTex.dispose();
      this.fogDataTex = null;
      this.fogDataBytes = null;
    }
    if (this.heightDataTex) {
      this.heightDataTex.dispose();
      this.heightDataTex = null;
      this.heightDataBytes = null;
    }
  }

  private createWorldDataTextures(world: WorldQueryLike): void {
    this.disposeDataTextures();
    const { width, height } = world;
    const wrapS = world.data.wrapX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;

    this.fogDataBytes = new Uint8Array(width * height * 4);
    fillFogDataTexture(world, this.fogDataBytes);
    this.fogDataTex = new THREE.DataTexture(
      this.fogDataBytes,
      width,
      height,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.fogDataTex.magFilter = THREE.LinearFilter;
    this.fogDataTex.minFilter = THREE.LinearFilter;
    this.fogDataTex.wrapS = wrapS;
    this.fogDataTex.wrapT = THREE.ClampToEdgeWrapping;
    this.fogDataTex.generateMipmaps = false;
    this.fogDataTex.needsUpdate = true;

    this.heightDataBytes = new Uint8Array(width * height * 4);
    fillHeightDataTexture(world, this.heightDataBytes, this.bathymetryLens);
    this.heightDataTex = new THREE.DataTexture(
      this.heightDataBytes,
      width,
      height,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.heightDataTex.magFilter = THREE.LinearFilter;
    this.heightDataTex.minFilter = THREE.LinearFilter;
    this.heightDataTex.wrapS = wrapS;
    this.heightDataTex.wrapT = THREE.ClampToEdgeWrapping;
    this.heightDataTex.generateMipmaps = false;
    this.heightDataTex.needsUpdate = true;

    updateTerrainUniforms(this.chunkMaterial, {
      fogTex: this.fogDataTex,
      fogEnabled: this.fogEnabled,
      worldWidth: width,
      worldHeight: height,
      wrapX: world.data.wrapX,
    });
  }

  private clearTabletop(): void {
    while (this.tabletopGroup.children.length > 0) {
      this.tabletopGroup.remove(this.tabletopGroup.children[0]);
    }
    for (const g of this.tabletopGeometries) g.dispose();
    for (const m of this.tabletopMaterials) m.dispose();
    this.tabletopGeometries = [];
    this.tabletopMaterials = [];
    this.oceanShaderMat = null;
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

    // 1. Depth-aware translucent GLSL ocean sampling real seabed depth & bilinear fog-of-war
    const oceanSegsX = Math.max(48, Math.min(144, Math.floor(width * 0.5)));
    const oceanSegsZ = Math.max(48, Math.min(144, Math.floor(height * 0.5)));
    const oceanGeo = this.trackGeo(new THREE.PlaneGeometry(width, height, oceanSegsX, oceanSegsZ));
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanTheme = getOceanThemeForEpisode(gameDef.id);
    const shaderMat = this.trackMat(
      createOceanShaderMaterial(
        oceanTheme,
        this.baseBgColor.getHex(),
        this.fog.near,
        this.fog.far,
        this.heightDataTex,
        this.fogDataTex,
        width,
        height,
        world.data.wrapX,
        this.parchmentTex,
      ),
    );
    this.oceanShaderMat = shaderMat;
    const oceanMesh = new THREE.Mesh(oceanGeo, shaderMat);
    oceanMesh.position.set(cx, OCEAN_BASE_Y, cz);
    oceanMesh.renderOrder = 2;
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
    plinthMesh.position.set(cx, -plinthH * 0.5 - 1.55, cz);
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
    const lineY = 0.055; // rests gently across ocean & shoals without cutting through high peaks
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
    roseMesh.position.set(roseX, OCEAN_BASE_Y + 0.03, roseZ);
    roseMesh.renderOrder = 3;
    this.tabletopGroup.add(roseMesh);

    // 5. 16-wind cartographic rhumb lines radiating from the compass rose, clipped to chart bounds
    const rhumbPositions: number[] = [];
    const rhumbY = OCEAN_BASE_Y + 0.025;
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      let tMax = Number.POSITIVE_INFINITY;
      if (dx > 1e-6) tMax = Math.min(tMax, (width - roseX) / dx);
      else if (dx < -1e-6) tMax = Math.min(tMax, -roseX / dx);
      if (dz > 1e-6) tMax = Math.min(tMax, (height - roseZ) / dz);
      else if (dz < -1e-6) tMax = Math.min(tMax, -roseZ / dz);
      if (!Number.isFinite(tMax) || tMax <= roseSize * 0.52) continue;
      const r0 = roseSize * 0.5;
      rhumbPositions.push(
        roseX + dx * r0,
        rhumbY,
        roseZ + dz * r0,
        roseX + dx * tMax,
        rhumbY,
        roseZ + dz * tMax,
      );
    }
    if (rhumbPositions.length > 0) {
      const rhumbGeo = this.trackGeo(new THREE.BufferGeometry());
      rhumbGeo.setAttribute('position', new THREE.Float32BufferAttribute(rhumbPositions, 3));
      const rhumbMat = this.trackMat(
        new THREE.LineBasicMaterial({
          color: 0x8c6d3f,
          transparent: true,
          opacity: 0.19,
          depthWrite: false,
        }),
      );
      const rhumbLines = new THREE.LineSegments(rhumbGeo, rhumbMat);
      rhumbLines.renderOrder = 2;
      this.tabletopGroup.add(rhumbLines);
    }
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
      mesh.renderOrder = 0;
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

    // Apply episode-specific lighting & atmosphere mood (dark studio surround frames the sunlit diorama)
    if (gameDef.id === 'before-the-ice') {
      this.baseBgColor.setHex(0x1b2730);
      this.baseSunColor.setHex(0xf2f7fc);
      this.baseSunIntensity = 1.48;
      this.hemiLight.color.setHex(0xdcebf2);
      this.hemiLight.groundColor.setHex(0x63737a);
    } else if (gameDef.id === 'livingstone') {
      this.baseBgColor.setHex(0x32281e);
      this.baseSunColor.setHex(0xffe6b3);
      this.baseSunIntensity = 1.45;
      this.hemiLight.color.setHex(0xfff0cc);
      this.hemiLight.groundColor.setHex(0x8c6d48);
    } else {
      this.baseBgColor.setHex(0x2a231c);
      this.baseSunColor.setHex(0xfff0d0);
      this.baseSunIntensity = 1.42;
      this.hemiLight.color.setHex(0xfff6e3);
      this.hemiLight.groundColor.setHex(0x907b5d);
    }
    this.sunLight.color.copy(this.baseSunColor);
    this.sunLight.intensity = this.baseSunIntensity;
    this.currentBgColor.copy(this.bathymetryLens ? this.bathyBgColor : this.baseBgColor);
    this.scene.background = this.currentBgColor;
    this.fog.color.copy(this.currentBgColor);

    this.bathySmooth = this.bathymetryLens ? 1 : 0;
    this.partyMesh.setEra(gameDef.id);
    this.cameraController.setWorldBounds(world.width, world.height);
    this.createWorldDataTextures(world);
    this.buildTabletopEnvironment(world, gameDef);
    this.rebuildAllChunks();
    this.props.setWorld(world, gameDef, this.fogEnabled, this.month);
    this.atmosphere.setWorld(world, gameDef.id);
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

    let fogPatched = false;
    for (const key of chunkKeys) {
      const comma = key.indexOf(',');
      if (comma < 0) continue;
      const cx = Number.parseInt(key.slice(0, comma), 10);
      const cy = Number.parseInt(key.slice(comma + 1), 10);
      if (Number.isNaN(cx) || Number.isNaN(cy) || cx < 0 || cy < 0 || cx >= chunksX || cy >= chunksY) {
        continue;
      }
      this.rebuildChunk(cx, cy);
      if (this.fogDataBytes) {
        fillFogDataTexture(
          this.world,
          this.fogDataBytes,
          cx * CHUNK_SIZE,
          cy * CHUNK_SIZE,
          (cx + 1) * CHUNK_SIZE,
          (cy + 1) * CHUNK_SIZE,
        );
        fogPatched = true;
      }
    }
    if (fogPatched && this.fogDataTex) {
      this.fogDataTex.needsUpdate = true;
    }
    this.pendingPropsRefresh = true;
  }

  setFogEnabled(enabled: boolean): void {
    if (this.fogEnabled === enabled) return;
    this.fogEnabled = enabled;
    updateTerrainUniforms(this.chunkMaterial, { fogEnabled: enabled });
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
      if (this.heightDataBytes && this.heightDataTex) {
        fillHeightDataTexture(this.world, this.heightDataBytes, this.bathymetryLens);
        this.heightDataTex.needsUpdate = true;
      }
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
    this.projVec.set(worldX, worldY, worldZ).project(this.cameraController.camera);
    const inFront = this.projVec.z >= -1 && this.projVec.z <= 1;
    this.projResult.x = (this.projVec.x * 0.5 + 0.5) * this.containerWidth;
    this.projResult.y = (-this.projVec.y * 0.5 + 0.5) * this.containerHeight;
    this.projResult.visible =
      inFront &&
      this.projVec.x >= -1.15 &&
      this.projVec.x <= 1.15 &&
      this.projVec.y >= -1.15 &&
      this.projVec.y <= 1.15;
    return this.projResult;
  }

  /** Triggers a brief (~0.35s) subtle camera micro-shake and warm amber-crimson directional flash. */
  triggerHazardPulse(): void {
    this.hazardPulseRemaining = this.hazardPulseDuration;
  }

  setSceneMode(mode: ActiveSceneMode): void {
    this.sceneMode = mode;
    if (mode !== 'europe') {
      this.interiorStage.setInteractive(false);
    }
  }

  setPortCallbacks(callbacks: ThreePortCallbacks): void {
    this.interiorStage.setPortCallbacks(callbacks);
  }

  setInteriorInteractive(interactive: boolean): void {
    this.interiorStage.setInteractive(interactive);
  }

  updateWaterfrontScene(state: WaterfrontState, elapsed: number, interactive: boolean): void {
    this.interiorStage.updateWaterfront(state, elapsed, interactive);
  }

  updateVillageScene(state: VillageInteriorState, episodeId: EpisodeId, elapsed: number): void {
    this.interiorStage.updateVillage(state, episodeId, elapsed);
  }

  pickInteriorPoint(clientX: number, clientY: number): { x: number; z: number } | null {
    if (this.sceneMode === 'overworld') return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    return this.interiorStage.pickFloorPoint(ndcX, ndcY, this.sceneMode);
  }

  getSceneMode(): ActiveSceneMode {
    return this.sceneMode;
  }

  setVillageVisibility(revealAll: boolean, spottedIds?: ReadonlySet<number>): void {
    this.props.setVillageVisibility(revealAll, spottedIds);
  }

  render(dtSeconds: number): void {
    const dt = Math.min(Math.max(dtSeconds, 0), 0.1);
    this.elapsedSeconds += dt;

    if (this.sceneMode === 'europe' || this.sceneMode === 'village') {
      this.interiorStage.render(this.renderer, this.sceneMode);
      return;
    }

    if (!this.pbrLoadStarted) {
      this.pbrLoadStarted = true;
      this.loadPbrTextures();
    }

    if (this.world && this.pendingFullRebuild) {
      this.rebuildAllChunks();
    }
    if (this.world && this.pendingPropsRefresh) {
      this.props.updateVisibilityAndSeason(this.world, this.fogEnabled, this.month);
      this.pendingPropsRefresh = false;
    }

    // Smooth background/fog transition when Glacial Bathymetry Lens toggles
    const targetBg = this.bathymetryLens ? this.bathyBgColor : this.baseBgColor;
    this.currentBgColor.lerp(targetBg, 1 - Math.exp(-5.0 * dt));
    this.scene.background = this.currentBgColor;
    this.fog.color.copy(this.currentBgColor);

    // Sync smooth bathymetry blend & shaders
    const bathyTarget = this.bathymetryLens ? 1 : 0;
    this.bathySmooth += (bathyTarget - this.bathySmooth) * (1 - Math.exp(-5.5 * dt));
    updateTerrainUniforms(this.chunkMaterial, {
      time: this.elapsedSeconds,
      fogEnabled: this.fogEnabled,
      bathymetryMode: this.bathySmooth,
    });
    if (this.oceanShaderMat) {
      updateOceanUniforms(this.oceanShaderMat, {
        time: this.elapsedSeconds,
        dt,
        bathymetryTarget: bathyTarget,
        fogEnabled: this.fogEnabled,
        parchmentTex: this.parchmentTex,
        fogColor: this.currentBgColor,
        fogNear: this.fog.near,
        fogFar: this.fog.far,
      });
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
    this.fog.near = Math.max(260, dist * 1.65);
    this.fog.far = Math.max(1050, dist * 3.4);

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
        this.bathymetryLens,
      );
    }

    this.props.update(this.world, this.fogEnabled, this.elapsedSeconds);
    this.atmosphere.update(dt, this.elapsedSeconds, this.expedition, this.world, this.fogEnabled);
    this.composer.render();
  }

  resize(): void {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 720);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.containerWidth = width;
    this.containerHeight = height;
    this.cameraController.setAspect(width / height);
    this.interiorStage.setAspect(width / height);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.gtaoPass.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
    this.dioramaPass.uniforms.uResolution.value.set(
      Math.max(1, Math.floor(width * dpr)),
      Math.max(1, Math.floor(height * dpr)),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.hazardPulseRemaining = 0;
    this.hazardFlashActive = false;
    this.sunLight.color.copy(this.baseSunColor);
    this.sunLight.intensity = this.baseSunIntensity;
    this.world = null;
    this.gameDef = null;
    this.expedition = null;
    this.clearChunks();
    this.clearTabletop();
    this.disposeDataTextures();
    this.meadowTex?.dispose();
    this.cliffTex?.dispose();
    this.sandTex?.dispose();
    this.parchmentTex?.dispose();
    this.props.dispose();
    this.atmosphere.dispose();
    this.sonarOverlay.dispose();
    this.partyMesh.dispose();
    this.interiorStage.dispose();
    this.chunkMaterial.dispose();
    this.terrainBumpTexture.dispose();
    this.envRenderTarget.dispose();
    this.compassTexture.dispose();
    this.gtaoPass.dispose();
    this.bloomPass.dispose();
    this.composer.dispose();
    this.composerRT.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
