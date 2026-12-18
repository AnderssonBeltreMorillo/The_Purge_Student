import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { CanvasTexture, Group, SRGBColorSpace } from "three";
import { BODY_TYPE_OPTIONS, OUTFIT_OPTIONS } from "@purge/shared";

export interface CharacterAvatarProps {
  readonly name: string;
  readonly isLocal?: boolean;
  readonly outfitId: string;
  readonly bodyType: string;
  readonly hairstyleId: string;
  readonly skinColor: string;
  readonly beardId: string;
  readonly hasBackpack: boolean;
  readonly handItemId: string;
  /** "standing" | "seated" | "dead" */
  readonly pose?: "standing" | "seated" | "dead";
  readonly locomotion?: "idle" | "walk" | "run";
  readonly isAttacking?: boolean;
}

function makeNameTexture(name: string, isLocal: boolean): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx) {
    ctx.clearRect(0, 0, 256, 64);
    ctx.fillStyle = isLocal ? "rgba(22,163,74,0.88)" : "rgba(15,23,42,0.82)";
    ctx.fillRect(8, 8, 240, 48);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 28px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name.slice(0, 16), 128, 34);
  }
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function HeldItem({ itemId }: { itemId: string }): React.JSX.Element | null {
  if (!itemId) return null;
  const color = itemId === "MEDKIT" ? "#ef4444" : itemId === "BACKPACK" ? "#92400e" : "#94a3b8";
  const scale: [number, number, number] =
    itemId === "BROOM" || itemId === "MOP" ? [0.06, 0.9, 0.06] :
    itemId === "LAPTOP" ? [0.35, 0.03, 0.25] :
    itemId === "MONITOR" ? [0.35, 0.25, 0.08] :
    itemId === "CHAIR" ? [0.35, 0.35, 0.35] :
    itemId === "MEDKIT" ? [0.22, 0.14, 0.16] :
    [0.18, 0.18, 0.18];
  return (
    <group position={[0.42, 0.78, -0.18]} rotation={[0.2, 0, 0.2]}>
      <mesh castShadow>
        <boxGeometry args={scale} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.12} />
      </mesh>
    </group>
  );
}

function Hair({ hairstyleId, color = "#2b1f1a" }: { hairstyleId: string; color?: string }): React.JSX.Element | null {
  if (hairstyleId === "none") return null;
  if (hairstyleId === "short") {
    return <mesh position={[0, 0.22, -0.01]} castShadow><boxGeometry args={[0.36, 0.16, 0.34]} /><meshStandardMaterial color={color} roughness={0.95} /></mesh>;
  }
  if (hairstyleId === "fade") {
    return <mesh position={[0, 0.2, -0.01]} castShadow><boxGeometry args={[0.34, 0.1, 0.32]} /><meshStandardMaterial color={color} roughness={0.95} /></mesh>;
  }
  if (hairstyleId === "curly") {
    return (
      <group position={[0, 0.2, 0]}>
        <mesh castShadow><sphereGeometry args={[0.21, 10, 10]} /><meshStandardMaterial color={color} roughness={1} /></mesh>
        <mesh position={[0.12, -0.02, 0.06]} castShadow><sphereGeometry args={[0.08, 8, 8]} /><meshStandardMaterial color={color} roughness={1} /></mesh>
        <mesh position={[-0.12, -0.02, 0.06]} castShadow><sphereGeometry args={[0.08, 8, 8]} /><meshStandardMaterial color={color} roughness={1} /></mesh>
      </group>
    );
  }
  // ponytail
  return (
    <group>
      <mesh position={[0, 0.2, -0.01]} castShadow><boxGeometry args={[0.34, 0.14, 0.34]} /><meshStandardMaterial color={color} roughness={0.95} /></mesh>
      <mesh position={[0, 0.02, 0.2]} castShadow><boxGeometry args={[0.1, 0.34, 0.1]} /><meshStandardMaterial color={color} roughness={0.95} /></mesh>
      <mesh position={[0, -0.18, 0.23]} castShadow><sphereGeometry args={[0.06, 8, 8]} /><meshStandardMaterial color="#475569" roughness={0.6} /></mesh>
    </group>
  );
}

