/**
 * Sky3D: gradient sky dome with optional Canva sky texture, stars, sun and
 * moon disks. Day/night colors are driven by the game clock.
 */
import * as THREE from 'three';
import { makeTexture, whiteTexture } from './texutil';

const DAY_TOP = new THREE.Color('#4f96d2');
const DAY_BOT = new THREE.Color('#c9dfeb');
const DUSK_TOP = new THREE.Color('#2c3a66');
const DUSK_BOT = new THREE.Color('#d8874e');
const NIGHT_TOP = new THREE.Color('#060a18');
const NIGHT_BOT = new THREE.Color('#131c30');

export class Sky3D {
  group = new THREE.Group();
  private domeMat: THREE.ShaderMaterial;
  private starMat: THREE.PointsMaterial;
  private sunMesh: THREE.Mesh;
  private moonMesh: THREE.Mesh;
  private sunDisk = new THREE.MeshBasicMaterial({ color: 0xffe6a3, fog: false });
  private moonDisk = new THREE.MeshBasicMaterial({ color: 0xd9e3f5, fog: false });

  constructor() {
    this.domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color('#4f96d2') },
        uBottom: { value: new THREE.Color('#c9dfeb') },
        uMap: { value: whiteTexture() },
        uHasMap: { value: 0 }
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uTop; uniform vec3 uBottom;
        uniform sampler2D uMap; uniform float uHasMap;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y * 1.5, 0.0, 1.0);
          vec3 col = mix(uBottom, uTop, h);
          if (uHasMap > 0.5) {
            vec2 suv = vec2(atan(vDir.z, vDir.x) / 6.28318 + 0.5, clamp(vDir.y * 0.5 + 0.5, 0.02, 0.98));
            col = mix(col, texture2D(uMap, suv).rgb, 0.88);
          }
          gl_FragColor = vec4(col, 1.0);
        }`
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(400, 24, 12), this.domeMat);
    dome.renderOrder = -3;
    this.group.add(dome);

    // stars
    const N = 900;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2;
      const y = 0.12 + Math.random() * 0.88; // upper hemisphere bias
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      pos[i * 3] = Math.cos(a) * rr * 350;
      pos[i * 3 + 1] = y * 350;
      pos[i * 3 + 2] = Math.sin(a) * rr * 350;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xdfe8ff, size: 1.6, sizeAttenuation: false,
      transparent: true, opacity: 0, depthWrite: false, fog: false
    });
    const stars = new THREE.Points(g, this.starMat);
    stars.renderOrder = -2;
    this.group.add(stars);

    this.sunMesh = new THREE.Mesh(new THREE.SphereGeometry(7, 16, 12), this.sunDisk);
    this.moonMesh = new THREE.Mesh(new THREE.SphereGeometry(4.5, 16, 12), this.moonDisk);
    this.sunMesh.renderOrder = -1;
    this.moonMesh.renderOrder = -1;
    this.group.add(this.sunMesh, this.moonMesh);
  }

  setSkyTexture(image: HTMLImageElement | null): void {
    if (image) {
      this.domeMat.uniforms.uMap!.value = makeTexture(image, 1);
      this.domeMat.uniforms.uHasMap!.value = 1;
    } else {
      this.domeMat.uniforms.uMap!.value = whiteTexture();
      this.domeMat.uniforms.uHasMap!.value = 0;
    }
  }

  /** Returns the horizon color, for scene fog. */
  update(daylight: number, sunDir: THREE.Vector3, moonDir: THREE.Vector3): THREE.Color {
    const day = Math.max(0, Math.min(1, daylight));
    const dusk = Math.max(0, 1 - Math.abs(day - 0.5) * 2);
    const top = NIGHT_TOP.clone().lerp(DAY_TOP, day).lerp(DUSK_TOP, dusk * 0.65);
    const bot = NIGHT_BOT.clone().lerp(DAY_BOT, day).lerp(DUSK_BOT, dusk * 0.75);
    (this.domeMat.uniforms.uTop!.value as THREE.Color).copy(top);
    (this.domeMat.uniforms.uBottom!.value as THREE.Color).copy(bot);
    this.starMat.opacity = (1 - day) * 0.9;
    this.sunMesh.position.copy(sunDir).multiplyScalar(330);
    this.sunMesh.visible = sunDir.y > -0.08;
    this.moonMesh.position.copy(moonDir).multiplyScalar(330);
    this.moonMesh.visible = moonDir.y > -0.05;
    this.sunDisk.color.setRGB(1, 0.9 - dusk * 0.25, 0.64 - dusk * 0.18);
    return bot;
  }
}
