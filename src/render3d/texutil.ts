/**
 * Texture utilities for the 3D renderer: converts plain HTML images
 * (e.g. Canva design exports) into THREE textures.
 */
import * as THREE from 'three';

export function makeTexture(image: HTMLImageElement, repeat: number): THREE.Texture {
  const t = new THREE.Texture(image);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

let white: THREE.DataTexture | null = null;
/** 1x1 white placeholder so shader samplers always have a valid texture. */
export function whiteTexture(): THREE.DataTexture {
  if (!white) {
    white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.needsUpdate = true;
  }
  return white;
}

let detail: THREE.Texture | null = null;
/** Subtle procedural speckle used as the default ground detail. */
export function defaultGroundDetail(): THREE.Texture {
  if (detail) return detail;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const img = g.createImageData(128, 128);
  let s = 12345;
  const rnd = (): number => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 128 * 128; i++) {
    const v = 224 + Math.floor(rnd() * 32 - 16);
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  detail = new THREE.CanvasTexture(c);
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
  detail.repeat.set(64, 64);
  detail.colorSpace = THREE.SRGBColorSpace;
  return detail;
}
