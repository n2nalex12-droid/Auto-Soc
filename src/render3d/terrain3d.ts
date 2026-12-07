/**
 * Terrain3D: low-poly heightfield terrain built from the WorldEngine biome
 * grid, plus an animated water surface for river + lake. The terrain ground
 * material accepts the "ground" Canva texture slot (multiplied with biome
 * vertex colors); the water shader accepts the "water" slot.
 */
import * as THREE from 'three';
import type { WorldEngine } from '../world/WorldEngine';
import { Noise, Rand, clamp } from '../core/utils';
import { makeTexture, defaultGroundDetail, whiteTexture } from './texutil';

const GRID = 201; // 200m world, 1m cells, 201x201 vertices

export class Terrain3D {
  group = new THREE.Group();
  mesh: THREE.Mesh;
  water: THREE.Mesh;
  private terrainMat: THREE.MeshStandardMaterial;
  private waterMat: THREE.ShaderMaterial;
  private heights = new Float32Array(GRID * GRID);
  private time = 0;

  constructor(world: WorldEngine, seed: number) {
    const noise = new Noise(new Rand((seed ^ 0x51ab7a) >>> 0));

    // ---- terrain ----------------------------------------------------------
    const geo = new THREE.PlaneGeometry(200, 200, 200, 200);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const tint = new THREE.Color();
    const byCode: Array<{ base: number; amp: number; color: number }> = [
      { base: 0.0, amp: 0.22, color: 0x74a35b },   // grassland
      { base: 0.12, amp: 0.2, color: 0x46703c },   // forest
      { base: 1.15, amp: 0.85, color: 0x8b8b83 },  // highland
      { base: -1.6, amp: 0.12, color: 0x1d3450 },  // water floor
      { base: 0.55, amp: 0.35, color: 0xa3986f },  // barren
      { base: 2.6, amp: 0.5, color: 0x565248 }     // cliff
    ];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const sx = clamp(x, -99.99, 99.99), sz = clamp(z, -99.99, 99.99);
      const biome = world.biomeAt(sx, sz);
      const p = byCode[['grassland', 'forest', 'highland', 'water', 'barren', 'cliff'].indexOf(biome)]!;
      const r = Math.hypot(x, z);
      let h = p.base + noise.fbm(x * 0.09, z * 0.09, 3) * p.amp;
      if (r > 92) h += (r - 92) * 0.2; // rising rim toward the cliffs
      pos.setY(i, h);
      const hash = ((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1) * 0.16 - 0.08;
      tint.setHex(p.color).multiplyScalar(1 + hash);
      colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b;
      const ix = clamp(Math.round(x + 100), 0, GRID - 1);
      const iz = clamp(Math.round(z + 100), 0, GRID - 1);
      this.heights[iz * GRID + ix] = h;
    }
    // smooth pass so shorelines roll instead of stepping
    for (let pass = 0; pass < 2; pass++) {
      const src = this.heights.slice();
      for (let iz = 1; iz < GRID - 1; iz++) {
        for (let ix = 1; ix < GRID - 1; ix++) {
          let sum = 0;
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) sum += src[(iz + dz) * GRID + ix + dx]!;
          this.heights[iz * GRID + ix] = sum / 9;
        }
      }
    }
    // keep water beds below the surface
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      if (world.biomeAt(clamp(x, -99.99, 99.99), clamp(z, -99.99, 99.99)) === 'water') {
        const ix = clamp(Math.round(x + 100), 0, GRID - 1);
        const iz = clamp(Math.round(z + 100), 0, GRID - 1);
        const h = Math.min(this.heights[iz * GRID + ix]!, -1.15);
        this.heights[iz * GRID + ix] = h;
        pos.setY(i, h);
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0,
      map: defaultGroundDetail()
    });
    this.mesh = new THREE.Mesh(geo, this.terrainMat);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;
    this.mesh.name = 'terrain';
    this.group.add(this.mesh);

    // ---- water ------------------------------------------------------------
    const maskData = new Uint8Array(200 * 200);
    for (let i = 0; i < 200 * 200; i++) maskData[i] = world.water[i] ? 255 : 0;
    const mask = new THREE.DataTexture(maskData, 200, 200, THREE.RedFormat, THREE.UnsignedByteType);
    mask.flipY = false;
    mask.minFilter = THREE.LinearFilter;
    mask.magFilter = THREE.LinearFilter;
    mask.needsUpdate = true;

    const wGeo = new THREE.PlaneGeometry(200, 200, 160, 160);
    wGeo.rotateX(-Math.PI / 2);
    wGeo.translate(0, -0.5, 0);
    this.waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uDaylight: { value: 1 },
        uMask: { value: mask },
        uMap: { value: whiteTexture() },
        uHasMap: { value: 0 }
      },
      vertexShader: `
        uniform float uTime;
        varying vec2 vCell;
        varying vec3 vWorld;
        void main() {
          vCell = (position.xz + 100.0) / 200.0;
          vec3 p = position;
          p.y += sin(p.x * 0.85 + uTime * 1.9) * 0.045 + sin(p.z * 0.6 + uTime * 1.4) * 0.055;
          vWorld = p;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D uMask; uniform sampler2D uMap;
        uniform float uHasMap; uniform float uDaylight; uniform float uTime;
        varying vec2 vCell; varying vec3 vWorld;
        void main() {
          float m = texture2D(uMask, vCell).r;
          if (m < 0.35) discard;
          vec3 base = mix(vec3(0.10, 0.30, 0.46), vec3(0.03, 0.13, 0.24), smoothstep(0.35, 0.9, m));
          if (uHasMap > 0.5) base = texture2D(uMap, vWorld.xz * 0.12).rgb * 0.92;
          float sparkle = pow(max(0.0, sin(vWorld.x * 2.3 + uTime * 1.7) * sin(vWorld.z * 2.0 - uTime * 1.3)), 6.0);
          vec3 col = (base + sparkle * 0.30) * (0.26 + 0.74 * uDaylight);
          gl_FragColor = vec4(col, 0.85);
        }`
    });
    this.water = new THREE.Mesh(wGeo, this.waterMat);
    this.water.renderOrder = 2;
    this.group.add(this.water);
  }

  /** Terrain elevation at a world position (nearest grid vertex). */
  heightAt(x: number, z: number): number {
    const ix = clamp(Math.round(x + 100), 0, GRID - 1);
    const iz = clamp(Math.round(z + 100), 0, GRID - 1);
    return this.heights[iz * GRID + ix]!;
  }

  setDaylight(v: number): void {
    this.waterMat.uniforms.uDaylight!.value = v;
  }

  setGroundTexture(image: HTMLImageElement | null): void {
    this.terrainMat.map = image ? makeTexture(image, 64) : defaultGroundDetail();
    this.terrainMat.needsUpdate = true;
  }

  setWaterTexture(image: HTMLImageElement | null): void {
    this.waterMat.uniforms.uMap!.value = image ? makeTexture(image, 1) : whiteTexture();
    this.waterMat.uniforms.uHasMap!.value = image ? 1 : 0;
  }

  updateWater(dtSec: number): void {
    this.time += dtSec;
    this.waterMat.uniforms.uTime!.value = this.time;
  }
}
