import * as THREE from "three";
import { describe, expect, it } from "vitest";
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
  resolveRoomiePoseKey,
  type BoneRestTransform,
  type RoomiePoseKey,
} from "@/lib/roomieRigPose";

interface GlbNode {
  name?: string;
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  children?: number[];
  mesh?: number;
}

interface GlbAccessor {
  min?: [number, number, number];
  max?: [number, number, number];
}

interface GlbMesh {
  primitives: Array<{ attributes: { POSITION?: number } }>;
}

interface GlbJson {
  nodes: GlbNode[];
  meshes: GlbMesh[];
  accessors: GlbAccessor[];
}

interface GlbBufferLike {
  readUInt32LE(offset: number): number;
  subarray(start: number, end: number): { toString(encoding: string): string };
}

async function loadRoomieGlbJson(): Promise<GlbJson> {
  const fsId = "node:fs";
  const pathId = "node:path";
  const { readFileSync } = (await import(/* @vite-ignore */ fsId)) as {
    readFileSync(filePath: string): GlbBufferLike;
  };
  const { resolve } = (await import(/* @vite-ignore */ pathId)) as {
    resolve(...segments: string[]): string;
  };
  const cwd =
    (globalThis as { process?: { cwd(): string } }).process?.cwd() ?? ".";
  const glbPath = resolve(cwd, "public/models/roomie.glb");
  const buf = readFileSync(glbPath);
  const chunkLen = buf.readUInt32LE(12);
  const jsonText = buf.subarray(20, 20 + chunkLen).toString("utf8");
  return JSON.parse(jsonText) as GlbJson;
}

interface BuiltRig {
  root: THREE.Object3D;
  bones: Record<string, BoneRestTransform>;
  meshNodes: Record<string, { obj: THREE.Object3D; localBox: THREE.Box3 }>;
}

function buildGlbRig(glb: GlbJson): BuiltRig {
  const objects = glb.nodes.map((node) => {
    const obj = new THREE.Object3D();
    obj.name = node.name ?? "";
    if (node.translation) {
      obj.position.set(
        node.translation[0],
        node.translation[1],
        node.translation[2],
      );
    }
    if (node.rotation) {
      obj.quaternion.set(
        node.rotation[0],
        node.rotation[1],
        node.rotation[2],
        node.rotation[3],
      );
    }
    if (node.scale) {
      obj.scale.set(node.scale[0], node.scale[1], node.scale[2]);
    }
    return obj;
  });

  const hasParent = new Set<number>();
  glb.nodes.forEach((node) => {
    node.children?.forEach((childIdx) => {
      hasParent.add(childIdx);
    });
  });

  glb.nodes.forEach((node, idx) => {
    node.children?.forEach((childIdx) => {
      objects[idx].add(objects[childIdx]);
    });
  });

  const sceneRoot = new THREE.Group();
  glb.nodes.forEach((_, idx) => {
    if (!hasParent.has(idx)) {
      sceneRoot.add(objects[idx]);
    }
  });
  sceneRoot.updateMatrixWorld(true);

  const meshNodes: Record<string, { obj: THREE.Object3D; localBox: THREE.Box3 }> =
    {};
  const boneObjects: Record<string, THREE.Object3D> = {};

  glb.nodes.forEach((node, idx) => {
    const obj = objects[idx];
    if (node.mesh !== undefined && node.name) {
      const box = new THREE.Box3();
      const mesh = glb.meshes[node.mesh];
      for (const prim of mesh.primitives) {
        const posIdx = prim.attributes.POSITION;
        if (posIdx === undefined) continue;
        const acc = glb.accessors[posIdx];
        if (acc.min && acc.max) {
          box.expandByPoint(
            new THREE.Vector3(acc.min[0], acc.min[1], acc.min[2]),
          );
          box.expandByPoint(
            new THREE.Vector3(acc.max[0], acc.max[1], acc.max[2]),
          );
        }
      }
      meshNodes[node.name] = { obj, localBox: box };
    } else if (node.name) {
      boneObjects[node.name] = obj;
    }
  });

  const boneNames = [
    "Root",
    "Torso",
    "Head",
    "UpperArm_L",
    "UpperArm_R",
    "Forearm_L",
    "Forearm_R",
  ];
  const bones: Record<string, BoneRestTransform> = {};
  for (const name of boneNames) {
    const rest = captureBoneRest(boneObjects[name] ?? null);
    if (!rest) {
      throw new Error(`Missing bone node in roomie.glb: ${name}`);
    }
    bones[name] = rest;
  }

  return { root: sceneRoot, bones, meshNodes };
}

