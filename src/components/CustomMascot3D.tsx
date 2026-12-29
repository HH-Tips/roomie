import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  getBitHarnessAccent,
  resolveMascotAnimationKey,
  type BitMascotEmotion,
  type BitMascotReaction,
  type BitMascotState,
} from "@/components/BitMascot";
import { ipc } from "@/lib/ipc";
import { scheduleMascot3DInit } from "@/lib/mascot3dQueue";
import type {
  Mascot3DAnimation,
  MascotDefinition,
  MascotMotionPreset,
} from "@/types";

const MAX_GLTF_CACHE_ENTRIES = 6;
const gltfCache = new Map<string, Promise<GLTF>>();

function disposeGltfResources(gltf: GLTF): void {
  const textures = new Set<THREE.Texture>();
  gltf.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const mat of materials) {
      for (const value of Object.values(mat)) {
        if (value && typeof value === "object" && (value as THREE.Texture).isTexture) {
          textures.add(value as THREE.Texture);
        }
      }
      mat.dispose();
    }
  });
  for (const tex of textures) {
    tex.dispose();
  }
}

function loadCustomMascotGltf(
  mascotId: string,
  glbHash: string | undefined,
): Promise<GLTF> {
  const cacheKey = `${mascotId}:${glbHash ?? "v0"}`;
  const cached = gltfCache.get(cacheKey);
  if (cached) {
    // Refresh LRU order.
    gltfCache.delete(cacheKey);
    gltfCache.set(cacheKey, cached);
    return cached;
  }

  const promise = ipc
    .readMascotModelGlb(mascotId)
    .then((buffer) => {
      const loader = new GLTFLoader();
      return loader.parseAsync(buffer, "");
    })
    .catch((err) => {
      gltfCache.delete(cacheKey);
      throw err;
    });

  gltfCache.set(cacheKey, promise);
  while (gltfCache.size > MAX_GLTF_CACHE_ENTRIES) {
    const oldestKey = gltfCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestPromise = gltfCache.get(oldestKey);
    gltfCache.delete(oldestKey);
    if (oldestPromise) {
      void oldestPromise.then(disposeGltfResources).catch(() => undefined);
    }
  }
  return promise;
}

function applyProceduralFallback(
  group: THREE.Group,
  motion: MascotMotionPreset,
  elapsed: number,
  baseY: number,
) {
  let dx = 0;
  let dy = 0;
  let rx = 0;
  let rz = 0;
  let sx = 1;
  let sy = 1;

  switch (motion) {
    case "breathe":
      dy = Math.sin(elapsed * 2.1) * 0.025;
      sy = 1 + Math.sin(elapsed * 2.1) * 0.015;
      sx = 1 - Math.sin(elapsed * 2.1) * 0.01;
      break;
    case "hop": {
      const hop = Math.abs(Math.sin(elapsed * 5.6));
      dy = hop * 0.14;
      sy = 1 + hop * 0.05;
      break;
    }
    case "wobble":
      rz = Math.sin(elapsed * 6.8) * 0.12;
      break;
    case "shake":
      dx = Math.sin(elapsed * 22.0) * 0.045;
      break;
    case "float":
      dy = Math.sin(elapsed * 2.9) * 0.09;
      break;
    case "pulse": {
      const p = 1 + Math.sin(elapsed * 4.8) * 0.055;
      sx = p;
      sy = p;
      break;
    }
    case "droop":
      dy = -0.05 + Math.sin(elapsed * 1.4) * 0.015;
      rx = 0.14;
      break;
    case "tilt":
      rz = Math.sin(elapsed * 2.6) * 0.16;
      break;
    case "nod":
      rx = Math.sin(elapsed * 5.2) * 0.12;
      break;
    case "pop": {
      const pop = 1 + Math.max(0, Math.sin(elapsed * 5.4)) * 0.1;
      sx = pop;
      sy = pop;
      break;
    }
    case "vibrate":
      dx = Math.sin(elapsed * 34.0) * 0.018;
      dy = Math.cos(elapsed * 29.0) * 0.014;
      break;
    case "none":
    default:
      break;
  }

  group.position.set(dx, baseY + dy, 0);
  group.rotation.set(rx, 0, rz);
  group.scale.set(sx, sy, sx);
}

