import * as THREE from 'three';
import { FogLevel } from '../types.ts';
import type { ExpeditionState, TransportMode, WorldQueryLike } from '../types.ts';
import {
  createBillowingSailGeometry,
  createLoftedHullGeometry,
  normalizeCharacterEra,
} from './characterMesh.ts';
import type { CharacterEra } from './characterMesh.ts';
import { FOG_SURFACE_Y, OCEAN_BASE_Y, sampleSmoothTerrainY } from './chunkMesh.ts';
import { RiggedCharacterInstance, loadGltfCached } from './gltfCharacter.ts';
import { PALETTE } from './palette.ts';

const EXPLORER_MODEL_URLS: Record<CharacterEra, string> = {
  columbus: './models/char_knight.glb',
  livingstone: './models/char_rogue.glb',
  'before-the-ice': './models/char_rogue_hooded.glb',
};

const LAND_MODEL_SCALE = 0.50;

function normalizeAngleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Thin cylindrical rigging stay spanning directly between two 3D points. */
function createRiggingStay(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  mat: THREE.Material,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, 4);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

/**
 * Handcrafted studio-grade miniature party representation:
 * - ship: era-specific sculpted lofted hulls (1492 Caravel, 1890 Steam Launch, 1920 Research Steamer)
 * - land: articulated modern 3D explorer + pack-porter companion (zero chess-piece cone/disc)
 * - canoe: carved lofted wooden dugout canoe + seated paddling explorer
 */
export class PartyMesh {
  readonly group = new THREE.Group();
  readonly waypointGroup = new THREE.Group();

  private shipGroup = new THREE.Group();
  private caravelGroup = new THREE.Group();
  private steamLaunchGroup = new THREE.Group();
  private researchSteamerGroup = new THREE.Group();
  private steamerSmoke: THREE.Mesh[] = [];
  private activeEra: CharacterEra = 'columbus';

  private landGroup = new THREE.Group();
  private landModels = new Map<CharacterEra, RiggedCharacterInstance>();
  private landRequested = new Set<CharacterEra>();
  private disposed = false;

  private canoeGroup = new THREE.Group();
  private canoePaddle: THREE.Group | null = null;

  private visualRoot = new THREE.Group();
  private compassRing: THREE.Mesh;
  private shipPennant: THREE.Mesh;
  private waypointPin: THREE.Mesh;
  private waypointRing: THREE.Mesh;

