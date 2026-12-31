import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export type CharacterAnimState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'attack'
  | 'hit'
  | 'death'
  | 'cheer'
  | 'interact';

export type CharacterRole = 'explorer' | 'chief' | 'warrior' | 'villager';

const ANIM_CLIP_NAMES: Record<CharacterAnimState, string> = {
  idle: 'Idle',
  walk: 'Walking_A',
  run: 'Running_A',
  attack: '1H_Melee_Attack_Slice_Diagonal',
  hit: 'Hit_A',
  death: 'Death_A',
  cheer: 'Cheer',
  interact: 'Interact',
};

const DEATH_POSE_CLIP = 'Death_A_Pose';

const loader = new GLTFLoader();
const gltfCache = new Map<string, Promise<GLTF>>();

/** Loads and caches a GLTF/GLB asset; clears cache on failure so retries succeed. */
export function loadGltfCached(url: string): Promise<GLTF> {
  const existing = gltfCache.get(url);
  if (existing) return existing;
  const promise = new Promise<GLTF>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        // Ensure embedded baseColor textures render in sRGB space with crisp filtering
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (mat instanceof THREE.MeshStandardMaterial && mat.map) {
                mat.map.colorSpace = THREE.SRGBColorSpace;
                mat.roughness = Math.max(0.55, mat.roughness);
                mat.metalness = Math.min(0.25, mat.metalness);
                mat.needsUpdate = true;
              }
            }
          }
        });
        resolve(gltf);
      },
      undefined,
      (err) => {
        gltfCache.delete(url);
        reject(err);
      },
    );
  });
  gltfCache.set(url, promise);
  return promise;
}

/** Clones a static building/prop GLTF with shadows enabled and optional soft tint. */
export function cloneStaticGltf(
  gltf: GLTF,
  opts?: { tintHex?: number },
): { root: THREE.Object3D; clonedMaterials: THREE.Material[] } {
  const root = gltf.scene.clone(true);
  const clonedMaterials: THREE.Material[] = [];
  const matCache = new Map<THREE.Material, THREE.Material>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (opts?.tintHex !== undefined) {
      const tint = new THREE.Color(opts.tintHex);
      const cloneOne = (m: THREE.Material): THREE.Material => {
        let c = matCache.get(m);
        if (!c) {
          c = m.clone();
          if (c instanceof THREE.MeshStandardMaterial) {
            c.color.lerp(tint, 0.35);
          }
          matCache.set(m, c);
          clonedMaterials.push(c);
        }
        return c;
      };
      obj.material = Array.isArray(obj.material)
        ? obj.material.map(cloneOne)
        : cloneOne(obj.material);
    }
  });

  return { root, clonedMaterials };
}

/** Toggles KayKit weapon/shield attachment nodes cleanly for each role. */
function applyRoleAccessories(root: THREE.Object3D, role: CharacterRole): void {
  const hideAllWeapons = new Set([
    '1H_Sword_Offhand',
    'Badge_Shield',
    'Rectangle_Shield',
    'Round_Shield',
    'Spike_Shield',
    '1H_Sword',
    '2H_Sword',
    '1H_Crossbow',
    '2H_Crossbow',
    'Knife',
    'Knife_Offhand',
    'Arrow',
    'Quiver',
    'Spellbook',
    'Spellbook_open',
    '1H_Wand',
    '2H_Staff',
    '1H_Axe_Offhand',
    'Barbarian_Round_Shield',
    '1H_Axe',
    '2H_Axe',
    'Mug',
  ]);

  const keep = new Set<string>();
  if (role === 'explorer') {
    keep.add('1H_Sword');
    keep.add('Badge_Shield');
  } else if (role === 'chief') {
    keep.add('2H_Staff');
  } else if (role === 'warrior') {
    keep.add('1H_Axe');
    keep.add('Barbarian_Round_Shield');
  }
  // 'villager' keeps no weapons

  root.traverse((obj) => {
    if (!obj.name) return;
    if (hideAllWeapons.has(obj.name)) {
      obj.visible = keep.has(obj.name);
    }
  });
}

