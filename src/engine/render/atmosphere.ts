import * as THREE from 'three';
import { FogLevel } from '../types.ts';
import type { ExpeditionState, WorldQueryLike } from '../types.ts';
import { OCEAN_BASE_Y, sampleSmoothTerrainY } from './chunkMesh.ts';

const WAKE_POOL_SIZE = 26;
const SMOKE_POOL_SIZE = 32;

interface WakeSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  baseScale: number;
}

interface SmokeAnchor {
  x: number;
  y: number;
  z: number;
  isPort: boolean;
}

interface SmokeSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  anchorIndex: number;
  phase: number;
  speed: number;
}

/**
 * Procedural living-world atmosphere layer:
 * - Pooled delicate seafoam wake trails behind moving ships/canoes
 * - Gentle curling smoke plumes rising from Ports and discovered settlements
 *
 * Overhead drifting clouds were removed so they never obscure the chart.
 * Zero per-frame geometry/material allocation; full dispose().
 */
export class AtmosphereLayer {
  public readonly group = new THREE.Group();

  private readonly wakeGeo: THREE.RingGeometry;
  private readonly smokeGeo: THREE.IcosahedronGeometry;

  private readonly wakes: WakeSlot[] = [];
  private readonly smokes: SmokeSlot[] = [];
  private smokeAnchors: SmokeAnchor[] = [];

  private wakeCursor = 0;
  private wakeAccum = 0;
  private lastAnchorRefresh = -10;

  constructor() {
    this.group.name = 'AtmosphereLayer';

    this.wakeGeo = new THREE.RingGeometry(0.10, 0.145, 24);
    this.wakeGeo.rotateX(-Math.PI / 2);

    this.smokeGeo = new THREE.IcosahedronGeometry(0.18, 1);

    for (let i = 0; i < WAKE_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xdff6f8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.wakeGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.wakes.push({
        mesh,
        mat,
        active: false,
        age: 0,
        maxAge: 1.25,
        baseScale: 0.45,
      });
    }

    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf0e9da,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.smokeGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.smokes.push({
        mesh,
        mat,
        anchorIndex: i,
        phase: (i * 0.37) % 1,
        speed: 0.24 + (i % 5) * 0.03,
      });
    }
  }

  public setWorld(world: WorldQueryLike, _episodeId: string): void {
    this.lastAnchorRefresh = -10;
    this.clearDynamic();
    this.refreshSmokeAnchors(world, true);
  }

  private refreshSmokeAnchors(world: WorldQueryLike, fogEnabled: boolean): void {
    const anchors: SmokeAnchor[] = [];
    for (const st of world.data.structures) {
      if (st.kind === 'PORT' || st.kind === 'TICKET_OFFICE') {
        const y = Math.max(OCEAN_BASE_Y + 0.3, sampleSmoothTerrainY(world, st.x, st.y, false)) + 0.65;
        anchors.push({ x: st.x, y, z: st.y, isPort: true });
      }
    }
    for (const stl of world.data.settlements) {
      if (anchors.length >= 16) break;
      const visible =
        stl.discovered ||
        !fogEnabled ||
        world.getFog(Math.floor(stl.x), Math.floor(stl.y)) >= FogLevel.RUMORED;
      if (visible) {
        const y = Math.max(OCEAN_BASE_Y + 0.25, sampleSmoothTerrainY(world, stl.x + 0.5, stl.y + 0.5, false)) + 0.48;
        anchors.push({ x: stl.x + 0.5, y, z: stl.y + 0.5, isPort: false });
      }
    }
    this.smokeAnchors = anchors;
  }

  public update(
    dt: number,
    elapsed: number,
    expedition: ExpeditionState | null,
    world: WorldQueryLike | null,
    fogEnabled: boolean,
  ): void {
    const movingOnWater =
      Boolean(expedition) &&
      (expedition!.mode === 'ship' || expedition!.mode === 'canoe') &&
      Math.hypot(expedition!.vx, expedition!.vy) > 0.05;
    if (movingOnWater && expedition) {
      this.wakeAccum += dt;
      if (this.wakeAccum >= 0.18) {
        this.wakeAccum = 0;
        const slot = this.wakes[this.wakeCursor];
        this.wakeCursor = (this.wakeCursor + 1) % this.wakes.length;
        slot.active = true;
        slot.age = 0;
        slot.maxAge = 1.25;
        slot.baseScale = expedition.mode === 'ship' ? 0.45 : 0.30;
        const backX = expedition.x - Math.cos(expedition.headingRad) * 0.68;
        const backZ = expedition.y - Math.sin(expedition.headingRad) * 0.68;
        slot.mesh.position.set(backX, OCEAN_BASE_Y + 0.04, backZ);
        slot.mesh.scale.setScalar(slot.baseScale);
        slot.mesh.visible = true;
        slot.mat.opacity = 0.36;
      }
    } else {
      this.wakeAccum = 0;
    }

    for (const w of this.wakes) {
      if (!w.active) continue;
      w.age += dt;
      if (w.age >= w.maxAge) {
        w.active = false;
        w.mesh.visible = false;
        continue;
      }
      const t = w.age / w.maxAge;
      const sc = w.baseScale * (1 + t * 0.45);
      w.mesh.scale.set(sc, 1, sc);
      w.mat.opacity = 0.36 * (1 - t) * (1 - t);
    }

    if (world && elapsed - this.lastAnchorRefresh > 2.5) {
      this.lastAnchorRefresh = elapsed;
      this.refreshSmokeAnchors(world, fogEnabled);
    }

    const anchorCount = this.smokeAnchors.length;
    for (let i = 0; i < this.smokes.length; i++) {
      const s = this.smokes[i];
      if (anchorCount === 0) {
        s.mesh.visible = false;
        continue;
      }
      const a = this.smokeAnchors[i % anchorCount];
      s.phase = (s.phase + s.speed * dt) % 1;
      const t = s.phase;
      const lift = t * (a.isPort ? 3.2 : 2.1);
      const driftX = t * 1.15 + Math.sin(elapsed * 1.3 + i) * 0.14;
      const driftZ = t * 0.35 + Math.cos(elapsed * 1.1 + i * 0.7) * 0.1;
      const sc = (a.isPort ? 0.95 : 0.68) * (0.45 + t * 1.35);
      s.mesh.visible = true;
      s.mesh.position.set(a.x + driftX, a.y + lift, a.z + driftZ);
      s.mesh.scale.setScalar(sc);
      s.mat.opacity = (a.isPort ? 0.32 : 0.22) * Math.sin(t * Math.PI);
    }
  }

  public clearDynamic(): void {
    for (const w of this.wakes) {
      w.active = false;
      w.mesh.visible = false;
    }
    for (const s of this.smokes) {
      s.mesh.visible = false;
    }
    this.wakeAccum = 0;
  }

  public dispose(): void {
    this.clearDynamic();
    this.wakeGeo.dispose();
    this.smokeGeo.dispose();
    for (const w of this.wakes) w.mat.dispose();
    for (const s of this.smokes) s.mat.dispose();
  }
}
