/**
 * Agents3D: every person as a tiny low-poly avatar (capsule body + sphere
 * head, team ring at their feet) drawn through three instanced meshes.
 * Walking = bob + facing from velocity; sleeping = lying down; the tunic
 * material accepts the "tunic" Canva texture slot and stays tinted by the
 * agent's emergent role color.
 */
import * as THREE from 'three';
import type { Agent } from '../core/types';
import { ROLE_COLORS, TEAM_COLORS } from '../ui/ObserverUI';
import { makeTexture } from './texutil';
import type { Terrain3D } from './terrain3d';

const SKIN = ['#c8a07a', '#a5764e', '#8a5a3a', '#e0b48a', '#6e4a30'].map(s => new THREE.Color(s));
const dummy = new THREE.Object3D();
const tmpColor = new THREE.Color();

export class Agents3D {
  group = new THREE.Group();
  private cap: number;
  private bodies!: THREE.InstancedMesh;
  private heads!: THREE.InstancedMesh;
  private rings!: THREE.InstancedMesh;
  private bodyMat: THREE.MeshStandardMaterial;
  private ringMat: THREE.MeshBasicMaterial;
  private selRing: THREE.Mesh;
  private selSprite: THREE.Sprite;
  private selCanvas = document.createElement('canvas');
  private selTexture: THREE.CanvasTexture;
  private selText = '';
  private phase = new Map<number, number>();
  private lastPos = new Map<number, { x: number; z: number }>();
  private yaw = new Map<number, number>();
  private colorTimer = 0;