function getWorldBox(entry: {
  obj: THREE.Object3D;
  localBox: THREE.Box3;
}): THREE.Box3 {
  return entry.localBox.clone().applyMatrix4(entry.obj.matrixWorld);
}

const OBSTACLES: Array<[string, THREE.Box3]> = [
  [
    "Torso",
    new THREE.Box3(
      new THREE.Vector3(-0.35, 0.33, -0.31),
      new THREE.Vector3(0.35, 0.89, 0.31),
    ),
  ],
  [
    "Head",
    new THREE.Box3(
      new THREE.Vector3(-0.52, 0.89, -0.45),
      new THREE.Vector3(0.52, 1.68, 0.42),
    ),
  ],
  [
    "Ear_L",
    new THREE.Box3(
      new THREE.Vector3(-0.63, 1.1, -0.18),
      new THREE.Vector3(-0.47, 1.42, 0.17),
    ),
  ],
  [
    "Ear_R",
    new THREE.Box3(
      new THREE.Vector3(0.47, 1.1, -0.18),
      new THREE.Vector3(0.63, 1.42, 0.17),
    ),
  ],
  [
    "Roof",
    new THREE.Box3(
      new THREE.Vector3(-0.67, 1.39, -0.48),
      new THREE.Vector3(0.67, 1.83, 0.48),
    ),
  ],
  [
    "Leg_L",
    new THREE.Box3(
      new THREE.Vector3(-0.26, 0.09, -0.1),
      new THREE.Vector3(-0.06, 0.34, 0.1),
    ),
  ],
  [
    "Leg_R",
    new THREE.Box3(
      new THREE.Vector3(0.06, 0.09, -0.1),
      new THREE.Vector3(0.26, 0.34, 0.1),
    ),
  ],
];

const POSE_INPUTS: Array<{
  key: RoomiePoseKey;
  state: BitMascotState;
  emotion: BitMascotEmotion | null;
  reaction: BitMascotReaction;
}> = [
  { key: "idle", state: "idle", emotion: null, reaction: "none" },
  { key: "happy", state: "idle", emotion: "happy", reaction: "none" },
  { key: "done", state: "done", emotion: null, reaction: "none" },
  { key: "love", state: "idle", emotion: "love", reaction: "none" },
  { key: "sad", state: "idle", emotion: "sad", reaction: "none" },
  { key: "cry", state: "idle", emotion: "cry", reaction: "none" },
  { key: "surprised", state: "idle", emotion: "surprised", reaction: "none" },
  { key: "confused", state: "idle", emotion: "confused", reaction: "none" },
  { key: "thinking", state: "thinking", emotion: null, reaction: "none" },
  { key: "tool_call", state: "tool_call", emotion: null, reaction: "none" },
  { key: "listening", state: "listening", emotion: null, reaction: "none" },
  { key: "permission", state: "permission", emotion: null, reaction: "none" },
  { key: "full_auto", state: "full_auto", emotion: null, reaction: "none" },
  { key: "error", state: "error", emotion: null, reaction: "none" },
];

