// Decodes compact binary gzipped MuJoCo exports:
//   BON1 -> skeleton meshes (vertices & triangle indices in Three.js Y-up meters)
//   EXO1 -> recorded 3D lift or standing frame (bones, rig bodies, suit sites, box, cables, muscles, telemetry)
// Mirrors sprint-practice-3d's zero-bloat memory discipline: trims the raw delta buffer immediately after decoding.

const TYPES = { f4: Float32Array, i2: Int16Array, u1: Uint8Array, u2: Uint16Array, u4: Uint32Array };

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 2) return buf;
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  try { return await new Response(stream).arrayBuffer(); }
  catch { throw new Error(`${url}: file is truncated or damaged`); }
}

function parseHeader(buf, magic) {
  if (buf.byteLength < 8) throw new Error(`Invalid ${magic} file (${buf.byteLength} bytes)`);
  const tag = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (tag !== magic) throw new Error(`Expected ${magic} header, got ${tag}`);
  const n = new DataView(buf).getUint32(4, true);
  if (8 + n > buf.byteLength) throw new Error(`${magic} header truncated`);
  let head;
  try { head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))); }
  catch { throw new Error(`${magic} header JSON unreadable`); }
  return { head, base: 8 + n };
}

function undelta(src, frames, channels, unit) {
  const out = new Float32Array(frames * channels);
  for (let c = 0; c < channels; c++) {
    let acc = 0;
    const row = c * frames;
    for (let f = 0; f < frames; f++) {
      acc = ((acc + src[row + f]) << 16) >> 16;
      out[f * channels + c] = acc * unit;
    }
  }
  return out;
}

export async function loadBones(url) {
  const buf = await fetchBytes(url);
  const { head, base } = parseHeader(buf, 'BON1');
  const meshes = {};
  for (const m of head.meshes || []) {
    const pos = new Float32Array(buf, base + m.pos, m.vertices * 3).slice();
    const IdxT = TYPES[m.index_type];
    if (!IdxT) throw new Error(`Unsupported index type ${m.index_type}`);
    const idx = new IdxT(buf, base + m.idx, m.triangles * 3).slice();
    meshes[m.name] = { pos, idx };
  }
  return meshes;
}

const REQUIRED = [
  'time', 'pelvis', 'bone_pos', 'bone_rot', 'rig_pos', 'rig_rot',
  'sites', 'box_pos', 'box_rot', 'cable_R', 'cable_L', 'muscle_pts', 'activation', 'telemetry',
];

export async function loadRun(url) {
  const buf = await fetchBytes(url);
  const { head, base } = parseHeader(buf, 'EXO1');
  const A = {};
  for (const a of head.arrays || []) {
    const count = a.shape.reduce((p, q) => p * q, 1);
    const T = TYPES[a.dtype];
    if (!T || base + a.offset + count * T.BYTES_PER_ELEMENT > buf.byteLength) {
      throw new Error(`Recording truncated at ${a.name}`);
    }
    A[a.name] = { v: new T(buf, base + a.offset, count), shape: a.shape, delta: !!a.delta };
  }
  const missing = REQUIRED.filter((k) => !A[k]);
  if (missing.length) throw new Error(`Recording missing arrays: ${missing.join(', ')}`);

  const F = head.frames;
  if (!(F >= 1)) throw new Error('Recording has zero frames');
  const V = head.meshes.length;
  const R = head.rig_bodies.length;
  const NS = head.sites.length;
  const [NR, NL] = head.cable_npts;
  const P = A.muscle_pts.shape[1];
  const M = head.muscles.names.length;
  const pu = head.pos_unit || 1e-4;

  // Validate finite timestamps & pelvis coordinates
  for (let f = 0; f < F; f++) {
    if (!Number.isFinite(A.time.v[f]) || !Number.isFinite(A.pelvis.v[3 * f])) {
      throw new Error(`Non-finite value at frame ${f}`);
    }
  }

  // Copy small slices & decode deltas so the raw gzip ArrayBuffer can be garbage-collected right away
  const time = A.time.v.slice();
  const pelvis = A.pelvis.v.slice();
  const boxPos = A.box_pos.v.slice();
  const boxRot = A.box_rot.v.slice();
  const act = A.activation.v.slice();
  const telemetry = A.telemetry.v.slice();

  const bonePos = A.bone_pos.delta ? undelta(A.bone_pos.v, F, V * 3, pu) : new Float32Array(A.bone_pos.v);
  const boneRot = A.bone_rot.delta ? undelta(A.bone_rot.v, F, V * 4, 1 / 32767) : new Float32Array(A.bone_rot.v);
  const rigPos = A.rig_pos.delta ? undelta(A.rig_pos.v, F, R * 3, pu) : new Float32Array(A.rig_pos.v);
  const rigRot = A.rig_rot.delta ? undelta(A.rig_rot.v, F, R * 4, 1 / 32767) : new Float32Array(A.rig_rot.v);
  const sites = A.sites.delta ? undelta(A.sites.v, F, NS * 3, pu) : new Float32Array(A.sites.v);
  const cableR = A.cable_R.delta ? undelta(A.cable_R.v, F, NR * 3, pu) : new Float32Array(A.cable_R.v);
  const cableL = A.cable_L.delta ? undelta(A.cable_L.v, F, NL * 3, pu) : new Float32Array(A.cable_L.v);
  const musclePts = A.muscle_pts.delta ? undelta(A.muscle_pts.v, F, P * 3, pu) : new Float32Array(A.muscle_pts.v);

  // Build quick site & rig lookup maps
  const siteIdx = {};
  head.sites.forEach((name, i) => { siteIdx[name] = i; });
  const rigIdx = {};
  head.rig_bodies.forEach((name, i) => { rigIdx[name] = i; });

  // Precompute muscle segment offsets
  const mStart = [];
  let pOff = 0;
  for (const n of head.muscles.npts) { mStart.push(pOff); pOff += n; }

  const duration = F > 1 ? Math.max(0, time[F - 1] - time[0]) : 0;
  const run = {
    url, head, F, V, R, NS, NR, NL, P, M,
    fps: head.fps || 25,
    duration,
    t: time, pelvis, bonePos, boneRot, rigPos, rigRot, sites,
    boxPos, boxRot, cableR, cableL, musclePts, act, telemetry,
    siteIdx, rigIdx, mStart,
  };
  run.bytes = [time, pelvis, bonePos, boneRot, rigPos, rigRot, sites, boxPos, boxRot, cableR, cableL, musclePts, act, telemetry]
    .reduce((n, arr) => n + arr.byteLength, 0);
  return run;
}

export function frameAt(run, relTime) {
  const t = run.t;
  const F = run.F;
  if (F <= 1) return 0;
  const tt = Math.min(Math.max(relTime + t[0], t[0]), t[F - 1]);
  let lo = 0, hi = F - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= tt) lo = mid; else hi = mid;
  }
  const span = t[hi] - t[lo];
  return lo + (span > 0 ? (tt - t[lo]) / span : 0);
}

export function telAt(run, fi, col) {
  const f0 = Math.floor(fi);
  const f1 = Math.min(f0 + 1, run.F - 1);
  const w = fi - f0;
  return run.telemetry[f0 * 7 + col] * (1 - w) + run.telemetry[f1 * 7 + col] * w;
}
