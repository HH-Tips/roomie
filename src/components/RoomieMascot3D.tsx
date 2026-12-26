import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type {
  BitMascotEmotion,
  BitMascotReaction,
  BitMascotState,
} from "@/components/BitMascot";

const MODEL_URL = "/models/roomie.glb";

const HARNESS_ACCENT_HEX: Record<string, string> = {
  opencode: "#10b981",
  agy: "#6366f1",
  codex: "#0ea5e9",
  claude_code: "#e07a5f",
  claude: "#e07a5f",
};

const HEAD_ORIGIN_Y = 0.89;
const EYE_LEFT_POS = new THREE.Vector3(-0.212, 1.281 - HEAD_ORIGIN_Y, 0.398);
const EYE_RIGHT_POS = new THREE.Vector3(0.212, 1.281 - HEAD_ORIGIN_Y, 0.398);
const MOUTH_POS = new THREE.Vector3(0, 1.176 - HEAD_ORIGIN_Y, 0.414);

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

function createSparkleGeometry(outerR: number, innerR: number, depth: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const points = 4;
  for (let i = 0; i < points * 2; i++) {
    const angle = (i * Math.PI) / points + Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.6,
    bevelSize: depth * 0.5,
    bevelSegments: 2,
  });
  geom.center();
  return geom;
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
  const stem = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.15, 0.04), material);
  stem.position.y = 0.04;
  const dot = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.052, 0.04), material);
  dot.position.y = -0.095;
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
  // Shift child relative to new pivot while preserving its local transform relative to parent.
  mesh.position.sub(pivotPos);
  pivot.add(mesh);
  return pivot;
}

interface RoomiePalette {
  eyeColor: number;
  earColor: number;
  sparkleColor: number;
  visorTint: number;
  visorOpacity: number;
  displayStrength: number;
  earStrength: number;
}

