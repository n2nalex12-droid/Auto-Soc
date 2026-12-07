/**
 * Resources3D: every tree, berry bush, grain patch, boulder, ore vein, clay
 * deposit and reed cluster as instanced low-poly props. Spot depletion and
 * regrowth shrink/grow the instances. The tree canopy accepts the "canopy"
 * Canva texture slot; boulders accept the "stone" slot.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WorldEngine, ResourceSpot } from '../world/WorldEngine';
import type { GroundStash } from '../core/types';
import type { Terrain3D } from './terrain3d';
import { makeTexture } from './texutil';

function colored(geoIn: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  // normalize to non-indexed so polyhedra (non-indexed) merge with primitives
  const geo = geoIn.index ? geoIn.toNonIndexed() : geoIn;
  const col = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

interface KindMeshes {
  mesh: THREE.InstancedMesh;
  items: ResourceSpot[];
  baseScale: Float32Array;
  rotY: Float32Array;
  lastScale: Float32Array;
}

const dummy = new THREE.Object3D();
const tmpColor = new THREE.Color();

export class Resources3D {
  group = new THREE.Group();
  private canopyMat: THREE.MeshStandardMaterial;
  private stoneMat: THREE.MeshStandardMaterial;
  private kinds: KindMeshes[] = [];
  private stashMesh: THREE.InstancedMesh;
  private stashCap = 64;

  constructor(world: WorldEngine, private terrain: Terrain3D) {
    this.canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.9 });
    this.stoneMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.95 });

    const byKind = new Map<string, ResourceSpot[]>();
    for (const s of world.spots) {
      let arr = byKind.get(s.kind);
      if (!arr) { arr = []; byKind.set(s.kind, arr); }
      arr.push(s);
    }

    const spotsOf = (k: string): ResourceSpot[] => byKind.get(k) ?? [];
    const hash = (n: number): number => ((Math.sin(n * 12.9898) * 43758.5453) % 1 + 1) % 1;

    // ---- trees: shared trunks + broadleaf / pine canopies -----------------
    const trees = spotsOf('tree');
    const trunkGeo = new THREE.CylinderGeometry(0.07, 0.11, 0.6, 6).translate(0, 0.3, 0);
    const broadGeo = new THREE.IcosahedronGeometry(0.62, 0).translate(0, 1.02, 0);
    const pineGeo = new THREE.ConeGeometry(0.55, 1.35, 7).translate(0, 1.0, 0);
    const broads: ResourceSpot[] = [];
    const pines: ResourceSpot[] = [];
    for (const t of trees) (hash(t.id) < 0.45 ? pines : broads).push(t);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7a5a38, flatShading: true, roughness: 1 });
    this.kinds.push(this.makeKind(trunkGeo, trunkMat, trees, hash));
    const canopyBroad = this.makeKind(broadGeo, this.canopyMat, broads, hash);
    const canopyPine = this.makeKind(pineGeo, this.canopyMat, pines, hash);
    this.kinds.push(canopyBroad, canopyPine);
    this.applyCanopyColors();

    // ---- berry bushes (baked vertex colors) -------------------------------
    const berryParts: THREE.BufferGeometry[] = [];
    berryParts.push(colored(new THREE.SphereGeometry(0.32, 7, 5).scale(1, 0.65, 1).translate(0, 0.2, 0), 0x2f5a28));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.4;
      const rr = 0.2;
      berryParts.push(colored(
        new THREE.SphereGeometry(0.05, 5, 4).translate(Math.cos(a) * rr, 0.34 + Math.sin(i * 2.7) * 0.06, Math.sin(a) * rr),
        0xc34040
      ));
    }
    this.kinds.push(this.makeKind(mergeGeometries(berryParts)!, this.vcolMat(), spotsOf('berry'), hash));

    // ---- wild grain --------------------------------------------------------
    const grainParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      grainParts.push(colored(
        new THREE.ConeGeometry(0.04, 0.55, 4).translate(Math.cos(a) * 0.12, 0.27, Math.sin(a) * 0.12),
        i % 2 === 0 ? 0xcdb54e : 0xa9a23e
      ));
    }
    this.kinds.push(this.makeKind(mergeGeometries(grainParts)!, this.vcolMat(), spotsOf('grain'), hash));

    // ---- boulders (stone texture slot) -------------------------------------
    const stoneGeo = new THREE.DodecahedronGeometry(0.4, 0).translate(0, 0.28, 0);
    const stones = this.makeKind(stoneGeo, this.stoneMat, spotsOf('stone'), hash);
    this.kinds.push(stones);
    this.applyStoneColors();

    // ---- ore veins ----------------------------------------------------------
    const oreParts: THREE.BufferGeometry[] = [];
    oreParts.push(colored(new THREE.DodecahedronGeometry(0.38, 0).translate(0, 0.26, 0), 0x6e6e66));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      oreParts.push(colored(
        new THREE.OctahedronGeometry(0.09, 0).translate(Math.cos(a) * 0.18, 0.52, Math.sin(a) * 0.18),
        0xd9a83a
      ));
    }
    this.kinds.push(this.makeKind(mergeGeometries(oreParts)!, this.vcolMat(), spotsOf('ore'), hash));

    // ---- clay deposits -------------------------------------------------------
    const clayGeo = new THREE.SphereGeometry(0.32, 7, 5).scale(1, 0.5, 1).translate(0, 0.15, 0);
    const clayMat = new THREE.MeshStandardMaterial({ color: 0xa5764a, flatShading: true, roughness: 1 });
    this.kinds.push(this.makeKind(clayGeo, clayMat, spotsOf('clay'), hash));

    // ---- reeds ---------------------------------------------------------------
    const reedParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const g = new THREE.CylinderGeometry(0.016, 0.022, 0.7, 4).translate(0, 0.35, 0);
      g.rotateZ(0.12 + (i % 3) * 0.08);
      g.translate(Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1);
      reedParts.push(colored(g, i % 2 === 0 ? 0x9aa04c : 0x7e9a3e));
    }
    this.kinds.push(this.makeKind(mergeGeometries(reedParts)!, this.vcolMat(), spotsOf('reed'), hash));

    // ---- ground stashes (loot of dead agents) --------------------------------
    const stashGeo = mergeGeometries([
      colored(new THREE.SphereGeometry(0.22, 6, 5).scale(1, 0.8, 1).translate(0, 0.17, 0), 0xcbb27a),
      colored(new THREE.CylinderGeometry(0.07, 0.1, 0.1, 5).translate(0, 0.36, 0), 0x8f7a52)
    ])!;
    const stashMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 });
    this.stashMesh = new THREE.InstancedMesh(stashGeo, stashMat, this.stashCap);
    this.stashMesh.castShadow = true;
    this.stashMesh.count = 0;
    this.stashMesh.frustumCulled = false;
    this.group.add(this.stashMesh);

    this.refresh();
  }

  private vcolMat(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 });
  }

  private makeKind(geo: THREE.BufferGeometry, mat: THREE.Material, items: ResourceSpot[], hash: (n: number) => number): KindMeshes {
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(items.length, 1));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const n = items.length;
    const baseScale = new Float32Array(n);
    const rotY = new Float32Array(n);
    const lastScale = new Float32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      baseScale[i] = 0.75 + hash(items[i]!.id * 3 + 7) * 0.6;
      rotY[i] = hash(items[i]!.id * 5 + 2) * Math.PI * 2;
    }
    mesh.count = n;
    this.group.add(mesh);
    return { mesh, items, baseScale, rotY, lastScale };
  }

  /** Green variation when no canopy texture; neutral white when textured. */
  private applyCanopyColors(): void {
    const canopyKinds = this.kinds.filter(k => k.mesh.material === this.canopyMat);
    const hasMap = !!this.canopyMat.map;
    for (const k of canopyKinds) {
      for (let i = 0; i < k.items.length; i++) {
        if (hasMap) tmpColor.setRGB(1, 1, 1);
        else {
          const v = 0.8 + ((Math.sin(k.items[i]!.id * 12.9898) * 43758.5453) % 1 + 1) % 1 * 0.4;
          tmpColor.setHex(0x3f7a34).multiplyScalar(v);
        }
        k.mesh.setColorAt(i, tmpColor);
      }
      if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true;
    }
  }

  private applyStoneColors(): void {
    const hasMap = !!this.stoneMat.map;
    for (const k of this.kinds) {
      if (k.mesh.material !== this.stoneMat) continue;
      for (let i = 0; i < k.items.length; i++) {
        const v = hasMap ? 1 : 0.85 + ((Math.sin(k.items[i]!.id * 7.13) * 4375.545) % 1 + 1) % 1 * 0.2;
        tmpColor.setScalar(v);
        k.mesh.setColorAt(i, tmpColor);
      }
      if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true;
    }
  }

  setCanopyTexture(image: HTMLImageElement | null): void {
    this.canopyMat.map = image ? makeTexture(image, 3) : null;
    this.canopyMat.needsUpdate = true;
    this.applyCanopyColors();
  }

  setStoneTexture(image: HTMLImageElement | null): void {
    this.stoneMat.map = image ? makeTexture(image, 2) : null;
    this.stoneMat.needsUpdate = true;
    this.applyStoneColors();
  }

  /** Shrink depleted spots, regrow reclaimed ones. Cheap diff pass. */
  refresh(): void {
    for (const k of this.kinds) {
      let changed = false;
      for (let i = 0; i < k.items.length; i++) {
        const s = k.items[i]!;
        const target = s.amount > 0 ? 0.3 + 0.7 * (s.amount / Math.max(1, s.max)) : 0.001;
        if (Math.abs(target - k.lastScale[i]!) > 0.02) {
          k.lastScale[i] = target;
          dummy.position.set(s.x, this.terrain.heightAt(s.x, s.y), s.y);
          dummy.rotation.set(0, k.rotY[i]!, 0);
          dummy.scale.setScalar(k.baseScale[i]! * target);
          dummy.updateMatrix();
          k.mesh.setMatrixAt(i, dummy.matrix);
          changed = true;
        }
      }
      if (changed) k.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  updateStashes(stashes: GroundStash[]): void {
    const n = Math.min(stashes.length, this.stashCap);
    for (let i = 0; i < n; i++) {
      const s = stashes[i]!;
      dummy.position.set(s.x, this.terrain.heightAt(s.x, s.y), s.y);
      dummy.rotation.set(0, s.id * 1.7, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      this.stashMesh.setMatrixAt(i, dummy.matrix);
    }
    this.stashMesh.count = n;
    this.stashMesh.instanceMatrix.needsUpdate = true;
  }
}
