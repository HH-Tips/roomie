import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  BitMascotEmotion,
  BitMascotReaction,
  BitMascotState,
} from "@/components/BitMascot";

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

/** Subtle radial floor glow/contact shadow texture for full-body framing. */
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
    grad.addColorStop(0.0, "rgba(4,6,18,0.68)");
    grad.addColorStop(0.32, "rgba(56,64,132,0.34)");
    grad.addColorStop(0.68, "rgba(38,44,104,0.12)");
    grad.addColorStop(1.0, "rgba(18,22,58,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Custom 5-softbox dark-studio PMREM environment matching `v4/build_roomie.py`:
 * dark indigo ambient sphere + 5 HDR softboxes producing silky silver/indigo/violet
 * studio reflections on metallic titanium and curved visor glass.
 */
function buildStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  const softboxTex = createSoftboxTexture();
  const tmpGeoms: THREE.BufferGeometry[] = [];
  const tmpMats: THREE.Material[] = [];

  const domeGeom = new THREE.SphereGeometry(14, 24, 16);
  const domeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.012, 0.016, 0.048),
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

  // 1. Wide top-front softbox (horizontal sheen on upper visor glass, forehead & chest).
  addSoftbox([0.0, 3.4, 2.25], [0.0, 1.24, 0.0], 3.4, 0.62, 0.95, 0.97, 1.0, 9.5);
  // 2. Left cool indigo rim strip.
  addSoftbox([-2.45, 1.4, -0.42], [0.0, 1.08, 0.0], 0.85, 2.5, 0.48, 0.6, 1.0, 7.5);
  // 3. Right subtle violet-magenta rim strip.
  addSoftbox([2.45, 1.28, -0.28], [0.0, 1.05, 0.0], 0.85, 2.5, 0.78, 0.44, 1.0, 7.0);
  // 4. Back-top crown rim for chimney & roof separation.
  addSoftbox([0.0, 2.45, -2.75], [0.0, 1.08, 0.0], 2.2, 1.0, 0.7, 0.78, 1.0, 5.5);
  // 5. Soft front-low fill for gentle under-chin bounce.
  addSoftbox([0.0, -0.5, 3.6], [0.0, 0.9, 0.0], 3.2, 1.8, 0.18, 0.22, 0.42, 1.3);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromScene(envScene, 0.025);
  pmrem.dispose();

  softboxTex.dispose();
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

interface NodeRest {
  obj: THREE.Object3D;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
}