describe("roomieRigPose", () => {
  it("resolves pose key priority across states, emotions, and reactions", () => {
    expect(resolveRoomiePoseKey("listening", "happy", "poke")).toBe("listening");
    expect(resolveRoomiePoseKey("permission", "sad", "happy")).toBe("permission");
    expect(resolveRoomiePoseKey("idle", "sad", "poke")).toBe("surprised");
    expect(resolveRoomiePoseKey("idle", "cry", "happy")).toBe("happy");
    expect(resolveRoomiePoseKey("thinking", "love", "none")).toBe("love");
    expect(resolveRoomiePoseKey("error", null, "none")).toBe("error");
    expect(resolveRoomiePoseKey("tool_call", null, "none")).toBe("tool_call");
    expect(resolveRoomiePoseKey("thinking", null, "none")).toBe("thinking");
    expect(resolveRoomiePoseKey("done", null, "none")).toBe("done");
    expect(resolveRoomiePoseKey("full_auto", null, "none")).toBe("full_auto");
    expect(resolveRoomiePoseKey("idle", null, "none")).toBe("idle");
  });

  it("preserves exact GLB rest quaternions when applying identity delta", async () => {
    const rig = buildGlbRig(await loadRoomieGlbJson());
    const identity = new THREE.Quaternion();

    for (const name of ["UpperArm_L", "UpperArm_R", "Forearm_L", "Forearm_R"]) {
      const rest = rig.bones[name];
      applyCharacterSpaceDelta(rest, identity);
      expect(rest.obj.quaternion.angleTo(rest.quat)).toBeLessThan(1e-3);
    }
  });

  it("waves Hand_R outward and upward in happy/done instead of into the torso", async () => {
    const glb = await loadRoomieGlbJson();
    for (const input of POSE_INPUTS.filter(
      (p) => p.key === "happy" || p.key === "done",
    )) {
      const rig = buildGlbRig(glb);
      const pose = computeRoomieRigPose({
        state: input.state,
        emotion: input.emotion,
        reaction: input.reaction,
        elapsed: 0.25,
        shouldAnimate: true,
        pointerX: 0,
        pointerY: 0,
      });

      applyCharacterSpaceDelta(
        rig.bones.UpperArm_R,
        buildUpperArmDeltaQuat(1, pose.rightArm),
      );
      applyCharacterSpaceDelta(
        rig.bones.Forearm_R,
        buildForearmDeltaQuat(1, pose.rightArm),
      );
      rig.root.updateMatrixWorld(true);

      const handCenter = getWorldBox(rig.meshNodes.Hand_R).getCenter(
        new THREE.Vector3(),
      );
      expect(handCenter.x).toBeGreaterThan(0.65);
      expect(handCenter.y).toBeGreaterThan(0.65);
      expect(handCenter.z).toBeGreaterThan(0.15);
    }
  });

  it("keeps hands and forearms collision-free across all 14 states and 16 phases", async () => {
    const glb = await loadRoomieGlbJson();
    const rig = buildGlbRig(glb);
    const armMeshes = ["Hand_L", "Forearm_L", "Hand_R", "Forearm_R"] as const;

    for (const input of POSE_INPUTS) {
      for (let step = 0; step < 16; step++) {
        const elapsed = step * (6 / 16);
        const pose = computeRoomieRigPose({
          state: input.state,
          emotion: input.emotion,
          reaction: input.reaction,
          elapsed,
          shouldAnimate: true,
          pointerX: 0,
          pointerY: 0,
        });

        applyCharacterSpaceDelta(
          rig.bones.UpperArm_L,
          buildUpperArmDeltaQuat(-1, pose.leftArm),
        );
        applyCharacterSpaceDelta(
          rig.bones.Forearm_L,
          buildForearmDeltaQuat(-1, pose.leftArm),
        );
        applyCharacterSpaceDelta(
          rig.bones.UpperArm_R,
          buildUpperArmDeltaQuat(1, pose.rightArm),
        );
        applyCharacterSpaceDelta(
          rig.bones.Forearm_R,
          buildForearmDeltaQuat(1, pose.rightArm),
        );
        rig.root.updateMatrixWorld(true);

        for (const meshName of armMeshes) {
          const box = getWorldBox(rig.meshNodes[meshName]);
          for (const [obstacleName, obstacleBox] of OBSTACLES) {
            expect(
              box.intersectsBox(obstacleBox),
              `${input.key} @ t=${elapsed.toFixed(2)}: ${meshName} clipped ${obstacleName}`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it("keeps expressive non-rest arm poses when shouldAnimate is false", () => {
    const happy = computeRoomieRigPose({
      state: "idle",
      emotion: "happy",
      reaction: "none",
      elapsed: 1.5,
      shouldAnimate: false,
      pointerX: 0,
      pointerY: 0,
    });
    const thinking = computeRoomieRigPose({
      state: "thinking",
      emotion: null,
      reaction: "none",
      elapsed: 1.5,
      shouldAnimate: false,
      pointerX: 0,
      pointerY: 0,
    });
    expect(happy.rightArm.abduct).toBeGreaterThan(0.5);
    expect(thinking.rightArm.forward).toBeGreaterThan(0.5);
    expect(thinking.rightArm.elbowFlex).toBeGreaterThan(0.5);
  });

  it("damps smoothly for 0 < alpha < 1 and snaps for alpha >= 1", () => {
    const current = createNeutralRoomieRigPose();
    const target = computeRoomieRigPose({
      state: "idle",
      emotion: "happy",
      reaction: "none",
      elapsed: 0,
      shouldAnimate: false,
      pointerX: 0,
      pointerY: 0,
    });

    dampRoomieRigPose(current, target, 0.25);
    expect(current.rightArm.abduct).toBeCloseTo(target.rightArm.abduct * 0.25, 6);
    expect(current.leftArm.elbowFlex).toBeCloseTo(
      target.leftArm.elbowFlex * 0.25,
      6,
    );

    dampRoomieRigPose(current, target, 1);
    expect(current.rightArm.abduct).toBe(target.rightArm.abduct);
    expect(current.rightArm.elbowTwist).toBe(target.rightArm.elbowTwist);
    expect(current.torsoLeanX).toBe(target.torsoLeanX);
  });
});
