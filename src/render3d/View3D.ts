/**
 * View3D: the real-3D god view. Renders the whole simulation with three.js -
 * low-poly terrain, instanced props / buildings / agents, animated water, a
 * sun + moon day/night cycle with real shadows, pooled flickering fire
 * lights, the trade caravan and Canva texture slots. Shares the ObserverUI
 * HUD and input model: drag pans, wheel zooms, right-drag orbits, WASD/arrows
 * pan, Q/E rotate, F follows, click inspects. Zero player commands - the
 * agents still decide everything.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Simulation } from '../sim/Simulation';
import type { Agent, Building } from '../core/types';
import { BUILDING_DEFS } from '../buildings/BuildingSystem';
import { Sky3D } from './sky3d';
import { Terrain3D } from './terrain3d';
import { Resources3D } from './props3d';
import { Buildings3D } from './buildings3d';
import { Agents3D } from './agents3d';
import { textureSlots, gfxQuality, SLOT_DEFS, type SlotId } from './textures';
import { clamp } from '../core/utils';

export interface View3DHooks {
  followAgent(): Agent | null;
  selectedAgent(): Agent | null;
  selectedBuilding(): Building | null;
  onSelection(agent: Agent | null, building: Building | null): void;
  onCamera(x: number, z: number, zoomApprox: number): void;
  toast(msg: string): void;
}

const UP = new THREE.Vector3(0, 1, 0);

function makeGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,190,110,1)');
  grad.addColorStop(0.4, 'rgba(255,150,60,0.5)');
  grad.addColorStop(1, 'rgba(255,140,50,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class View3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  active = false;

  private terrain: Terrain3D;
  private sky = new Sky3D();
  private resources: Resources3D;
  private buildings: Buildings3D;
  private avatars: Agents3D;

  private sun = new THREE.DirectionalLight(0xffffff, 2.1);
  private moon = new THREE.DirectionalLight(0x7a8fc0, 0);
  private hemi = new THREE.HemisphereLight(0xb8d0e8, 0x3a4a2f, 0.8);
  private fireLights: THREE.PointLight[] = [];
  private glowMat: THREE.SpriteMaterial;
  private glowSprites: THREE.Sprite[] = [];
  private fireEntries: Array<{ x: number; y: number; z: number; r: number }> = [];

  private caravan = new THREE.Group();
  private raycaster = new THREE.Raycaster();
  private sunDir = new THREE.Vector3();
  private moonDir = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private right = new THREE.Vector3();
  private off = new THREE.Vector3();

  private frame = 0;
  private t = 0;
  private fpsAvg = 60;
  private lowFpsSec = 0;
  private degraded = false;
  private lastLightAssign = -10;
  private downX = 0;
  private downY = 0;
  private downTime = 0;
  private onResize = (): void => this.resize();

  constructor(private sim: Simulation, container: HTMLElement, private hooks: View3DHooks) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, gfxQuality.pixelCap));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    const el = this.renderer.domElement;
    el.style.position = 'absolute';
    el.style.inset = '0';
    el.style.zIndex = '1';
    el.style.outline = 'none';
    el.style.touchAction = 'none';
    container.appendChild(el);

    this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 900);
    this.controls = new OrbitControls(this.camera, el);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.minDistance = 7;
    this.controls.maxDistance = 260;
    this.controls.maxPolarAngle = 1.45;
    this.controls.minPolarAngle = 0.06;
    this.controls.screenSpacePanning = false;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };

    this.scene.fog = new THREE.Fog(0xc9dfeb, 170, 480);
    this.scene.add(this.sky.group);

    const seed = Number(new URLSearchParams(location.search).get('seed')) || 20260101;
    this.terrain = new Terrain3D(sim.world, seed);
    this.scene.add(this.terrain.group);
    this.resources = new Resources3D(sim.world, this.terrain);
    this.scene.add(this.resources.group);
    this.buildings = new Buildings3D(sim.buildings, this.terrain);
    this.scene.add(this.buildings.group);
    this.avatars = new Agents3D(sim.agents.length, this.terrain);
    this.scene.add(this.avatars.group);

    // lighting rig
    this.sun.castShadow = gfxQuality.shadows;
    const sc = this.sun.shadow;
    sc.mapSize.set(2048, 2048);
    sc.camera.left = -135; sc.camera.right = 135; sc.camera.top = 135; sc.camera.bottom = -135;
    sc.camera.near = 30; sc.camera.far = 460;
    sc.bias = -0.0006;
    sc.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target, this.moon, this.moon.target, this.hemi, new THREE.AmbientLight(0xffffff, 0.13));

    // fire lights pool
    this.glowMat = new THREE.SpriteMaterial({
      map: makeGlowTexture(), color: 0xffa040, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    for (let i = 0; i < 10; i++) {
      const l = new THREE.PointLight(0xff9a40, 0, 14, 1.8);
      const s = new THREE.Sprite(this.glowMat);
      s.scale.set(6, 6, 1);
      this.scene.add(l, s);
      this.fireLights.push(l);
      this.glowSprites.push(s);
    }

    this.buildCaravan();
    this.scene.add(this.caravan);

    // camera starts over the camp
    let cx = 0, cz = 0, n = 0;
    for (const a of sim.agents) {
      if (!a.alive) continue;
      cx += a.pos.x; cz += a.pos.y; n++;
    }
    if (n > 0) { cx /= n; cz /= n; }
    const startH = this.terrain.heightAt(cx, cz);
    this.controls.target.set(cx, startH, cz);
    this.camera.position.set(cx, startH + 30, cz + 56);

    // input: click-to-inspect (raycast onto terrain, same rule as 2D)
    el.addEventListener('pointerdown', (e) => {
      this.downX = e.clientX; this.downY = e.clientY; this.downTime = performance.now();
    });
    el.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 6) return;
      if (performance.now() - this.downTime > 700) return;
      this.pick(e.clientX, e.clientY);
    });
    window.addEventListener('resize', this.onResize);

    // Canva texture slots
    textureSlots.onChange((slot) => this.applySlot(slot));
    for (const d of SLOT_DEFS) this.applySlot(d.id);
    gfxQuality.onChange(() => {
      this.sun.castShadow = gfxQuality.shadows;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, gfxQuality.pixelCap));
    });
  }

  private buildCaravan(): void {
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5a33, flatShading: true, roughness: 0.9 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x3a2c1a, flatShading: true, roughness: 1 });
    const fab = new THREE.MeshStandardMaterial({ color: 0xc2a35a, flatShading: true, roughness: 1 });
    const wagon = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.6, 0.85), wood);
    wagon.position.y = 0.62;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.35, 0.75), fab);
    canopy.position.y = 1.15;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.0, 6), dark);
    pole.position.set(0.75, 1.35, 0);
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.02), new THREE.MeshStandardMaterial({ color: 0xc25a4a, flatShading: true }));
    flag.position.set(0.92, 1.72, 0);
    for (const [x, z] of [[-0.45, 0.45], [0.45, 0.45], [-0.45, -0.45], [0.45, -0.45]] as const) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 10), dark);
      w.rotation.z = Math.PI / 2;
      w.position.set(x, 0.24, z);
      this.caravan.add(w);
    }
    this.caravan.add(wagon, canopy, pole, flag);
    this.caravan.traverse(o => { o.castShadow = true; });
    this.caravan.visible = false;
  }

  applySlot(slot: SlotId): void {
    const img = textureSlots.get(slot).image;
    switch (slot) {
      case 'ground': this.terrain.setGroundTexture(img); this.buildings.setGroundTexture(img); break;
      case 'water': this.terrain.setWaterTexture(img); break;
      case 'canopy': this.resources.setCanopyTexture(img); break;
      case 'wood': this.buildings.setWoodTexture(img); break;
      case 'stone': this.buildings.setStoneTexture(img); this.resources.setStoneTexture(img); break;
      case 'tunic': this.avatars.setTunicTexture(img); break;
      case 'sky': this.sky.setSkyTexture(img); break;
    }
  }

  show(): void { this.active = true; this.renderer.domElement.style.display = 'block'; }
  hide(): void { this.active = false; this.renderer.domElement.style.display = 'none'; }

  jumpTo(x: number, z: number): void {
    this.controls.target.set(x, this.terrain.heightAt(x, z), z);
  }

  centerOnCamp(): void {
    let cx = 0, cz = 0, n = 0;
    for (const a of this.sim.agents) {
      if (!a.alive) continue;
      cx += a.pos.x; cz += a.pos.y; n++;
    }
    if (n > 0) { cx /= n; cz /= n; }
    const h = this.terrain.heightAt(cx, cz);
    this.controls.target.set(cx, h, cz);
    this.camera.position.set(cx, h + 30, cz + 56);
  }

  setTouchMode(mode: 'pan' | 'rotate'): void {
    if (mode === 'rotate') {
      this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    } else {
      this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
      this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    }
  }

  resize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private pick(clientX: number, clientY: number): void {
    const ndc = new THREE.Vector2(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.terrain.mesh, false);
    if (hits.length === 0) { this.hooks.onSelection(null, null); return; }
    const p = hits[0]!.point;
    let best: Agent | null = null;
    let bestD = 1.35;
    for (const a of this.sim.agents) {
      if (!a.alive) continue;
      const d = Math.hypot(a.pos.x - p.x, a.pos.y - p.z);
      if (d < bestD) { bestD = d; best = a; }
    }
    if (best) { this.hooks.onSelection(best, null); return; }
    const b: Building | null = this.sim.buildings.buildingAt(p.x, p.z);
    this.hooks.onSelection(null, b);
  }

  render(dtMs: number, keys: Set<string>): void {
    if (!this.active) return;
    this.frame++;
    const dt = clamp(dtMs, 0, 100) / 1000;
    this.t += dt;

    // follow mode
    const follow = this.hooks.followAgent();
    if (follow && follow.alive) {
      this.off.set(follow.pos.x, this.terrain.heightAt(follow.pos.x, follow.pos.y) + 0.6, follow.pos.y);
      this.controls.target.lerp(this.off, 0.14);
    }

    // keyboard pan / rotate / zoom
    this.camera.getWorldDirection(this.fwd);
    this.fwd.y = 0;
    this.fwd.normalize();
    this.right.crossVectors(this.fwd, UP).normalize();
    const dist = this.camera.position.distanceTo(this.controls.target);
    const sp = clamp(dist * 0.55, 8, 95) * dt;
    if (keys.size > 0) {
      if (keys.has('w') || keys.has('arrowup')) this.pan(this.fwd, sp);
      if (keys.has('s') || keys.has('arrowdown')) this.pan(this.fwd, -sp);
      if (keys.has('a') || keys.has('arrowleft')) this.pan(this.right, -sp);
      if (keys.has('d') || keys.has('arrowright')) this.pan(this.right, sp);
      if (keys.has('q') || keys.has('e')) {
        const dir = keys.has('q') ? 1 : -1;
        this.off.copy(this.camera.position).sub(this.controls.target);
        this.off.applyAxisAngle(UP, dir * 1.3 * dt);
        this.camera.position.copy(this.controls.target).add(this.off);
      }
      if (keys.has('+') || keys.has('=')) this.zoomBy(0.92);
      if (keys.has('-')) this.zoomBy(1.09);
    }
    this.controls.update();

    // ---- day / night -------------------------------------------------------
    const daylight = this.sim.clock.daylight();
    const hour = this.sim.clock.hour();
    const sunT = clamp((hour - 5) / 16, 0, 1);
    const ang = sunT * Math.PI;
    this.sunDir.set(Math.cos(ang), Math.sin(ang) * 0.85 + 0.06, Math.sin(ang * 0.9) * 0.38).normalize();
    this.moonDir.copy(this.sunDir).negate();
    this.moonDir.y = Math.abs(this.moonDir.y) + 0.18;
    this.moonDir.normalize();
    this.sun.position.copy(this.sunDir).multiplyScalar(210);
    this.sun.intensity = 2.1 * daylight;
    this.sun.visible = daylight > 0.02;
    const warm = 1 - clamp(Math.abs(this.sunDir.y) * 2.4, 0, 1);
    this.sun.color.setRGB(1, 1 - warm * 0.16, 1 - warm * 0.42);
    this.moon.position.copy(this.moonDir).multiplyScalar(210);
    this.moon.intensity = 0.24 * (1 - daylight);
    this.hemi.intensity = 0.3 + 0.55 * daylight;
    this.hemi.color.setRGB(0.72 + 0.16 * daylight, 0.68 + 0.48 * daylight, 0.5 + 0.7 * daylight);
    this.hemi.groundColor.setRGB(0.1 + 0.14 * daylight, 0.13 + 0.17 * daylight, 0.09 + 0.1 * daylight);
    const horizon = this.sky.update(daylight, this.sunDir, this.moonDir);
    (this.scene.fog as THREE.Fog).color.copy(horizon);
    this.terrain.setDaylight(daylight);

    // ---- world systems -----------------------------------------------------
    this.terrain.updateWater(dt);
    if (this.frame % 15 === 0) this.buildings.pass(this.sim.clock.tick);
    this.buildings.update(this.t);
    if (this.frame % 30 === 0) this.resources.refresh();
    this.resources.updateStashes(this.sim.stashes);
    this.avatars.update(this.sim.agents, this.t);

    // fire lights
    if (this.t - this.lastLightAssign > 0.7) {
      this.lastLightAssign = this.t;
      this.assignFireLights();
    }
    const nightF = 0.3 + 0.7 * (1 - daylight);
    for (let i = 0; i < this.fireLights.length; i++) {
      const l = this.fireLights[i]!;
      if (l.visible) {
        l.intensity = (1.9 + Math.sin(this.t * 11 + i * 2.3) * 0.5 + Math.sin(this.t * 17 + i) * 0.3) * nightF;
      }
    }
    this.glowMat.opacity = 0.5 * nightF;

    // caravan
    const cp = this.sim.ctx.caravanPoint();
    this.caravan.visible = !!cp;
    if (cp) {
      const gy = this.terrain.heightAt(cp.x, cp.y);
      this.caravan.position.set(cp.x, gy, cp.y);
      this.caravan.rotation.y = Math.sin(this.t * 0.4) * 0.3;
      this.caravan.position.y += Math.sin(this.t * 2.2) * 0.02;
    }

    // selection visuals
    const sa = this.hooks.selectedAgent();
    const sb = this.hooks.selectedBuilding();
    if (sa && sa.alive) this.avatars.placeSelection({ x: sa.pos.x, z: sa.pos.y }, sa.name);
    else if (sb) this.avatars.placeSelection({ x: sb.x, z: sb.y }, BUILDING_DEFS[sb.type].label);
    else this.avatars.placeSelection(null, null);

    // minimap sync
    if (this.frame % 10 === 0) {
      const zoomApprox = clamp(window.innerHeight / (dist * 30), 0.3, 4);
      this.hooks.onCamera(this.controls.target.x, this.controls.target.z, zoomApprox);
    }

    // auto performance guard
    this.fpsAvg += (1000 / Math.max(dtMs, 1) - this.fpsAvg) * 0.04;
    if (!this.degraded && this.t > 8 && this.fpsAvg < 34) {
      this.lowFpsSec += dt;
      if (this.lowFpsSec > 3.5) {
        this.degraded = true;
        gfxQuality.set({ shadows: false, pixelCap: 1 });
        this.hooks.toast('3D performance mode: shadows off, resolution lowered');
      }
    } else {
      this.lowFpsSec = 0;
    }

    this.renderer.render(this.scene, this.camera);
  }

  private pan(dir: THREE.Vector3, sp: number): void {
    this.controls.target.addScaledVector(dir, sp);
    this.camera.position.addScaledVector(dir, sp);
  }

  private zoomBy(f: number): void {
    this.off.copy(this.camera.position).sub(this.controls.target);
    const d = clamp(this.off.length() * f, this.controls.minDistance, this.controls.maxDistance);
    this.off.setLength(d);
    this.camera.position.copy(this.controls.target).add(this.off);
  }

  private assignFireLights(): void {
    const target = this.controls.target;
    const srcs = this.sim.buildings.lightSources();
    srcs.sort((a, b) =>
      ((a.b.x - target.x) ** 2 + (a.b.y - target.z) ** 2) - ((b.b.x - target.x) ** 2 + (b.b.y - target.z) ** 2));
    const n = Math.min(srcs.length, this.fireLights.length);
    this.fireEntries = [];
    for (let i = 0; i < this.fireLights.length; i++) {
      const l = this.fireLights[i]!;
      const s = this.glowSprites[i]!;
      if (i < n) {
        const { b, r } = srcs[i]!;
        const y = this.terrain.heightAt(b.x, b.y);
        l.position.set(b.x, y + 1.15, b.y);
        l.distance = r * 2.4;
        l.visible = true;
        s.position.set(b.x, y + 1.35, b.y);
        s.scale.set(r * 2.2, r * 2.2, 1);
        s.visible = true;
        this.fireEntries.push({ x: b.x, y, z: b.y, r });
      } else {
        l.visible = false;
        l.intensity = 0;
        s.visible = false;
      }
    }
  }
}
