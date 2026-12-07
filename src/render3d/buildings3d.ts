/**
 * Buildings3D: all 19 building types as procedural low-poly models, drawn as
 * one InstancedMesh per type (+ a translucent ghost twin while under
 * construction, tilted/darkened ruins, animated flames for campfires/torches
 * and growing crops on farm plots). Buckets (wood / stone / ground) accept
 * the matching Canva texture slots.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingSystem, Building } from '../buildings/BuildingSystem';
import type { BuildingTypeId } from '../core/types';
import type { Terrain3D } from './terrain3d';
import { makeTexture } from './texutil';

// palette
const WOOD = 0x8a6a3a, WOOD_D = 0x6e5228, THATCH = 0xc2a35a, STONE = 0x9a9a92, STONE_D = 0x7f7f78;
const FABRIC = 0xd9b06a, FABRIC_R = 0xc25a4a, GOLD = 0xd9a83a, DARK = 0x3a2f20;
const SOIL = 0x4c3a26, PARCH = 0xe8dcc0;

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
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number): THREE.BufferGeometry =>
  colored(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const cyl = (rt: number, rb: number, h: number, x: number, y: number, z: number, c: number, seg = 7): THREE.BufferGeometry =>
  colored(new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y, z), c);
const cone = (r: number, h: number, x: number, y: number, z: number, c: number, seg = 7): THREE.BufferGeometry =>
  colored(new THREE.ConeGeometry(r, h, seg).translate(x, y, z), c);
const sph = (r: number, x: number, y: number, z: number, c: number): THREE.BufferGeometry =>
  colored(new THREE.SphereGeometry(r, 7, 5).translate(x, y, z), c);
const dod = (r: number, x: number, y: number, z: number, c: number): THREE.BufferGeometry =>
  colored(new THREE.DodecahedronGeometry(r, 0).translate(x, y, z), c);

type Bucket = 'wood' | 'stone' | 'ground';
interface TypeDef { bucket: Bucket; geo: THREE.BufferGeometry; jitter: boolean }

function buildTypeDefs(): Record<BuildingTypeId, TypeDef> {
  const defs: Partial<Record<BuildingTypeId, TypeDef>> = {};
  const put = (t: BuildingTypeId, bucket: Bucket, parts: THREE.BufferGeometry[], jitter = true): void => {
    defs[t] = { bucket, geo: mergeGeometries(parts)!, jitter };
  };

  // campfire: ring of stones + crossed logs
  const fireParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    fireParts.push(dod(0.1, Math.cos(a) * 0.32, 0.07, Math.sin(a) * 0.32, STONE_D));
  }
  for (let i = 0; i < 3; i++) {
    const g = new THREE.CylinderGeometry(0.045, 0.045, 0.55, 6);
    g.rotateZ(Math.PI / 2 - 0.25);
    g.rotateY((i / 3) * Math.PI);
    g.translate(0, 0.12, 0);
    fireParts.push(colored(g, WOOD_D));
  }
  put('campfire', 'wood', fireParts, false);

  // torch
  put('torch', 'wood', [
    cyl(0.028, 0.04, 1.1, 0, 0.55, 0, WOOD_D),
    cyl(0.055, 0.05, 0.14, 0, 1.06, 0, DARK)
  ], false);

  // bed
  const bedParts: THREE.BufferGeometry[] = [];
  for (const sx of [-0.3, 0.3]) for (const sz of [-0.18, 0.18]) bedParts.push(box(0.06, 0.2, 0.06, sx, 0.1, sz, WOOD_D));
  bedParts.push(box(0.75, 0.06, 0.5, 0, 0.23, 0, WOOD));
  bedParts.push(box(0.6, 0.05, 0.44, 0, 0.28, 0.02, FABRIC_R));
  bedParts.push(box(0.18, 0.05, 0.3, -0.24, 0.31, 0, PARCH));
  put('bed', 'wood', bedParts);

  // workbench
  const wbParts: THREE.BufferGeometry[] = [];
  for (const sx of [-0.38, 0.38]) for (const sz of [-0.2, 0.2]) wbParts.push(box(0.06, 0.55, 0.06, sx, 0.28, sz, WOOD_D));
  wbParts.push(box(0.9, 0.07, 0.6, 0, 0.6, 0, WOOD));
  wbParts.push(box(0.14, 0.07, 0.1, 0.28, 0.67, 0.1, DARK));
  wbParts.push(box(0.1, 0.05, 0.26, -0.25, 0.66, -0.08, STONE_D));
  put('workbench', 'wood', wbParts);

  // farm plot: soil + corner sticks (crops are separate instances)
  const farmParts: THREE.BufferGeometry[] = [box(0.96, 0.1, 0.96, 0, 0.05, 0, SOIL)];
  for (const sx of [-0.45, 0.45]) for (const sz of [-0.45, 0.45]) farmParts.push(cyl(0.02, 0.025, 0.3, sx, 0.15, sz, WOOD_D, 5));
  put('farm', 'ground', farmParts, false);

  // chest
  put('chest', 'wood', [
    box(0.55, 0.32, 0.4, 0, 0.17, 0, WOOD_D),
    box(0.55, 0.12, 0.4, 0, 0.4, 0, WOOD),
    box(0.58, 0.05, 0.43, 0, 0.3, 0, DARK),
    sph(0.04, 0, 0.36, 0.21, GOLD)
  ]);

  // vault
  put('vault', 'stone', [
    box(0.95, 0.7, 0.95, 0, 0.35, 0, STONE),
    box(0.5, 0.55, 0.07, 0, 0.32, 0.47, STONE_D),
    box(1.0, 0.09, 1.0, 0, 0.75, 0, STONE_D),
    box(0.12, 0.12, 0.1, 0, 0.32, 0.5, GOLD)
  ], false);

  // market stall
  const msParts: THREE.BufferGeometry[] = [];
  for (const sx of [-0.42, 0.42]) for (const sz of [-0.32, 0.32]) msParts.push(cyl(0.03, 0.035, 1.35, sx, 0.68, sz, WOOD_D, 6));
  msParts.push(box(0.92, 0.08, 0.68, 0, 0.55, 0, WOOD));
  const canopy = box(1.05, 0.05, 0.8, 0, 1.34, 0, FABRIC);
  canopy.rotateZ(0.05);
  msParts.push(canopy);
  for (let i = 0; i < 3; i++) {
    const stripe = box(0.18, 0.052, 0.8, -0.3 + i * 0.3, 1.35 + 0.015 * (i - 1), 0, FABRIC_R);
    stripe.rotateZ(0.05);
    msParts.push(stripe);
  }
  put('market_stall', 'wood', msParts);

  // job board
  const jbParts: THREE.BufferGeometry[] = [
    cyl(0.03, 0.04, 1.2, -0.3, 0.6, 0, WOOD_D),
    cyl(0.03, 0.04, 1.2, 0.3, 0.6, 0, WOOD_D),
    box(0.85, 0.5, 0.06, 0, 0.98, 0, WOOD),
    box(0.26, 0.18, 0.02, -0.18, 1.0, 0.05, PARCH),
    box(0.16, 0.12, 0.02, 0.2, 0.92, 0.05, PARCH)
  ];
  put('job_board', 'wood', jbParts);

  // bank
  put('bank', 'wood', [
    box(0.9, 0.5, 0.9, 0, 0.25, 0, WOOD),
    box(0.78, 0.42, 0.78, 0, 0.71, 0, WOOD_D),
    box(0.95, 0.09, 0.95, 0, 0.97, 0, THATCH),
    sph(0.09, 0, 1.1, 0, GOLD),
    cyl(0.05, 0.05, 0.5, -0.32, 0.25, 0.47, WOOD, 6),
    cyl(0.05, 0.05, 0.5, 0.32, 0.25, 0.47, WOOD, 6)
  ]);

  // watchtower
  const wtParts: THREE.BufferGeometry[] = [];
  for (const sx of [-0.4, 0.4]) for (const sz of [-0.4, 0.4]) {
    const leg = new THREE.CylinderGeometry(0.04, 0.06, 2.25, 6);
    leg.rotateZ(sx * 0.3);
    leg.rotateX(-sz * 0.3);
    leg.translate(sx, 1.05, sz);
    wtParts.push(colored(leg, WOOD_D));
  }
  wtParts.push(box(1.0, 0.09, 1.0, 0, 2.2, 0, WOOD));
  for (const [rx, rz, w, d] of [[0, -0.45, 1.0, 0.05], [0, 0.45, 1.0, 0.05], [-0.45, 0, 0.05, 1.0], [0.45, 0, 0.05, 1.0]] as const) {
    wtParts.push(box(w, 0.22, d, rx, 2.42, rz, WOOD));
  }
  wtParts.push(cone(0.8, 0.65, 0, 2.95, 0, THATCH, 8));
  put('watchtower', 'wood', wtParts);

  // alarm bell
  const bell = new THREE.ConeGeometry(0.17, 0.26, 8).translate(0, 1.12, 0);
  bell.rotateX(Math.PI);
  put('alarm_bell', 'wood', [
    cyl(0.03, 0.04, 1.3, -0.25, 0.65, 0, WOOD_D),
    cyl(0.03, 0.04, 1.3, 0.25, 0.65, 0, WOOD_D),
    colored(new THREE.CylinderGeometry(0.025, 0.025, 0.6, 6).rotateZ(Math.PI / 2).translate(0, 1.28, 0), WOOD),
    colored(bell, GOLD),
    sph(0.035, 0, 1.0, 0, DARK)
  ]);

  // plaza: stone circle + benches
  const plazaParts: THREE.BufferGeometry[] = [colored(new THREE.CylinderGeometry(1.35, 1.4, 0.09, 16).translate(0, 0.05, 0), STONE)];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const b = box(0.55, 0.09, 0.22, Math.cos(a) * 0.95, 0.14, Math.sin(a) * 0.95, STONE_D);
    b.rotateY(-a);
    plazaParts.push(b);
  }
  put('plaza', 'stone', plazaParts, false);

  // law board
  put('law_board', 'wood', [
    cyl(0.03, 0.04, 1.1, 0, 0.55, 0, WOOD_D),
    box(0.72, 0.5, 0.06, 0, 0.95, 0, WOOD),
    box(0.5, 0.1, 0.02, 0, 1.05, 0.05, PARCH),
    box(0.5, 0.1, 0.02, 0, 0.9, 0.05, PARCH),
    box(0.5, 0.1, 0.02, 0, 0.75, 0.05, PARCH)
  ]);

  // walls + door
  const wwParts: THREE.BufferGeometry[] = [];
  for (const sx of [-0.28, 0, 0.28]) wwParts.push(cyl(0.09, 0.1, 0.92, sx, 0.46, 0, WOOD_D, 6));
  wwParts.push(box(0.95, 0.07, 0.1, 0, 0.62, 0, WOOD));
  put('wall_wood', 'wood', wwParts, false);
  put('wall_stone', 'stone', [
    box(1.0, 0.75, 0.36, 0, 0.38, 0, STONE),
    box(1.05, 0.08, 0.42, 0, 0.8, 0, STONE_D)
  ], false);
  put('door', 'wood', [
    box(0.13, 1.05, 0.13, -0.42, 0.52, 0, WOOD_D),
    box(0.13, 1.05, 0.13, 0.42, 0.52, 0, WOOD_D),
    box(1.05, 0.13, 0.16, 0, 1.1, 0, WOOD),
    box(0.72, 0.92, 0.07, 0, 0.5, 0, WOOD),
    sph(0.035, 0.25, 0.52, 0.06, GOLD)
  ], false);

  // roads
  put('road_dirt', 'ground', [box(1.02, 0.05, 1.02, 0, 0.03, 0, 0x9c7d4e)], false);
  put('road_stone', 'stone', [box(1.02, 0.05, 1.02, 0, 0.03, 0, 0xa9a9a2)], false);

  return defs as Record<BuildingTypeId, TypeDef>;
}

interface TypeMeshes {
  solid: THREE.InstancedMesh | null;
  ghost: THREE.InstancedMesh | null;
  solidCap: number;
  ghostCap: number;
}

const dummy = new THREE.Object3D();
const tmpColor = new THREE.Color();
const WHITE = new THREE.Color(1, 1, 1);
const RUIN = new THREE.Color(0.42, 0.4, 0.38);

export class Buildings3D {
  group = new THREE.Group();
  private defs: Record<BuildingTypeId, TypeDef>;
  private mats: Record<Bucket, THREE.MeshStandardMaterial>;
  private ghostMat = new THREE.MeshBasicMaterial({
    color: 0x8ec9ff, transparent: true, opacity: 0.3, depthWrite: false
  });
  private typeMeshes = new Map<BuildingTypeId, TypeMeshes>();
  private flames: THREE.InstancedMesh;
  private flameCap = 128;
  private flameList: Array<{ x: number; y: number; z: number }> = [];
  private crops: THREE.InstancedMesh;
  private cropCap = 256;
  private cropList: Array<{ x: number; z: number; growth: number }> = [];

  constructor(private buildings: BuildingSystem, private terrain: Terrain3D) {
    this.defs = buildTypeDefs();
    this.mats = {
      wood: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 }),
      stone: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }),
      ground: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 })
    };
    const flameGeo = new THREE.ConeGeometry(0.14, 0.5, 6).translate(0, 0.28, 0);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xffb054, transparent: true, opacity: 0.95, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false
    });
    this.flames = new THREE.InstancedMesh(flameGeo, flameMat, this.flameCap);
    this.flames.frustumCulled = false;
    this.flames.count = 0;
    this.group.add(this.flames);

    const cropGeo = new THREE.ConeGeometry(0.055, 0.55, 5).translate(0, 0.3, 0);
    const cropMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1 });
    this.crops = new THREE.InstancedMesh(cropGeo, cropMat, this.cropCap);
    this.crops.frustumCulled = false;
    this.crops.count = 0;
    this.group.add(this.crops);

    this.pass(0);
  }

  setWoodTexture(image: HTMLImageElement | null): void {
    this.mats.wood.map = image ? makeTexture(image, 2) : null;
    this.mats.wood.needsUpdate = true;
  }
  setStoneTexture(image: HTMLImageElement | null): void {
    this.mats.stone.map = image ? makeTexture(image, 2) : null;
    this.mats.stone.needsUpdate = true;
  }
  setGroundTexture(image: HTMLImageElement | null): void {
    this.mats.ground.map = image ? makeTexture(image, 2) : null;
    this.mats.ground.needsUpdate = true;
  }

  private ensureMesh(type: BuildingTypeId, ghost: boolean, count: number): THREE.InstancedMesh {
    let tm = this.typeMeshes.get(type);
    if (!tm) { tm = { solid: null, ghost: null, solidCap: 0, ghostCap: 0 }; this.typeMeshes.set(type, tm); }
    const key = ghost ? 'ghost' : 'solid';
    const capKey = ghost ? 'ghostCap' : 'solidCap';
    const cur = tm[key];
    if (cur && count <= tm[capKey]) return cur;
    const cap = Math.ceil(Math.max(count, 8) * 1.5);
    const mesh = new THREE.InstancedMesh(this.defs[type].geo, ghost ? this.ghostMat : this.mats[this.defs[type].bucket], cap);
    mesh.castShadow = !ghost;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    if (cur) { this.group.remove(cur); cur.dispose(); }
    tm[key] = mesh;
    tm[capKey] = cap;
    this.group.add(mesh);
    return mesh;
  }

  /** Refresh all instance matrices; called a few times per second. */
  pass(tick: number): void {
    const perType = new Map<BuildingTypeId, Building[]>();
    this.flameList = [];
    this.cropList = [];
    for (const b of this.buildings.buildings.values()) {
      let arr = perType.get(b.type);
      if (!arr) { arr = []; perType.set(b.type, arr); }
      arr.push(b);
      if (b.built && !b.ruined) {
        if (b.type === 'campfire' || b.type === 'torch') {
          this.flameList.push({ x: b.x, y: this.terrain.heightAt(b.x, b.y), z: b.y });
        } else if (b.type === 'farm') {
          const growth = b.meta.ripe
            ? 1
            : b.meta.plantedTick !== undefined ? Math.min(1, 0.25 + 0.75 * (tick - b.meta.plantedTick) / 1200) : 0.05;
          this.cropList.push({ x: b.x, z: b.y, growth });
        }
      }
    }
    for (const [type, list] of perType) {
      const def = this.defs[type];
      const solids = list.filter(b => b.built || b.ruined);
      const ghosts = list.filter(b => !b.built && !b.ruined);
      if (solids.length > 0) {
        const mesh = this.ensureMesh(type, false, solids.length);
        for (let i = 0; i < solids.length; i++) {
          const b = solids[i]!;
          const jx = def.jitter ? (Math.sin(b.id * 12.9898) * 0.5 % 1) * 0.12 : 0;
          dummy.position.set(b.x, this.terrain.heightAt(b.x, b.y), b.y);
          dummy.rotation.set(0, jx, b.ruined ? 0.17 : 0);
          dummy.scale.set(1, b.ruined ? 0.8 : 1, 1);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          mesh.setColorAt(i, b.ruined ? RUIN : WHITE);
        }
        mesh.count = solids.length;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      } else {
        const tm = this.typeMeshes.get(type);
        if (tm?.solid) tm.solid.count = 0;
      }
      if (ghosts.length > 0) {
        const mesh = this.ensureMesh(type, true, ghosts.length);
        for (let i = 0; i < ghosts.length; i++) {
          const b = ghosts[i]!;
          const s = 0.12 + 0.88 * b.progress;
          dummy.position.set(b.x, this.terrain.heightAt(b.x, b.y), b.y);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(s);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.count = ghosts.length;
        mesh.instanceMatrix.needsUpdate = true;
      } else {
        const tm = this.typeMeshes.get(type);
        if (tm?.ghost) tm.ghost.count = 0;
      }
    }
    // crops
    const nC = Math.min(this.cropList.length, this.cropCap);
    for (let i = 0; i < nC; i++) {
      const c = this.cropList[i]!;
      dummy.position.set(c.x, this.terrain.heightAt(c.x, c.z) + 0.06, c.z);
      dummy.rotation.set(0, i * 0.7, 0);
      dummy.scale.set(1 + c.growth, Math.max(0.12, c.growth), 1 + c.growth);
      dummy.updateMatrix();
      this.crops.setMatrixAt(i, dummy.matrix);
      tmpColor.setHex(0x4c7a38).lerp(new THREE.Color(0xcdb54e), c.growth);
      this.crops.setColorAt(i, tmpColor);
    }
    this.crops.count = nC;
    this.crops.instanceMatrix.needsUpdate = true;
    if (this.crops.instanceColor) this.crops.instanceColor.needsUpdate = true;
  }

  /** Per-frame flame flicker. */
  update(t: number): void {
    const n = Math.min(this.flameList.length, this.flameCap);
    for (let i = 0; i < n; i++) {
      const f = this.flameList[i]!;
      const flick = 0.75 + 0.35 * Math.sin(t * 11 + i * 2.1) + 0.18 * Math.sin(t * 23 + i);
      dummy.position.set(f.x, f.y + 0.12, f.z);
      dummy.rotation.set(0, i, 0);
      dummy.scale.set(0.9, Math.max(0.25, flick), 0.9);
      dummy.updateMatrix();
      this.flames.setMatrixAt(i, dummy.matrix);
    }
    this.flames.count = n;
    this.flames.instanceMatrix.needsUpdate = true;
  }
}
