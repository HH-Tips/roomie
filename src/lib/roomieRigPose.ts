import * as THREE from "three";
import type {
  BitMascotEmotion,
  BitMascotReaction,
  BitMascotState,
} from "@/components/BitMascot";

export type RoomieArmSide = -1 | 1;

export interface RoomieArmAngles {
  abduct: number;
  forward: number;
  inward: number;
  elbowFlex: number;
  elbowSide: number;
  elbowTwist: number;
}

export type RoomiePoseKey =
  | "idle"
  | "happy"
  | "done"
  | "love"
  | "sad"
  | "cry"
  | "surprised"
  | "confused"
  | "thinking"
  | "tool_call"
  | "listening"
  | "permission"
  | "full_auto"
  | "error";

export interface RoomieRigPose {
  leftArm: RoomieArmAngles;
  rightArm: RoomieArmAngles;
  torsoLeanX: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  rootDx: number;
  rootDy: number;
}

export interface BoneRestTransform {
  obj: THREE.Object3D;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  worldQuat: THREE.Quaternion;
  parentWorldQuatInv: THREE.Quaternion;
}

const upperArmScratchEuler = new THREE.Euler(0, 0, 0, "YZX");
const forearmScratchEuler = new THREE.Euler(0, 0, 0, "ZXY");

export function captureBoneRest(
  obj: THREE.Object3D | null,
): BoneRestTransform | null {
  if (!obj) return null;
  const worldQuat = obj.getWorldQuaternion(new THREE.Quaternion());
  const parentWorldQuatInv = obj.parent
    ? obj.parent.getWorldQuaternion(new THREE.Quaternion()).invert()
    : new THREE.Quaternion();
  return {
    obj,
    pos: obj.position.clone(),
    quat: obj.quaternion.clone(),
    scale: obj.scale.clone(),
    worldQuat,
    parentWorldQuatInv,
  };
}

/**
 * Applies a delta rotation defined in character space (`+X` right, `+Y` up,
 * `+Z` forward) onto a bone whose Blender rest orientation may be rotated.
 *
 * Works identically for `Torso`, `Head`, `UpperArm_L/R`, and `Forearm_L/R`
 * (for forearms, the upper-arm-attached character-aligned frame cancels out
 * the parent's runtime rotation automatically).
 */
export function applyCharacterSpaceDelta(
  rest: BoneRestTransform,
  deltaQuat: THREE.Quaternion,
): void {
  rest.obj.quaternion
    .copy(rest.parentWorldQuatInv)
    .multiply(deltaQuat)
    .multiply(rest.worldQuat);
}

/**
 * Builds the upper-arm delta quaternion in character space.
 * Intrinsic `YZX` order (`qY * qZ * qX`) swings the hanging arm forward along
 * `+Z` first, then raises outward/upward around `Z` without flipping `+forward`
 * backward toward the head/ears, then optionally turns inward around `Y`.
 */
export function buildUpperArmDeltaQuat(
  side: RoomieArmSide,
  angles: Pick<RoomieArmAngles, "abduct" | "forward" | "inward">,
  target = new THREE.Quaternion(),
): THREE.Quaternion {
  upperArmScratchEuler.set(
    -angles.forward,
    -side * angles.inward,
    side * angles.abduct,
    "YZX",
  );
  return target.setFromEuler(upperArmScratchEuler);
}

/**
 * Builds the forearm delta quaternion in the upper-arm's character-aligned
 * frame using `ZXY` order (`qZ * qX * qY`).
 */
export function buildForearmDeltaQuat(
  side: RoomieArmSide,
  angles: Pick<RoomieArmAngles, "elbowFlex" | "elbowSide" | "elbowTwist">,
  target = new THREE.Quaternion(),
): THREE.Quaternion {
  forearmScratchEuler.set(
    -angles.elbowFlex,
    side * angles.elbowTwist,
    side * angles.elbowSide,
    "ZXY",
  );
  return target.setFromEuler(forearmScratchEuler);
}