  constructor(initialCount: number, private terrain: Terrain3D) {
    this.cap = Math.ceil((initialCount + 12) * 1.4);
    this.bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, flatShading: true });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, flatShading: true });
    this.ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
    this.buildMeshes(headMat);

    // selection highlight + name label
    const selGeo = new THREE.RingGeometry(0.3, 0.44, 24).rotateX(-Math.PI / 2);
    this.selRing = new THREE.Mesh(selGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false
    }));
    this.selRing.visible = false;
    this.group.add(this.selRing);
    this.selCanvas.width = 256; this.selCanvas.height = 64;
    this.selTexture = new THREE.CanvasTexture(this.selCanvas);
    this.selSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.selTexture, transparent: true, depthTest: false, fog: false
    }));
    this.selSprite.scale.set(2.8, 0.7, 1);
    this.selSprite.renderOrder = 20;
    this.selSprite.visible = false;
    this.group.add(this.selSprite);
  }

  private buildMeshes(headMat: THREE.MeshStandardMaterial): void {
    const bodyGeo = new THREE.CapsuleGeometry(0.16, 0.38, 4, 8).translate(0, 0.35, 0);
    const headGeo = new THREE.SphereGeometry(0.125, 8, 6).translate(0, 0.82, 0);
    const ringGeo = new THREE.RingGeometry(0.24, 0.34, 20).rotateX(-Math.PI / 2).translate(0, 0.03, 0);
    this.bodies = new THREE.InstancedMesh(bodyGeo, this.bodyMat, this.cap);
    this.heads = new THREE.InstancedMesh(headGeo, headMat, this.cap);
    this.rings = new THREE.InstancedMesh(ringGeo, this.ringMat, this.cap);
    for (const m of [this.bodies, this.heads]) { m.castShadow = true; m.frustumCulled = false; }
    this.rings.frustumCulled = false;
    this.group.add(this.bodies, this.heads, this.rings);
  }

  setTunicTexture(image: HTMLImageElement | null): void {
    this.bodyMat.map = image ? makeTexture(image, 1) : null;
    this.bodyMat.needsUpdate = true;
  }

  update(agents: Agent[], timeSec: number): void {
    if (agents.length > this.cap) this.rebuild(agents.length);
    const n = Math.min(agents.length, this.cap);
    for (let i = 0; i < n; i++) {
      const a = agents[i]!;
      if (!a.alive) {
        dummy.position.set(0, -50, 0);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(0.001);
        dummy.updateMatrix();
        this.bodies.setMatrixAt(i, dummy.matrix);
        this.heads.setMatrixAt(i, dummy.matrix);
        this.rings.setMatrixAt(i, dummy.matrix);
        continue;
      }
      const x = a.pos.x, z = a.pos.y;
      const ground = this.terrain.heightAt(x, z);
      let ph = this.phase.get(a.id);
      if (ph === undefined) { ph = Math.random() * 6.28; this.phase.set(a.id, ph); }
      const last = this.lastPos.get(a.id);
      const vx = last ? x - last.x : 0;
      const vz = last ? z - last.z : 0;
      const speed = Math.hypot(vx, vz);
      if (last) { last.x = x; last.z = z; } else this.lastPos.set(a.id, { x, z });
      if (speed > 0.0005) this.yaw.set(a.id, Math.atan2(vx, vz));
      const yaw = this.yaw.get(a.id) ?? 0;
      const sleeping = a.activity?.kind === 'sleep';
      const bob = sleeping ? 0 : Math.sin(timeSec * 9 + ph) * 0.03 * Math.min(1, speed * 60);

      dummy.position.set(x, ground + bob, z);
      dummy.rotation.set(sleeping ? Math.PI / 2 : 0, sleeping ? 0 : yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      this.bodies.setMatrixAt(i, dummy.matrix);
      this.heads.setMatrixAt(i, dummy.matrix);

      if (a.teamId !== null) {
        dummy.position.set(x, ground + 0.02, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        this.rings.setMatrixAt(i, dummy.matrix);
      } else {
        dummy.scale.setScalar(0.001);
        dummy.updateMatrix();
        this.rings.setMatrixAt(i, dummy.matrix);
      }
    }
    this.bodies.count = n;
    this.heads.count = n;
    this.rings.count = n;
    this.bodies.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = true;

    this.colorTimer += 1;
    if (this.colorTimer >= 45) { this.colorTimer = 0; this.refreshColors(agents); }
  }

  private refreshColors(agents: Agent[]): void {
    const n = Math.min(agents.length, this.cap);
    for (let i = 0; i < n; i++) {
      const a = agents[i]!;
      const role = ROLE_COLORS[a.roleLabel] ?? '#b0b0a0';
      tmpColor.set(role);
      if (a.activity?.kind === 'sleep') tmpColor.multiplyScalar(0.55);
      this.bodies.setColorAt(i, tmpColor);
      this.heads.setColorAt(i, SKIN[a.id % SKIN.length]!);
      if (a.teamId !== null) {
        tmpColor.set(TEAM_COLORS[a.teamId % TEAM_COLORS.length]!);
        this.rings.setColorAt(i, tmpColor);
      }
    }
    if (this.bodies.instanceColor) this.bodies.instanceColor.needsUpdate = true;
    if (this.heads.instanceColor) this.heads.instanceColor.needsUpdate = true;
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
  }

  private rebuild(needed: number): void {
    this.cap = Math.ceil((needed + 12) * 1.4);
    const headMat = this.heads.material as THREE.MeshStandardMaterial;
    for (const m of [this.bodies, this.heads, this.rings]) {
      this.group.remove(m);
      m.dispose();
    }
    this.buildMeshes(headMat);
    this.colorTimer = 999; // force color refresh next update
  }

  /** White ring + name label over the currently selected entity. */
  placeSelection(pos: { x: number; z: number; y?: number } | null, text: string | null): void {
    if (!pos || !text) {
      this.selRing.visible = false;
      this.selSprite.visible = false;
      return;
    }
    const ground = pos.y ?? this.terrain.heightAt(pos.x, pos.z);
    this.selRing.visible = true;
    this.selRing.position.set(pos.x, ground + 0.05, pos.z);
    this.selSprite.visible = true;
    this.selSprite.position.set(pos.x, ground + 1.35, pos.z);
    if (text !== this.selText) {
      this.selText = text;
      const g = this.selCanvas.getContext('2d')!;
      g.clearRect(0, 0, 256, 64);
      g.fillStyle = 'rgba(10,14,8,0.72)';
      g.beginPath();
      g.roundRect(6, 12, 244, 40, 10);
      g.fill();
      g.strokeStyle = 'rgba(217,132,38,0.9)';
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = '#ffe6c0';
      g.font = 'bold 22px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 128, 33);
      this.selTexture.needsUpdate = true;
    }
  }
}
