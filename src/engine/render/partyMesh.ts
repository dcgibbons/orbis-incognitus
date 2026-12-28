import * as THREE from 'three';
import { FogLevel } from '../types.ts';
import type { ExpeditionState, TransportMode, WorldQueryLike } from '../types.ts';
import { getTileSurfaceY } from './chunkMesh.ts';
import { PALETTE } from './palette.ts';

function normalizeAngleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Handcrafted miniature party representation:
 * - ship: low-poly wooden Spanish caravel with billowing cream sails & pennant
 * - land: expedition explorer figure + fluttering crimson banner
 * - canoe: carved wooden river dugout canoe + explorer
 * Includes an under-party brass compass ring and floating waypoint destination pin.
 */
export class PartyMesh {
  readonly group = new THREE.Group();
  readonly waypointGroup = new THREE.Group();

  private shipGroup = new THREE.Group();
  private landGroup = new THREE.Group();
  private canoeGroup = new THREE.Group();
  private visualRoot = new THREE.Group();
  private compassRing: THREE.Mesh;
  private shipPennant: THREE.Mesh;
  private landBanner: THREE.Mesh;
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

    this.shipPennant = this.buildCaravel();
    this.landBanner = this.buildLandParty();
    this.buildCanoe();

    // Subtle brass compass ring beneath the party so it's legible at any zoom.
    const ringGeo = new THREE.RingGeometry(0.56, 0.69, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: PALETTE.BRASS_BRIGHT,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.compassRing = new THREE.Mesh(ringGeo, ringMat);
    this.compassRing.position.y = 0.03;
    this.group.add(this.compassRing);
    this.geometries.push(ringGeo);
    this.materials.push(ringMat);

    // Floating brass-gold waypoint marker pin for click-to-set-course.
    const pinGeo = new THREE.OctahedronGeometry(0.24, 0);
    pinGeo.scale(0.85, 1.45, 0.85);
    const pinMat = new THREE.MeshStandardMaterial({
      color: PALETTE.WAYPOINT_GOLD,
      emissive: 0xb67212,
      emissiveIntensity: 0.6,
      roughness: 0.25,
      metalness: 0.8,
      flatShading: true,
    });
    this.waypointPin = new THREE.Mesh(pinGeo, pinMat);
    this.waypointPin.position.y = 0.78;
    this.waypointPin.castShadow = true;

    const wpRingGeo = new THREE.RingGeometry(0.32, 0.44, 24);
    wpRingGeo.rotateX(-Math.PI / 2);
    const wpRingMat = new THREE.MeshBasicMaterial({
      color: PALETTE.WAYPOINT_GOLD,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.waypointRing = new THREE.Mesh(wpRingGeo, wpRingMat);
    this.waypointRing.position.y = 0.05;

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

  /** Local +X is forward (bow). */
  private buildCaravel(): THREE.Mesh {
    const hullMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_HULL,
        roughness: 0.78,
        metalness: 0.06,
        flatShading: true,
      }),
    );
    const trimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_TRIM,
        roughness: 0.72,
        metalness: 0.1,
        flatShading: true,
      }),
    );
    const sailMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_SAIL,
        roughness: 0.88,
        metalness: 0.0,
        side: THREE.DoubleSide,
        flatShading: true,
      }),
    );
    const flagMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_FLAG,
        roughness: 0.7,
        side: THREE.DoubleSide,
        flatShading: true,
      }),
    );
    const lanternMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.LANTERN_GLOW,
        emissive: 0xffb338,
        emissiveIntensity: 1.25,
        roughness: 0.25,
      }),
    );

    // Main curved wooden hull
    const hullGeo = this.track(new THREE.BoxGeometry(0.86, 0.24, 0.36));
    const hull = new THREE.Mesh(hullGeo, hullMat);
    hull.position.set(0, 0.12, 0);
    hull.castShadow = true;
    this.shipGroup.add(hull);

    // Pointed bow prow
    const prowGeo = this.track(new THREE.ConeGeometry(0.22, 0.36, 4));
    prowGeo.rotateZ(-Math.PI / 2);
    prowGeo.rotateX(Math.PI / 4);
    const prow = new THREE.Mesh(prowGeo, hullMat);
    prow.position.set(0.56, 0.14, 0);
    prow.scale.set(1, 0.78, 0.96);
    prow.castShadow = true;
    this.shipGroup.add(prow);

    // Raised stern quarterdeck
    const sternGeo = this.track(new THREE.BoxGeometry(0.32, 0.18, 0.34));
    const stern = new THREE.Mesh(sternGeo, trimMat);
    stern.position.set(-0.29, 0.29, 0);
    stern.castShadow = true;
    this.shipGroup.add(stern);

    // Subtle forecastle bump
    const foreGeo = this.track(new THREE.BoxGeometry(0.22, 0.10, 0.30));
    const fore = new THREE.Mesh(foreGeo, trimMat);
    fore.position.set(0.31, 0.27, 0);
    this.shipGroup.add(fore);

    // Bowsprit
    const spritGeo = this.track(new THREE.CylinderGeometry(0.015, 0.025, 0.36, 5));
    spritGeo.rotateZ(-Math.PI * 0.39);
    const sprit = new THREE.Mesh(spritGeo, trimMat);
    sprit.position.set(0.66, 0.28, 0);
    this.shipGroup.add(sprit);

    // Main mast + mizzen mast
    const mainMastGeo = this.track(new THREE.CylinderGeometry(0.022, 0.032, 0.95, 6));
    const mainMast = new THREE.Mesh(mainMastGeo, trimMat);
    mainMast.position.set(0.06, 0.65, 0);
    mainMast.castShadow = true;
    this.shipGroup.add(mainMast);

    const mizzenMastGeo = this.track(new THREE.CylinderGeometry(0.018, 0.024, 0.62, 6));
    const mizzenMast = new THREE.Mesh(mizzenMastGeo, trimMat);
    mizzenMast.position.set(-0.28, 0.56, 0);
    this.shipGroup.add(mizzenMast);

    // Curved billowing main canvas sail
    const mainSailGeo = this.track(
      new THREE.CylinderGeometry(0.34, 0.34, 0.54, 8, 1, true, -Math.PI * 0.36, Math.PI * 0.72),
    );
    mainSailGeo.rotateZ(Math.PI / 2);
    mainSailGeo.rotateY(Math.PI / 2);
    const mainSail = new THREE.Mesh(mainSailGeo, sailMat);
    mainSail.position.set(0.11, 0.68, 0);
    mainSail.scale.set(0.45, 0.95, 1.0);
    mainSail.castShadow = true;
    this.shipGroup.add(mainSail);

    // Cross emblem on main sail
    const crossV = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.02, 0.22, 0.045)), flagMat);
    crossV.position.set(0.272, 0.68, 0);
    const crossH = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.02, 0.045, 0.20)), flagMat);
    crossH.position.set(0.272, 0.71, 0);
    this.shipGroup.add(crossV, crossH);

    // Mizzen triangular lateen sail
    const lateenGeo = this.track(new THREE.ConeGeometry(0.20, 0.34, 3));
    lateenGeo.scale(0.16, 1.0, 1.0);
    const lateen = new THREE.Mesh(lateenGeo, sailMat);
    lateen.position.set(-0.24, 0.62, 0);
    lateen.rotation.z = 0.25;
    lateen.castShadow = true;
    this.shipGroup.add(lateen);

    // Fluttering crimson stern/mast pennant
    const penGeo = this.track(new THREE.PlaneGeometry(0.26, 0.09, 2, 1));
    penGeo.translate(-0.13, 0, 0);
    const pennant = new THREE.Mesh(penGeo, flagMat);
    pennant.position.set(0.06, 1.09, 0);
    this.shipGroup.add(pennant);

    // Warm brass stern lantern
    const lantern = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.048, 6, 5)), lanternMat);
    lantern.position.set(-0.46, 0.41, 0);
    this.shipGroup.add(lantern);

    return pennant;
  }

  private buildLandParty(): THREE.Mesh {
    const baseMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.BRASS,
        roughness: 0.4,
        metalness: 0.75,
        flatShading: true,
      }),
    );
    const cloakMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.EXPLORER_CLOAK,
        roughness: 0.82,
        flatShading: true,
      }),
    );
    const metalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.EXPLORER_METAL,
        roughness: 0.35,
        metalness: 0.75,
        flatShading: true,
      }),
    );
    const poleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_HULL,
        roughness: 0.85,
      }),
    );
    const skinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6c199,
        roughness: 0.85,
      }),
    );
    const flagMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.CARAVEL_FLAG,
        roughness: 0.65,
        side: THREE.DoubleSide,
      }),
    );

    // Miniature painted brass base disc
    const base = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.30, 0.34, 0.06, 12)), baseMat);
    base.position.y = 0.03;
    base.castShadow = true;
    this.landGroup.add(base);

    // Explorer figure (lead conquistador)
    const body = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.14, 0.38, 7)), cloakMat);
    body.position.set(0.08, 0.25, 0);
    body.castShadow = true;
    this.landGroup.add(body);

    const head = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.085, 7, 6)), skinMat);
    head.position.set(0.08, 0.47, 0);
    this.landGroup.add(head);

    const helmet = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.105, 0.11, 7)), metalMat);
    helmet.position.set(0.08, 0.54, 0);
    this.landGroup.add(helmet);

    // Companion figure behind
    const compBody = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.105, 0.29, 6)), poleMat);
    compBody.position.set(-0.14, 0.20, 0.10);
    this.landGroup.add(compBody);
    const compHead = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.065, 6, 5)), skinMat);
    compHead.position.set(-0.14, 0.38, 0.10);
    this.landGroup.add(compHead);

    // Tall expedition banner pole
    const pole = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.022, 0.025, 1.05, 5)), poleMat);
    pole.position.set(-0.08, 0.56, -0.09);
    pole.castShadow = true;
    this.landGroup.add(pole);

    const finial = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.055, 0)), baseMat);
    finial.position.set(-0.08, 1.11, -0.09);
    this.landGroup.add(finial);

    const bannerGeo = this.track(new THREE.PlaneGeometry(0.38, 0.20, 2, 1));
    bannerGeo.translate(-0.19, 0, 0);
    const banner = new THREE.Mesh(bannerGeo, flagMat);
    banner.position.set(-0.08, 0.96, -0.09);
    this.landGroup.add(banner);

    return banner;
  }

  private buildCanoe(): void {
    const woodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7c4e2a,
        roughness: 0.82,
        flatShading: true,
      }),
    );
    const cloakMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: PALETTE.EXPLORER_CLOAK,
        roughness: 0.8,
        flatShading: true,
      }),
    );
    const skinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6c199,
        roughness: 0.85,
      }),
    );
    const hull = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.70, 0.12, 0.22)), woodMat);
    hull.position.set(0, 0.08, 0);
    hull.castShadow = true;
    this.canoeGroup.add(hull);

    const tipGeo = this.track(new THREE.ConeGeometry(0.11, 0.22, 4));
    tipGeo.rotateZ(-Math.PI / 2);
    const bow = new THREE.Mesh(tipGeo, woodMat);
    bow.position.set(0.45, 0.11, 0);
    const stern = new THREE.Mesh(tipGeo, woodMat);
    stern.rotation.y = Math.PI;
    stern.position.set(-0.45, 0.11, 0);
    this.canoeGroup.add(bow, stern);

    const explorer = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.11, 0.29, 6)), cloakMat);
    explorer.position.set(0.05, 0.25, 0);
    const head = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.072, 6, 5)), skinMat);
    head.position.set(0.05, 0.42, 0);
    this.canoeGroup.add(explorer, head);
  }

  private setModeVisibility(mode: TransportMode): void {
    this.activeMode = mode;
    this.shipGroup.visible = mode === 'ship';
    this.landGroup.visible = mode === 'land';
    this.canoeGroup.visible = mode === 'canoe';
  }

  update(
    expedition: ExpeditionState,
    world: WorldQueryLike | null,
    fogEnabled: boolean,
    zoomNormalized: number,
    dtSeconds: number,
    timeSeconds: number,
  ): void {
    if (expedition.mode !== this.activeMode) {
      this.setModeVisibility(expedition.mode);
    }

    const tx = expedition.x;
    const tz = expedition.y;
    let targetY = 0.02;

    if (world) {
      const ix = Math.max(0, Math.min(world.width - 1, Math.floor(tx)));
      const iy = Math.max(0, Math.min(world.height - 1, Math.floor(tz)));
      const fog = fogEnabled ? world.getFog(ix, iy) : FogLevel.VISIBLE;
      const uncharted = fog === FogLevel.UNCHARTED;
      targetY = getTileSurfaceY(world.getTerrain(ix, iy), world.getElevation(ix, iy), ix, iy, uncharted);
      if (expedition.mode === 'ship' || expedition.mode === 'canoe') {
        targetY = Math.max(targetY, -0.02) + 0.015;
      }
    }

    // headingRad follows atan2(vy, vx); local +X points forward so rotation.y = -headingRad.
    const targetYaw = -expedition.headingRad;
    // Scale miniature gently up at full World Chart zoom so the expedition stays easy to spot.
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
      const bob = Math.sin(timeSeconds * 2.5) * 0.035;
      const roll = Math.sin(timeSeconds * 1.9) * 0.055;
      const pitch = Math.cos(timeSeconds * 2.1) * (moving ? 0.045 : 0.025);
      this.visualRoot.position.y = bob;
      this.visualRoot.rotation.x = roll;
      this.visualRoot.rotation.z = pitch;
      this.shipPennant.rotation.y = Math.sin(timeSeconds * 6.5) * 0.22;
    } else {
      const bob = moving ? Math.abs(Math.sin(timeSeconds * 8.0)) * 0.05 : 0;
      this.visualRoot.position.y = bob;
      this.visualRoot.rotation.x = 0;
      this.visualRoot.rotation.z = 0;
      this.landBanner.rotation.y = Math.sin(timeSeconds * 5.2) * 0.18;
    }

    // Subtle brass compass ring pulse underneath
    const ringScale = this.currentScale * (1 + 0.11 * Math.sin(timeSeconds * 3.0));
    this.compassRing.scale.set(ringScale, 1, ringScale);

    // Optional glowing waypoint marker pin
    if (expedition.targetX !== null && expedition.targetY !== null) {
      this.waypointGroup.visible = true;
      let wpY = 0.08;
      if (world) {
        const wix = Math.max(0, Math.min(world.width - 1, Math.floor(expedition.targetX)));
        const wiy = Math.max(0, Math.min(world.height - 1, Math.floor(expedition.targetY)));
        const wFog = fogEnabled ? world.getFog(wix, wiy) : FogLevel.VISIBLE;
        wpY = getTileSurfaceY(
          world.getTerrain(wix, wiy),
          world.getElevation(wix, wiy),
          wix,
          wiy,
          wFog === FogLevel.UNCHARTED,
        );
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
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.geometries = [];
    this.materials = [];
  }
}