export function resolveRoomiePoseKey(
  state: BitMascotState,
  emotion: BitMascotEmotion | null,
  reaction: BitMascotReaction,
): RoomiePoseKey {
  if (state === "listening") return "listening";
  if (state === "permission") return "permission";
  if (reaction === "poke") return "surprised";
  if (reaction === "happy") return "happy";
  if (emotion) return emotion;
  if (state === "error") return "error";
  if (state === "tool_call") return "tool_call";
  if (state === "thinking") return "thinking";
  if (state === "done") return "done";
  if (state === "full_auto") return "full_auto";
  return "idle";
}

function makeArm(
  abduct: number,
  forward: number,
  inward: number,
  elbowFlex: number,
  elbowSide: number,
  elbowTwist: number,
): RoomieArmAngles {
  return { abduct, forward, inward, elbowFlex, elbowSide, elbowTwist };
}

export function computeRoomieRigPose(params: {
  state: BitMascotState;
  emotion: BitMascotEmotion | null;
  reaction: BitMascotReaction;
  elapsed: number;
  shouldAnimate: boolean;
  pointerX: number;
  pointerY: number;
}): RoomieRigPose {
  const { state, emotion, reaction, elapsed, shouldAnimate, pointerX, pointerY } =
    params;
  const poseKey = resolveRoomiePoseKey(state, emotion, reaction);
  const osc = (freq: number) => (shouldAnimate ? Math.sin(elapsed * freq) : 0);
  const absOsc = (freq: number) =>
    shouldAnimate ? Math.abs(Math.sin(elapsed * freq)) : 0;

  let leftArm: RoomieArmAngles;
  let rightArm: RoomieArmAngles;

  switch (poseKey) {
    case "happy":
    case "done": {
      const w = osc(8.5);
      const b = osc(5.8);
      leftArm = makeArm(
        0.3 + 0.06 * b,
        0.22 + 0.04 * b,
        0,
        0.44 + 0.04 * b,
        0.02,
        0.15,
      );
      rightArm = makeArm(
        0.86 + 0.05 * w,
        0.5,
        0,
        0.34,
        0.24 + 0.22 * w,
        0.88,
      );
      break;
    }
    case "love": {
      const sw = osc(3.8);
      leftArm = makeArm(
        0.34 + 0.04 * sw,
        0.66 + 0.05 * sw,
        0.08,
        0.78 + 0.06 * sw,
        0.02,
        0.42,
      );
      rightArm = makeArm(
        0.34 + 0.04 * sw,
        0.66 + 0.05 * sw,
        0.08,
        0.78 + 0.06 * sw,
        0.02,
        0.42,
      );
      break;
    }
    case "sad": {
      const sw = osc(1.4);
      leftArm = makeArm(0.02, 0.1 + 0.02 * sw, 0, 0.14 + 0.02 * sw, 0, 0);
      rightArm = makeArm(0.02, 0.1 + 0.02 * sw, 0, 0.14 + 0.02 * sw, 0, 0);
      break;
    }
    case "cry": {
      const tr = osc(7.5);
      leftArm = makeArm(
        0.36 + 0.02 * tr,
        0.76 + 0.03 * tr,
        0.06,
        0.92 + 0.05 * tr,
        0.02,
        0.45,
      );
      rightArm = makeArm(
        0.36 - 0.02 * tr,
        0.76 - 0.03 * tr,
        0.06,
        0.92 - 0.05 * tr,
        0.02,
        0.45,
      );
      break;
    }
    case "surprised": {
      const sh = osc(12.0);
      leftArm = makeArm(
        0.84 + 0.04 * sh,
        0.44 + 0.02 * sh,
        0,
        0.56 + 0.04 * sh,
        0.14 + 0.04 * sh,
        0.8,
      );
      rightArm = makeArm(
        0.84 - 0.04 * sh,
        0.44 - 0.02 * sh,
        0,
        0.56 - 0.04 * sh,
        0.14 - 0.04 * sh,
        0.8,
      );
      break;
    }
    case "confused": {
      const sw = osc(2.6);
      leftArm = makeArm(
        0.38 + 0.03 * sw,
        0.3,
        0,
        0.62 + 0.04 * sw,
        0.1,
        0.62,
      );
      rightArm = makeArm(
        0.68 + 0.04 * sw,
        0.46,
        0,
        0.82 + 0.05 * sw,
        0.18 + 0.05 * sw,
        0.58,
      );
      break;
    }
    case "thinking": {
      const sw = osc(2.2);
      leftArm = makeArm(
        0.08 + 0.02 * sw,
        0.22 + 0.02 * sw,
        0,
        0.4 + 0.03 * sw,
        0,
        0,
      );
      rightArm = makeArm(
        0.34 + 0.02 * sw,
        0.8 + 0.03 * sw,
        0.06,
        0.92 + 0.04 * sw,
        0.02,
        0.45,
      );
      break;
    }
    case "tool_call": {
      const wk = osc(8.0);
      leftArm = makeArm(0.24, 0.59 + 0.09 * wk, 0.06, 0.84 - 0.08 * wk, 0, 0.22);
      rightArm = makeArm(0.24, 0.59 - 0.09 * wk, 0.06, 0.84 + 0.08 * wk, 0, 0.22);
      break;
    }
    case "listening": {
      const pu = osc(3.6);
      leftArm = makeArm(
        0.24 + 0.04 * pu,
        0.32 + 0.03 * pu,
        0,
        0.48 + 0.04 * pu,
        0.05,
        0.35,
      );
      rightArm = makeArm(
        0.24 + 0.04 * pu,
        0.32 + 0.03 * pu,
        0,
        0.48 + 0.04 * pu,
        0.05,
        0.35,
      );
      break;
    }
    case "permission": {
      const pu = osc(4.2);
      leftArm = makeArm(0.18 + 0.02 * pu, 0.22, 0, 0.38 + 0.02 * pu, 0, 0);
      rightArm = makeArm(
        0.86 + 0.04 * pu,
        0.5 + 0.03 * pu,
        0,
        0.46 + 0.03 * pu,
        0.22 + 0.08 * pu,
        0.9,
      );
      break;
    }
    case "full_auto": {
      const pu = osc(5.6);
      leftArm = makeArm(
        0.4 + 0.03 * pu,
        0.42 + 0.02 * pu,
        0,
        0.76 + 0.04 * pu,
        0,
        0.16,
      );
      rightArm = makeArm(
        0.4 + 0.03 * pu,
        0.42 + 0.02 * pu,
        0,
        0.76 + 0.04 * pu,
        0,
        0.16,
      );
      break;
    }
    case "error": {
      const tr = osc(15.0);
      leftArm = makeArm(
        0.62 + 0.04 * tr,
        0.52 + 0.03 * tr,
        0,
        0.76 + 0.04 * tr,
        0.12 + 0.04 * tr,
        0.66,
      );
      rightArm = makeArm(
        0.62 - 0.04 * tr,
        0.52 - 0.03 * tr,
        0,
        0.76 - 0.04 * tr,
        0.12 - 0.04 * tr,
        0.66,
      );
      break;
    }
    case "idle":
    default: {
      const sw = osc(2.0);
      leftArm = makeArm(0.04 + 0.02 * sw, 0.035 * sw, 0, 0.14 + 0.03 * sw, 0, 0);
      rightArm = makeArm(
        0.04 + 0.02 * sw,
        -0.035 * sw,
        0,
        0.14 + 0.03 * sw,
        0,
        0,
      );
      break;
    }
  }

  const rootDy =
    osc(2.0) * 0.012 +
    (poseKey === "happy" || poseKey === "done" || poseKey === "love"
      ? absOsc(5.8) * 0.04
      : 0) +
    (poseKey === "surprised" ? 0.02 : 0);
  const rootDx = poseKey === "error" ? osc(22) * 0.012 : 0;

  const torsoBaseLean =
    poseKey === "listening"
      ? 0.055
      : poseKey === "tool_call"
        ? 0.035
        : poseKey === "sad" || poseKey === "cry"
          ? 0.045
          : poseKey === "full_auto"
            ? 0.025
            : 0;
  const torsoLeanX = torsoBaseLean + osc(2.0) * 0.01;

  let headYaw = pointerX * 0.26;
  let headPitch = pointerY * 0.14;
  let headRoll = -pointerX * 0.04;

  if (poseKey === "thinking") {
    headYaw += 0.16;
    headPitch -= 0.1;
    headRoll += 0.09;
  } else if (poseKey === "confused") {
    headRoll += 0.2;
  } else if (poseKey === "sad") {
    headPitch += 0.14;
  } else if (poseKey === "cry") {
    headPitch += 0.14;
    headRoll += osc(9.0) * 0.025;
  } else if (poseKey === "permission") {
    headPitch -= 0.07;
  } else if (poseKey === "surprised") {
    headRoll += osc(14.0) * 0.13;
  } else if (poseKey === "tool_call") {
    headPitch += osc(5.4) * 0.05;
  } else if (poseKey === "happy" || poseKey === "done") {
    headRoll += osc(4.4) * 0.05;
  } else if (poseKey === "listening") {
    headRoll -= 0.06;
    headPitch -= 0.03;
  } else {
    headRoll += osc(1.3) * 0.018;
  }

  return {
    leftArm,
    rightArm,
    torsoLeanX,
    headYaw,
    headPitch,
    headRoll,
    rootDx,
    rootDy,
  };
}