function Beard({ beardId, color = "#2b1f1a" }: { beardId: string; color?: string }): React.JSX.Element | null {
  if (beardId === "none") return null;
  if (beardId === "stubble") {
    return <mesh position={[0, -0.11, -0.13]}><boxGeometry args={[0.2, 0.04, 0.06]} /><meshStandardMaterial color={color} transparent opacity={0.45} roughness={1} /></mesh>;
  }
  if (beardId === "short_beard") {
    return <mesh position={[0, -0.13, -0.12]} castShadow><boxGeometry args={[0.24, 0.1, 0.1]} /><meshStandardMaterial color={color} roughness={1} /></mesh>;
  }
  if (beardId === "medium_beard") {
    return <mesh position={[0, -0.16, -0.11]} castShadow><boxGeometry args={[0.26, 0.16, 0.12]} /><meshStandardMaterial color={color} roughness={1} /></mesh>;
  }
  return <mesh position={[0, -0.2, -0.1]} castShadow><boxGeometry args={[0.28, 0.24, 0.14]} /><meshStandardMaterial color={color} roughness={1} /></mesh>;
}

/**
 * Humanoide estudiantil estilizado/articulado (default).
 * Soldado GLB desactivado por defecto para evitar el look robótico; se mantiene la ruta como opción futura.
 */