export interface CustomMascot3DProps {
  mascot: MascotDefinition;
  state: BitMascotState;
  harnessId: string;
  emotion?: BitMascotEmotion | null;
  reaction?: BitMascotReaction;
  framing?: "portrait" | "full";
  interactive?: boolean;
  animatePreview?: boolean;
  orbitable?: boolean;
  resetOrbitTick?: number;
  onInteract?: () => void;
  paused?: boolean;
  className?: string;
}

export function CustomMascot3D({
  mascot,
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
}: CustomMascot3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [dragging, setDragging] = useState(false);

  const propsRef = useRef({
    mascot,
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
    mascot,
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
    mascot,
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

  const glbHash = mascot.model3d?.glbHash;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let disposed = false;
    let cleanupScene: (() => void) | null = null;
    setReady(false);
    setFallback(false);

    const gltfPromise = loadCustomMascotGltf(mascot.id, glbHash);

    const cancelInit = scheduleMascot3DInit(() => {
      if (disposed) return;

      let renderer: THREE.WebGLRenderer | null = null;
      let pmremTarget: THREE.WebGLRenderTarget | null = null;
      let resizeObserver: ResizeObserver | null = null;
      let intersectionObserver: IntersectionObserver | null = null;
      let rafId: number | null = null;
      let isVisible = true;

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
    activeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    activeRenderer.toneMappingExposure = 1.05;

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
    roomEnv.dispose();
    pmrem.dispose();

    const hemiLight = new THREE.HemisphereLight(0xdce6ff, 0x2e3352, 0.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.85);
    keyLight.position.set(1.8, 3.2, 2.8);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xb8c8ff, 0.7);
    fillLight.position.set(-2.2, 1.4, 2.0);
    scene.add(fillLight);

    const accentRim = new THREE.DirectionalLight(0x10b981, 1.25);
    accentRim.position.set(0.0, 2.1, -2.6);
    scene.add(accentRim);

    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 40);
    const orbitTarget = new THREE.Vector3(0, 0.8, 0);

    const wrapperGroup = new THREE.Group();
    scene.add(wrapperGroup);

    let defaultPortraitCam = { y: 1.1, targetY: 1.0, distance: 3.1, fov: 26 };
    let defaultFullCam = { y: 0.9, targetY: 0.75, distance: 3.8, fov: 32 };

    const getCameraConfig = (mode: "portrait" | "full") => {
      const m = propsRef.current.mascot.model3d;
      if (mode === "portrait") return m?.portraitCamera ?? defaultPortraitCam;
      return m?.fullCamera ?? defaultFullCam;
    };

    const applyFraming = (mode: "portrait" | "full") => {
      const cfg = getCameraConfig(mode);
      camera.fov = cfg.fov;
      camera.position.set(0, cfg.y, cfg.distance);
      camera.lookAt(0, cfg.targetY, 0);
      camera.updateProjectionMatrix();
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
        // ignore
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
        // ignore
      }
      if (wasClick && propsRef.current.orbitable) {
        propsRef.current.onInteract?.();
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (!propsRef.current.orbitable) return;
      e.preventDefault();
      orbitRef.current.targetZoom = Math.max(
        0.75,
        Math.min(1.45, orbitRef.current.targetZoom + e.deltaY * 0.0012),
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

    let modelLoaded = false;
    let mixer: THREE.AnimationMixer | null = null;
    let clonedRoot: THREE.Object3D | null = null;
    const clipMap = new Map<string, THREE.AnimationClip>();
    let currentAction: THREE.AnimationAction | null = null;
    let currentClipName: string | null = null;
    let blinkAction: THREE.AnimationAction | null = null;
    let headBone: THREE.Object3D | null = null;
    let headRestQuat: THREE.Quaternion | null = null;
    let baseYOffset = 0;
    const tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");
    const tmpQuat = new THREE.Quaternion();
    const curAccent = new THREE.Color(getBitHarnessAccent(propsRef.current.harnessId).accent);
    const tgtAccent = new THREE.Color();

    let lastRenderTime = performance.now();
    let elapsed = 0;
    let nextBlinkAt = 2.8 + Math.random() * 2.8;
    let lastFraming = propsRef.current.framing;

    const getAnimConfig = (key: string): Mascot3DAnimation | undefined => {
      return propsRef.current.mascot.animations3d?.[
        key as keyof NonNullable<MascotDefinition["animations3d"]>
      ];
    };

    const updateScene = (dt: number) => {
      if (!modelLoaded) return;
      const p = propsRef.current;
      const reduceMotion = Boolean(reducedMotionQuery?.matches);
      const shouldAnimate = (p.interactive || p.animatePreview) && !reduceMotion;

      if (p.framing !== lastFraming) {
        lastFraming = p.framing;
        applyFraming(p.framing);
      }

      if (p.orbitable) {
        const orbit = orbitRef.current;
        const ease = reduceMotion ? 1 : Math.min(1, dt * 10);
        orbit.yaw += (orbit.targetYaw - orbit.yaw) * ease;
        orbit.pitch += (orbit.targetPitch - orbit.pitch) * ease;
        orbit.zoom += (orbit.targetZoom - orbit.zoom) * ease;

        const cfg = getCameraConfig(p.framing);
        const dist = cfg.distance * orbit.zoom;
        const basePitch = Math.atan2(cfg.y - cfg.targetY, cfg.distance);
        const pitch = basePitch + orbit.pitch;
        orbitTarget.set(0, cfg.targetY, 0);
        camera.position.set(
          Math.sin(orbit.yaw) * Math.cos(pitch) * dist,
          cfg.targetY + Math.sin(pitch) * dist,
          Math.cos(orbit.yaw) * Math.cos(pitch) * dist,
        );
        camera.lookAt(orbitTarget);
      }

      if (shouldAnimate) {
        elapsed += dt;
      }

      const key = resolveMascotAnimationKey(p.state, p.emotion, false, p.reaction);
      const animCfg = getAnimConfig(key);
      const targetClipName = animCfg?.clip?.trim() || null;

      // Accent rim light tint.
      const accentHex = animCfg?.accentColor || getBitHarnessAccent(p.harnessId).accent;
      tgtAccent.set(accentHex);
      curAccent.lerp(tgtAccent, reduceMotion ? 1 : Math.min(1, dt * 8));
      accentRim.color.copy(curAccent);

      // Embedded GLB clip playback via AnimationMixer.
      let usingEmbeddedClip = false;
      if (mixer && targetClipName && clipMap.has(targetClipName)) {
        usingEmbeddedClip = true;
        if (currentClipName !== targetClipName) {
          const clip = clipMap.get(targetClipName)!;
          const nextAction = mixer.clipAction(clip);
          nextAction.reset();
          if (animCfg?.loop === false) {
            nextAction.setLoop(THREE.LoopOnce, 1);
            nextAction.clampWhenFinished = true;
          } else {
            nextAction.setLoop(THREE.LoopRepeat, Infinity);
            nextAction.clampWhenFinished = false;
          }
          nextAction.timeScale = animCfg?.speed ?? 1.0;
          const fade = Math.max(0, Math.min(2, animCfg?.crossfadeSec ?? 0.25));
          if (currentAction && currentAction !== nextAction) {
            nextAction.play();
            currentAction.crossFadeTo(nextAction, fade, true);
          } else {
            nextAction.play();
          }
          currentAction = nextAction;
          currentClipName = targetClipName;
        } else if (currentAction) {
          currentAction.timeScale = animCfg?.speed ?? 1.0;
        }
        if (shouldAnimate) {
          mixer.update(dt);
        }
      } else if (currentAction) {
        currentAction.stop();
        currentAction = null;
        currentClipName = null;
      }

      // Periodic blink clip overlay if configured & distinct from current clip.
      if (shouldAnimate && blinkAction && currentClipName !== getAnimConfig("blink")?.clip) {
        if (elapsed >= nextBlinkAt) {
          blinkAction.reset().setLoop(THREE.LoopOnce, 1);
          blinkAction.clampWhenFinished = false;
          blinkAction.play();
          nextBlinkAt = elapsed + 2.8 + Math.random() * 3.2;
        }
      }

      // Fallback procedural motion when no embedded clip matches the active key.
      if (!usingEmbeddedClip && shouldAnimate) {
        applyProceduralFallback(
          wrapperGroup,
          animCfg?.fallbackMotion ?? "breathe",
          elapsed,
          baseYOffset,
        );
      } else {
        wrapperGroup.position.set(0, baseYOffset, 0);
        wrapperGroup.rotation.set(0, 0, 0);
        wrapperGroup.scale.set(1, 1, 1);
      }

      // Cursor tracking (head bone if specified, else subtle wrapper tilt).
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
      const ease = reduceMotion ? 1 : Math.min(1, dt * 8);
      pointerRef.x += (pointerRef.targetX - pointerRef.x) * ease;
      pointerRef.y += (pointerRef.targetY - pointerRef.y) * ease;

      if (headBone && headRestQuat) {
        tmpEuler.set(pointerRef.y * 0.14, pointerRef.x * 0.24, -pointerRef.x * 0.04);
        tmpQuat.setFromEuler(tmpEuler);
        headBone.quaternion.copy(headRestQuat).multiply(tmpQuat);
      } else if (p.interactive && !p.orbitable) {
        wrapperGroup.rotation.y += pointerRef.x * 0.16;
        wrapperGroup.rotation.x += pointerRef.y * 0.07;
      }
    };

    const renderOnce = () => {
      if (disposed || !modelLoaded) return;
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
      if (!shouldKeepRunning() || !modelLoaded) return;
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
      if (disposed || !modelLoaded) return;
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
        const cloned = SkeletonUtils.clone(gltf.scene);

        // Compute normalized bounding box so any custom GLB fits cleanly.
        const box = new THREE.Box3().setFromObject(cloned);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const autoScale = 1.6 / maxDim;
        const userScale = propsRef.current.mascot.model3d?.scale ?? 1.0;
        const finalScale = autoScale * userScale;

        cloned.scale.setScalar(finalScale);
        cloned.position.set(
          -center.x * finalScale,
          -box.min.y * finalScale,
          -center.z * finalScale,
        );
        baseYOffset = propsRef.current.mascot.model3d?.yOffset ?? 0;

        const normHeight = size.y * finalScale;
        defaultFullCam = {
          y: normHeight * 0.56,
          targetY: normHeight * 0.48,
          distance: Math.max(2.6, normHeight * 2.2),
          fov: 32,
        };
        defaultPortraitCam = {
          y: normHeight * 0.72,
          targetY: normHeight * 0.68,
          distance: Math.max(2.0, normHeight * 1.45),
          fov: 26,
        };

        wrapperGroup.add(cloned);

        const headName = propsRef.current.mascot.model3d?.headBone;
        if (headName) {
          cloned.traverse((obj) => {
            if (!headBone && obj.name === headName) {
              headBone = obj;
              headRestQuat = obj.quaternion.clone();
            }
          });
        }

        mixer = new THREE.AnimationMixer(cloned);
        clonedRoot = cloned;
        for (const clip of gltf.animations) {
          if (clip.name) clipMap.set(clip.name, clip);
        }
        const blinkClipName = getAnimConfig("blink")?.clip?.trim();
        if (blinkClipName && clipMap.has(blinkClipName)) {
          blinkAction = mixer.clipAction(clipMap.get(blinkClipName)!);
        }

        modelLoaded = true;
        applyFraming(propsRef.current.framing);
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
        mixer?.stopAllAction();
        if (mixer && clonedRoot) {
          mixer.uncacheRoot(clonedRoot);
          clonedRoot = null;
        }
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
  }, [mascot.id, glbHash]);

  return (
    <div
      ref={containerRef}
      className={`roomie-3d-stage${orbitable ? " is-orbitable" : ""}${dragging ? " is-dragging" : ""}${ready && !fallback ? " is-ready" : ""} ${className}`.trim()}
      aria-hidden="true"
    >
      {!fallback && (
        <div className={`roomie-mascot-loader${ready ? " is-hidden" : ""}`}>
          <span className="roomie-mascot-spinner" />
        </div>
      )}
      {fallback ? (
        <div className="roomie-custom-3d-compact" style={{ background: "#475569" }}>
          <span>3D</span>
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          className={`roomie-3d-canvas${ready ? " is-ready" : ""}`}
        />
      )}
    </div>
  );
}