/**
 * Animated skeletal-rigged KayKit character instance driven by THREE.AnimationMixer.
 * Uses SkeletonUtils.clone so multiple NPCs share one cached GLTF geometry/texture cleanly.
 */
export class RiggedCharacterInstance {
  readonly root: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly clonedMaterials: THREE.Material[] = [];
  private activeAction: THREE.AnimationAction | null = null;
  private currentState: CharacterAnimState = 'idle';
  private oneShotTimer = 0;
  private isDead = false;
  private deathPosePlayed = false;

  constructor(
    gltf: GLTF,
    opts: {
      role: CharacterRole;
      tintHex?: number;
      scale?: number;
    },
  ) {
    this.root = SkeletonUtils.clone(gltf.scene);
    if (opts.scale !== undefined) {
      this.root.scale.setScalar(opts.scale);
    }

    const matCache = new Map<THREE.Material, THREE.Material>();
    this.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.frustumCulled = false;
      if (opts.tintHex !== undefined) {
        const tint = new THREE.Color(opts.tintHex);
        const cloneOne = (m: THREE.Material): THREE.Material => {
          let c = matCache.get(m);
          if (!c) {
            c = m.clone();
            if (c instanceof THREE.MeshStandardMaterial) {
              c.color.lerp(tint, 0.28);
            }
            matCache.set(m, c);
            this.clonedMaterials.push(c);
          }
          return c;
        };
        obj.material = Array.isArray(obj.material)
          ? obj.material.map(cloneOne)
          : cloneOne(obj.material);
      }
    });

    applyRoleAccessories(this.root, opts.role);

    this.mixer = new THREE.AnimationMixer(this.root);
    for (const clip of gltf.animations) {
      const action = this.mixer.clipAction(clip);
      this.actions.set(clip.name, action);
    }

    this.playClip(ANIM_CLIP_NAMES.idle, 0.0, true);
  }

  private playClip(clipName: string, fadeSec: number, loop: boolean): THREE.AnimationAction | null {
    const next = this.actions.get(clipName);
    if (!next) return null;
    if (next === this.activeAction && loop) return next;

    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop;

    if (this.activeAction && this.activeAction !== next) {
      if (fadeSec > 0) {
        this.activeAction.fadeOut(fadeSec);
        next.fadeIn(fadeSec).play();
      } else {
        this.activeAction.stop();
        next.play();
      }
    } else {
      next.play();
    }
    this.activeAction = next;
    return next;
  }

  setState(state: CharacterAnimState, forceRestart = false): void {
    if (this.isDead && state !== 'death') return;
    if (state === 'death') {
      if (!this.isDead) {
        this.isDead = true;
        this.deathPosePlayed = false;
        this.currentState = 'death';
        const act = this.playClip(ANIM_CLIP_NAMES.death, 0.14, false);
        this.oneShotTimer = act ? Math.max(0.2, act.getClip().duration) : 0;
      }
      return;
    }
    if (this.oneShotTimer > 0 && !forceRestart) {
      // Wait for active attack/hit/cheer one-shot to complete before resuming locomotion
      this.currentState = state;
      return;
    }
    if (this.currentState === state && !forceRestart) return;
    this.currentState = state;
    this.playClip(ANIM_CLIP_NAMES[state], 0.16, true);
  }

  triggerOneShot(state: 'attack' | 'hit' | 'cheer' | 'interact'): void {
    if (this.isDead) return;
    const act = this.playClip(ANIM_CLIP_NAMES[state], 0.08, false);
    this.oneShotTimer = act ? Math.max(0.15, act.getClip().duration * 0.9) : 0;
  }

  update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    if (this.oneShotTimer > 0) {
      this.oneShotTimer = Math.max(0, this.oneShotTimer - safeDt);
      if (this.oneShotTimer === 0) {
        if (this.isDead) {
          if (!this.deathPosePlayed) {
            this.deathPosePlayed = true;
            this.playClip(DEATH_POSE_CLIP, 0.15, true);
          }
        } else {
          this.playClip(ANIM_CLIP_NAMES[this.currentState], 0.18, true);
        }
      }
    }
    this.mixer.update(safeDt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    for (const mat of this.clonedMaterials) {
      mat.dispose();
    }
    this.clonedMaterials.length = 0;
  }
}