export function createNeutralRoomieRigPose(): RoomieRigPose {
  return {
    leftArm: makeArm(0, 0, 0, 0, 0, 0),
    rightArm: makeArm(0, 0, 0, 0, 0, 0),
    torsoLeanX: 0,
    headYaw: 0,
    headPitch: 0,
    headRoll: 0,
    rootDx: 0,
    rootDy: 0,
  };
}

function lerpScalar(a: number, b: number, alpha: number): number {
  return a + (b - a) * alpha;
}

function dampArm(
  current: RoomieArmAngles,
  target: RoomieArmAngles,
  alpha: number,
): void {
  if (alpha >= 1) {
    current.abduct = target.abduct;
    current.forward = target.forward;
    current.inward = target.inward;
    current.elbowFlex = target.elbowFlex;
    current.elbowSide = target.elbowSide;
    current.elbowTwist = target.elbowTwist;
    return;
  }
  current.abduct = lerpScalar(current.abduct, target.abduct, alpha);
  current.forward = lerpScalar(current.forward, target.forward, alpha);
  current.inward = lerpScalar(current.inward, target.inward, alpha);
  current.elbowFlex = lerpScalar(current.elbowFlex, target.elbowFlex, alpha);
  current.elbowSide = lerpScalar(current.elbowSide, target.elbowSide, alpha);
  current.elbowTwist = lerpScalar(current.elbowTwist, target.elbowTwist, alpha);
}

export function dampRoomieRigPose(
  current: RoomieRigPose,
  target: RoomieRigPose,
  alpha: number,
): void {
  dampArm(current.leftArm, target.leftArm, alpha);
  dampArm(current.rightArm, target.rightArm, alpha);
  if (alpha >= 1) {
    current.torsoLeanX = target.torsoLeanX;
    current.headYaw = target.headYaw;
    current.headPitch = target.headPitch;
    current.headRoll = target.headRoll;
    current.rootDx = target.rootDx;
    current.rootDy = target.rootDy;
    return;
  }
  current.torsoLeanX = lerpScalar(current.torsoLeanX, target.torsoLeanX, alpha);
  current.headYaw = lerpScalar(current.headYaw, target.headYaw, alpha);
  current.headPitch = lerpScalar(current.headPitch, target.headPitch, alpha);
  current.headRoll = lerpScalar(current.headRoll, target.headRoll, alpha);
  current.rootDx = lerpScalar(current.rootDx, target.rootDx, alpha);
  current.rootDy = lerpScalar(current.rootDy, target.rootDy, alpha);
}