  private currentYaw = 0;
  private currentY = 0.05;
  private currentScale = 1;
  private initialized = false;
  private activeMode: TransportMode = 'ship';

  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  constructor() {
    this.group.name = 'PartyMesh';
    this.waypointGroup.name = 'WaypointMarker';
    this.waypointGroup.visible = false;

    this.group.add(this.visualRoot);
    this.visualRoot.add(this.shipGroup, this.landGroup, this.canoeGroup);

    this.shipGroup.add(this.caravelGroup, this.steamLaunchGroup, this.researchSteamerGroup);
    this.shipPennant = this.buildCaravel();
    this.buildSteamLaunch();
    this.buildResearchSteamer();
    this.buildLandParty();
    this.buildCanoe();
    this.setEra('columbus');

    // Subtle brass compass ring beneath ship/party for legibility at map zoom.
    const ringGeo = new THREE.RingGeometry(0.56, 0.66, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: PALETTE.BRASS_BRIGHT,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.compassRing = new THREE.Mesh(ringGeo, ringMat);
    this.compassRing.position.y = 0.032;
    this.compassRing.renderOrder = 4;
    this.group.add(this.compassRing);
    this.geometries.push(ringGeo);
    this.materials.push(ringMat);

    // Floating brass-gold waypoint marker pin for click-to-set-course.
    const pinGeo = new THREE.OctahedronGeometry(0.24, 0);
    pinGeo.scale(0.85, 1.48, 0.85);
    const pinMat = new THREE.MeshStandardMaterial({
      color: PALETTE.WAYPOINT_GOLD,
      emissive: 0xc27b14,
      emissiveIntensity: 0.95,
      roughness: 0.2,
      metalness: 0.88,
    });
    this.waypointPin = new THREE.Mesh(pinGeo, pinMat);
    this.waypointPin.position.y = 0.78;
    this.waypointPin.castShadow = true;

    const wpRingGeo = new THREE.RingGeometry(0.32, 0.44, 32);
    wpRingGeo.rotateX(-Math.PI / 2);
    const wpRingMat = new THREE.MeshBasicMaterial({
      color: PALETTE.WAYPOINT_GOLD,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.waypointRing = new THREE.Mesh(wpRingGeo, wpRingMat);
    this.waypointRing.position.y = 0.05;
    this.waypointRing.renderOrder = 4;

    this.waypointGroup.add(this.waypointPin, this.waypointRing);
    this.geometries.push(pinGeo, wpRingGeo);
    this.materials.push(pinMat, wpRingMat);

    this.setModeVisibility('ship');
  }

  private track<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private addStay(parent: THREE.Group, a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material): void {
    const stay = createRiggingStay(a, b, r, mat);
    this.track(stay.geometry);
    parent.add(stay);
  }

  /** Episode I: Sculpted 1492 wooden caravel with flared hull, rigging stays & billowing sails. */
  private buildCaravel(): THREE.Mesh {
    const hullMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x623a1f, roughness: 0.70, metalness: 0.08 }));
    const deckMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xa67c4e, roughness: 0.82, metalness: 0.04 }));
    const trimMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x452815, roughness: 0.62, metalness: 0.14 }));
    const brassMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xdba948, roughness: 0.25, metalness: 0.90 }));
    const sailMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf7efe0, roughness: 0.88, side: THREE.DoubleSide }));
    const flagMat = this.trackMat(new THREE.MeshStandardMaterial({ color: PALETTE.CARAVEL_FLAG, roughness: 0.65, side: THREE.DoubleSide }));
    const riggingMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x3b2c1e, roughness: 0.95 }));
    const lanternMat = this.trackMat(new THREE.MeshStandardMaterial({ color: PALETTE.LANTERN_GLOW, emissive: 0xffb338, emissiveIntensity: 1.85, roughness: 0.2 }));

    const hull = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.12, beam: 0.44, depth: 0.20, sternWidth: 0.78, bowSharpness: 0.8 })),
      hullMat,
    );
    hull.position.set(0.02, 0.02, 0);
    hull.castShadow = true;
    hull.receiveShadow = true;
    this.caravelGroup.add(hull);

    const wale = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.16, beam: 0.47, depth: 0.055, sternWidth: 0.8, bowSharpness: 0.8, bevelThickness: 0.012, bevelSize: 0.01 })),
      trimMat,
    );
    wale.position.set(0.02, 0.17, 0);
    this.caravelGroup.add(wale);

    const deck = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.00, beam: 0.36, depth: 0.035, sternWidth: 0.78, bowSharpness: 0.75, bevelThickness: 0.008, bevelSize: 0.006 })),
      deckMat,
    );
    deck.position.set(0.01, 0.20, 0);
    deck.receiveShadow = true;
    this.caravelGroup.add(deck);

    const stern = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 0.42, beam: 0.37, depth: 0.17, sternWidth: 0.88, bowSharpness: 0.15, bevelThickness: 0.018, bevelSize: 0.012 })),
      trimMat,
    );
    stern.position.set(-0.34, 0.22, 0);
    stern.castShadow = true;
    this.caravelGroup.add(stern);

    const sternDeck = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.32, 0.03, 0.28)), deckMat);
    sternDeck.position.set(-0.34, 0.39, 0);
    const railBar = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.025, 0.06, 0.28)), brassMat);
    railBar.position.set(-0.50, 0.43, 0);
    const lanternPost = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.012, 0.015, 0.12, 6)), brassMat);
    lanternPost.position.set(-0.53, 0.46, 0);
    const lantern = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.052, 8, 7)), lanternMat);
    lantern.position.set(-0.53, 0.54, 0);
    this.caravelGroup.add(sternDeck, railBar, lanternPost, lantern);

    const fore = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 0.32, beam: 0.30, depth: 0.10, sternWidth: 0.92, bowSharpness: 0.85, bevelThickness: 0.014, bevelSize: 0.01 })),
      trimMat,
    );
    fore.position.set(0.38, 0.21, 0);
    fore.castShadow = true;
    this.caravelGroup.add(fore);

    const spritGeo = this.track(new THREE.CylinderGeometry(0.014, 0.026, 0.44, 7));
    spritGeo.rotateZ(-Math.PI * 0.40);
    const sprit = new THREE.Mesh(spritGeo, trimMat);
    sprit.position.set(0.68, 0.31, 0);
    sprit.castShadow = true;
    this.caravelGroup.add(sprit);

    const mainMast = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.020, 0.032, 1.04, 8)), trimMat);
    mainMast.position.set(0.05, 0.70, 0);
    mainMast.castShadow = true;
    const crowNest = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.068, 0.052, 0.065, 8)), trimMat);
    crowNest.position.set(0.05, 0.96, 0);
    const mizzenMast = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.016, 0.024, 0.70, 7)), trimMat);
    mizzenMast.position.set(-0.30, 0.63, 0);
    mizzenMast.castShadow = true;
    this.caravelGroup.add(mainMast, crowNest, mizzenMast);

    const mainYard = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.013, 0.013, 0.66, 6)), trimMat);
    mainYard.rotation.x = Math.PI / 2;
    mainYard.position.set(0.08, 0.89, 0);
    const topYard = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.010, 0.010, 0.38, 6)), trimMat);
    topYard.rotation.x = Math.PI / 2;
    topYard.position.set(0.08, 1.09, 0);
    this.caravelGroup.add(mainYard, topYard);

    const mainSail = new THREE.Mesh(this.track(createBillowingSailGeometry(0.60, 0.44, 0.16)), sailMat);
    mainSail.position.set(0.08, 0.67, 0);
    mainSail.castShadow = true;
    const topSail = new THREE.Mesh(this.track(createBillowingSailGeometry(0.35, 0.22, 0.10)), sailMat);
    topSail.position.set(0.08, 1.02, 0);
    topSail.castShadow = true;
    this.caravelGroup.add(mainSail, topSail);

    const crossV = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.022, 0.22, 0.048)), flagMat);
    crossV.position.set(0.235, 0.67, 0);
    const crossH = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.022, 0.048, 0.19)), flagMat);
    crossH.position.set(0.235, 0.70, 0);
    this.caravelGroup.add(crossV, crossH);

    const lateenGeo = this.track(new THREE.ConeGeometry(0.21, 0.38, 3));
    lateenGeo.scale(0.14, 1.0, 1.0);
    const lateen = new THREE.Mesh(lateenGeo, sailMat);
    lateen.position.set(-0.27, 0.68, 0);
    lateen.rotation.z = 0.28;
    lateen.castShadow = true;
    this.caravelGroup.add(lateen);

    const mainTop = new THREE.Vector3(0.05, 1.15, 0);
    const spritTip = new THREE.Vector3(0.84, 0.38, 0);
    const mizTop = new THREE.Vector3(-0.30, 0.94, 0);
    this.addStay(this.caravelGroup, mainTop, spritTip, 0.006, riggingMat);
    this.addStay(this.caravelGroup, mainTop, mizTop, 0.006, riggingMat);
    this.addStay(this.caravelGroup, new THREE.Vector3(0.05, 0.92, 0), new THREE.Vector3(0.0, 0.24, 0.20), 0.0055, riggingMat);
    this.addStay(this.caravelGroup, new THREE.Vector3(0.05, 0.92, 0), new THREE.Vector3(0.0, 0.24, -0.20), 0.0055, riggingMat);
    this.addStay(this.caravelGroup, new THREE.Vector3(-0.30, 0.85, 0), new THREE.Vector3(-0.38, 0.36, 0.16), 0.005, riggingMat);
    this.addStay(this.caravelGroup, new THREE.Vector3(-0.30, 0.85, 0), new THREE.Vector3(-0.38, 0.36, -0.16), 0.005, riggingMat);

    const penGeo = this.track(new THREE.PlaneGeometry(0.28, 0.095, 3, 1));
    penGeo.translate(-0.14, 0, 0);
    const pennant = new THREE.Mesh(penGeo, flagMat);
    pennant.position.set(0.05, 1.20, 0);
    this.caravelGroup.add(pennant);

    return pennant;
  }

  /** Episode II: 1890s Victorian river steam launch. */
  private buildSteamLaunch(): void {
    const hullMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x5d351d, roughness: 0.45, metalness: 0.15 }));
    const deckMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xc8a36c, roughness: 0.72, metalness: 0.05 }));
    const brassMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xe0b254, roughness: 0.24, metalness: 0.92 }));
    const awningMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf7f0dc, roughness: 0.88, side: THREE.DoubleSide }));
    const lampMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xffe8a3, emissive: 0xffbf48, emissiveIntensity: 1.75, roughness: 0.2 }));

    const hull = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.18, beam: 0.38, depth: 0.17, sternWidth: 0.72, bowSharpness: 0.9 })),
      hullMat,
    );
    hull.position.set(0.0, 0.02, 0);
    hull.castShadow = true;
    const deck = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.04, beam: 0.31, depth: 0.03, sternWidth: 0.70, bowSharpness: 0.85, bevelThickness: 0.008, bevelSize: 0.006 })),
      deckMat,
    );
    deck.position.set(0.0, 0.17, 0);
    this.steamLaunchGroup.add(hull, deck);

    const awning = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.58, 0.032, 0.34)), awningMat);
    awning.position.set(-0.08, 0.46, 0);
    awning.castShadow = true;
    this.steamLaunchGroup.add(awning);

    const postGeo = this.track(new THREE.CylinderGeometry(0.011, 0.011, 0.28, 6));
    for (const [px, pz] of [[-0.32, 0.14], [-0.32, -0.14], [0.16, 0.14], [0.16, -0.14]]) {
      const post = new THREE.Mesh(postGeo, brassMat);
      post.position.set(px, 0.32, pz);
      this.steamLaunchGroup.add(post);
    }

    const funnel = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.056, 0.068, 0.40, 12)), brassMat);
    funnel.position.set(0.26, 0.39, 0);
    funnel.castShadow = true;
    const crown = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.072, 0.056, 0.05, 12)), hullMat);
    crown.position.set(0.26, 0.59, 0);
    const bowLamp = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.042, 8, 6)), lampMat);
    bowLamp.position.set(0.52, 0.24, 0);
    this.steamLaunchGroup.add(funnel, crown, bowLamp);
  }

  /** Episode III: 1920s sculpted steel oceanographic research steamer. */
  private buildResearchSteamer(): void {
    const steelMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x22303c, roughness: 0.44, metalness: 0.62 }));
    const redBootMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xad3326, roughness: 0.60, metalness: 0.22 }));
    const deckMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x8d6e4c, roughness: 0.78, metalness: 0.08 }));
    const whiteMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf4f0e7, roughness: 0.58, metalness: 0.12 }));
    const glassMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x203948, roughness: 0.12, metalness: 0.90 }));
    const ochreMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd9a13b, roughness: 0.40, metalness: 0.55 }));
    const brassMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xffd778, emissive: 0xffb848, emissiveIntensity: 0.95, roughness: 0.22, metalness: 0.85 }));
    const lampMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xfff4c8, emissive: 0xffd86e, emissiveIntensity: 2.0, roughness: 0.15 }));
    const beamMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfff4c8, transparent: true, opacity: 0.13, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));

    const bootHull = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.48, beam: 0.44, depth: 0.08, sternWidth: 0.78, bowSharpness: 0.88, bevelThickness: 0.015, bevelSize: 0.012 })),
      redBootMat,
    );
    bootHull.position.set(0.02, -0.02, 0);
    const mainHull = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.50, beam: 0.46, depth: 0.20, sternWidth: 0.80, bowSharpness: 0.90, bevelThickness: 0.022, bevelSize: 0.016 })),
      steelMat,
    );
    mainHull.position.set(0.02, 0.06, 0);
    mainHull.castShadow = true;
    mainHull.receiveShadow = true;
    const teakDeck = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.38, beam: 0.39, depth: 0.032, sternWidth: 0.78, bowSharpness: 0.85, bevelThickness: 0.006, bevelSize: 0.005 })),
      deckMat,
    );
    teakDeck.position.set(0.02, 0.24, 0);
    teakDeck.receiveShadow = true;
    this.researchSteamerGroup.add(bootHull, mainHull, teakDeck);

    const portGeo = this.track(new THREE.CylinderGeometry(0.024, 0.024, 0.02, 8));
    portGeo.rotateX(Math.PI / 2);
    for (const px of [-0.42, -0.22, -0.02, 0.18, 0.36]) {
      for (const side of [-1, 1]) {
        const p = new THREE.Mesh(portGeo, brassMat);
        p.position.set(px, 0.17, side * 0.232);
        this.researchSteamerGroup.add(p);
      }
    }

    const lowerDeck = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.68, 0.16, 0.32)), whiteMat);
    lowerDeck.position.set(-0.04, 0.34, 0);
    lowerDeck.castShadow = true;
    const upperDeck = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.13, 0.28)), whiteMat);
    upperDeck.position.set(0.06, 0.47, 0);
    upperDeck.castShadow = true;
    const bridge = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.20, 0.13, 0.34)), whiteMat);
    bridge.position.set(0.16, 0.59, 0);
    bridge.castShadow = true;
    const bridgeGlass = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.21, 0.06, 0.35)), glassMat);
    bridgeGlass.position.set(0.17, 0.60, 0);
    this.researchSteamerGroup.add(lowerDeck, upperDeck, bridge, bridgeGlass);

    const boatGeo = this.track(
      createLoftedHullGeometry({ length: 0.28, beam: 0.10, depth: 0.055, sternWidth: 0.6, bowSharpness: 0.9, bevelThickness: 0.01, bevelSize: 0.008 }),
    );
    for (const side of [-1, 1]) {
      const boat = new THREE.Mesh(boatGeo, whiteMat);
      boat.position.set(-0.18, 0.43, side * 0.19);
      boat.castShadow = true;
      this.researchSteamerGroup.add(boat);
    }

    const stack = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.066, 0.084, 0.38, 14)), ochreMat);
    stack.position.set(-0.14, 0.68, 0);
    stack.castShadow = true;
    const stackCap = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.070, 0.070, 0.075, 14)), steelMat);
    stackCap.position.set(-0.14, 0.86, 0);
    this.researchSteamerGroup.add(stack, stackCap);

    const craneL = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.036, 0.38, 0.036)), ochreMat);
    craneL.position.set(-0.58, 0.40, 0.11);
    craneL.rotation.z = 0.22;
    const craneR = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.036, 0.38, 0.036)), ochreMat);
    craneR.position.set(-0.58, 0.40, -0.11);
    craneR.rotation.z = 0.22;
    const craneBar = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.055, 0.048, 0.28)), ochreMat);
    craneBar.position.set(-0.63, 0.56, 0);
    this.researchSteamerGroup.add(craneL, craneR, craneBar);

    const mast = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.016, 0.026, 0.60, 8)), steelMat);
    mast.position.set(0.50, 0.54, 0);
    this.researchSteamerGroup.add(mast);
    this.addStay(this.researchSteamerGroup, new THREE.Vector3(0.50, 0.80, 0), new THREE.Vector3(0.76, 0.28, 0), 0.0055, steelMat);
    this.addStay(this.researchSteamerGroup, new THREE.Vector3(0.50, 0.80, 0), new THREE.Vector3(0.16, 0.65, 0), 0.0055, steelMat);

    const lamp = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.054, 10, 8)), lampMat);
    lamp.position.set(0.28, 0.62, 0);
    const beamGeo = this.track(new THREE.ConeGeometry(0.38, 1.45, 14, 1, true));
    beamGeo.rotateZ(Math.PI / 2);
    beamGeo.translate(0.72, 0, 0);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(0.28, 0.50, 0);
    beam.rotation.z = -0.16;
    this.researchSteamerGroup.add(lamp, beam);

    const smokeGeo = this.track(new THREE.IcosahedronGeometry(0.09, 1));
    for (let i = 0; i < 4; i++) {
      const smMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xeae5dc, transparent: true, opacity: 0.4, depthWrite: false }));
      const puff = new THREE.Mesh(smokeGeo, smMat);
      puff.position.set(-0.14, 0.90, 0);
      this.researchSteamerGroup.add(puff);
      this.steamerSmoke.push(puff);
    }
  }

  private buildLandParty(): void {
    // Sleek beveled antique-brass token base beneath the rigged 3D KayKit explorer
    const plinthGeo = this.track(new THREE.CylinderGeometry(0.32, 0.38, 0.065, 24));
    const plinthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb88b3a,
        roughness: 0.32,
        metalness: 0.82,
      }),
    );
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.y = 0.032;
    plinth.castShadow = true;
    plinth.receiveShadow = true;

    const rimGeo = this.track(new THREE.CylinderGeometry(0.28, 0.29, 0.018, 24));
    const rimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b2d1d,
        roughness: 0.78,
        metalness: 0.12,
      }),
    );
    const inset = new THREE.Mesh(rimGeo, rimMat);
    inset.position.y = 0.066;

    this.landGroup.add(plinth, inset);
  }

  private ensureLandModel(era: CharacterEra): void {
    if (this.disposed) return;
    const cached = this.landModels.get(era);
    if (cached) {
      for (const [k, m] of this.landModels.entries()) {
        m.root.visible = k === this.activeEra;
      }
      return;
    }
    if (this.landRequested.has(era)) return;
    this.landRequested.add(era);

    void loadGltfCached(EXPLORER_MODEL_URLS[era])
      .then((gltf) => {
        if (this.disposed) return;
        const inst = new RiggedCharacterInstance(gltf, {
          role: 'explorer',
          scale: LAND_MODEL_SCALE,
        });
        // KayKit models face +Z; PartyMesh uses +X forward.
        inst.root.rotation.y = Math.PI / 2;
        inst.root.position.y = 0.068;
        inst.root.visible = this.activeEra === era;
        this.landGroup.add(inst.root);
        this.landModels.set(era, inst);
      })
      .catch(() => {
        if (!this.disposed) {
          this.landRequested.delete(era);
        }
      });
  }

  private buildCanoe(): void {
    const woodMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x7a4b26, roughness: 0.70, metalness: 0.06 }));
    const shirtMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xb69c6d, roughness: 0.78 }));
    const skinMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xe3b891, roughness: 0.82 }));
    const hatMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x3b352f, roughness: 0.78 }));

    const hull = new THREE.Mesh(
      this.track(createLoftedHullGeometry({ length: 1.06, beam: 0.26, depth: 0.12, sternWidth: 0.18, bowSharpness: 0.95, bevelThickness: 0.018, bevelSize: 0.014 })),
      woodMat,
    );
    hull.position.set(0, 0.02, 0);
    hull.castShadow = true;

    const seat = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.14, 0.03, 0.22)), woodMat);
    seat.position.set(-0.02, 0.14, 0);

    const torso = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.10, 0.085, 0.24, 10)), shirtMat);
    torso.scale.set(0.75, 1, 1.06);
    torso.position.set(0.02, 0.26, 0);
    torso.castShadow = true;

    const head = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.08, 12, 10)), skinMat);
    head.position.set(0.02, 0.45, 0);

    const brim = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.12, 0.125, 0.02, 12)), hatMat);
    brim.position.set(0.02, 0.50, 0);
    const crown = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.072, 0.082, 0.06, 10)), hatMat);
    crown.position.set(0.02, 0.535, 0);

    const armGeo = this.track(new THREE.CapsuleGeometry(0.032, 0.14, 4, 6));
    const armL = new THREE.Mesh(armGeo, shirtMat);
    armL.position.set(0.09, 0.30, -0.10);
    armL.rotation.z = -1.1;
    const armR = new THREE.Mesh(armGeo, shirtMat);
    armR.position.set(0.09, 0.30, 0.10);
    armR.rotation.z = -1.1;

    const paddle = new THREE.Group();
    paddle.position.set(0.10, 0.24, 0.14);
    const shaft = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.012, 0.012, 0.62, 6)), woodMat);
    shaft.rotation.z = 0.55;
    const blade = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.14, 0.02, 0.075)), woodMat);
    blade.position.set(-0.18, -0.24, 0.06);
    blade.rotation.z = 0.55;
    paddle.add(shaft, blade);
    this.canoePaddle = paddle;

    this.canoeGroup.add(hull, seat, torso, head, brim, crown, armL, armR, paddle);
  }

  public setEra(episodeId: string): void {
    this.activeEra = normalizeCharacterEra(episodeId);
    this.caravelGroup.visible = this.activeEra === 'columbus';
    this.steamLaunchGroup.visible = this.activeEra === 'livingstone';
    this.researchSteamerGroup.visible = this.activeEra === 'before-the-ice';
    for (const [k, m] of this.landModels.entries()) {
      m.root.visible = k === this.activeEra;
    }
    if (this.activeMode === 'land') {
      this.ensureLandModel(this.activeEra);
    }
  }

  private setModeVisibility(mode: TransportMode): void {
    this.activeMode = mode;
    this.shipGroup.visible = mode === 'ship';
    this.landGroup.visible = mode === 'land';
    this.canoeGroup.visible = mode === 'canoe';
    if (mode === 'land') {
      this.ensureLandModel(this.activeEra);
    }
  }

  update(
    expedition: ExpeditionState,
    world: WorldQueryLike | null,
    fogEnabled: boolean,
    zoomNormalized: number,
    dtSeconds: number,
    timeSeconds: number,
    bathymetryLens = false,
  ): void {
    if (expedition.mode !== this.activeMode) {
      this.setModeVisibility(expedition.mode);
    }

    const tx = expedition.x;
    const tz = expedition.y;
    let targetY = OCEAN_BASE_Y + 0.02;

    if (world) {
      const ix = Math.max(0, Math.min(world.width - 1, Math.floor(tx)));
      const iy = Math.max(0, Math.min(world.height - 1, Math.floor(tz)));
      const fog = fogEnabled ? world.getFog(ix, iy) : FogLevel.VISIBLE;
      if (expedition.mode === 'ship') {
        const surf = sampleSmoothTerrainY(world, tx, tz, bathymetryLens);
        targetY = Math.max(OCEAN_BASE_Y, surf) + 0.015;
      } else if (expedition.mode === 'canoe') {
        const surf = sampleSmoothTerrainY(world, tx, tz, bathymetryLens);
        targetY = Math.max(OCEAN_BASE_Y, surf) + 0.02;
      } else {
        targetY =
          fog === FogLevel.UNCHARTED
            ? FOG_SURFACE_Y
            : sampleSmoothTerrainY(world, tx, tz, bathymetryLens);
      }
    }

    const targetYaw = -expedition.headingRad;
    const targetScale = 1.0 + Math.pow(zoomNormalized, 1.35) * 2.4;

    if (!this.initialized) {
      this.currentYaw = targetYaw;
      this.currentY = targetY;
      this.currentScale = targetScale;
      this.initialized = true;
    } else {
      const k = 1 - Math.exp(-10 * dtSeconds);
      this.currentYaw += normalizeAngleDelta(this.currentYaw, targetYaw) * k;
      this.currentY += (targetY - this.currentY) * k;
      this.currentScale += (targetScale - this.currentScale) * k;
    }

    this.group.position.set(tx, this.currentY, tz);
    this.visualRoot.rotation.y = this.currentYaw;
    this.visualRoot.scale.setScalar(this.currentScale);

    const moving = Math.hypot(expedition.vx, expedition.vy) > 0.05;
    if (expedition.mode === 'ship' || expedition.mode === 'canoe') {
      const bob = Math.sin(timeSeconds * 2.4) * 0.032;
      const roll = Math.sin(timeSeconds * 1.85) * 0.05;
      const pitch = Math.cos(timeSeconds * 2.1) * (moving ? 0.042 : 0.02);
      this.visualRoot.position.y = bob;
      this.visualRoot.rotation.x = roll;
      this.visualRoot.rotation.z = pitch;
      this.shipPennant.rotation.y = Math.sin(timeSeconds * 6.5) * 0.24;
      if (expedition.mode === 'canoe' && this.canoePaddle) {
        this.canoePaddle.rotation.x = moving ? Math.sin(timeSeconds * 7.2) * 0.42 : 0;
      }
      if (this.activeEra === 'before-the-ice') {
        for (let i = 0; i < this.steamerSmoke.length; i++) {
          const puff = this.steamerSmoke[i];
          const t = (timeSeconds * (moving ? 1.15 : 0.62) + i * 0.25) % 1;
          puff.position.set(
            -0.14 - t * (moving ? 1.05 : 0.44),
            0.90 + t * 0.80,
            Math.sin(timeSeconds * 2 + i) * 0.06,
          );
          puff.scale.setScalar(0.55 + t * 1.25);
          const mat = puff.material as THREE.MeshBasicMaterial;
          mat.opacity = 0.40 * (1 - t);
        }
      }
    } else {
      this.visualRoot.position.y = 0;
      this.visualRoot.rotation.x = 0;
      this.visualRoot.rotation.z = 0;
      const model = this.landModels.get(this.activeEra);
      if (model) {
        model.setState(moving ? 'walk' : 'idle');
        model.update(dtSeconds);
      }
    }

    const ringScale = this.currentScale * (1 + 0.09 * Math.sin(timeSeconds * 3.0));
    this.compassRing.scale.set(ringScale, 1, ringScale);

    if (expedition.targetX !== null && expedition.targetY !== null) {
      this.waypointGroup.visible = true;
      let wpY = OCEAN_BASE_Y + 0.08;
      if (world) {
        const wix = Math.max(0, Math.min(world.width - 1, Math.floor(expedition.targetX)));
        const wiy = Math.max(0, Math.min(world.height - 1, Math.floor(expedition.targetY)));
        const wFog = fogEnabled ? world.getFog(wix, wiy) : FogLevel.VISIBLE;
        wpY =
          wFog === FogLevel.UNCHARTED
            ? FOG_SURFACE_Y
            : Math.max(OCEAN_BASE_Y, sampleSmoothTerrainY(world, expedition.targetX, expedition.targetY, bathymetryLens));
      }
      this.waypointGroup.position.set(expedition.targetX, wpY + 0.04, expedition.targetY);
      const wpScale = 1 + Math.pow(zoomNormalized, 1.35) * 1.9;
      this.waypointPin.scale.set(wpScale * 0.85, wpScale * 1.45, wpScale * 0.85);
      this.waypointPin.position.y = wpScale * 0.72 + Math.sin(timeSeconds * 4.2) * 0.14;
      this.waypointPin.rotation.y = timeSeconds * 2.2;
      const rPulse = wpScale * (1 + 0.25 * Math.sin(timeSeconds * 4.0));
      this.waypointRing.scale.set(rPulse, 1, rPulse);
    } else {
      this.waypointGroup.visible = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const inst of this.landModels.values()) inst.dispose();
    this.geometries = [];
    this.materials = [];
    this.landModels.clear();
    this.landRequested.clear();
  }
}
