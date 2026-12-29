import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  BitMascotEmotion,
  BitMascotReaction,
  BitMascotState,
} from "@/components/BitMascot";
import {
  applyCharacterSpaceDelta,
  buildForearmDeltaQuat,
  buildUpperArmDeltaQuat,
  captureBoneRest,
  computeRoomieRigPose,
  createNeutralRoomieRigPose,
  dampRoomieRigPose,
  type BoneRestTransform,
} from "@/lib/roomieRigPose";
import { scheduleMascot3DInit } from "@/lib/mascot3dQueue";

const MODEL_URL = "/models/roomie.glb";

const HEAD_ORIGIN_Y = 0.89;
const EYE_LEFT_POS = new THREE.Vector3(-0.212, 1.281 - HEAD_ORIGIN_Y, 0.398);
const EYE_RIGHT_POS = new THREE.Vector3(0.212, 1.281 - HEAD_ORIGIN_Y, 0.398);
const MOUTH_POS = new THREE.Vector3(0, 1.176 - HEAD_ORIGIN_Y, 0.414);
const EAR_LEFT_GLOW_POS = new THREE.Vector3(-0.625, 1.261 - HEAD_ORIGIN_Y, 0.006);
const EAR_RIGHT_GLOW_POS = new THREE.Vector3(0.625, 1.261 - HEAD_ORIGIN_Y, 0.006);

// Shared singleton GLB loader so multiple mounted instances reuse the parsed scene & geometries.
let cachedGltfPromise: Promise<GLTF> | null = null;

function loadRoomieGltf(): Promise<GLTF> {
  if (!cachedGltfPromise) {
    const loader = new GLTFLoader();
    cachedGltfPromise = loader.loadAsync(MODEL_URL).catch((err) => {
      cachedGltfPromise = null;
      throw err;
    });
  }
  return cachedGltfPromise;
}

/** Soft elliptical Gaussian texture for studio softbox reflections. */
function createSoftboxTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.04,
      size / 2,
      size / 2,
      size * 0.5,
    );
    grad.addColorStop(0.0, "rgba(255,255,255,1)");
    grad.addColorStop(0.38, "rgba(255,255,255,0.88)");
    grad.addColorStop(0.72, "rgba(255,255,255,0.32)");
    grad.addColorStop(1.0, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Soft radial glow texture used for additive Cycles-style bloom halos. */
function createGlowHaloTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    );
    grad.addColorStop(0.0, "rgba(255,255,255,0.92)");
    grad.addColorStop(0.28, "rgba(255,255,255,0.44)");
    grad.addColorStop(0.62, "rgba(255,255,255,0.12)");
    grad.addColorStop(1.0, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Subtle radial floor pool & contact shadow texture for full-body framing. */
function createFloorGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.02,
      size / 2,
      size / 2,
      size * 0.5,
    );
    grad.addColorStop(0.0, "rgba(8,10,28,0.56)");
    grad.addColorStop(0.24, "rgba(92,98,152,0.44)");
    grad.addColorStop(0.58, "rgba(62,68,128,0.20)");
    grad.addColorStop(1.0, "rgba(18,22,58,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Vertical wrap-around studio dome texture matching Cycles' multi-bounce indigo fill. */
function createStudioDomeTexture(): THREE.CanvasTexture {
  const w = 4;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, "#161b3a");
    grad.addColorStop(0.36, "#252c58");
    grad.addColorStop(0.68, "#485086");
    grad.addColorStop(1.0, "#343968");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Custom 5-softbox dark-studio PMREM environment matching `v4/build_roomie.py`:
 * gradient indigo wrap-around dome + 5 broad HDR softboxes producing luminous
 * satin-titanium reflections and readable charcoal-slate midtones.
 */
function buildStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  const softboxTex = createSoftboxTexture();
  const domeTex = createStudioDomeTexture();
  const tmpGeoms: THREE.BufferGeometry[] = [];
  const tmpMats: THREE.Material[] = [];

  const domeGeom = new THREE.SphereGeometry(14, 24, 16);
  const domeMat = new THREE.MeshBasicMaterial({
    map: domeTex,
    side: THREE.BackSide,
    toneMapped: false,
  });
  tmpGeoms.push(domeGeom);
  tmpMats.push(domeMat);
  envScene.add(new THREE.Mesh(domeGeom, domeMat));

  const addSoftbox = (
    pos: [number, number, number],
    target: [number, number, number],
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    intensity: number,
  ) => {
    const geom = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(r * intensity, g * intensity, b * intensity),
      map: softboxTex,
      transparent: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    tmpGeoms.push(geom);
    tmpMats.push(mat);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(target[0], target[1], target[2]);
    envScene.add(mesh);
  };

  // 1. Wide top-front softbox (broad horizontal sheen on visor, forehead & chest).
  addSoftbox([0.0, 3.2, 2.5], [0.0, 1.24, 0.0], 4.6, 1.1, 0.96, 0.98, 1.0, 7.5);
  // 2. Left broad cool indigo rim strip.
  addSoftbox([-2.4, 1.35, 0.45], [0.0, 1.08, 0.0], 1.6, 3.2, 0.62, 0.72, 1.0, 6.5);
  // 3. Right broad violet-indigo rim strip.
  addSoftbox([2.4, 1.3, 0.45], [0.0, 1.05, 0.0], 1.6, 3.2, 0.84, 0.62, 1.0, 6.2);
  // 4. Broad front fill eliminating dark midtone dead zones on torso & head.
  addSoftbox([0.0, 0.85, 3.8], [0.0, 0.95, 0.0], 5.0, 3.0, 0.48, 0.54, 0.78, 2.2);
  // 5. Back-top crown rim for chimney & roof separation.
  addSoftbox([0.0, 2.5, -2.5], [0.0, 1.08, 0.0], 2.8, 1.4, 0.75, 0.82, 1.0, 5.0);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.025);
  pmrem.dispose();

  softboxTex.dispose();
  domeTex.dispose();
  for (const g of tmpGeoms) g.dispose();
  for (const m of tmpMats) m.dispose();

  return target;
}

