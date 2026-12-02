// Apple-studio interactive 3D stage for the DGIST SAIL Active Cable-Driven Back Exosuit.
// Inherits every sprint-practice-3d GPU/memory optimization (InstancedMesh, partial addUpdateRange uploads,
// zero-GC scratch pools, dynamic DPR, idle drawing) and adds:
//   - True CPU draw-cost adaptive quality (never fooled by 30 Hz displays)
//   - Two seamless studio modes sharing one WebGL context: Side-by-Side/Overlay Lift Compare & Standing Suit Anatomy
//   - Animated procedural suit hardware (vest, waist belt, thigh cuffs, AK80-9 motors, matte brushed-titanium
//     collapsible standoff that smoothly deploys & folds flat, plus real orange/blue cable wrap paths)

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { frameAt, telAt } from './data.js';

export const MAX_ACTORS = 2;

const BONE_BASE = new THREE.Color().setRGB(0.935, 0.915, 0.87, THREE.SRGBColorSpace);
const ACT_STOPS = [[0.24, 0.46, 0.85], [0.76, 0.34, 0.56], [0.90, 0.20, 0.16]];
const COL_CABLE_R = new THREE.Color('#EA580C');
const COL_CABLE_L = new THREE.Color('#2563EB');
const COL_CABLE_OFF = new THREE.Color('#94A3B8');
const COL_WEBBING = new THREE.Color('#1E242E');
const COL_PADDING = new THREE.Color('#2E3642');
const COL_TITANIUM = new THREE.Color('#475569');   // Matte brushed gunmetal/titanium (NOT bright green!)
const COL_ALUM = new THREE.Color('#CBD5E1');
const COL_MOTOR = new THREE.Color('#181C24');
const COL_SPOOL = new THREE.Color('#E5A924');
const COL_LEVER = new THREE.Color('#0E7C7B');
const COL_JOINT = new THREE.Color('#DC2626');

// Zero-GC scratch objects allocated once
const _m4 = new THREE.Matrix4();
const _mRot = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _sc = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _col = new THREE.Color();
const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();
const _proj = new THREE.Vector3();

// Rig bone scratch poses for procedural hardware placement
function makeRigFrame() {
  return { o: new THREE.Vector3(), x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), q: new THREE.Quaternion() };
}
const _rig = {
  torso: makeRigFrame(), lumbar1: makeRigFrame(), lumbar5: makeRigFrame(),
  pelvis: makeRigFrame(), femur_r: makeRigFrame(), femur_l: makeRigFrame(),
};

// In Three.js Y-up space converted by M=[[1,0,0],[0,0,1],[0,-1,0]], a MuJoCo bone local vector (lx, ly, lz)
// maps to M * (lx, ly, lz) = (lx, lz, -ly) in the transformed bone frame!
function boneAt(rf, lx, ly, lz, out) {
  const tx = lx, ty = lz, tz = -ly;
  return out.copy(rf.o)
    .addScaledVector(rf.x, tx)
    .addScaledVector(rf.y, ty)
    .addScaledVector(rf.z, tz);
}

export function activationColor(a, out) {
  const x = Math.min(Math.max(a, 0), 1) * 2;
  const i = Math.min(Math.floor(x), 1), w = x - i;
  const p = ACT_STOPS[i], q = ACT_STOPS[i + 1];
  return out.setRGB(p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w, p[2] + (q[2] - p[2]) * w, THREE.SRGBColorSpace);
}

function uploadRange(attr, count) {
  if (!attr) return;
  attr.clearUpdateRanges();
  if (count <= 0) return;
  attr.addUpdateRange(0, count * attr.itemSize);
  attr.needsUpdate = true;
}

function lerp(a, b, w) { return a + (b - a) * w; }

function studioFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 1024;
  const g = c.getContext('2d');
  // Subtle Apple studio radial gradient with ultra-fine architectural floor calibration ring
  const rad = g.createRadialGradient(512, 512, 40, 512, 512, 512);
  rad.addColorStop(0, '#FFFFFF');
  rad.addColorStop(0.55, '#F5F7FA');
  rad.addColorStop(1, '#E8ECF2');
  g.fillStyle = rad;
  g.fillRect(0, 0, 1024, 1024);

  g.strokeStyle = 'rgba(15, 23, 42, 0.045)';
  g.lineWidth = 1.5;
  for (let i = 0; i <= 16; i++) {
    const p = i * 64;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 1024); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(1024, p); g.stroke();
  }
  g.strokeStyle = 'rgba(26, 79, 138, 0.09)';
  g.lineWidth = 2;
  g.beginPath(); g.arc(512, 512, 220, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(512, 512, 360, 0, Math.PI * 2); g.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class StudioStage {
  constructor(container, bones) {
    this.container = container;
    const canvas = document.createElement('canvas');
    canvas.className = 'gl';
    container.prepend(canvas);

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.lowered = 0;
    r.setPixelRatio(this.pixelRatio());
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = true;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.06;
    this.onWake = null;

    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color('#EFF2F6');
    s.fog = new THREE.Fog('#EFF2F6', 6.5, 16.0);

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.04, 40);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 0.55;
    this.controls.maxDistance = 6.5;
    this.controls.addEventListener('change', () => this.onWake && this.onWake(700));
    canvas.style.touchAction = 'none';

    // Crisp 3-point Apple studio lighting
    s.add(new THREE.HemisphereLight('#FFFFFF', '#CBD5E1', 1.35));

    const key = this.keyLight = new THREE.DirectionalLight('#FFFBF4', 1.75);
    key.position.set(2.4, 4.4, 2.8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -2.2; key.shadow.camera.right = 2.2;
    key.shadow.camera.top = 2.2; key.shadow.camera.bottom = -2.2;
    key.shadow.camera.near = 0.5; key.shadow.camera.far = 11;
    key.shadow.bias = -0.0005; key.shadow.normalBias = 0.018;
    s.add(key, key.target);

    const rim = new THREE.DirectionalLight('#DCEBFF', 0.85);
    rim.position.set(-2.6, 2.8, -2.5);
    s.add(rim);

    this.buildStudio();
    this.buildBones(bones);
    this.buildDynamicPools();

    this.mode = 'compare';        // 'compare' | 'anatomy'
    this.view = 'threequarter';   // 'back' | 'side' | 'threequarter' | 'l5s1' | 'free'
    this.actors = [];             // [{ key, run, scenario, offsetZ }]
    this.anatomyRun = null;
    this.anatomyPropRun = null;
    this.anatomyPreset = 'proposed';  // 'current' | 'proposed' | 'folded' | 'upper'
    this.anatomyOffsetCur = 0.045;
    this.anatomyFoldCur = 0.0;        // 0 = deployed, 1 = folded flat
    this.anatomyAnchors = {};

    this.opts = {
      muscles: true,
      hardware: true,
      cables: true,
      body: true,
      box: true,
      overlay: false,
      shadows: true,
    };

    this.camTarget = new THREE.Vector3(0, 0.92, 0);
    this.camDesiredPos = new THREE.Vector3(1.8, 1.35, 2.3);
    this.camDesiredLook = new THREE.Vector3(0, 0.9, 0);
    this.camBlending = false;

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    const watchRatio = () => matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      .addEventListener('change', () => { this.resize(); watchRatio(); }, { once: true });
    watchRatio();
    this.resize();
  }

  pixelRatio() { return Math.max(1, Math.min(window.devicePixelRatio || 1, 1.75) - this.lowered); }

  lowerQuality() {
    if (this.renderer.getPixelRatio() <= 1.001) return false;
    this.lowered += 0.25;
    this.resize();
    return true;
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.W = w; this.H = h;
    const pr = this.pixelRatio();
    if (Math.abs(pr - this.renderer.getPixelRatio()) > 1e-3) this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.onWake) this.onWake(400);
  }

  buildStudio() {
    const tex = studioFloorTexture();
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(6.5, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0.0 })
    );
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Subtle matte studio pedestals under each actor
    this.pads = [];
    const padGeo = new THREE.RingGeometry(0.32, 0.345, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_ACTORS; i++) {
      const m = new THREE.Mesh(padGeo, new THREE.MeshBasicMaterial({ color: '#1A4F8A', transparent: true, opacity: 0.35, depthWrite: false }));
      m.position.y = 0.003;
      m.visible = false;
      this.scene.add(m);
      this.pads.push(m);
    }
  }

  buildBones(bones) {
    this.boneMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.52, metalness: 0.04 });
    this.boneIM = {};
    for (const [name, m] of Object.entries(bones)) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
      g.setIndex(new THREE.BufferAttribute(m.idx, 1));
      g.computeVertexNormals();
      const im = new THREE.InstancedMesh(g, this.boneMat, MAX_ACTORS);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = true;
      im.receiveShadow = true;
      for (let i = 0; i < MAX_ACTORS; i++) im.setColorAt(i, BONE_BASE);
      im.count = 0;
      this.scene.add(im);
      this.boneIM[name] = im;
    }
    this.boneList = Object.values(this.boneIM);
  }

  buildDynamicPools() {
    // Muscles (cylinders + path spheres, no shadows for high FPS)
    this.muscleMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.45, metalness: 0.0 });
    this.mSegIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), this.muscleMat, 2200);
    this.mPtIM = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), this.muscleMat, 2600);
    for (const im of [this.mSegIM, this.mPtIM]) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = false;
      im.setColorAt(0, BONE_BASE);
      im.count = 0;
      this.scene.add(im);
    }

    // Suit hardware pools (generous room for 2 full lifters: straps, clips, rollers, motors, thigh pulleys, titanium frame)
    this.hwBoxMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.62, metalness: 0.14 });
    this.hwCylMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.34, metalness: 0.58 });
    this.cableMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.38, metalness: 0.15 });

    this.hwBoxIM = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), this.hwBoxMat, 760);
    this.hwCylIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 14, 1, false), this.hwCylMat, 720);
    this.cableSegIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 10, 1, true), this.cableMat, 240);
    this.cableJointIM = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), this.cableMat, 260);

    for (const im of [this.hwBoxIM, this.hwCylIM, this.cableSegIM, this.cableJointIM]) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = true;
      im.receiveShadow = true;
      im.setColorAt(0, COL_TITANIUM);
      im.count = 0;
      this.scene.add(im);
    }

    // Subtle translucent human body silhouette (torso, waist, pelvis, tapered thigh ellipsoids — zero flat cylinder edges!)
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: '#D8C8B8', roughness: 0.92, metalness: 0.0,
      transparent: true, opacity: 0.11, depthWrite: false,
    });
    this.bodyEllIM = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 20, 14), this.bodyMat, 14);
    this.bodyEllIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bodyEllIM.frustumCulled = false;
    this.bodyEllIM.castShadow = false;
    this.bodyEllIM.renderOrder = 2;
    this.bodyEllIM.count = 0;
    this.scene.add(this.bodyEllIM);

    // Payload boxes (up to 2 lifters)
    const boxMat = new THREE.MeshStandardMaterial({ color: '#C8A377', roughness: 0.82, metalness: 0.02 });
    this.boxes = [];
    for (let i = 0; i < MAX_ACTORS; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), boxMat);
      m.castShadow = true;
      m.receiveShadow = true;
      m.visible = false;
      this.scene.add(m);
      this.boxes.push(m);
    }

    // Anatomy L5-S1 lever-arm visual helper (red joint marker + glowing lever beam)
    this.jointDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.017, 16, 12),
      new THREE.MeshBasicMaterial({ color: COL_JOINT, depthTest: false, transparent: true, opacity: 0.92 })
    );
    this.jointDot.renderOrder = 10;
    this.jointDot.visible = false;
    this.scene.add(this.jointDot);

    this.leverBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0045, 0.0045, 1, 12),
      new THREE.MeshBasicMaterial({ color: COL_LEVER, depthTest: false, transparent: true, opacity: 0.92 })
    );
    this.leverBeam.renderOrder = 10;
    this.leverBeam.visible = false;
    this.scene.add(this.leverBeam);
  }

  setCompareActors(actors) {
    this.mode = 'compare';
    this.actors = actors.slice(0, MAX_ACTORS);
    this.syncBoneCounts();
    this.applyCameraPreset(this.view === 'anatomy_back' ? 'threequarter' : this.view, true);
    if (this.onWake) this.onWake(1200);
  }

  setAnatomy(standingRun, standingPropRun, preset = 'proposed') {
    this.mode = 'anatomy';
    this.anatomyRun = standingRun;
    this.anatomyPropRun = standingPropRun || standingRun;
    this.anatomyPreset = preset;
    this.actors = standingRun ? [{ key: 'standing', run: standingRun, scenario: { color: '#0E7C7B', short: 'Standing Suit' } }] : [];
    this.syncBoneCounts();
    this.applyCameraPreset('anatomy_back', true);
    if (this.onWake) this.onWake(1400);
  }

  setAnatomyPreset(preset) {
    this.anatomyPreset = preset;
    if (this.onWake) this.onWake(1200);
  }

  syncBoneCounts() {
    const n = this.actors.length;
    _m4.makeScale(0, 0, 0);
    for (const [name, im] of Object.entries(this.boneIM)) {
      im.count = n;
      for (let i = 0; i < n; i++) {
        const tint = (this.mode === 'compare' && this.opts.overlay && n === 2)
          ? BONE_BASE.clone().lerp(new THREE.Color(this.actors[i].scenario.color), 0.35)
          : BONE_BASE;
        im.setColorAt(i, tint);
        if (!this.actors[i].run.head.meshes.includes(name)) im.setMatrixAt(i, _m4);
      }
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }

  // Wearer-aligned horizontal basis from pelvis frame (guarantees exact Back / Side / Front views at any yaw!)
  _wearerBasis(outFwd, outRight) {
    outFwd.copy(_rig.pelvis.x);
    outFwd.y = 0;
    if (outFwd.lengthSq() < 1e-4) outFwd.set(0, 0, -1);
    else outFwd.normalize();
    outRight.crossVectors(outFwd, _up).normalize();
  }

  applyCameraPreset(preset, instant = false) {
    this.view = preset;
    if (preset === 'free') {
      this.camBlending = false;
      return;
    }
    const two = this.mode === 'compare' && this.actors.length === 2 && !this.opts.overlay;
    const midY = this.mode === 'anatomy' ? 0.90 : 0.80;
    const spread = two ? 1.56 : 1.08;

    // Ensure rig frame is populated before computing camera basis
    if (this.actors.length) this.update(this._lastTime || 0, 0);
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    this._wearerBasis(fwd, right);

    // Side-by-side compare offsets actors along `right` (handled in update())
    const center = new THREE.Vector3(0, midY, 0);

    if (preset === 'anatomy_back' || preset === 'back') {
      // Generous studio distance behind wearer so head-to-feet breathe cleanly between floating HUD pills
      const d = this.mode === 'anatomy' ? 2.66 : 2.15 * spread;
      this.camDesiredPos.copy(center)
        .addScaledVector(fwd, -d)
        .addScaledVector(right, -0.56 * (this.mode === 'anatomy' ? 1.0 : spread));
      this.camDesiredPos.y = midY + 0.12;
      this.camDesiredLook.set(0, midY - 0.02, 0);
    } else if (preset === 'side') {
      // Pure anatomical profile in Anatomy; slight 12 deg rear-oblique in 2-actor Compare so both standoffs stay visible!
      const sideDist = this.mode === 'anatomy' ? 2.68 : 2.42 * spread;
      const rearSkew = two ? -0.58 * spread : -0.06;
      this.camDesiredPos.copy(center)
        .addScaledVector(right, -sideDist)
        .addScaledVector(fwd, rearSkew);
      this.camDesiredPos.y = midY + 0.06;
      this.camDesiredLook.set(0, midY - 0.02, 0);
    } else if (preset === 'l5s1') {
      // Close-up on lower-back L5-S1 joint & titanium collapsible standoff
      const focusShift = two ? 0.58 : 0.0;
      const target = new THREE.Vector3(0, midY + 0.02, 0).addScaledVector(right, focusShift);
      this.camDesiredPos.copy(target)
        .addScaledVector(fwd, -0.78)
        .addScaledVector(right, -0.88);
      this.camDesiredPos.y = midY + 0.10;
      this.camDesiredLook.copy(target);
    } else if (preset === 'front') {
      this.camDesiredPos.copy(center)
        .addScaledVector(fwd, 2.30 * spread)
        .addScaledVector(right, 0.35 * spread);
      this.camDesiredPos.y = midY + 0.18;
      this.camDesiredLook.set(0, midY, 0);
    } else {
      // Balanced Apple 3/4 rear-side studio hero angle showing both lifters, boxes, and floor rings evenly
      this.camDesiredPos.copy(center)
        .addScaledVector(fwd, -2.25 * spread)
        .addScaledVector(right, -1.18 * spread);
      this.camDesiredPos.y = midY + 0.52;
      this.camDesiredLook.set(0, midY - 0.12, 0);
    }

    if (instant) {
      this.camera.position.copy(this.camDesiredPos);
      this.controls.target.copy(this.camDesiredLook);
      this.controls.update();
      this.camBlending = false;
    } else {
      this.camBlending = true;
    }
    if (this.onWake) this.onWake(1200);
  }

  // Helper to push an oriented cylinder into an InstancedMesh pool
  _pushCyl(im, idx, a, b, rad, col) {
    if (idx >= im.instanceMatrix.count) return idx;
    _d.subVectors(b, a);
    const len = _d.length();
    if (len < 1e-5) return idx;
    _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
    _pos.addVectors(a, b).multiplyScalar(0.5);
    _m4.compose(_pos, _q, _sc.set(rad, len, rad));
    im.setMatrixAt(idx, _m4);
    im.setColorAt(idx, col);
    return idx + 1;
  }

  _pushSphere(im, idx, p, rad, col) {
    if (idx >= im.instanceMatrix.count) return idx;
    _m4.compose(p, _q.identity(), _sc.set(rad, rad, rad));
    im.setMatrixAt(idx, _m4);
    im.setColorAt(idx, col);
    return idx + 1;
  }

  _pushBox(idx, center, quat, hx, hy, hz, col) {
    if (idx >= this.hwBoxIM.instanceMatrix.count) return idx;
    _m4.compose(center, quat, _sc.set(hx, hy, hz));
    this.hwBoxIM.setMatrixAt(idx, _m4);
    this.hwBoxIM.setColorAt(idx, col);
    return idx + 1;
  }

  _pushBand(idx, a, b, outward, halfW, halfT, col) {
    _d.subVectors(b, a);
    const len = _d.length();
    if (len < 1e-5) return idx;
    _zAxis.copy(_d).multiplyScalar(1 / len);
    _xAxis.copy(outward).addScaledVector(_zAxis, -outward.dot(_zAxis));
    const nLen = _xAxis.length();
    if (nLen < 1e-5) return idx;
    _xAxis.multiplyScalar(1 / nLen);
    _yAxis.crossVectors(_zAxis, _xAxis).normalize();
    _mRot.makeBasis(_xAxis, _yAxis, _zAxis);
    _q.setFromRotationMatrix(_mRot);
    _pos.addVectors(a, b).multiplyScalar(0.5);
    return this._pushBox(idx, _pos, _q, halfT, halfW, 0.5 * len + 0.002, col);
  }

  _pushHoop(idx, center, u, v, ru, rv, halfW, halfT, col, pieces = 24) {
    for (let k = 0; k < pieces; k++) {
      const t0 = (k / pieces) * Math.PI * 2;
      const t1 = ((k + 1) / pieces) * Math.PI * 2;
      const tm = 0.5 * (t0 + t1);
      _vA.copy(center).addScaledVector(u, ru * Math.cos(t0)).addScaledVector(v, rv * Math.sin(t0));
      _vB.copy(center).addScaledVector(u, ru * Math.cos(t1)).addScaledVector(v, rv * Math.sin(t1));
      _vC.set(0, 0, 0).addScaledVector(u, Math.cos(tm) / ru).addScaledVector(v, Math.sin(tm) / rv);
      idx = this._pushBand(idx, _vA, _vB, _vC, halfW, halfT, col);
    }
    return idx;
  }

  update(time, dt = 0.016) {
    this._lastTime = time;
    // Animate anatomy standoff smoothly when in Standing Suit Inspector mode
    if (this.mode === 'anatomy') {
      const targetOff = this.anatomyPreset === 'current' ? 0.0
        : this.anatomyPreset === 'upper' ? 0.08
        : this.anatomyPreset === 'folded' ? 0.008
        : 0.045;
      const targetFold = this.anatomyPreset === 'folded' ? 1.0 : 0.0;
      const k = 1 - Math.exp(-Math.min(dt, 0.05) * 9.0);
      this.anatomyOffsetCur += (targetOff - this.anatomyOffsetCur) * k;
      this.anatomyFoldCur += (targetFold - this.anatomyFoldCur) * k;
    }

    let nMSeg = 0, nMPt = 0, nHBox = 0, nHCyl = 0, nCSeg = 0, nCJnt = 0, nBEll = 0;
    const nAct = this.actors.length;
    const twoSpread = this.mode === 'compare' && nAct === 2 && !this.opts.overlay;

    this.jointDot.visible = false;
    this.leverBeam.visible = false;

    for (let i = 0; i < MAX_ACTORS; i++) {
      this.boxes[i].visible = false;
      this.pads[i].visible = false;
    }

    const STANDOFF_CABLE_IDX = new Set([0, 1, 2, 24, 25, 26]);
    const STANDOFF_SITE_NAMES = new Set([
      'Exo_Motor_R', 'Exo_Motor_L', 'Exo_TL_R', 'Exo_TL_L',
      'Exo_L5_R', 'Exo_L5_L', 'Exo_L5M_R', 'Exo_L5M_L',
      'Exo_Sacrum_R', 'Exo_Sacrum_L', 'Exo_SacrumM_R', 'Exo_SacrumM_L',
    ]);

    for (let i = 0; i < nAct; i++) {
      const act = this.actors[i];
      const run = act.run;
      const propRun = (this.mode === 'anatomy' && this.anatomyPropRun) ? this.anatomyPropRun : null;
      const fi = this.mode === 'anatomy' ? 0 : frameAt(run, time);
      const f0 = Math.floor(fi), f1 = Math.min(f0 + 1, run.F - 1), w = fi - f0;

      const px = lerp(run.pelvis[3 * f0], run.pelvis[3 * f1], w);
      const py = lerp(run.pelvis[3 * f0 + 1], run.pelvis[3 * f1 + 1], w);
      const pz = lerp(run.pelvis[3 * f0 + 2], run.pelvis[3 * f1 + 2], w);

      // Compute wearer horizontal right vector from frame 0 pelvis rotation so 2 actors always stand side-by-side
      const pIdx = run.rigIdx.pelvis ?? 3;
      const pq0 = 4 * pIdx;
      _q.set(run.rigRot[pq0], run.rigRot[pq0 + 1], run.rigRot[pq0 + 2], run.rigRot[pq0 + 3]).normalize();
      _mRot.makeRotationFromQuaternion(_q);
      _mRot.extractBasis(_xAxis, _yAxis, _zAxis);
      _xAxis.y = 0;
      if (_xAxis.lengthSq() < 1e-4) _xAxis.set(0, 0, -1); else _xAxis.normalize();
      _zAxis.crossVectors(_xAxis, _up).normalize(); // wearer's horizontal right vector

      const shift = twoSpread ? (i === 0 ? -0.58 : 0.58) : 0.0;
      const ox = -run.pelvis[0] + shift * _zAxis.x;
      const oz = -run.pelvis[2] + shift * _zAxis.z;
      act.worldZ = pz + oz;
      act.worldX = px + ox;
      act.fi = fi;

      this.pads[i].position.set(act.worldX, 0.003, act.worldZ);
      this.pads[i].material.color.set(act.scenario.color || '#1A4F8A');
      this.pads[i].visible = true;

      // 1. Skeleton Bones
      const V = run.V, meshes = run.head.meshes;
      for (let b = 0; b < V; b++) {
        const im = this.boneIM[meshes[b]];
        if (!im) continue;
        const k0 = 3 * (f0 * V + b), k1 = 3 * (f1 * V + b);
        _pos.set(
          px + ox + lerp(run.bonePos[k0], run.bonePos[k1], w),
          py + lerp(run.bonePos[k0 + 1], run.bonePos[k1 + 1], w),
          pz + oz + lerp(run.bonePos[k0 + 2], run.bonePos[k1 + 2], w)
        );
        const j0 = 4 * (f0 * V + b), j1 = 4 * (f1 * V + b);
        _q.set(run.boneRot[j0], run.boneRot[j0 + 1], run.boneRot[j0 + 2], run.boneRot[j0 + 3]);
        _q1.set(run.boneRot[j1], run.boneRot[j1 + 1], run.boneRot[j1 + 2], run.boneRot[j1 + 3]);
        _q.set(lerp(_q.x, _q1.x, w), lerp(_q.y, _q1.y, w), lerp(_q.z, _q1.z, w), lerp(_q.w, _q1.w, w)).normalize();
        _m4.compose(_pos, _q, _sc.set(1, 1, 1));
        im.setMatrixAt(i, _m4);
      }

      // 2. Payload Box (hidden in Standing Anatomy mode; MuJoCo [x,y,z] -> Three.js [x,z,y])
      if (this.mode === 'compare' && this.opts.box && run.head.box_size) {
        const bx = this.boxes[i];
        bx.visible = true;
        const bs = run.head.box_size;
        bx.scale.set(bs[0] * 2, bs[2] * 2, bs[1] * 2);
        bx.position.set(
          ox + lerp(run.boxPos[3 * f0], run.boxPos[3 * f1], w),
          lerp(run.boxPos[3 * f0 + 1], run.boxPos[3 * f1 + 1], w),
          oz + lerp(run.boxPos[3 * f0 + 2], run.boxPos[3 * f1 + 2], w)
        );
        bx.quaternion.set(
          lerp(run.boxRot[4 * f0], run.boxRot[4 * f1], w),
          lerp(run.boxRot[4 * f0 + 1], run.boxRot[4 * f1 + 1], w),
          lerp(run.boxRot[4 * f0 + 2], run.boxRot[4 * f1 + 2], w),
          lerp(run.boxRot[4 * f0 + 3], run.boxRot[4 * f1 + 3], w)
        ).normalize();
      }

      // 3. Extract 6 key rig bodies for procedural suit hardware
      const R = run.R;
      for (const bname of run.head.rig_bodies) {
        const rb = run.rigIdx[bname];
        const rf = _rig[bname];
        if (!rf || rb === undefined) continue;
        const k0 = 3 * (f0 * R + rb), k1 = 3 * (f1 * R + rb);
        rf.o.set(
          px + ox + lerp(run.rigPos[k0], run.rigPos[k1], w),
          py + lerp(run.rigPos[k0 + 1], run.rigPos[k1 + 1], w),
          pz + oz + lerp(run.rigPos[k0 + 2], run.rigPos[k1 + 2], w)
        );
        const j0 = 4 * (f0 * R + rb), j1 = 4 * (f1 * R + rb);
        rf.q.set(
          lerp(run.rigRot[j0], run.rigRot[j1], w),
          lerp(run.rigRot[j0 + 1], run.rigRot[j1 + 1], w),
          lerp(run.rigRot[j0 + 2], run.rigRot[j1 + 2], w),
          lerp(run.rigRot[j0 + 3], run.rigRot[j1 + 3], w)
        ).normalize();
        _mRot.makeRotationFromQuaternion(rf.q);
        _mRot.extractBasis(rf.x, rf.y, rf.z);
      }

      // Exact MuJoCo site coordinates (blends real standing.bin.gz <-> standing_prop.bin.gz in anatomy mode!)
      const alpha = this.mode === 'anatomy' ? (this.anatomyOffsetCur / 0.045) : 0.0;
      const siteAt = (name, out) => {
        const si = run.siteIdx[name];
        if (si === undefined) return out.copy(_rig.torso.o);
        const k0 = 3 * (f0 * run.NS + si), k1 = 3 * (f1 * run.NS + si);
        let sx = lerp(run.sites[k0], run.sites[k1], w);
        let sy = lerp(run.sites[k0 + 1], run.sites[k1 + 1], w);
        let sz = lerp(run.sites[k0 + 2], run.sites[k1 + 2], w);
        if (propRun && si < propRun.NS) {
          const p0 = 3 * si;
          const dx = propRun.sites[p0] - sx;
          const dy = propRun.sites[p0 + 1] - sy;
          const dz = propRun.sites[p0 + 2] - sz;
          const t = alpha <= 1.0 ? alpha : (STANDOFF_SITE_NAMES.has(name) ? alpha : 1.0);
          sx += dx * t; sy += dy * t; sz += dz * t;
        }
        return out.set(px + ox + sx, py + sy, pz + oz + sz);
      };

      // 3b. Subtle translucent body outline (torso, waist, pelvis, thighs) so waist belt & thigh cuffs visibly hug flesh
      if (this.opts.body && !(this.mode === 'compare' && this.opts.overlay)) {
        const { torso, pelvis, femur_r, femur_l } = _rig;
        const pushEll = (rf, lx, ly, lz, rx, ry, rz) => {
          if (nBEll >= this.bodyEllIM.instanceMatrix.count) return;
          boneAt(rf, lx, ly, lz, _pos);
          // MuJoCo radii (rx, ry_up, rz_right) -> Three.js local (rx, rz_right, ry_up)
          _m4.compose(_pos, rf.q, _sc.set(rx, rz, ry));
          this.bodyEllIM.setMatrixAt(nBEll++, _m4);
        };
        pushEll(torso, 0.008, 0.25, 0.0, 0.103, 0.21, 0.165);
        pushEll(torso, 0.02, 0.03, 0.0, 0.080, 0.14, 0.15);
        pushEll(pelvis, -0.070, -0.015, 0.0, 0.112, 0.16, 0.172);
        for (const [side, th] of [[1, femur_r], [-1, femur_l]]) {
          pushEll(th, -0.006, -0.175, side * 0.006, 0.084, 0.215, 0.082);
        }
      }

      // 4. Muscles (when enabled & not overlay ghosting)
      if (this.opts.muscles && !(this.mode === 'compare' && this.opts.overlay) && this.mode !== 'anatomy') {
        const P = run.P, M = run.M, npts = run.head.muscles.npts, fmax = run.head.muscles.fmax;
        for (let j = 0; j < M; j++) {
          const a = lerp(run.act[f0 * M + j], run.act[f1 * M + j], w) / 255;
          const rad = 0.0026 + 0.00016 * Math.sqrt(fmax[j] || 400);
          activationColor(a, _col);
          let hasPrev = false;
          for (let p = 0; p < npts[j]; p++) {
            const k0 = 3 * (f0 * P + run.mStart[j] + p), k1 = 3 * (f1 * P + run.mStart[j] + p);
            const cur = (p & 1) ? _vB : _vA;
            cur.set(
              px + ox + lerp(run.musclePts[k0], run.musclePts[k1], w),
              py + lerp(run.musclePts[k0 + 1], run.musclePts[k1 + 1], w),
              pz + oz + lerp(run.musclePts[k0 + 2], run.musclePts[k1 + 2], w)
            );
            nMPt = this._pushSphere(this.mPtIM, nMPt, cur, rad, _col);
            if (hasPrev) {
              const prev = (p & 1) ? _vA : _vB;
              nMSeg = this._pushCyl(this.mSegIM, nMSeg, prev, cur, rad, _col);
            }
            hasPrev = true;
          }
        }
      }

      // 5. Exact MuJoCo-Anchored Suit Hardware (Hidden on "No Suit" baseline so bare vs suit contrast is unmistakable!)
      const hasSuit = (this.mode === 'anatomy') || (act.key !== 'off');
      const standoffM = this.mode === 'anatomy' ? this.anatomyOffsetCur : (run.head.standoff_m || 0.0);
      const showStandoff = hasSuit && (this.mode === 'anatomy' ? (this.anatomyPreset !== 'current') : (standoffM > 0.005));
      const powered = this.mode === 'anatomy' ? true : (run.head.powered !== false);

      if (this.opts.hardware && hasSuit) {
        const { torso, lumbar1, lumbar5, pelvis, femur_r, femur_l } = _rig;

        // Back vest panel (matches render_hq_visuals.py)
        const backPts = [[0.035, -0.064], [0.095, -0.073], [0.18, -0.095], [0.26, -0.106], [0.352, -0.098]];
        for (let k = 0; k < backPts.length - 1; k++) {
          boneAt(torso, backPts[k][1] + 0.005, backPts[k][0], 0, _vA);
          boneAt(torso, backPts[k + 1][1] + 0.005, backPts[k + 1][0], 0, _vB);
          _vC.copy(torso.x).negate();
          nHBox = this._pushBand(nHBox, _vA, _vB, _vC, 0.120, 0.005, COL_WEBBING);
        }
        // Shoulder straps wrapping cleanly from back to front & sides
        const strapPts = [
          [-0.100, 0.335, 0.100], [-0.086, 0.388, 0.105], [-0.040, 0.420, 0.110], [0.020, 0.407, 0.110],
          [0.072, 0.352, 0.105], [0.102, 0.270, 0.105], [0.120, 0.190, 0.110], [0.120, 0.110, 0.125],
          [0.060, 0.062, 0.152], [-0.020, 0.060, 0.152], [-0.062, 0.070, 0.118],
        ];
        for (const side of [1, -1]) {
          for (let k = 0; k < strapPts.length - 1; k++) {
            boneAt(torso, strapPts[k][0], strapPts[k][1], side * strapPts[k][2], _vA);
            boneAt(torso, strapPts[k + 1][0], strapPts[k + 1][1], side * strapPts[k + 1][2], _vB);
            boneAt(torso, 0, Math.min(0.5 * (strapPts[k][1] + strapPts[k + 1][1]), 0.3), 0, _vD);
            _vC.addVectors(_vA, _vB).multiplyScalar(0.5).sub(_vD);
            nHBox = this._pushBand(nHBox, _vA, _vB, _vC, 0.020, 0.003, COL_WEBBING);
          }
        }
        // Chest buckle strap
        boneAt(torso, 0.104, 0.27, -0.105, _vA);
        boneAt(torso, 0.104, 0.27, 0.105, _vB);
        nHBox = this._pushBand(nHBox, _vA, _vB, torso.x, 0.014, 0.003, COL_WEBBING);

        // Vest-to-waist bridge strap, lumbar pad, waist belt hoop, and dual flank straps (zero gap!)
        boneAt(torso, -0.059, 0.040, 0, _vA);
        boneAt(lumbar5, -0.075, 0.050, 0, _vB);
        _vC.copy(lumbar5.x).negate();
        nHBox = this._pushBand(nHBox, _vA, _vB, _vC, 0.075, 0.004, COL_WEBBING);
        boneAt(lumbar5, -0.075, 0.034, 0, _vA);
        nHBox = this._pushBox(nHBox, _vA, lumbar5.q, 0.005, 0.112, 0.021, COL_PADDING);
        boneAt(pelvis, -0.064, 0.066, 0, _vD);
        nHBox = this._pushHoop(nHBox, _vD, pelvis.x, pelvis.y, 0.115, 0.168, 0.027, 0.004, COL_WEBBING, 24);
        boneAt(pelvis, -0.174, 0.071, 0, _vA);
        nHBox = this._pushBox(nHBox, _vA, pelvis.q, 0.006, 0.112, 0.037, COL_PADDING);
        for (const side of [1, -1]) {
          boneAt(torso, -0.060, 0.050, side * 0.105, _vA);
          boneAt(pelvis, -0.146, 0.090, side * 0.118, _vB);
          _vC.copy(pelvis.x).negate();
          nHBox = this._pushBand(nHBox, _vA, _vB, _vC, 0.013, 0.003, COL_WEBBING);
        }

        // Shoulder anchor pads + aluminum anchor rollers (exact site match!)
        for (const sname of ['Exo_RightShoulder', 'Exo_LeftShoulder']) {
          siteAt(sname, _vD);
          _vA.copy(_vD).addScaledVector(torso.x, 0.006);
          nHBox = this._pushBox(nHBox, _vA, torso.q, 0.005, 0.026, 0.022, COL_PADDING);
          _vA.copy(_vD).addScaledVector(torso.y, -0.007);
          _vB.copy(_vD).addScaledVector(torso.y, 0.007);
          nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.011, COL_ALUM);
        }

        // Thigh cuffs + aluminum thigh pulley brackets right at Exo_RightLeg / Exo_LeftLeg (0.0 mm cable attachment!)
        for (const [side, th, sname] of [[1, femur_r, 'Exo_RightLeg'], [-1, femur_l, 'Exo_LeftLeg']]) {
          boneAt(th, -0.012, -0.10, side * 0.008, _vD);
          nHBox = this._pushHoop(nHBox, _vD, th.x, th.y, 0.092, 0.088, 0.029, 0.004, COL_PADDING, 20);
          siteAt(sname, _vD);
          // Aluminum mounting plate + pulley wheel centered right where the cable wraps around the thigh cuff
          _vA.copy(_vD).addScaledVector(th.x, 0.006);
          nHBox = this._pushBox(nHBox, _vA, th.q, 0.005, 0.020, 0.025, COL_ALUM);
          _vA.copy(_vD).addScaledVector(th.y, -0.008);
          _vB.copy(_vD).addScaledVector(th.y, 0.008);
          nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.015, COL_ALUM);
          _vA.copy(_vD).addScaledVector(th.y, -0.010);
          _vB.copy(_vD).addScaledVector(th.y, 0.010);
          nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.011, COL_MOTOR);
        }

        // Dual AK80-9 pancake motors + golden spools anchored DIRECTLY to Exo_Motor_R / Exo_Motor_L sites!
        // Flush on back vest in 8 cm mode (+18 mm fwd vs 17.6 mm vest clearance -> 0 mm rib clipping);
        // flush against titanium standoff mounting plate (+20 mm fwd) in 12.5 & 16 cm modes!
        const mR = siteAt('Exo_Motor_R', new THREE.Vector3());
        const mL = siteAt('Exo_Motor_L', new THREE.Vector3());
        for (const mSite of [mR, mL]) {
          _vA.copy(mSite).addScaledVector(lumbar1.x, 0.019);
          _vB.copy(mSite).addScaledVector(lumbar1.x, 0.004);
          nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.046, COL_MOTOR);
          _vA.copy(mSite).addScaledVector(lumbar1.x, 0.004);
          _vB.copy(mSite).addScaledVector(lumbar1.x, -0.005);
          nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.024, COL_SPOOL);
          _vA.copy(mSite).addScaledVector(lumbar1.x, -0.005);
          _vB.copy(mSite).addScaledVector(lumbar1.x, -0.009);
          nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.032, COL_ALUM);
        }

        // Cable clips & guide rollers placed directly on ALL upper/lower-back guide sites (0.0 mm gap to cable!)
        const drawGuide = (rf, sname, asRoller) => {
          siteAt(sname, _vD);
          if (asRoller) {
            _vC.copy(_vD).addScaledVector(rf.x, 0.011);
            _vA.copy(_vC).addScaledVector(rf.y, -0.008);
            _vB.copy(_vC).addScaledVector(rf.y, 0.008);
            nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.011, COL_ALUM);
            _vA.copy(_vC).addScaledVector(rf.y, -0.010);
            _vB.copy(_vC).addScaledVector(rf.y, 0.010);
            nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.014, COL_TITANIUM);
          } else {
            _vA.copy(_vD).addScaledVector(rf.x, 0.004);
            nHBox = this._pushBox(nHBox, _vA, rf.q, 0.003, 0.012, 0.012, COL_ALUM);
          }
        };
        drawGuide(torso, 'Exo_Apex_R', false);
        drawGuide(torso, 'Exo_Apex_L', false);
        const lowerGuides = [
          [torso, 'Exo_TL_R'], [torso, 'Exo_TL_L'],
          [lumbar5, 'Exo_L5_R'], [lumbar5, 'Exo_L5_L'],
          [lumbar5, 'Exo_L5M_R'], [lumbar5, 'Exo_L5M_L'],
          [pelvis, 'Exo_Sacrum_R'], [pelvis, 'Exo_Sacrum_L'],
          [pelvis, 'Exo_SacrumM_R'], [pelvis, 'Exo_SacrumM_L'],
        ];
        for (const [rf, sname] of lowerGuides) drawGuide(rf, sname, showStandoff);

        // Collapsible Matte Brushed-Titanium Standoff Frame anchored directly to actual motor & lower-back sites!
        if (showStandoff) {
          const railZ = 0.145;
          const mMid = _vD.addVectors(mR, mL).multiplyScalar(0.5).addScaledVector(lumbar1.x, 0.021);
          nHBox = this._pushBox(nHBox, mMid, lumbar1.q, 0.004, railZ, 0.056, COL_ALUM);

          const l5M = siteAt('Exo_L5M_R', new THREE.Vector3()).add(siteAt('Exo_L5M_L', new THREE.Vector3())).multiplyScalar(0.5).addScaledVector(lumbar5.x, 0.012);
          const sacM = siteAt('Exo_SacrumM_R', new THREE.Vector3()).add(siteAt('Exo_SacrumM_L', new THREE.Vector3())).multiplyScalar(0.5).addScaledVector(pelvis.x, 0.012);

          // Lumbar & pelvic roller crossbars
          _vA.copy(l5M).addScaledVector(lumbar5.y, -railZ);
          _vB.copy(l5M).addScaledVector(lumbar5.y, railZ);
          nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.006, COL_ALUM);
          _vA.copy(sacM).addScaledVector(pelvis.y, -railZ);
          _vB.copy(sacM).addScaledVector(pelvis.y, railZ);
          nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, _vB, 0.006, COL_ALUM);

          // Collapsible gunmetal side brackets + aluminum folding linkage struts
          for (const side of [1, -1]) {
            const z = side * railZ;
            const p0 = boneAt(torso, -0.104, 0.275, side * 0.115, new THREE.Vector3());
            const p1 = mMid.clone().addScaledVector(lumbar1.y, z).addScaledVector(lumbar1.z, -0.048);
            const p2 = mMid.clone().addScaledVector(lumbar1.y, z).addScaledVector(lumbar1.z, 0.048);
            const p3 = l5M.clone().addScaledVector(lumbar5.y, z);
            const p4 = sacM.clone().addScaledVector(pelvis.y, z);
            const p5 = boneAt(pelvis, -0.174, 0.048, side * 0.112, new THREE.Vector3());
            const rail = [p0, p1, p2, p3, p4, p5];
            for (let k = 0; k < rail.length - 1; k++) {
              nHCyl = this._pushCyl(this.hwCylIM, nHCyl, rail[k], rail[k + 1], 0.0075, COL_TITANIUM);
            }
            // Hinged folding struts back to vest & waist pad (tuck completely flat when folded!)
            if (standoffM > 0.018) {
              boneAt(lumbar1, -0.068, 0.055, side * 0.112, _vA);
              nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, p1, 0.0055, COL_ALUM);
              boneAt(lumbar1, -0.068, -0.025, side * 0.112, _vA);
              nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, p2, 0.0055, COL_ALUM);
              boneAt(pelvis, -0.174, 0.071, side * 0.104, _vA);
              nHCyl = this._pushCyl(this.hwCylIM, nHCyl, _vA, p4, 0.0055, COL_ALUM);
            }
          }
        }

        // Update Standing Anatomy hotspot world anchor positions + L5-S1 lever beam (using exact MuJoCo sacrum guide sites!)
        if (this.mode === 'anatomy' && i === 0) {
          const l5Joint = lumbar5.o.clone();
          const guideMid = siteAt('Exo_Sacrum_R', new THREE.Vector3()).add(siteAt('Exo_Sacrum_L', new THREE.Vector3())).multiplyScalar(0.5);
          this.jointDot.position.copy(l5Joint);
          this.jointDot.visible = true;
          _d.subVectors(guideMid, l5Joint);
          const lLen = _d.length();
          this.leverBeam.position.addVectors(l5Joint, guideMid).multiplyScalar(0.5);
          this.leverBeam.quaternion.setFromUnitVectors(_up, _d.clone().normalize());
          this.leverBeam.scale.set(1, lLen, 1);
          this.leverBeam.visible = true;

          // Place cable pin cleanly along the lower-buttock/thigh cable segment so it never crowds the waist or lever beam!
          const cableMid = siteAt('Exo_SacrumM_R', new THREE.Vector3()).lerp(siteAt('Exo_RightLeg', new THREE.Vector3()), 0.55);
          this.anatomyAnchors = {
            standoff_mid: siteAt('Exo_L5M_R', new THREE.Vector3()),
            lumbar5: l5Joint,
            motor_l: mL.clone(),
            shoulder_l: siteAt('Exo_LeftShoulder', new THREE.Vector3()),
            cable_mid_r: cableMid,
            belt_back: boneAt(pelvis, -0.174, 0.071, 0.0, new THREE.Vector3()),
            thigh_l: siteAt('Exo_LeftLeg', new THREE.Vector3()),
          };
        }
      }

      // 6. Real MuJoCo Cable Paths (Orange = Right, Blue = Left — 0.0 mm attached at EVERY motor, roller, & thigh cuff!)
      if (this.opts.cables && hasSuit) {
        const cRad = 0.0044;
        const tR = this.mode === 'anatomy' ? 120 : telAt(run, fi, 3);
        const tL = this.mode === 'anatomy' ? 120 : telAt(run, fi, 4);
        const drawCable = (arr, propArr, N, baseCol, tension) => {
          const col = powered ? _col.copy(baseCol).offsetHSL(0, 0, Math.min(0.14, (tension / 450) * 0.14)) : _col.copy(COL_CABLE_OFF);
          let hasPrev = false;
          for (let p = 0; p < N; p++) {
            const k0 = 3 * (f0 * N + p), k1 = 3 * (f1 * N + p);
            let cx = lerp(arr[k0], arr[k1], w);
            let cy = lerp(arr[k0 + 1], arr[k1 + 1], w);
            let cz = lerp(arr[k0 + 2], arr[k1 + 2], w);
            if (propArr) {
              const p0 = 3 * p;
              const dx = propArr[p0] - cx;
              const dy = propArr[p0 + 1] - cy;
              const dz = propArr[p0 + 2] - cz;
              // Exact MuJoCo 8->12.5 cm blend for [0, 1]; above 1 (16 cm), keep thigh cuff & buttock locked!
              const t = alpha <= 1.0 ? alpha : (STANDOFF_CABLE_IDX.has(p) ? alpha : 1.0);
              cx += dx * t; cy += dy * t; cz += dz * t;
            }
            const cur = (p & 1) ? _vB : _vA;
            cur.set(px + ox + cx, py + cy, pz + oz + cz);
            if (hasPrev) {
              const prev = (p & 1) ? _vA : _vB;
              if (prev.distanceToSquared(cur) > 1e-8) {
                nCSeg = this._pushCyl(this.cableSegIM, nCSeg, prev, cur, cRad, col);
                nCJnt = this._pushSphere(this.cableJointIM, nCJnt, cur, cRad, col);
              }
            } else {
              nCJnt = this._pushSphere(this.cableJointIM, nCJnt, cur, cRad, col);
            }
            hasPrev = true;
          }
        };
        drawCable(run.cableR, propRun ? propRun.cableR : null, run.NR, COL_CABLE_R, tR);
        drawCable(run.cableL, propRun ? propRun.cableL : null, run.NL, COL_CABLE_L, tL);
      }
    }

    // Upload ONLY active GPU ranges (huge SMAT 3D optimization!)
    for (const im of this.boneList) uploadRange(im.instanceMatrix, nAct);
    this.mSegIM.count = nMSeg; this.mPtIM.count = nMPt;
    uploadRange(this.mSegIM.instanceMatrix, nMSeg); uploadRange(this.mSegIM.instanceColor, nMSeg);
    uploadRange(this.mPtIM.instanceMatrix, nMPt); uploadRange(this.mPtIM.instanceColor, nMPt);

    this.bodyEllIM.count = nBEll;
    uploadRange(this.bodyEllIM.instanceMatrix, nBEll);

    this.hwBoxIM.count = nHBox; this.hwCylIM.count = nHCyl;
    uploadRange(this.hwBoxIM.instanceMatrix, nHBox); uploadRange(this.hwBoxIM.instanceColor, nHBox);
    uploadRange(this.hwCylIM.instanceMatrix, nHCyl); uploadRange(this.hwCylIM.instanceColor, nHCyl);

    this.cableSegIM.count = nCSeg; this.cableJointIM.count = nCJnt;
    uploadRange(this.cableSegIM.instanceMatrix, nCSeg); uploadRange(this.cableSegIM.instanceColor, nCSeg);
    uploadRange(this.cableJointIM.instanceMatrix, nCJnt); uploadRange(this.cableJointIM.instanceColor, nCJnt);
  }

  projectPoint(vec3) {
    _proj.set(vec3.x, vec3.y, vec3.z).project(this.camera);
    if (_proj.z < -1 || _proj.z > 1) return null;
    return { x: (_proj.x + 1) * 0.5 * this.W, y: (1 - _proj.y) * 0.5 * this.H };
  }

  busy() {
    if (this.camBlending) return true;
    if (this.mode === 'anatomy') {
      const targetOff = this.anatomyPreset === 'current' ? 0.0
        : this.anatomyPreset === 'upper' ? 0.08
        : this.anatomyPreset === 'folded' ? 0.008 : 0.045;
      if (Math.abs(this.anatomyOffsetCur - targetOff) > 0.0004) return true;
    }
    return false;
  }

  render(dt) {
    this.keyLight.castShadow = this.opts.shadows;
    if (this.camBlending) {
      const k = 1 - Math.exp(-Math.min(dt, 0.05) * 7.5);
      this.camera.position.lerp(this.camDesiredPos, k);
      this.controls.target.lerp(this.camDesiredLook, k);
      if (this.camera.position.distanceTo(this.camDesiredPos) < 0.006 && this.controls.target.distanceTo(this.camDesiredLook) < 0.006) {
        this.camera.position.copy(this.camDesiredPos);
        this.controls.target.copy(this.camDesiredLook);
        this.camBlending = false;
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