function resolvePalette(
  state: BitMascotState,
  emotion: BitMascotEmotion | null,
  reaction: BitMascotReaction,
  harnessId: string,
): RoomiePalette {
  const accentHex = HARNESS_ACCENT_HEX[harnessId] ?? "#10b981";
  const accentNum = new THREE.Color(accentHex).getHex();
  const effectiveEmotion =
    state !== "listening" && state !== "permission" ? emotion : null;

  if (state === "full_auto") {
    return {
      eyeColor: 0xff7a33,
      earColor: 0xfb7185,
      sparkleColor: 0xf97316,
      visorTint: 0xf97316,
      visorOpacity: 0.34,
      displayStrength: 2.2,
      earStrength: 2.4,
    };
  }
  if (state === "permission") {
    return {
      eyeColor: 0xfbbf24,
      earColor: 0xf59e0b,
      sparkleColor: 0xfbbf24,
      visorTint: 0x0b0f1c,
      visorOpacity: 0.18,
      displayStrength: 2.0,
      earStrength: 2.2,
    };
  }
  if (state === "listening") {
    return {
      eyeColor: 0x7dd3fc,
      earColor: 0x38bdf8,
      sparkleColor: 0x38bdf8,
      visorTint: 0x0b0f1c,
      visorOpacity: 0.18,
      displayStrength: 1.9,
      earStrength: 2.5,
    };
  }
  if (effectiveEmotion === "love") {
    return {
      eyeColor: 0xfb7185,
      earColor: 0xfb7185,
      sparkleColor: 0xfda4af,
      visorTint: 0x1a0b12,
      visorOpacity: 0.2,
      displayStrength: 1.9,
      earStrength: 2.0,
    };
  }
  if (effectiveEmotion === "cry") {
    return {
      eyeColor: 0x93c5fd,
      earColor: 0x38bdf8,
      sparkleColor: 0x7dd3fc,
      visorTint: 0x08101c,
      visorOpacity: 0.2,
      displayStrength: 1.7,
      earStrength: 1.8,
    };
  }
  if (effectiveEmotion === "sad") {
    return {
      eyeColor: 0x93c5fd,
      earColor: 0x60a5fa,
      sparkleColor: 0x93c5fd,
      visorTint: 0x08101c,
      visorOpacity: 0.2,
      displayStrength: 1.6,
      earStrength: 1.6,
    };
  }
  if (effectiveEmotion === "confused") {
    return {
      eyeColor: 0xfde68a,
      earColor: 0xfbbf24,
      sparkleColor: 0xfde68a,
      visorTint: 0x0b0f1c,
      visorOpacity: 0.18,
      displayStrength: 1.8,
      earStrength: 1.8,
    };
  }
  if (effectiveEmotion === "surprised" || reaction === "poke") {
    return {
      eyeColor: 0xfde047,
      earColor: 0xfacc15,
      sparkleColor: 0xfef08a,
      visorTint: 0x0b0f1c,
      visorOpacity: 0.18,
      displayStrength: 2.1,
      earStrength: 2.1,
    };
  }
  if (state === "error") {
    return {
      eyeColor: 0xfda4af,
      earColor: 0xf43f5e,
      sparkleColor: 0xfb7185,
      visorTint: 0x1a090c,
      visorOpacity: 0.22,
      displayStrength: 1.9,
      earStrength: 2.2,
    };
  }
  if (
    effectiveEmotion === "happy" ||
    reaction === "happy" ||
    (effectiveEmotion === null && state === "done")
  ) {
    return {
      eyeColor: 0x6ee7b7,
      earColor: 0x34d399,
      sparkleColor: 0x6ee7b7,
      visorTint: 0x081410,
      visorOpacity: 0.18,
      displayStrength: 1.9,
      earStrength: 2.0,
    };
  }
  if (state === "thinking") {
    return {
      eyeColor: 0xffc66d,
      earColor: 0xa78bfa,
      sparkleColor: 0xc4b5fd,
      visorTint: 0x0e0b1c,
      visorOpacity: 0.18,
      displayStrength: 1.8,
      earStrength: 2.2,
    };
  }
  if (state === "tool_call") {
    return {
      eyeColor: 0xffbd59,
      earColor: accentNum,
      sparkleColor: accentNum,
      visorTint: 0x0b0f1c,
      visorOpacity: 0.18,
      displayStrength: 1.9,
      earStrength: 2.2,
    };
  }
  // Idle: warm amber eyes/ears matching roomie.jpeg + subtle violet sparkles.
  return {
    eyeColor: 0xffb347,
    earColor: 0xff9f38,
    sparkleColor: 0xc8b6ff,
    visorTint: 0x0b0f1c,
    visorOpacity: 0.18,
    displayStrength: 1.85,
    earStrength: 2.0,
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
  className = "",
}: RoomieMascot3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);

  const propsRef = useRef({
    state,
    harnessId,
    emotion,
    reaction,
    framing,
    interactive,
    animatePreview,
  });
  propsRef.current = {
    state,
    harnessId,
    emotion,
    reaction,
    framing,
    interactive,
    animatePreview,
  };

  const triggerRenderRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    triggerRenderRef.current?.();
  }, [state, harnessId, emotion, reaction, framing, interactive, animatePreview]);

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

    const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
      disposableGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      disposableMaterials.push(m);
      return m;
    };

    const reducedMotionQuery =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    // Safe WebGL init (falls back smoothly on jsdom / software issues / context loss).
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
    activeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    activeRenderer.toneMappingExposure = 1.25;

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      if (!disposed) setFallback(true);
    };
    canvas.addEventListener("webglcontextlost", handleContextLost, false);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(activeRenderer);
    const roomEnv = new RoomEnvironment();
    pmremTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = pmremTarget.texture;
    if ("environmentIntensity" in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.65;
    }
    roomEnv.dispose();
    pmrem.dispose();

    // 5-point studio lighting matching roomie.jpeg.
    const hemiLight = new THREE.HemisphereLight(0xd8e0ff, 0x161724, 0.65);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xf3f6ff, 2.35);
    keyLight.position.set(0.35, 3.6, 2.8);
    scene.add(keyLight);

    const rimLeft = new THREE.DirectionalLight(0x7c8dff, 2.1);
    rimLeft.position.set(-2.8, 1.5, -0.5);
    scene.add(rimLeft);

    const rimRight = new THREE.DirectionalLight(0xc084fc, 1.9);
    rimRight.position.set(2.8, 1.4, -0.4);
    scene.add(rimRight);

    const fillFront = new THREE.DirectionalLight(0xb8c8ff, 0.9);
    fillFront.position.set(0, 0.6, 3.4);
    scene.add(fillFront);

    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 30);

    const applyFraming = (mode: "portrait" | "full") => {
      if (mode === "full") {
        camera.fov = 30;
        camera.position.set(0, 1.08, 4.75);
        camera.lookAt(0, 0.98, 0);
      } else {
        camera.fov = 29;
        camera.position.set(0, 1.38, 3.15);
        camera.lookAt(0, 1.33, 0);
      }
      camera.updateProjectionMatrix();
    };
    applyFraming(propsRef.current.framing);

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

    // Pointer tracking state (rect queried inside RAF only to avoid layout thrashing).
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
      if (!propsRef.current.interactive || document.hidden) return;
      pointerRef.clientX = e.clientX;
      pointerRef.clientY = e.clientY;
      pointerRef.pending = true;
    };
    window.addEventListener("mousemove", handleMouseMove, { passive: true });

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
    let displayMat: THREE.MeshBasicMaterial | null = null;
    let earMat: THREE.MeshBasicMaterial | null = null;
    let visorGlassMat: THREE.MeshPhysicalMaterial | null = null;

    // Procedural overlays attached to Head.
    const sparkleGroup = new THREE.Group();
    const sparkleMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xc8b6ff,
        toneMapped: false,
      }),
    );
    const sparkleBig = new THREE.Mesh(
      trackGeom(createSparkleGeometry(0.16, 0.055, 0.032)),
      sparkleMat,
    );
    sparkleBig.position.set(0, 1.18, 0.02);
    const sparkleSmall = new THREE.Mesh(
      trackGeom(createSparkleGeometry(0.08, 0.028, 0.02)),
      sparkleMat,
    );
    sparkleSmall.position.set(0.22, 1.32, 0.04);
    sparkleGroup.add(sparkleBig, sparkleSmall);

    const permissionBadgeMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, toneMapped: false }),
    );
    const permissionBadge = createExclamationGroup(permissionBadgeMat);
    permissionBadge.children.forEach((c) => {
      if (c instanceof THREE.Mesh) trackGeom(c.geometry);
    });
    permissionBadge.position.set(0, 1.18, 0.06);
    permissionBadge.visible = false;

    const heartBadgeMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xfb7185, toneMapped: false }),
    );
    const heartBadge = new THREE.Mesh(
      trackGeom(createHeartGeometry(0.11)),
      heartBadgeMat,
    );
    heartBadge.position.set(0, 1.18, 0.06);
    heartBadge.visible = false;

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
      trackGeom(new THREE.BoxGeometry(0.76, 0.075, 0.03)),
      visorStripMat,
    );
    visorStripMesh.position.set(0, 1.281 - HEAD_ORIGIN_Y, 0.442);
    visorStripMesh.visible = false;

    const visorStripGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfb7185,
        transparent: true,
        opacity: 0.38,
        toneMapped: false,
        depthWrite: false,
      }),
    );
    const visorStripTop = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.76, 0.016, 0.025)),
      visorStripGlowMat,
    );
    visorStripTop.position.set(0, 1.281 - HEAD_ORIGIN_Y + 0.048, 0.445);
    visorStripTop.visible = false;
    const visorStripBot = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.76, 0.016, 0.025)),
      visorStripGlowMat,
    );
    visorStripBot.position.set(0, 1.281 - HEAD_ORIGIN_Y - 0.048, 0.445);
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

    // Reusable scratch math objects.
    const tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");
    const tmpQuat = new THREE.Quaternion();
    const targetDisplayColor = new THREE.Color();
    const targetEarColor = new THREE.Color();
    const targetSparkleColor = new THREE.Color();
    const targetVisorColor = new THREE.Color();
    const currentDisplayColor = new THREE.Color(0xffb347);
    const currentEarColor = new THREE.Color(0xff9f38);
    const currentSparkleColor = new THREE.Color(0xc8b6ff);
    const currentVisorColor = new THREE.Color(0x0b0f1c);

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

      if (shouldAnimate) {
        elapsed += dt;
      }

      // Pointer tracking inside RAF only.
      if (pointerRef.pending && p.interactive) {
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

      // Colors smoothly interpolated.
      const palette = resolvePalette(p.state, p.emotion, p.reaction, p.harnessId);
      const colorEase = reduceMotion ? 1 : Math.min(1, dt * 10);
      targetDisplayColor.setHex(palette.eyeColor);
      targetEarColor.setHex(palette.earColor);
      targetSparkleColor.setHex(palette.sparkleColor);
      targetVisorColor.setHex(palette.visorTint);

      currentDisplayColor.lerp(targetDisplayColor, colorEase);
      currentEarColor.lerp(targetEarColor, colorEase);
      currentSparkleColor.lerp(targetSparkleColor, colorEase);
      currentVisorColor.lerp(targetVisorColor, colorEase);

      if (displayMat) {
        displayMat.color.copy(currentDisplayColor).multiplyScalar(1.1);
      }
      if (earMat) {
        const earPulse =
          shouldAnimate && (isListening || isFullAuto || isToolCall)
            ? 0.85 + 0.25 * Math.sin(elapsed * 5.2)
            : 1;
        earMat.color.copy(currentEarColor).multiplyScalar(earPulse * 1.15);
      }
      sparkleMat.color.copy(currentSparkleColor).multiplyScalar(1.18);
      if (visorGlassMat) {
        visorGlassMat.color.copy(currentVisorColor);
        visorGlassMat.opacity = palette.visorOpacity;
      }

      // Sync rim right subtle tint to harness / state.
      rimRight.color.copy(currentSparkleColor).lerp(new THREE.Color(0xc084fc), 0.45);

      // Visor Full-Auto energy strip (always high-visibility per AGENTS.md §5).
      const showVisorStrip = isFullAuto;
      visorStripMesh.visible = showVisorStrip;
      visorStripTop.visible = showVisorStrip;
      visorStripBot.visible = showVisorStrip;
      if (showVisorStrip) {
        visorStripMat.opacity = shouldAnimate
          ? 0.56 + 0.16 * Math.sin(elapsed * 4.5)
          : 0.62;
      }

      // Floating roof badges.
      permissionBadge.visible = isPermission;
      heartBadge.visible = isLove;
      sparkleGroup.visible = !isPermission && !isLove;

      if (sparkleGroup.visible) {
        if (isThinking && shouldAnimate) {
          sparkleBig.position.set(
            Math.cos(elapsed * 2.2) * 0.12,
            1.2 + Math.sin(elapsed * 3.1) * 0.05,
            Math.sin(elapsed * 2.2) * 0.06,
          );
          sparkleBig.rotation.z = Math.sin(elapsed * 1.8) * 0.25;
          sparkleSmall.position.set(
            0.22 + Math.sin(elapsed * 2.8) * 0.06,
            1.33 + Math.cos(elapsed * 2.6) * 0.04,
            0.04,
          );
        } else {
          const bob = shouldAnimate ? Math.sin(elapsed * 2.1) * 0.032 : 0;
          sparkleBig.position.set(0, 1.18 + bob, 0.02);
          sparkleBig.rotation.z = shouldAnimate ? Math.sin(elapsed * 1.1) * 0.08 : 0;
          sparkleSmall.position.set(
            0.22,
            1.32 + (shouldAnimate ? Math.sin(elapsed * 2.5 + 1.1) * 0.028 : 0),
            0.04,
          );
        }
      }
      if (permissionBadge.visible) {
        permissionBadge.position.y =
          1.18 + (shouldAnimate ? Math.abs(Math.sin(elapsed * 4.2)) * 0.05 : 0);
      }
      if (heartBadge.visible) {
        const pulse = shouldAnimate ? 1 + 0.1 * Math.sin(elapsed * 4.6) : 1;
        heartBadge.scale.setScalar(pulse);
        heartBadge.position.y =
          1.18 + (shouldAnimate ? Math.sin(elapsed * 2.6) * 0.03 : 0);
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

      // Eye pivot transforms (blink, gaze, sad/confused asymmetry).
      if (eyeLPivot && eyeRPivot) {
        const gazeOffsetX = isThinking ? 0.022 : pointerRef.x * 0.024;
        const gazeOffsetY = isThinking ? 0.016 : -pointerRef.y * 0.018;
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

        const sBase = isPoke ? 1.24 : 1.0;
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
          isHappy ? 1.18 : 1,
          isHappy ? 1.15 : isSad || isCry ? 0.9 : 1,
          1,
        );
      }

      // Root & Torso gentle breathing / hop / shake.
      if (rootRest) {
        let dy = shouldAnimate ? Math.sin(elapsed * 2.0) * 0.014 : 0;
        let dx = 0;
        if (shouldAnimate && (isHappy || isLove)) {
          dy += Math.abs(Math.sin(elapsed * 5.8)) * 0.045;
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
          ? 0.06
          : isToolCall
            ? 0.04
            : isSad || isCry
              ? 0.05
              : 0;
        const breath = shouldAnimate ? Math.sin(elapsed * 2.0) * 0.012 : 0;
        tmpEuler.set(leanX + breath, 0, 0);
        tmpQuat.setFromEuler(tmpEuler);
        torsoRest.obj.quaternion.copy(torsoRest.quat).multiply(tmpQuat);
      }

      // Head pose (mouse tracking + state/emotion tilts).
      if (headRest) {
        let targetYaw = pointerRef.x * 0.28;
        let targetPitch = pointerRef.y * 0.16;
        let targetRoll = -pointerRef.x * 0.05;

        if (isThinking) {
          targetYaw += 0.18;
          targetPitch -= 0.12;
          targetRoll += 0.1;
        } else if (isConfused) {
          targetRoll += 0.22;
        } else if (isSad || isCry) {
          targetPitch += 0.16;
        } else if (isPermission) {
          targetPitch -= 0.08;
        } else if (isPoke && shouldAnimate) {
          targetRoll += Math.sin(elapsed * 14) * 0.14;
        } else if (isToolCall && shouldAnimate) {
          targetPitch += Math.sin(elapsed * 5.4) * 0.06;
        } else if (isHappy && shouldAnimate) {
          targetRoll += Math.sin(elapsed * 4.4) * 0.06;
        } else if (shouldAnimate) {
          targetRoll += Math.sin(elapsed * 1.3) * 0.02;
        }

        tmpEuler.set(targetPitch, targetYaw, targetRoll);
        tmpQuat.setFromEuler(tmpEuler);
        headRest.obj.quaternion.copy(headRest.quat).multiply(tmpQuat);
      }

      // Arms (gentle idle sway, wave on happy/love, active motion on tool_call).
      if (armLRest && armRRest) {
        const idleSway = shouldAnimate ? Math.sin(elapsed * 2.0) * 0.04 : 0;
        let waveR = 0;
        if (shouldAnimate && (isHappy || isLove)) {
          waveR = 0.55 + Math.sin(elapsed * 9.5) * 0.18;
        } else if (shouldAnimate && isToolCall) {
          waveR = 0.22 + Math.sin(elapsed * 6.5) * 0.12;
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
      if (document.hidden) {
        stopLoop();
      } else {
        startOrRender();
      }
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

        // Clone only the dynamic materials so multiple mounted instances stay independent.
        cloned.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          const updated = mats.map((m) => {
            if (m.name === "Mat_Amber_Display") {
              if (!displayMat) {
                displayMat = trackMat(
                  new THREE.MeshBasicMaterial({
                    color: 0xffb347,
                    toneMapped: false,
                  }),
                );
              }
              return displayMat;
            }
            if (m.name === "Mat_Amber_Ear") {
              if (!earMat) {
                earMat = trackMat(
                  new THREE.MeshBasicMaterial({
                    color: 0xff9f38,
                    toneMapped: false,
                  }),
                );
              }
              return earMat;
            }
            if (m.name === "Mat_Visor_Glass") {
              if (!visorGlassMat) {
                visorGlassMat = trackMat(
                  new THREE.MeshPhysicalMaterial({
                    color: 0x0b0f1c,
                    roughness: 0.08,
                    metalness: 0.0,
                    clearcoat: 1.0,
                    clearcoatRoughness: 0.06,
                    transparent: true,
                    opacity: 0.18,
                    depthWrite: false,
                  }),
                );
              }
              return visorGlassMat;
            }
            return m;
          });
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
          headBone.add(sparkleGroup);
          headBone.add(permissionBadge);
          headBone.add(heartBadge);
          headBone.add(visorStripMesh);
          headBone.add(visorStripTop);
          headBone.add(visorStripBot);

          const eyeLMesh = findMeshNode(cloned, "Eye_Left");
          const eyeRMesh = findMeshNode(cloned, "Eye_Right");
          const mouthMesh = findMeshNode(cloned, "Mouth_Smile");

          const overlayMat =
            displayMat ??
            trackMat(
              new THREE.MeshBasicMaterial({
                color: 0xffb347,
                toneMapped: false,
              }),
            );
          displayMat = overlayMat;

          if (eyeLMesh) {
            defaultEyeLMesh = eyeLMesh;
            eyeLPivot = wrapInPivot(headBone, eyeLMesh, EYE_LEFT_POS);
            happyEyeL = new THREE.Mesh(trackGeom(createHappyArcGeometry()), overlayMat);
            happyEyeL.visible = false;
            loveEyeL = new THREE.Mesh(trackGeom(createHeartGeometry(0.065)), overlayMat);
            loveEyeL.visible = false;
            xEyeL = createXEyeGroup(overlayMat);
            xEyeL.children.forEach((c) => {
              if (c instanceof THREE.Mesh) trackGeom(c.geometry);
            });
            xEyeL.visible = false;
            tearL = new THREE.Mesh(trackGeom(createDropGeometry()), tearMat);
            tearL.position.set(0, -0.105, 0.01);
            tearL.visible = false;
            eyeLPivot.add(happyEyeL, loveEyeL, xEyeL, tearL);
          }

          if (eyeRMesh) {
            defaultEyeRMesh = eyeRMesh;
            eyeRPivot = wrapInPivot(headBone, eyeRMesh, EYE_RIGHT_POS);
            happyEyeR = new THREE.Mesh(trackGeom(createHappyArcGeometry()), overlayMat);
            happyEyeR.visible = false;
            loveEyeR = new THREE.Mesh(trackGeom(createHeartGeometry(0.065)), overlayMat);
            loveEyeR.visible = false;
            xEyeR = createXEyeGroup(overlayMat);
            xEyeR.children.forEach((c) => {
              if (c instanceof THREE.Mesh) trackGeom(c.geometry);
            });
            xEyeR.visible = false;
            tearR = new THREE.Mesh(trackGeom(createDropGeometry()), tearMat);
            tearR.position.set(0, -0.105, 0.01);
            tearR.visible = false;
            eyeRPivot.add(happyEyeR, loveEyeR, xEyeR, tearR);
          }

          if (mouthMesh) {
            defaultMouthMesh = mouthMesh;
            mouthPivot = wrapInPivot(headBone, mouthMesh, MOUTH_POS);
            mouthOMesh = new THREE.Mesh(
              trackGeom(new THREE.TorusGeometry(0.036, 0.013, 10, 18)),
              overlayMat,
            );
            mouthOMesh.visible = false;
            mouthFlatMesh = new THREE.Mesh(
              trackGeom(new THREE.BoxGeometry(0.11, 0.02, 0.016)),
              overlayMat,
            );
            mouthFlatMesh.visible = false;
            mouthPivot.add(mouthOMesh, mouthFlatMesh);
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
      document.removeEventListener("visibilitychange", handleVisibility);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      for (const g of disposableGeometries) g.dispose();
      for (const m of disposableMaterials) m.dispose();
      pmremTarget?.dispose();
      activeRenderer.dispose();
    };
  }, []);

  const isFullAuto = state === "full_auto";

  return (
    <div
      ref={containerRef}
      className={`roomie-3d-stage${isFullAuto ? " is-full-auto" : ""}${ready && !fallback ? " is-ready" : ""} ${className}`.trim()}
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
