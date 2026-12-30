import * as THREE from 'three';
import type {
  SonarBearingHint,
  SonarEcho,
  SonarEchoKind,
  SonarPulseState,
} from '../sim/fieldOps.ts';
import type { WorldQueryLike } from '../types.ts';

const MAX_RINGS = 4;
const MAX_ECHO_BLIPS = 48;

const COLOR_SEA_RING = 0x46e0e8;
const COLOR_LAND_RING = 0xf2c95d;

const ECHO_COLORS: Record<SonarEchoKind, number> = {
  shelf: 0x38d0d8,
  masonry: 0xf0a848,
  megalith: 0xffe066,
  settlement: 0xe8dfc8,
};

interface EchoBlipSlot {
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  pin: THREE.Mesh;
  pinMat: THREE.MeshBasicMaterial;
}

/**
 * Zero-allocation 3D overlay rendering active Sonar / Survey rings, lingering
 * echo blips, and an optional outer-fringe directional bearing chevron.
 */
export class SonarOverlay {
  public readonly group = new THREE.Group();

  private readonly ringGeo: THREE.RingGeometry;
  private readonly blipRingGeo: THREE.RingGeometry;
  private readonly blipPinGeo: THREE.OctahedronGeometry;
  private readonly chevronGeo: THREE.ConeGeometry;

  private readonly pulseRings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  private readonly echoBlips: EchoBlipSlot[] = [];
  private readonly chevronMesh: THREE.Mesh;
  private readonly chevronMat: THREE.MeshBasicMaterial;

  constructor() {
    this.group.name = 'sonarOverlay';

    this.ringGeo = new THREE.RingGeometry(0.92, 1.0, 64);
    this.ringGeo.rotateX(-Math.PI / 2);

    this.blipRingGeo = new THREE.RingGeometry(0.55, 0.85, 24);
    this.blipRingGeo.rotateX(-Math.PI / 2);

    this.blipPinGeo = new THREE.OctahedronGeometry(0.32, 0);

    this.chevronGeo = new THREE.ConeGeometry(0.36, 1.15, 4);
    this.chevronGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < MAX_RINGS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: COLOR_SEA_RING,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      mesh.position.y = 0.28;
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.pulseRings.push({ mesh, mat });
    }

    for (let i = 0; i < MAX_ECHO_BLIPS; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const ringMat = new THREE.MeshBasicMaterial({
        color: ECHO_COLORS.shelf,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(this.blipRingGeo, ringMat);
      ring.position.y = 0.34;
      ring.renderOrder = 7;

      const pinMat = new THREE.MeshBasicMaterial({
        color: ECHO_COLORS.shelf,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const pin = new THREE.Mesh(this.blipPinGeo, pinMat);
      pin.position.y = 0.95;
      pin.renderOrder = 8;

      group.add(ring, pin);
      this.group.add(group);
      this.echoBlips.push({ group, ring, ringMat, pin, pinMat });
    }

    this.chevronMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.chevronMesh = new THREE.Mesh(this.chevronGeo, this.chevronMat);
    this.chevronMesh.visible = false;
    this.chevronMesh.renderOrder = 9;
    this.group.add(this.chevronMesh);
  }

  public sync(
    pulses: readonly SonarPulseState[],
    echoes: readonly SonarEcho[],
    _world: WorldQueryLike | null,
    partyX: number,
    partyY: number,
    bearingHint: SonarBearingHint | null,
    elapsedSeconds: number,
  ): void {
    // Expanding rings
    for (let i = 0; i < this.pulseRings.length; i++) {
      const slot = this.pulseRings[i];
      if (i >= pulses.length) {
        slot.mesh.visible = false;
        continue;
      }
      const p = pulses[i];
      const progress = p.maxRadius > 0 ? p.radius / p.maxRadius : 1;
      const fade = Math.max(0, 1 - progress * progress);
      slot.mesh.visible = p.radius > 0.1 && fade > 0.01;
      slot.mesh.position.set(p.originX, 0.28, p.originY);
      slot.mesh.scale.set(Math.max(0.2, p.radius), 1, Math.max(0.2, p.radius));
      slot.mat.color.setHex(p.medium === 'sea' ? COLOR_SEA_RING : COLOR_LAND_RING);
      slot.mat.opacity = 0.72 * fade;
    }

    // Lingering echo blips
    for (let i = 0; i < this.echoBlips.length; i++) {
      const slot = this.echoBlips[i];
      if (i >= echoes.length) {
        slot.group.visible = false;
        continue;
      }
      const e = echoes[i];
      const life = e.maxTtl > 0 ? Math.max(0, e.ttl / e.maxTtl) : 0;
      const isMajor = e.kind === 'megalith' || e.kind === 'masonry';
      const pulseWave = 0.85 + 0.18 * Math.sin(elapsedSeconds * (isMajor ? 5.2 : 3.0) + i * 0.9);
      const color = ECHO_COLORS[e.kind];

      slot.group.visible = life > 0.01;
      slot.group.position.set(e.x, 0, e.y);

      const baseScale = e.kind === 'megalith' ? 1.55 : e.kind === 'masonry' ? 1.15 : 0.85;
      slot.ring.scale.set(baseScale * pulseWave, 1, baseScale * pulseWave);
      slot.ringMat.color.setHex(color);
      slot.ringMat.opacity = life * (0.45 + 0.45 * e.strength);

      slot.pin.visible = isMajor;
      if (isMajor) {
        slot.pin.position.y = 0.95 + Math.sin(elapsedSeconds * 3.8 + i) * 0.22;
        slot.pin.rotation.y = elapsedSeconds * 2.1 + i;
        const pinScale = e.kind === 'megalith' ? 1.25 : 0.85;
        slot.pin.scale.setScalar(pinScale);
        slot.pinMat.color.setHex(color);
        slot.pinMat.opacity = life * 0.9;
      }
    }

    // Outer-fringe bearing whisper chevron orbiting party miniature
    if (bearingHint && bearingHint.ttl > 0) {
      const life = Math.max(0, bearingHint.ttl / bearingHint.maxTtl);
      const orbit = 3.2 + Math.sin(elapsedSeconds * 4.5) * 0.28;
      const cx = partyX + Math.cos(bearingHint.angleRad) * orbit;
      const cz = partyY + Math.sin(bearingHint.angleRad) * orbit;
      this.chevronMesh.visible = true;
      this.chevronMesh.position.set(cx, 1.15, cz);
      // Cone tip points along +Z by default after rotateX(PI/2); orient toward angleRad
      this.chevronMesh.rotation.set(0, Math.atan2(Math.cos(bearingHint.angleRad), Math.sin(bearingHint.angleRad)), 0);
      this.chevronMat.color.setHex(bearingHint.kind === 'megalith' ? 0xffe066 : 0xf0a848);
      this.chevronMat.opacity = life * (0.6 + 0.3 * Math.sin(elapsedSeconds * 6));
    } else {
      this.chevronMesh.visible = false;
    }
  }

  public clear(): void {
    for (const s of this.pulseRings) s.mesh.visible = false;
    for (const b of this.echoBlips) b.group.visible = false;
    this.chevronMesh.visible = false;
  }

  public dispose(): void {
    this.clear();
    this.ringGeo.dispose();
    this.blipRingGeo.dispose();
    this.blipPinGeo.dispose();
    this.chevronGeo.dispose();
    for (const s of this.pulseRings) s.mat.dispose();
    for (const b of this.echoBlips) {
      b.ringMat.dispose();
      b.pinMat.dispose();
    }
    this.chevronMat.dispose();
  }
}