function captureRest(obj: THREE.Object3D | null): NodeRest | null {
  if (!obj) return null;
  return {
    obj,
    pos: obj.position.clone(),
    quat: obj.quaternion.clone(),
    scale: obj.scale.clone(),
  };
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
      center: 0xffc8a8,
      mid: 0xff6e30,
      edge: 0xe11d48,
      earCenter: 0xff9eb0,
      earMid: 0xfb7185,
      earEdge: 0xe11d48,
      haloColor: 0xff6a2b,
      earHaloColor: 0xfb7185,
      visorTint: 0x3b1206,
      visorOpacity: 0.32,
      displayStrength: 1.75,
      earStrength: 1.8,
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
  // Idle: exact warm honey-gold matching v4/renders/01_portrait_front.png.
  return {
    center: 0xffe49a,
    mid: 0xffa928,
    edge: 0xff5c0a,
    earCenter: 0xffd27a,
    earMid: 0xff9822,
    earEdge: 0xf04808,
    haloColor: 0xff9f28,
    earHaloColor: 0xff8c1a,
    visorTint: 0x05070e,
    visorOpacity: 0.22,
    displayStrength: 1.55,
    earStrength: 1.55,
    haloOpacity: 0.32,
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
  ]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let disposed = false;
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
        powerPreference: "low-power",
      });
    } catch {
      setFallback(true);
      return;
    }

    const activeRenderer = renderer;
    activeRenderer.setClearColor(0x000000, 0);
    activeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    activeRenderer.toneMapping = THREE.AgXToneMapping;
    activeRenderer.toneMappingExposure = 1.08;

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

    // Subtle real-time diffuse studio lights so non-metallic matte-black parts match Blender.
    const hemiLight = new THREE.HemisphereLight(0x6d7aa8, 0x12102a, 0.55);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xeef2ff, 1.45);
    keyLight.position.set(0.0, 3.4, 2.25);
    scene.add(keyLight);

    const rimLeft = new THREE.DirectionalLight(0x7c96ff, 1.25);
    rimLeft.position.set(-2.45, 1.4, -0.42);
    scene.add(rimLeft);

    const rimRight = new THREE.DirectionalLight(0xc48aff, 1.15);
    rimRight.position.set(2.45, 1.28, -0.28);
    scene.add(rimRight);

    const fillFront = new THREE.DirectionalLight(0x9fb0ff, 0.45);
    fillFront.position.set(0.0, 0.6, 3.3);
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
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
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
    let rootRest: NodeRest | null = null;
    let torsoRest: NodeRest | null = null;
    let headRest: NodeRest | null = null;
    let armLRest: NodeRest | null = null;
    let armRRest: NodeRest | null = null;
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

    // Mandatory high-visibility Full-Auto safety visor strip (AGENTS.md §5).
    const visorStripMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff6a2b,
        transparent: true,
        opacity: 0.72,
        toneMapped: false,
        depthWrite: false,
      }),
    );
    const visorStripMesh = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.76, 0.072, 0.024)),
      visorStripMat,
    );
    visorStripMesh.position.set(0, 1.281 - HEAD_ORIGIN_Y, 0.44);
    visorStripMesh.visible = false;

    const visorStripGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfb7185,
        transparent: true,
        opacity: 0.4,
        toneMapped: false,
        depthWrite: false,
      }),
    );
    const visorStripTop = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.76, 0.014, 0.02)),
      visorStripGlowMat,
    );
    visorStripTop.position.set(0, 1.281 - HEAD_ORIGIN_Y + 0.046, 0.443);
    visorStripTop.visible = false;
    const visorStripBot = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.76, 0.014, 0.02)),
      visorStripGlowMat,
    );
    visorStripBot.position.set(0, 1.281 - HEAD_ORIGIN_Y - 0.046, 0.443);
    visorStripBot.visible = false;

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

    let lastTime = performance.now();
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
      rimRight.color.setHex(isThinking ? 0xb47bff : 0xc48aff);

      // Visor Full-Auto energy strip.
      visorStripMesh.visible = isFullAuto;
      visorStripTop.visible = isFullAuto;
      visorStripBot.visible = isFullAuto;
      if (isFullAuto) {
        visorStripMat.opacity = shouldAnimate
          ? 0.56 + 0.16 * Math.sin(elapsed * 4.5)
          : 0.62;
      }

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

      // Root & Torso gentle breathing / hop / shake.
      if (rootRest) {
        let dy = shouldAnimate ? Math.sin(elapsed * 2.0) * 0.012 : 0;
        let dx = 0;
        if (shouldAnimate && (isHappy || isLove)) {
          dy += Math.abs(Math.sin(elapsed * 5.8)) * 0.04;
        }
        if (shouldAnimate && isError) {
          dx = Math.sin(elapsed * 22) * 0.012;
        }
        rootRest.obj.position.set(
          rootRest.pos.x + dx,
          rootRest.pos.y + dy,
          rootRest.pos.z,
        );
      }

      if (torsoRest) {
        const leanX = isListening
          ? 0.055
          : isToolCall
            ? 0.035
            : isSad || isCry
              ? 0.045
              : 0;
        const breath = shouldAnimate ? Math.sin(elapsed * 2.0) * 0.01 : 0;
        tmpEuler.set(leanX + breath, 0, 0);
        tmpQuat.setFromEuler(tmpEuler);
        torsoRest.obj.quaternion.copy(torsoRest.quat).multiply(tmpQuat);
      }

      // Head pose (mouse tracking + state/emotion tilts).
      if (headRest) {
        let targetYaw = pointerRef.x * 0.26;
        let targetPitch = pointerRef.y * 0.14;
        let targetRoll = -pointerRef.x * 0.04;

        if (isThinking) {
          targetYaw += 0.16;
          targetPitch -= 0.1;
          targetRoll += 0.09;
        } else if (isConfused) {
          targetRoll += 0.2;
        } else if (isSad || isCry) {
          targetPitch += 0.14;
        } else if (isPermission) {
          targetPitch -= 0.07;
        } else if (isPoke && shouldAnimate) {
          targetRoll += Math.sin(elapsed * 14) * 0.13;
        } else if (isToolCall && shouldAnimate) {
          targetPitch += Math.sin(elapsed * 5.4) * 0.05;
        } else if (isHappy && shouldAnimate) {
          targetRoll += Math.sin(elapsed * 4.4) * 0.05;
        } else if (shouldAnimate) {
          targetRoll += Math.sin(elapsed * 1.3) * 0.018;
        }

        tmpEuler.set(targetPitch, targetYaw, targetRoll);
        tmpQuat.setFromEuler(tmpEuler);
        headRest.obj.quaternion.copy(headRest.quat).multiply(tmpQuat);
      }

      // Arms.
      if (armLRest && armRRest) {
        const idleSway = shouldAnimate ? Math.sin(elapsed * 2.0) * 0.035 : 0;
        let waveR = 0;
        if (shouldAnimate && (isHappy || isLove)) {
          waveR = 0.52 + Math.sin(elapsed * 9.5) * 0.16;
        } else if (shouldAnimate && isToolCall) {
          waveR = 0.2 + Math.sin(elapsed * 6.5) * 0.12;
        }
        tmpEuler.set(idleSway, 0, 0);
        tmpQuat.setFromEuler(tmpEuler);
        armLRest.obj.quaternion.copy(armLRest.quat).multiply(tmpQuat);

        tmpEuler.set(-waveR * 0.5 - idleSway, 0, waveR);
        tmpQuat.setFromEuler(tmpEuler);
        armRRest.obj.quaternion.copy(armRRest.quat).multiply(tmpQuat);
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
        isVisible &&
        !document.hidden &&
        !reduceMotion &&
        (p.interactive || p.animatePreview)
      );
    };

    const tick = (now: number) => {
      rafId = null;
      if (!shouldKeepRunning() || !modelRoot) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      updateScene(dt);
      activeRenderer.render(scene, camera);
      rafId = window.requestAnimationFrame(tick);
    };

    const startOrRender = () => {
      if (disposed || !modelRoot) return;
      if (shouldKeepRunning()) {
        if (rafId === null) {
          lastTime = performance.now();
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

    loadRoomieGltf()
      .then((gltf) => {
        if (disposed) return;
        const cloned = gltf.scene.clone(true);
        modelRoot = cloned;

        // Exact 2-finish Blender v4 materials.
        const titaniumMat = trackMat(
          new THREE.MeshPhysicalMaterial({
            color: new THREE.Color().setRGB(0.072, 0.076, 0.092, THREE.LinearSRGBColorSpace),
            metalness: 0.86,
            roughness: 0.24,
            clearcoat: 0.14,
            clearcoatRoughness: 0.22,
            envMapIntensity: 1.35,
          }),
        );
        const matteBlackMat = trackMat(
          new THREE.MeshPhysicalMaterial({
            color: new THREE.Color().setRGB(0.009, 0.01, 0.014, THREE.LinearSRGBColorSpace),
            metalness: 0.0,
            roughness: 0.76,
            specularIntensity: 0.14,
            envMapIntensity: 0.55,
          }),
        );
        const darkBezelMat = trackMat(
          new THREE.MeshPhysicalMaterial({
            color: new THREE.Color().setRGB(0.004, 0.005, 0.008, THREE.LinearSRGBColorSpace),
            metalness: 0.0,
            roughness: 0.8,
            specularIntensity: 0.1,
            envMapIntensity: 0.4,
          }),
        );
        const screenBackingMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: new THREE.Color().setRGB(0.0008, 0.001, 0.002, THREE.LinearSRGBColorSpace),
            metalness: 0.0,
            roughness: 0.95,
            envMapIntensity: 0.1,
          }),
        );
        visorGlassMat = trackMat(
          new THREE.MeshPhysicalMaterial({
            color: 0x05070e,
            metalness: 0.0,
            roughness: 0.2,
            clearcoat: 1.0,
            clearcoatRoughness: 0.18,
            ior: 1.45,
            reflectivity: 0.85,
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
            envMapIntensity: 1.55,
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

        const rootBone = findBoneNode(cloned, "Root");
        const torsoBone = findBoneNode(cloned, "Torso");
        const headBone = findBoneNode(cloned, "Head");
        const armLBone = findBoneNode(cloned, "UpperArm_L");
        const armRBone = findBoneNode(cloned, "UpperArm_R");

        rootRest = captureRest(rootBone);
        torsoRest = captureRest(torsoBone);
        headRest = captureRest(headBone);
        armLRest = captureRest(armLBone);
        armRRest = captureRest(armRBone);

        if (headBone) {
          headBone.add(earHaloL, earHaloR);
          headBone.add(permissionBadge);
          headBone.add(heartBadge);
          headBone.add(visorStripMesh, visorStripTop, visorStripBot);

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

    return () => {
      disposed = true;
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
    };
  }, []);

  const isFullAuto = state === "full_auto";

  return (
    <div
      ref={containerRef}
      className={`roomie-3d-stage${orbitable ? " is-orbitable" : ""}${dragging ? " is-dragging" : ""}${isFullAuto ? " is-full-auto" : ""}${ready && !fallback ? " is-ready" : ""} ${className}`.trim()}
      aria-hidden="true"
    >
      <img
        src="/roomie-icon.png"
        alt=""
        className={`roomie-mascot-fallback${ready && !fallback ? " is-hidden" : ""}`}
        draggable={false}
      />
      {!fallback && (
        <canvas
          ref={canvasRef}
          className={`roomie-3d-canvas${ready ? " is-ready" : ""}`}
        />
      )}
    </div>
  );
}