export function CharacterAvatar({
  name,
  isLocal = false,
  outfitId,
  bodyType,
  hairstyleId,
  skinColor,
  beardId,
  hasBackpack,
  handItemId,
  pose = "standing",
  locomotion = "idle",
  isAttacking = false,
}: CharacterAvatarProps): React.JSX.Element {
  const nameTex = useMemo(() => makeNameTexture(name, isLocal), [name, isLocal]);
  const outfit = OUTFIT_OPTIONS.find((o) => o.id === outfitId) ?? OUTFIT_OPTIONS[0];
  const body = BODY_TYPE_OPTIONS.find((b) => b.id === bodyType) ?? BODY_TYPE_OPTIONS[1];

  const leftArm = useRef<Group>(null);
  const rightArm = useRef<Group>(null);
  const leftLeg = useRef<Group>(null);
  const rightLeg = useRef<Group>(null);
  const hips = useRef<Group>(null);
  const head = useRef<Group>(null);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const moving = locomotion !== "idle" && pose === "standing";
    const speed = locomotion === "run" ? 10 : 6;
    const swing = moving ? Math.sin(t * speed) * (locomotion === "run" ? 0.75 : 0.45) : Math.sin(t * 1.8) * 0.05;
    const bob = moving ? Math.abs(Math.sin(t * speed)) * 0.03 : Math.sin(t * 1.8) * 0.01;

    if (hips.current) hips.current.position.y = (pose === "seated" ? 0.58 : 0.92) + (pose === "standing" ? bob : 0);

    const seatedLeg = pose === "seated" ? -1.45 : 0;
    const seatedKnee = pose === "seated" ? 1.25 : 0;
    if (leftLeg.current) leftLeg.current.rotation.x = seatedLeg + (moving ? swing : 0);
    if (rightLeg.current) rightLeg.current.rotation.x = seatedLeg + (moving ? -swing : 0);

    // Arms. Seated keeps them relaxed forward; attack punches right arm.
    const idleArm = Math.sin(t * 1.8 + 0.3) * 0.04;
    const attackPunch = isAttacking ? -1.1 : 0;
    if (leftArm.current) leftArm.current.rotation.x = (pose === "seated" ? -0.35 : 0.08) + (moving ? -swing * 0.8 : idleArm);
    if (rightArm.current) rightArm.current.rotation.x = (pose === "seated" ? -0.35 : 0.08) + (moving ? swing * 0.8 : -idleArm) + attackPunch;
    if (head.current) head.current.rotation.y = Math.sin(t * 0.8) * 0.04;
    if (head.current) head.current.rotation.x = isAttacking ? -0.08 : 0;

    // Knees (children named by mesh userData not needed; use group children positions via scale hack not necessary)
    // We model knees as separate groups inside legs: apply by traversing known refs.
    const lKnee = leftLeg.current?.userData.knee as Group | undefined;
    const rKnee = rightLeg.current?.userData.knee as Group | undefined;
    const walkKnee = moving ? Math.max(0, -Math.sin(t * speed)) * (locomotion === "run" ? 0.8 : 0.45) : 0;
    if (lKnee) lKnee.rotation.x = seatedKnee + (moving ? walkKnee : 0);
    if (rKnee) rKnee.rotation.x = seatedKnee + (moving ? Math.max(0, Math.sin(t * speed)) * (locomotion === "run" ? 0.8 : 0.45) : 0);
  });

  useEffect(() => {
    // ensure knee refs exist after mount
    if (leftLeg.current) {
      leftLeg.current.userData.knee = leftLeg.current.children.find((c) => c.name === "knee") as Group | undefined;
    }
    if (rightLeg.current) {
      rightLeg.current.userData.knee = rightLeg.current.children.find((c) => c.name === "knee") as Group | undefined;
    }
  });

  const torsoW = 0.42 * body.torsoScale;
  const torsoD = 0.24 * body.torsoScale;
  const hipW = torsoW * 0.92;
  const armX = torsoW / 2 + 0.09;
  const legX = hipW * 0.28;
  const legH = 0.72 * body.legScale;
  const upperLegH = legH * 0.52;
  const lowerLegH = legH * 0.48;
  const skin = skinColor;
  const shirt = outfit.primary;
  const pants = outfit.secondary;
  const shoe = "#1f2937";

  const dead = pose === "dead";

  return (
    <group rotation={dead ? [Math.PI / 2, 0, 0] : [0, 0, 0]} position={dead ? [0, 0.18, 0] : [0, 0, 0]}>
      <group ref={hips} position={[0, 0.92, 0]}>
        {/* Hips / pelvis */}
        <mesh position={[0, -0.05, 0]} castShadow>
          <boxGeometry args={[hipW, 0.18, torsoD]} />
          <meshStandardMaterial color={pants} roughness={0.8} />
        </mesh>

        {/* Torso / shirt */}
        <mesh position={[0, 0.32, 0]} castShadow>
          <boxGeometry args={[torsoW, 0.56, torsoD]} />
          <meshStandardMaterial color={shirt} roughness={0.75} />
        </mesh>
        {/* Collar / chest detail */}
        <mesh position={[0, 0.54, -0.01]} castShadow>
          <boxGeometry args={[torsoW * 0.45, 0.1, torsoD + 0.02]} />
          <meshStandardMaterial color={pants} roughness={0.7} />
        </mesh>
        {/* Backpack */}
        {hasBackpack && !dead && (
          <group position={[0, 0.28, 0.2]}>
            <mesh castShadow>
              <boxGeometry args={[0.3, 0.38, 0.16]} />
              <meshStandardMaterial color="#7c3f1d" roughness={0.85} />
            </mesh>
            <mesh position={[0, 0.05, 0.09]} castShadow>
              <boxGeometry args={[0.2, 0.14, 0.04]} />
              <meshStandardMaterial color="#9a5b2e" roughness={0.85} />
            </mesh>
          </group>
        )}

        {/* Neck + Head */}
        <group ref={head} position={[0, 0.72, 0]}>
          <mesh position={[0, -0.06, 0]} castShadow>
            <cylinderGeometry args={[0.07, 0.09, 0.1, 10]} />
            <meshStandardMaterial color={skin} roughness={0.65} />
          </mesh>
          <mesh castShadow>
            <boxGeometry args={[0.3, 0.34, 0.28]} />
            <meshStandardMaterial color={skin} roughness={0.65} />
          </mesh>
          {/* Eyes */}
          <mesh position={[-0.06, 0.03, -0.145]}><boxGeometry args={[0.04, 0.035, 0.02]} /><meshStandardMaterial color="#111827" /></mesh>
          <mesh position={[0.06, 0.03, -0.145]}><boxGeometry args={[0.04, 0.035, 0.02]} /><meshStandardMaterial color="#111827" /></mesh>
          {/* Nose */}
          <mesh position={[0, -0.02, -0.15]}><boxGeometry args={[0.035, 0.05, 0.03]} /><meshStandardMaterial color={skin} roughness={0.7} /></mesh>
          <Hair hairstyleId={hairstyleId} />
          <Beard beardId={beardId} />
        </group>

        {/* Arms */}
        <group ref={leftArm} position={[-armX, 0.48, 0]}>
          <mesh position={[0, -0.18, 0]} castShadow>
            <boxGeometry args={[0.12, 0.34, 0.12]} />
            <meshStandardMaterial color={shirt} roughness={0.75} />
          </mesh>
          <mesh position={[0, -0.42, 0]} castShadow>
            <boxGeometry args={[0.1, 0.28, 0.1]} />
            <meshStandardMaterial color={skin} roughness={0.65} />
          </mesh>
          <mesh position={[0, -0.6, 0]} castShadow>
            <sphereGeometry args={[0.07, 8, 8]} />
            <meshStandardMaterial color={skin} roughness={0.65} />
          </mesh>
        </group>
        <group ref={rightArm} position={[armX, 0.48, 0]}>
          <mesh position={[0, -0.18, 0]} castShadow>
            <boxGeometry args={[0.12, 0.34, 0.12]} />
            <meshStandardMaterial color={shirt} roughness={0.75} />
          </mesh>
          <mesh position={[0, -0.42, 0]} castShadow>
            <boxGeometry args={[0.1, 0.28, 0.1]} />
            <meshStandardMaterial color={skin} roughness={0.65} />
          </mesh>
          <mesh position={[0, -0.6, 0]} castShadow>
            <sphereGeometry args={[0.07, 8, 8]} />
            <meshStandardMaterial color={skin} roughness={0.65} />
          </mesh>
        </group>

        {/* Legs (articulated with knee group) */}
        <group ref={leftLeg} position={[-legX, -0.14, 0]}>
          <mesh position={[0, -upperLegH / 2, 0]} castShadow>
            <boxGeometry args={[0.16, upperLegH, 0.16]} />
            <meshStandardMaterial color={pants} roughness={0.82} />
          </mesh>
          <group name="knee" position={[0, -upperLegH, 0]}>
            <mesh position={[0, -lowerLegH / 2, 0]} castShadow>
              <boxGeometry args={[0.13, lowerLegH, 0.14]} />
              <meshStandardMaterial color={pants} roughness={0.82} />
            </mesh>
            <mesh position={[0, -lowerLegH - 0.04, -0.03]} castShadow>
              <boxGeometry args={[0.15, 0.1, 0.28]} />
              <meshStandardMaterial color={shoe} roughness={0.7} />
            </mesh>
          </group>
        </group>
        <group ref={rightLeg} position={[legX, -0.14, 0]}>
          <mesh position={[0, -upperLegH / 2, 0]} castShadow>
            <boxGeometry args={[0.16, upperLegH, 0.16]} />
            <meshStandardMaterial color={pants} roughness={0.82} />
          </mesh>
          <group name="knee" position={[0, -upperLegH, 0]}>
            <mesh position={[0, -lowerLegH / 2, 0]} castShadow>
              <boxGeometry args={[0.13, lowerLegH, 0.14]} />
              <meshStandardMaterial color={pants} roughness={0.82} />
            </mesh>
            <mesh position={[0, -lowerLegH - 0.04, -0.03]} castShadow>
              <boxGeometry args={[0.15, 0.1, 0.28]} />
              <meshStandardMaterial color={shoe} roughness={0.7} />
            </mesh>
          </group>
        </group>
      </group>

      {/* Hand item */}
      {!dead && <HeldItem itemId={handItemId} />}

      {/* Name sprite */}
      <sprite position={[0, pose === "seated" ? 1.85 : dead ? 0.9 : 2.25, 0]} scale={[1.6, 0.4, 1]}>
        <spriteMaterial map={nameTex} transparent depthTest={false} />
      </sprite>
    </group>
  );
}