const EMISSIVE_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vLocalY;
  void main() {
    vUv = uv;
    vLocalY = position.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const EMISSIVE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uCenterColor;
  uniform vec3 uMidColor;
  uniform vec3 uEdgeColor;
  uniform float uStrength;
  uniform float uScanline;
  varying vec2 vUv;
  varying float vLocalY;
  void main() {
    float d = clamp(length(vUv - vec2(0.5)) * 2.0, 0.0, 1.0);
    vec3 col = mix(uCenterColor, uMidColor, smoothstep(0.0, 0.56, d));
    col = mix(col, uEdgeColor, smoothstep(0.52, 1.0, d));
    float scan = uScanline > 0.5 ? mix(0.84, 1.0, 0.5 + 0.5 * sin(vLocalY * 220.0)) : 1.0;
    gl_FragColor = vec4(col * uStrength * scan, 1.0);
  }
`;

function createEmissiveDisplayMaterial(withScanlines: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: EMISSIVE_VERTEX_SHADER,
    fragmentShader: EMISSIVE_FRAGMENT_SHADER,
    uniforms: {
      uCenterColor: { value: new THREE.Color(0xffe49a) },
      uMidColor: { value: new THREE.Color(0xffa928) },
      uEdgeColor: { value: new THREE.Color(0xff5c0a) },
      uStrength: { value: 1.55 },
      uScanline: { value: withScanlines ? 1.0 : 0.0 },
    },
    toneMapped: true,
  });
}

function createHeartGeometry(scale = 0.055): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.8 * scale);
  shape.bezierCurveTo(
    0.9 * scale,
    -0.2 * scale,
    1.1 * scale,
    0.8 * scale,
    0.5 * scale,
    0.95 * scale,
  );
  shape.bezierCurveTo(
    0.2 * scale,
    1.0 * scale,
    0.05 * scale,
    0.75 * scale,
    0,
    0.55 * scale,
  );
  shape.bezierCurveTo(
    -0.05 * scale,
    0.75 * scale,
    -0.2 * scale,
    1.0 * scale,
    -0.5 * scale,
    0.95 * scale,
  );
  shape.bezierCurveTo(
    -1.1 * scale,
    0.8 * scale,
    -0.9 * scale,
    -0.2 * scale,
    0,
    -0.8 * scale,
  );
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: scale * 0.35,
    bevelEnabled: true,
    bevelThickness: scale * 0.12,
    bevelSize: scale * 0.08,
    bevelSegments: 2,
  });
  geom.center();
  return geom;
}

function createHappyArcGeometry(): THREE.TorusGeometry {
  const geom = new THREE.TorusGeometry(0.054, 0.017, 10, 20, Math.PI * 0.92);
  geom.rotateZ(Math.PI * 0.04);
  return geom;
}

function createXEyeGroup(material: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const barGeom = new THREE.BoxGeometry(0.115, 0.024, 0.02);
  const b1 = new THREE.Mesh(barGeom, material);
  b1.rotation.z = Math.PI / 4;
  const b2 = new THREE.Mesh(barGeom, material);
  b2.rotation.z = -Math.PI / 4;
  g.add(b1, b2);
  return g;
}

function createExclamationGroup(material: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const stem = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.14, 0.036), material);
  stem.position.y = 0.038;
  const dot = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.05, 0.036), material);
  dot.position.y = -0.09;
  g.add(stem, dot);
  return g;
}

function createDropGeometry(): THREE.SphereGeometry {
  const g = new THREE.SphereGeometry(0.024, 10, 10);
  g.scale(0.85, 1.35, 0.7);
  return g;
}

function findBoneNode(root: THREE.Object3D, name: string): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (found) return;
    if (obj.name === name && !(obj instanceof THREE.Mesh)) {
      found = obj;
    }
  });
  return found;
}

function findMeshNode(root: THREE.Object3D, name: string): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (found) return;
    if (obj.name === name && obj instanceof THREE.Mesh) {
      found = obj;
    }
  });
  return found;
}

function wrapInPivot(
  parent: THREE.Object3D,
  mesh: THREE.Object3D,
  pivotPos: THREE.Vector3,
): THREE.Group {
  const pivot = new THREE.Group();
  pivot.position.copy(pivotPos);
  parent.add(pivot);
  mesh.position.sub(pivotPos);
  pivot.add(mesh);
  return pivot;
}

interface RoomiePalette {
  center: number;
  mid: number;
  edge: number;
  earCenter: number;
  earMid: number;
  earEdge: number;
  haloColor: number;
  earHaloColor: number;
  visorTint: number;
  visorOpacity: number;
  displayStrength: number;
  earStrength: number;
  haloOpacity: number;
}

function resolvePalette(
  state: BitMascotState,
  emotion: BitMascotEmotion | null,
  reaction: BitMascotReaction,
): RoomiePalette {
  const effectiveEmotion =
    state !== "listening" && state !== "permission" ? emotion : null;

  if (state === "full_auto") {
    return {
      center: 0xffd4b8,
      mid: 0xff7847,
      edge: 0xf43f5e,
      earCenter: 0xffb3c1,
      earMid: 0xfb7185,
      earEdge: 0xe11d48,
      haloColor: 0xff6a2b,
      earHaloColor: 0xfb7185,
      visorTint: 0x05070e,
      visorOpacity: 0.2,
      displayStrength: 1.85,
      earStrength: 1.85,
      haloOpacity: 0.42,
    };
  }
  if (state === "permission") {
    return {
      center: 0xfff3b0,
      mid: 0xfbbf24,
      edge: 0xd97706,
      earCenter: 0xffe599,
      earMid: 0xf59e0b,
      earEdge: 0xb45309,
      haloColor: 0xfbbf24,
      earHaloColor: 0xf59e0b,
      visorTint: 0x05070e,
      visorOpacity: 0.22,
      displayStrength: 1.68,
      earStrength: 1.68,
      haloOpacity: 0.38,
    };
  }
  if (state === "listening") {
    return {
      center: 0xdaf4ff,
      mid: 0x38bdf8,
      edge: 0x0284c7,
      earCenter: 0xbbeaff,
      earMid: 0x38bdf8,
      earEdge: 0x0369a1,
      haloColor: 0x38bdf8,
      earHaloColor: 0x38bdf8,
      visorTint: 0x05070e,
      visorOpacity: 0.22,
      displayStrength: 1.65,
      earStrength: 1.85,
      haloOpacity: 0.4,
    };
  }
  if (effectiveEmotion === "love") {
    return {
      center: 0xffe0e6,
      mid: 0xfb7185,
      edge: 0xe11d48,
      earCenter: 0xffccd5,
      earMid: 0xfb7185,
      earEdge: 0xbe123c,
      haloColor: 0xfb7185,
      earHaloColor: 0xfb7185,
      visorTint: 0x12060b,
      visorOpacity: 0.22,
      displayStrength: 1.6,
      earStrength: 1.6,
      haloOpacity: 0.36,
    };
  }
  if (effectiveEmotion === "cry" || effectiveEmotion === "sad") {
    return {
      center: 0xdbeafe,
      mid: 0x93c5fd,
      edge: 0x3b82f6,
      earCenter: 0xbfdbfe,
      earMid: 0x60a5fa,
      earEdge: 0x2563eb,
      haloColor: 0x60a5fa,
      earHaloColor: 0x38bdf8,
      visorTint: 0x050914,
      visorOpacity: 0.22,
      displayStrength: 1.45,
      earStrength: 1.4,
      haloOpacity: 0.28,
    };
  }
  if (effectiveEmotion === "confused") {
    return {
      center: 0xfff8c5,
      mid: 0xfde68a,
      edge: 0xf59e0b,
      earCenter: 0xfef08a,
      earMid: 0xfbbf24,
      earEdge: 0xd97706,
      haloColor: 0xfde68a,
      earHaloColor: 0xfbbf24,
      visorTint: 0x05070e,
      visorOpacity: 0.22,
      displayStrength: 1.55,
      earStrength: 1.5,
      haloOpacity: 0.3,
    };
  }
  if (effectiveEmotion === "surprised" || reaction === "poke") {
    return {
      center: 0xfff8c5,
      mid: 0xfde047,
      edge: 0xeab308,
      earCenter: 0xfef08a,
      earMid: 0xfacc15,
      earEdge: 0xca8a04,
      haloColor: 0xfde047,
      earHaloColor: 0xfacc15,
      visorTint: 0x05070e,
      visorOpacity: 0.22,
      displayStrength: 1.7,
      earStrength: 1.65,
      haloOpacity: 0.38,
    };
  }
  if (state === "error") {
    return {
      center: 0xffe4e6,
      mid: 0xfda4af,
      edge: 0xe11d48,
      earCenter: 0xffccd5,
      earMid: 0xf43f5e,
      earEdge: 0x9f1239,
      haloColor: 0xf43f5e,
      earHaloColor: 0xf43f5e,
      visorTint: 0x140608,
      visorOpacity: 0.24,
      displayStrength: 1.6,
      earStrength: 1.7,
      haloOpacity: 0.34,
    };
  }
  if (
    effectiveEmotion === "happy" ||
    reaction === "happy" ||
    (effectiveEmotion === null && state === "done")
  ) {
    return {
      center: 0xd1fae5,
      mid: 0x6ee7b7,
      edge: 0x059669,
      earCenter: 0xa7f3d0,
      earMid: 0x34d399,
      earEdge: 0x047857,
      haloColor: 0x34d399,
      earHaloColor: 0x34d399,
      visorTint: 0x05100c,
      visorOpacity: 0.22,
      displayStrength: 1.6,
      earStrength: 1.6,
      haloOpacity: 0.35,
    };
  }
  if (state === "thinking") {
    return {
      center: 0xfff0c2,
      mid: 0xffc66d,
      edge: 0xf97316,
      earCenter: 0xede9fe,
      earMid: 0xa78bfa,
      earEdge: 0x7c3aed,
      haloColor: 0xffb347,
      earHaloColor: 0xa78bfa,
      visorTint: 0x070614,
      visorOpacity: 0.22,
      displayStrength: 1.55,
      earStrength: 1.75,
      haloOpacity: 0.34,
    };
  }
  // Idle: exact luminous honey-gold matching v4/renders/01_portrait_front.png.
  return {
    center: 0xfff1b8,
    mid: 0xffbd4a,
    edge: 0xff7a14,
    earCenter: 0xffe098,
    earMid: 0xffa833,
    earEdge: 0xf55c0a,
    haloColor: 0xffa938,
    earHaloColor: 0xff9422,
    visorTint: 0x05070e,
    visorOpacity: 0.18,
    displayStrength: 1.85,
    earStrength: 1.85,
    haloOpacity: 0.34,
  };
}

export interface RoomieMascot3DProps {
  state: BitMascotState;
  harnessId: string;
  emotion?: BitMascotEmotion | null;
  reaction?: BitMascotReaction;
  framing?: "portrait" | "full";
  interactive?: boolean;
  animatePreview?: boolean;
  /** Abilita rotazione 360° con drag, zoom con rotellina e doppio clic per reset. */
  orbitable?: boolean;
  /** Incrementato per riportare dolcemente la camera alla vista frontale predefinita. */
  resetOrbitTick?: number;
  /** Invocato su click pulito (senza trascinamento) quando `orbitable` è attivo. */
  onInteract?: () => void;
  /** Mette in pausa il loop RAF senza smontare il renderer. */
  paused?: boolean;
  className?: string;
}

export function RoomieMascot3D({
  state,
  harnessId,
  emotion = null,
  reaction = "none",
  framing = "portrait",
  interactive = false,
  animatePreview = false,
  orbitable = false,
  resetOrbitTick = 0,
  onInteract,
  paused = false,
  className = "",
}: RoomieMascot3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [dragging, setDragging] = useState(false);

  const propsRef = useRef({
    state,
    harnessId,
    emotion,
    reaction,
    framing,
    interactive,
    animatePreview,
    orbitable,
    onInteract,
    paused,
  });
  propsRef.current = {
    state,
    harnessId,
    emotion,
    reaction,
    framing,
    interactive,
    animatePreview,
    orbitable,
    onInteract,
    paused,
  };

  const orbitRef = useRef({
    yaw: 0,
    pitch: 0,
    zoom: 1,
    targetYaw: 0,
    targetPitch: 0,
    targetZoom: 1,
    dragging: false,
    moved: false,
    lastX: 0,
    lastY: 0,
    startX: 0,
    startY: 0,
  });

  const triggerRenderRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (resetOrbitTick > 0) {
      orbitRef.current.targetYaw = 0;
      orbitRef.current.targetPitch = 0;
      orbitRef.current.targetZoom = 1;
      triggerRenderRef.current?.();
    }
  }, [resetOrbitTick]);

  useEffect(() => {
    triggerRenderRef.current?.();
  }, [
    state,
    harnessId,
    emotion,
    reaction,
    framing,
    interactive,
    animatePreview,
    orbitable,
    paused,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let disposed = false;
    let cleanupScene: (() => void) | null = null;

    // Kick off GLB fetch/parse immediately while WebGL init waits for its frame slot.
    const gltfPromise = loadRoomieGltf();

    const cancelInit = scheduleMascot3DInit(() => {
      if (disposed) return;

      let renderer: THREE.WebGLRenderer | null = null;
      let pmremTarget: THREE.WebGLRenderTarget | null = null;
      let resizeObserver: ResizeObserver | null = null;
      let intersectionObserver: IntersectionObserver | null = null;
      let rafId: number | null = null;
      let isVisible = true;

      const disposableGeometries: THREE.BufferGeometry[] = [];
      const disposableMaterials: THREE.Material[] = [];
      const disposableTextures: THREE.Texture[] = [];

      const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
        disposableGeometries.push(g);
        return g;
      };
      const trackMat = <T extends THREE.Material>(m: T): T => {
        disposableMaterials.push(m);
        return m;
      };
      const trackTex = <T extends THREE.Texture>(t: T): T => {
        disposableTextures.push(t);
        return t;
      };

      const reducedMotionQuery =
        typeof window !== "undefined" && typeof window.matchMedia === "function"
          ? window.matchMedia("(prefers-reduced-motion: reduce)")
          : null;

      try {
        renderer = new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: true,
        });
      } catch {
        setFallback(true);
        return;
      }

      const activeRenderer = renderer;
    activeRenderer.setClearColor(0x000000, 0);
    activeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    activeRenderer.toneMapping = THREE.AgXToneMapping;
    activeRenderer.toneMappingExposure = 1.22;

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      if (!disposed) setFallback(true);
    };
    canvas.addEventListener("webglcontextlost", handleContextLost, false);

    const scene = new THREE.Scene();
    pmremTarget = buildStudioEnvironment(activeRenderer);
    scene.environment = pmremTarget.texture;
    if ("environmentIntensity" in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 1.0;
    }

    // Real-time diffuse studio lights matching Cycles' soft multi-bounce wrap.
    const hemiLight = new THREE.HemisphereLight(0xb2c0ee, 0x3a3e72, 1.15);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xf4f7ff, 2.1);
    keyLight.position.set(0.0, 3.4, 2.4);
    scene.add(keyLight);

    const rimLeft = new THREE.DirectionalLight(0x8ea4ff, 1.45);
    rimLeft.position.set(-2.45, 1.4, 0.3);
    scene.add(rimLeft);

    const rimRight = new THREE.DirectionalLight(0xc894ff, 1.35);
    rimRight.position.set(2.45, 1.28, 0.3);
    scene.add(rimRight);

    const fillFront = new THREE.DirectionalLight(0xb2c2ff, 0.95);
    fillFront.position.set(0.0, 0.65, 3.4);
    scene.add(fillFront);

    // Subtle contact shadow / indigo glow disc visible only in full-body framing.
    const floorGlowTex = trackTex(createFloorGlowTexture());
    const floorDisc = new THREE.Mesh(
      trackGeom(new THREE.PlaneGeometry(2.6, 2.6)),
      trackMat(
        new THREE.MeshBasicMaterial({
          map: floorGlowTex,
          transparent: true,
          depthWrite: false,
          opacity: 0.9,
        }),
      ),
    );
    floorDisc.rotation.x = -Math.PI / 2;
    floorDisc.position.set(0, 0.002, 0);
    floorDisc.visible = propsRef.current.framing === "full";
    scene.add(floorDisc);

    const camera = new THREE.PerspectiveCamera(25, 1, 0.1, 30);

    const applyFraming = (mode: "portrait" | "full") => {
      if (mode === "full") {
        camera.fov = 33;
        camera.position.set(0, 0.94, 4.1);
        camera.lookAt(0, 0.9, 0);
        floorDisc.visible = true;
      } else {
        camera.fov = 25;
        camera.position.set(0, 1.38, 3.65);
        camera.lookAt(0, 1.24, 0);
        floorDisc.visible = false;
      }
      camera.updateProjectionMatrix();
    };
    applyFraming(propsRef.current.framing);

    const orbitTarget = new THREE.Vector3();
    const updateOrbitCamera = (mode: "portrait" | "full", dt: number) => {
      const orbit = orbitRef.current;
      const ease = reducedMotionQuery?.matches ? 1 : Math.min(1, dt * 10);
      orbit.yaw += (orbit.targetYaw - orbit.yaw) * ease;
      orbit.pitch += (orbit.targetPitch - orbit.pitch) * ease;
      orbit.zoom += (orbit.targetZoom - orbit.zoom) * ease;

      const baseDist = mode === "full" ? 4.1 : 3.65;
      const baseTargetY = mode === "full" ? 0.9 : 1.24;
      const basePitch = mode === "full" ? 0.01 : 0.038;
      const dist = baseDist * orbit.zoom;
      const pitch = basePitch + orbit.pitch;

      orbitTarget.set(0, baseTargetY, 0);
      camera.position.set(
        Math.sin(orbit.yaw) * Math.cos(pitch) * dist,
        baseTargetY + Math.sin(pitch) * dist,
        Math.cos(orbit.yaw) * Math.cos(pitch) * dist,
      );
      camera.lookAt(orbitTarget);
    };

    const syncSize = () => {
      const w = Math.max(2, container.clientWidth);
      const h = Math.max(2, container.clientHeight);
      const maxDpr = propsRef.current.orbitable || w > 160 ? 2 : 1.5;
      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      activeRenderer.setPixelRatio(dpr);
      activeRenderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    syncSize();

    // Pointer tracking (rect queried inside RAF only to avoid layout thrashing).
    const pointerRef = {
      pending: false,
      clientX: 0,
      clientY: 0,
      targetX: 0,
      targetY: 0,
      x: 0,
      y: 0,
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (
        !propsRef.current.interactive ||
        orbitRef.current.dragging ||
        document.hidden
      ) {
        return;
      }
      pointerRef.clientX = e.clientX;
      pointerRef.clientY = e.clientY;
      pointerRef.pending = true;
    };
    window.addEventListener("mousemove", handleMouseMove, { passive: true });

    // Orbit drag, wheel zoom & double-click reset when `orbitable` is active.
    const handlePointerDown = (e: PointerEvent) => {
      if (!propsRef.current.orbitable || e.button !== 0) return;
      const orbit = orbitRef.current;
      orbit.dragging = true;
      orbit.moved = false;
      orbit.lastX = e.clientX;
      orbit.lastY = e.clientY;
      orbit.startX = e.clientX;
      orbit.startY = e.clientY;
      setDragging(true);
      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const orbit = orbitRef.current;
      if (!propsRef.current.orbitable || !orbit.dragging) return;
      const dx = e.clientX - orbit.lastX;
      const dy = e.clientY - orbit.lastY;
      orbit.lastX = e.clientX;
      orbit.lastY = e.clientY;
      if (
        !orbit.moved &&
        Math.hypot(e.clientX - orbit.startX, e.clientY - orbit.startY) > 5
      ) {
        orbit.moved = true;
      }
      orbit.targetYaw -= dx * 0.011;
      orbit.targetPitch = Math.max(
        -0.45,
        Math.min(0.85, orbit.targetPitch + dy * 0.009),
      );
      triggerRenderRef.current?.();
    };

    const handlePointerUp = (e: PointerEvent) => {
      const orbit = orbitRef.current;
      if (!orbit.dragging) return;
      const wasClick = !orbit.moved;
      orbit.dragging = false;
      setDragging(false);
      try {
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore if unsupported
      }
      if (wasClick && propsRef.current.orbitable) {
        propsRef.current.onInteract?.();
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (!propsRef.current.orbitable) return;
      e.preventDefault();
      const orbit = orbitRef.current;
      orbit.targetZoom = Math.max(
        0.75,
        Math.min(1.45, orbit.targetZoom + e.deltaY * 0.0012),
      );
      triggerRenderRef.current?.();
    };

    const handleDoubleClick = () => {
      if (!propsRef.current.orbitable) return;
      orbitRef.current.targetYaw = 0;
      orbitRef.current.targetPitch = 0;
      orbitRef.current.targetZoom = 1;
      triggerRenderRef.current?.();
    };

    container.addEventListener("pointerdown", handlePointerDown);
    container.addEventListener("pointermove", handlePointerMove);
    container.addEventListener("pointerup", handlePointerUp);
    container.addEventListener("pointercancel", handlePointerUp);
    container.addEventListener("wheel", handleWheel, { passive: false });
    container.addEventListener("dblclick", handleDoubleClick);

    // Rig references populated after GLB loads.
    let modelRoot: THREE.Object3D | null = null;
    let rootRest: BoneRestTransform | null = null;
    let torsoRest: BoneRestTransform | null = null;
    let headRest: BoneRestTransform | null = null;
    let armLRest: BoneRestTransform | null = null;
    let armRRest: BoneRestTransform | null = null;
    let forearmLRest: BoneRestTransform | null = null;
    let forearmRRest: BoneRestTransform | null = null;
    const currentPose = createNeutralRoomieRigPose();
    let poseInitialized = false;
    let eyeLPivot: THREE.Group | null = null;
    let eyeRPivot: THREE.Group | null = null;
    let mouthPivot: THREE.Group | null = null;
    let defaultEyeLMesh: THREE.Object3D | null = null;
    let defaultEyeRMesh: THREE.Object3D | null = null;
    let defaultMouthMesh: THREE.Object3D | null = null;

    // Cloned per-instance dynamic materials.
    let displayMat: THREE.ShaderMaterial | null = null;
    let earMat: THREE.ShaderMaterial | null = null;
    let visorGlassMat: THREE.MeshPhysicalMaterial | null = null;
    let overlaySolidMat: THREE.MeshBasicMaterial | null = null;

    // Soft additive bloom halo texture & materials.
    const haloTex = trackTex(createGlowHaloTexture());
    const displayHaloMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: haloTex,
        color: 0xff9f28,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const earHaloMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: haloTex,
        color: 0xff8c1a,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );

    // Subtle ear glow halos (facing outward along ±X).
    const earHaloGeom = trackGeom(new THREE.PlaneGeometry(0.32, 0.32));
    const earHaloL = new THREE.Mesh(earHaloGeom, earHaloMat);
    earHaloL.position.copy(EAR_LEFT_GLOW_POS).add(new THREE.Vector3(-0.012, 0, 0));
    earHaloL.rotation.y = -Math.PI / 2;
    const earHaloR = new THREE.Mesh(earHaloGeom, earHaloMat);
    earHaloR.position.copy(EAR_RIGHT_GLOW_POS).add(new THREE.Vector3(0.012, 0, 0));
    earHaloR.rotation.y = Math.PI / 2;

    // Active-only minimal status badges (no permanent chunky purple stars!).
    const permissionBadgeMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, toneMapped: false }),
    );
    const permissionBadge = createExclamationGroup(permissionBadgeMat);
    permissionBadge.children.forEach((c) => {
      if (c instanceof THREE.Mesh) trackGeom(c.geometry);
    });
    permissionBadge.position.set(0.34, 1.04, 0.16);
    permissionBadge.visible = false;

    const heartBadgeMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xfb7185, toneMapped: false }),
    );
    const heartBadge = new THREE.Mesh(
      trackGeom(createHeartGeometry(0.095)),
      heartBadgeMat,
    );
    heartBadge.position.set(0.0, 1.06, 0.12);
    heartBadge.visible = false;

    // Expression overlay meshes attached to eye/mouth pivots.
    let happyEyeL: THREE.Mesh | null = null;
    let happyEyeR: THREE.Mesh | null = null;
    let loveEyeL: THREE.Mesh | null = null;
    let loveEyeR: THREE.Mesh | null = null;
    let xEyeL: THREE.Group | null = null;
    let xEyeR: THREE.Group | null = null;
    let tearL: THREE.Mesh | null = null;
    let tearR: THREE.Mesh | null = null;
    let mouthOMesh: THREE.Mesh | null = null;
    let mouthFlatMesh: THREE.Mesh | null = null;

    const tearMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.92,
        toneMapped: false,
      }),
    );

    // Reusable scratch objects & smoothed color states.
    const tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");
    const tmpQuat = new THREE.Quaternion();
    const curCenter = new THREE.Color(0xffe49a);
    const curMid = new THREE.Color(0xffa928);
    const curEdge = new THREE.Color(0xff5c0a);
    const curEarCenter = new THREE.Color(0xffd27a);
    const curEarMid = new THREE.Color(0xff9822);
    const curEarEdge = new THREE.Color(0xf04808);
    const curHalo = new THREE.Color(0xff9f28);
    const curEarHalo = new THREE.Color(0xff8c1a);
    const curVisor = new THREE.Color(0x05070e);
    const tgtColor = new THREE.Color();

    let lastRenderTime = performance.now();
    let elapsed = 0;
    let nextBlinkAt = 2.6 + Math.random() * 2.8;
    let blinkProgress = 0;
    let isBlinking = false;
    let lastFraming = propsRef.current.framing;

    const updateScene = (dt: number) => {
      if (!modelRoot) return;
      const p = propsRef.current;
      const reduceMotion = Boolean(reducedMotionQuery?.matches);
      const shouldAnimate = (p.interactive || p.animatePreview) && !reduceMotion;

      if (p.framing !== lastFraming) {
        lastFraming = p.framing;
        applyFraming(p.framing);
      }

      if (p.orbitable) {
        updateOrbitCamera(p.framing, dt);
      }

      if (shouldAnimate) {
        elapsed += dt;
      }

      // Pointer tracking inside RAF only.
      if (pointerRef.pending && p.interactive && !orbitRef.current.dragging) {
        pointerRef.pending = false;
        const rect = container.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        pointerRef.targetX = Math.max(-1, Math.min(1, (pointerRef.clientX - cx) / 340));
        pointerRef.targetY = Math.max(-1, Math.min(1, (pointerRef.clientY - cy) / 280));
      } else if (!p.interactive) {
        pointerRef.targetX = 0;
        pointerRef.targetY = 0;
      }
      const pointerEase = reduceMotion ? 1 : Math.min(1, dt * 8);
      pointerRef.x += (pointerRef.targetX - pointerRef.x) * pointerEase;
      pointerRef.y += (pointerRef.targetY - pointerRef.y) * pointerEase;

      // Natural blinking.
      if (shouldAnimate) {
        if (!isBlinking && elapsed >= nextBlinkAt) {
          isBlinking = true;
          blinkProgress = 0;
        }
        if (isBlinking) {
          blinkProgress += dt / 0.14;
          if (blinkProgress >= 1) {
            isBlinking = false;
            blinkProgress = 0;
            nextBlinkAt = elapsed + 2.6 + Math.random() * 3.2;
          }
        }
      } else {
        isBlinking = false;
        blinkProgress = 0;
      }

      const blinkScaleY = isBlinking
        ? Math.max(0.12, Math.abs(Math.cos(blinkProgress * Math.PI)))
        : 1;

      const effectiveEmotion =
        p.state !== "listening" && p.state !== "permission" ? p.emotion : null;
      const isHappy =
        p.reaction === "happy" ||
        effectiveEmotion === "happy" ||
        (effectiveEmotion === null && p.state === "done");
      const isPoke = p.reaction === "poke" || effectiveEmotion === "surprised";
      const isLove = effectiveEmotion === "love";
      const isSad = effectiveEmotion === "sad";
      const isCry = effectiveEmotion === "cry";
      const isConfused = effectiveEmotion === "confused";
      const isError = p.state === "error";
      const isThinking = p.state === "thinking";
      const isToolCall = p.state === "tool_call";
      const isListening = p.state === "listening";
      const isPermission = p.state === "permission";
      const isFullAuto = p.state === "full_auto";

      // Smoothly interpolate shader gradient & bloom colors.
      const palette = resolvePalette(p.state, p.emotion, p.reaction);
      const colorEase = reduceMotion ? 1 : Math.min(1, dt * 10);

      curCenter.lerp(tgtColor.setHex(palette.center), colorEase);
      curMid.lerp(tgtColor.setHex(palette.mid), colorEase);
      curEdge.lerp(tgtColor.setHex(palette.edge), colorEase);
      curEarCenter.lerp(tgtColor.setHex(palette.earCenter), colorEase);
      curEarMid.lerp(tgtColor.setHex(palette.earMid), colorEase);
      curEarEdge.lerp(tgtColor.setHex(palette.earEdge), colorEase);
      curHalo.lerp(tgtColor.setHex(palette.haloColor), colorEase);
      curEarHalo.lerp(tgtColor.setHex(palette.earHaloColor), colorEase);
      curVisor.lerp(tgtColor.setHex(palette.visorTint), colorEase);

      if (displayMat) {
        displayMat.uniforms.uCenterColor.value.copy(curCenter);
        displayMat.uniforms.uMidColor.value.copy(curMid);
        displayMat.uniforms.uEdgeColor.value.copy(curEdge);
        displayMat.uniforms.uStrength.value = palette.displayStrength;
      }
      if (earMat) {
        const earPulse =
          shouldAnimate && (isListening || isThinking || isFullAuto || isToolCall)
            ? 0.86 + 0.24 * Math.sin(elapsed * 5.0)
            : 1.0;
        earMat.uniforms.uCenterColor.value.copy(curEarCenter);
        earMat.uniforms.uMidColor.value.copy(curEarMid);
        earMat.uniforms.uEdgeColor.value.copy(curEarEdge);
        earMat.uniforms.uStrength.value = palette.earStrength * earPulse;
      }
      if (overlaySolidMat) {
        overlaySolidMat.color.copy(curMid).multiplyScalar(1.15);
      }
      displayHaloMat.color.copy(curHalo);
      displayHaloMat.opacity = palette.haloOpacity;
      earHaloMat.color.copy(curEarHalo);
      earHaloMat.opacity =
        palette.haloOpacity *
        (shouldAnimate && (isListening || isThinking || isFullAuto)
          ? 0.85 + 0.3 * Math.sin(elapsed * 5.0)
          : 0.95);

      if (visorGlassMat) {
        visorGlassMat.color.copy(curVisor);
        visorGlassMat.opacity = palette.visorOpacity;
      }

      // Sync subtle right rim light tint when thinking.
      rimRight.color.setHex(isThinking ? 0xb47bff : 0xc894ff);

      // Active-only minimal roof badges.
      permissionBadge.visible = isPermission;
      heartBadge.visible = isLove;
      if (permissionBadge.visible) {
        permissionBadge.position.y =
          1.04 + (shouldAnimate ? Math.abs(Math.sin(elapsed * 4.2)) * 0.045 : 0);
      }
      if (heartBadge.visible) {
        const pulse = shouldAnimate ? 1 + 0.1 * Math.sin(elapsed * 4.6) : 1;
        heartBadge.scale.setScalar(pulse);
        heartBadge.position.y =
          1.06 + (shouldAnimate ? Math.sin(elapsed * 2.6) * 0.025 : 0);
      }

      // Toggle eye & mouth shapes.
      const useHappyEyes = isHappy && !isLove && !isCry && !isSad && !isError && !isPoke;
      const useLoveEyes = isLove;
      const useXEyes = isError && !effectiveEmotion;
      const useDefaultEyes = !useHappyEyes && !useLoveEyes && !useXEyes;

      if (defaultEyeLMesh) defaultEyeLMesh.visible = useDefaultEyes;
      if (defaultEyeRMesh) defaultEyeRMesh.visible = useDefaultEyes;
      if (happyEyeL) happyEyeL.visible = useHappyEyes;
      if (happyEyeR) happyEyeR.visible = useHappyEyes;
      if (loveEyeL) loveEyeL.visible = useLoveEyes;
      if (loveEyeR) loveEyeR.visible = useLoveEyes;
      if (xEyeL) xEyeL.visible = useXEyes;
      if (xEyeR) xEyeR.visible = useXEyes;
      if (tearL && tearR) {
        tearL.visible = isCry;
        tearR.visible = isCry;
        if (isCry) {
          const dropY = shouldAnimate ? -((elapsed * 0.14) % 0.09) : -0.02;
          tearL.position.y = -0.105 + dropY;
          tearR.position.y = -0.105 + dropY;
        }
      }

      const useOMouth = isPoke;
      const useFlatMouth = isConfused || isError;
      const useDefaultMouth = !useOMouth && !useFlatMouth;
      if (defaultMouthMesh) defaultMouthMesh.visible = useDefaultMouth;
      if (mouthOMesh) mouthOMesh.visible = useOMouth;
      if (mouthFlatMesh) mouthFlatMesh.visible = useFlatMouth;

      // Eye pivot transforms.
      if (eyeLPivot && eyeRPivot) {
        const gazeOffsetX = isThinking ? 0.02 : pointerRef.x * 0.022;
        const gazeOffsetY = isThinking ? 0.015 : -pointerRef.y * 0.016;
        eyeLPivot.position.set(
          EYE_LEFT_POS.x + gazeOffsetX,
          EYE_LEFT_POS.y + gazeOffsetY,
          EYE_LEFT_POS.z,
        );
        eyeRPivot.position.set(
          EYE_RIGHT_POS.x + gazeOffsetX,
          EYE_RIGHT_POS.y + gazeOffsetY,
          EYE_RIGHT_POS.z,
        );

        const sBase = isPoke ? 1.22 : 1.0;
        const syL = sBase * (isConfused ? 1.12 : isSad || isCry ? 0.8 : blinkScaleY);
        const syR = sBase * (isConfused ? 0.56 : isSad || isCry ? 0.8 : blinkScaleY);
        eyeLPivot.scale.set(sBase, syL, 1);
        eyeRPivot.scale.set(sBase, syR, 1);
        eyeLPivot.rotation.z = isSad || isCry ? -0.22 : 0;
        eyeRPivot.rotation.z = isSad || isCry ? 0.22 : 0;
      }

      if (mouthPivot) {
        mouthPivot.position.copy(MOUTH_POS);
        mouthPivot.rotation.z = isSad || isCry ? Math.PI : 0;
        mouthPivot.scale.set(
          isHappy ? 1.15 : 1,
          isHappy ? 1.12 : isSad || isCry ? 0.9 : 1,
          1,
        );
      }

      // Character-space pose computation with smooth damping across states/emotions.
      const targetPose = computeRoomieRigPose({
        state: p.state,
        emotion: p.emotion,
        reaction: p.reaction,
        elapsed,
        shouldAnimate,
        pointerX: pointerRef.x,
        pointerY: pointerRef.y,
      });
      const poseAlpha =
        !poseInitialized || reduceMotion || dt === 0 ? 1 : Math.min(1, dt * 9);
      poseInitialized = true;
      dampRoomieRigPose(currentPose, targetPose, poseAlpha);

      if (rootRest) {
        rootRest.obj.position.set(
          rootRest.pos.x + currentPose.rootDx,
          rootRest.pos.y + currentPose.rootDy,
          rootRest.pos.z,
        );
      }

      if (torsoRest) {
        tmpEuler.set(currentPose.torsoLeanX, 0, 0, "YXZ");
        tmpQuat.setFromEuler(tmpEuler);
        applyCharacterSpaceDelta(torsoRest, tmpQuat);
      }

      if (headRest) {
        tmpEuler.set(
          currentPose.headPitch,
          currentPose.headYaw,
          currentPose.headRoll,
          "YXZ",
        );
        tmpQuat.setFromEuler(tmpEuler);
        applyCharacterSpaceDelta(headRest, tmpQuat);
      }

      if (armLRest) {
        buildUpperArmDeltaQuat(-1, currentPose.leftArm, tmpQuat);
        applyCharacterSpaceDelta(armLRest, tmpQuat);
      }
      if (armRRest) {
        buildUpperArmDeltaQuat(1, currentPose.rightArm, tmpQuat);
        applyCharacterSpaceDelta(armRRest, tmpQuat);
      }
      if (forearmLRest) {
        buildForearmDeltaQuat(-1, currentPose.leftArm, tmpQuat);
        applyCharacterSpaceDelta(forearmLRest, tmpQuat);
      }
      if (forearmRRest) {
        buildForearmDeltaQuat(1, currentPose.rightArm, tmpQuat);
        applyCharacterSpaceDelta(forearmRRest, tmpQuat);
      }
    };

    const renderOnce = () => {
      if (disposed || !modelRoot) return;
      updateScene(0);
      activeRenderer.render(scene, camera);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const shouldKeepRunning = () => {
      const p = propsRef.current;
      const reduceMotion = Boolean(reducedMotionQuery?.matches);
      return (
        !disposed &&
        !p.paused &&
        isVisible &&
        !document.hidden &&
        !reduceMotion &&
        (p.interactive || p.animatePreview)
      );
    };

    const tick = (now: number) => {
      rafId = null;
      if (!shouldKeepRunning() || !modelRoot) return;
      const p = propsRef.current;
      const minIntervalMs = p.orbitable && orbitRef.current.dragging ? 16 : 33;
      const elapsedSinceRender = now - lastRenderTime;
      if (elapsedSinceRender >= minIntervalMs) {
        const dt = Math.min(0.06, Math.max(0.001, elapsedSinceRender / 1000));
        lastRenderTime = now;
        updateScene(dt);
        activeRenderer.render(scene, camera);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const startOrRender = () => {
      if (disposed || !modelRoot) return;
      const p = propsRef.current;
      if (p.paused || !isVisible || document.hidden) {
        stopLoop();
        return;
      }
      if (shouldKeepRunning()) {
        if (rafId === null) {
          lastRenderTime = performance.now();
          rafId = window.requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
        renderOnce();
      }
    };

    triggerRenderRef.current = startOrRender;

    const handleVisibility = () => {
      if (document.hidden) stopLoop();
      else startOrRender();
    };
    document.addEventListener("visibilitychange", handleVisibility);

    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          isVisible = entries.some((e) => e.isIntersecting);
          if (isVisible) startOrRender();
          else stopLoop();
        },
        { threshold: 0.05 },
      );
      intersectionObserver.observe(container);
    }

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        if (disposed) return;
        syncSize();
        renderOnce();
      });
      resizeObserver.observe(container);
    }

    gltfPromise
      .then((gltf) => {
        if (disposed) return;
        const cloned = gltf.scene.clone(true);
        modelRoot = cloned;

        // Exact 2-finish Blender v4 materials: deeper matte black & more polished titanium.
        const titaniumMat = trackMat(
          new THREE.MeshPhysicalMaterial({
            color: new THREE.Color().setRGB(0.36, 0.38, 0.44, THREE.LinearSRGBColorSpace),
            metalness: 0.88,
            roughness: 0.17,
            clearcoat: 0.38,
            clearcoatRoughness: 0.12,
            envMapIntensity: 1.65,
          }),
        );
        const matteBlackMat = trackMat(
          new THREE.MeshPhysicalMaterial({
            color: new THREE.Color().setRGB(0.019, 0.021, 0.027, THREE.LinearSRGBColorSpace),
            metalness: 0.0,
            roughness: 0.72,
            specularIntensity: 0.18,
            envMapIntensity: 0.62,
          }),
        );
        const darkBezelMat = trackMat(
          new THREE.MeshPhysicalMaterial({
            color: new THREE.Color().setRGB(0.01, 0.012, 0.016, THREE.LinearSRGBColorSpace),
            metalness: 0.0,
            roughness: 0.76,
            specularIntensity: 0.12,
            envMapIntensity: 0.48,
          }),
        );
        const screenBackingMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: new THREE.Color().setRGB(0.002, 0.0025, 0.004, THREE.LinearSRGBColorSpace),
            metalness: 0.0,
            roughness: 0.94,
            envMapIntensity: 0.12,
          }),
        );
        visorGlassMat = trackMat(
          new THREE.MeshPhysicalMaterial({
            color: 0x05070e,
            metalness: 0.0,
            roughness: 0.22,
            clearcoat: 1.0,
            clearcoatRoughness: 0.16,
            ior: 1.45,
            reflectivity: 0.85,
            transparent: true,
            opacity: 0.18,
            depthWrite: false,
            envMapIntensity: 1.6,
          }),
        );
        displayMat = trackMat(createEmissiveDisplayMaterial(true));
        earMat = trackMat(createEmissiveDisplayMaterial(false));
        overlaySolidMat = trackMat(
          new THREE.MeshBasicMaterial({ color: 0xffa928, toneMapped: false }),
        );

        const materialMap: Record<string, THREE.Material> = {
          Mat_Body_Titanium: titaniumMat,
          Mat_Matte_Black: matteBlackMat,
          Mat_Dark_Bezel: darkBezelMat,
          Mat_Screen_Backing: screenBackingMat,
          Mat_Visor_Glass: visorGlassMat,
          Mat_Amber_Display: displayMat,
          Mat_Amber_Ear: earMat,
        };

        cloned.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          const updated = mats.map((m) => materialMap[m.name] ?? m);
          obj.material = Array.isArray(obj.material) ? updated : updated[0];
        });

        cloned.updateMatrixWorld(true);

        const rootBone = findBoneNode(cloned, "Root");
        const torsoBone = findBoneNode(cloned, "Torso");
        const headBone = findBoneNode(cloned, "Head");
        const armLBone = findBoneNode(cloned, "UpperArm_L");
        const armRBone = findBoneNode(cloned, "UpperArm_R");
        const forearmLBone = findBoneNode(cloned, "Forearm_L");
        const forearmRBone = findBoneNode(cloned, "Forearm_R");

        rootRest = captureBoneRest(rootBone);
        torsoRest = captureBoneRest(torsoBone);
        headRest = captureBoneRest(headBone);
        armLRest = captureBoneRest(armLBone);
        armRRest = captureBoneRest(armRBone);
        forearmLRest = captureBoneRest(forearmLBone);
        forearmRRest = captureBoneRest(forearmRBone);

        if (headBone) {
          headBone.add(earHaloL, earHaloR);
          headBone.add(permissionBadge);
          headBone.add(heartBadge);

          const eyeLMesh = findMeshNode(cloned, "Eye_Left");
          const eyeRMesh = findMeshNode(cloned, "Eye_Right");
          const mouthMesh = findMeshNode(cloned, "Mouth_Smile");

          const eyeHaloGeom = trackGeom(new THREE.PlaneGeometry(0.28, 0.34));
          const mouthHaloGeom = trackGeom(new THREE.PlaneGeometry(0.32, 0.16));

          if (eyeLMesh) {
            defaultEyeLMesh = eyeLMesh;
            eyeLPivot = wrapInPivot(headBone, eyeLMesh, EYE_LEFT_POS);
            const haloL = new THREE.Mesh(eyeHaloGeom, displayHaloMat);
            haloL.position.set(0, 0, -0.004);
            happyEyeL = new THREE.Mesh(trackGeom(createHappyArcGeometry()), overlaySolidMat);
            happyEyeL.visible = false;
            loveEyeL = new THREE.Mesh(trackGeom(createHeartGeometry(0.065)), overlaySolidMat);
            loveEyeL.visible = false;
            xEyeL = createXEyeGroup(overlaySolidMat);
            xEyeL.children.forEach((c) => {
              if (c instanceof THREE.Mesh) trackGeom(c.geometry);
            });
            xEyeL.visible = false;
            tearL = new THREE.Mesh(trackGeom(createDropGeometry()), tearMat);
            tearL.position.set(0, -0.105, 0.01);
            tearL.visible = false;
            eyeLPivot.add(haloL, happyEyeL, loveEyeL, xEyeL, tearL);
          }

          if (eyeRMesh) {
            defaultEyeRMesh = eyeRMesh;
            eyeRPivot = wrapInPivot(headBone, eyeRMesh, EYE_RIGHT_POS);
            const haloR = new THREE.Mesh(eyeHaloGeom, displayHaloMat);
            haloR.position.set(0, 0, -0.004);
            happyEyeR = new THREE.Mesh(trackGeom(createHappyArcGeometry()), overlaySolidMat);
            happyEyeR.visible = false;
            loveEyeR = new THREE.Mesh(trackGeom(createHeartGeometry(0.065)), overlaySolidMat);
            loveEyeR.visible = false;
            xEyeR = createXEyeGroup(overlaySolidMat);
            xEyeR.children.forEach((c) => {
              if (c instanceof THREE.Mesh) trackGeom(c.geometry);
            });
            xEyeR.visible = false;
            tearR = new THREE.Mesh(trackGeom(createDropGeometry()), tearMat);
            tearR.position.set(0, -0.105, 0.01);
            tearR.visible = false;
            eyeRPivot.add(haloR, happyEyeR, loveEyeR, xEyeR, tearR);
          }

          if (mouthMesh) {
            defaultMouthMesh = mouthMesh;
            mouthPivot = wrapInPivot(headBone, mouthMesh, MOUTH_POS);
            const haloM = new THREE.Mesh(mouthHaloGeom, displayHaloMat);
            haloM.position.set(0, -0.006, -0.006);
            mouthOMesh = new THREE.Mesh(
              trackGeom(new THREE.TorusGeometry(0.036, 0.013, 10, 18)),
              overlaySolidMat,
            );
            mouthOMesh.visible = false;
            mouthFlatMesh = new THREE.Mesh(
              trackGeom(new THREE.BoxGeometry(0.11, 0.02, 0.016)),
              overlaySolidMat,
            );
            mouthFlatMesh.visible = false;
            mouthPivot.add(haloM, mouthOMesh, mouthFlatMesh);
          }
        }

        scene.add(cloned);
        syncSize();
        updateScene(0);
        activeRenderer.render(scene, camera);
        setReady(true);
        startOrRender();
      })
      .catch(() => {
        if (!disposed) setFallback(true);
      });

      cleanupScene = () => {
        triggerRenderRef.current = null;
        stopLoop();
        window.removeEventListener("mousemove", handleMouseMove);
        container.removeEventListener("pointerdown", handlePointerDown);
        container.removeEventListener("pointermove", handlePointerMove);
        container.removeEventListener("pointerup", handlePointerUp);
        container.removeEventListener("pointercancel", handlePointerUp);
        container.removeEventListener("wheel", handleWheel);
        container.removeEventListener("dblclick", handleDoubleClick);
        document.removeEventListener("visibilitychange", handleVisibility);
        canvas.removeEventListener("webglcontextlost", handleContextLost);
        resizeObserver?.disconnect();
        intersectionObserver?.disconnect();
        for (const g of disposableGeometries) g.dispose();
        for (const m of disposableMaterials) m.dispose();
        for (const t of disposableTextures) t.dispose();
        pmremTarget?.dispose();
        activeRenderer.dispose();
        try {
          activeRenderer.forceContextLoss();
        } catch {
          // ignore if context was already lost
        }
      };
    });

    return () => {
      disposed = true;
      cancelInit();
      cleanupScene?.();
    };
  }, []);

  const isFullAuto = state === "full_auto";

  return (
    <div
      ref={containerRef}
      className={`roomie-3d-stage${orbitable ? " is-orbitable" : ""}${dragging ? " is-dragging" : ""}${isFullAuto ? " is-full-auto" : ""}${ready && !fallback ? " is-ready" : ""} ${className}`.trim()}
      aria-hidden="true"
    >
      {!fallback && (
        <div className={`roomie-mascot-loader${ready ? " is-hidden" : ""}`}>
          <span className="roomie-mascot-spinner" />
        </div>
      )}
      {fallback ? (
        <img
          src="/roomie-icon.png"
          alt=""
          className="roomie-mascot-fallback"
          draggable={false}
        />
      ) : (
        <canvas
          ref={canvasRef}
          className={`roomie-3d-canvas${ready ? " is-ready" : ""}`}
        />
      )}
    </div>
  );
}
