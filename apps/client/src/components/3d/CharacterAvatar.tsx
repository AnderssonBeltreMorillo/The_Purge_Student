import { Component, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { CanvasTexture, SRGBColorSpace } from "three";
import { BODY_TYPE_OPTIONS, OUTFIT_OPTIONS } from "@purge/shared";
import { CharacterModelGltf, type CharacterAnimState } from "./CharacterModelGltf";

/** The bus seat cushion sits at y=0.38 and its backrest reaches ~1.14, so lift the GLB slightly. */
const GLB_SEATED_Y_OFFSET = 0.1;
/** Backpack hugs the torso back (model is flipped internally to face the avatar forward axis). */
const GLB_BACKPACK_POSITION: [number, number, number] = [0, 1.05, -0.17];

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
  const ctx = canvas.getContext("2d");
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
    <group position={[0.42, 0.75, -0.15]} rotation={[0.2, 0, 0.2]}>
      <mesh castShadow>
        <boxGeometry args={scale} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.15} />
      </mesh>
    </group>
  );
}

function GeometricAvatar({
  outfitId,
  bodyType,
  hairstyleId,
  skinColor,
  beardId,
  hasBackpack,
  handItemId,
  pose = "standing",
}: Omit<CharacterAvatarProps, "name" | "isLocal" | "locomotion" | "isAttacking">): React.JSX.Element {
  const outfit = OUTFIT_OPTIONS.find((o) => o.id === outfitId) ?? OUTFIT_OPTIONS[0];
  const body = BODY_TYPE_OPTIONS.find((b) => b.id === bodyType) ?? BODY_TYPE_OPTIONS[1];

  const dead = pose === "dead";
  const visualPose = dead ? "standing" : pose;
  const torsoW = 0.55 * body.torsoScale;
  const torsoH = 0.62;
  const hipY = visualPose === "seated" ? 0.55 : 0.75;
  const legH = 0.7 * body.legScale;
  const sitLegRot = visualPose === "seated" ? -Math.PI / 2 : 0;

  return (
    <group rotation={dead ? [Math.PI / 2, 0, 0] : [0, 0, 0]} position={dead ? [0, 0.15, 0] : [0, 0, 0]}>
      {/* Piernas */}
      <mesh position={[-0.14, visualPose === "seated" ? 0.35 : legH / 2, visualPose === "seated" ? 0.25 : 0]} rotation={[sitLegRot, 0, 0]} castShadow>
        <boxGeometry args={[0.16, legH, 0.16]} />
        <meshStandardMaterial color="#1f2937" />
      </mesh>
      <mesh position={[0.14, visualPose === "seated" ? 0.35 : legH / 2, visualPose === "seated" ? 0.25 : 0]} rotation={[sitLegRot, 0, 0]} castShadow>
        <boxGeometry args={[0.16, legH, 0.16]} />
        <meshStandardMaterial color="#1f2937" />
      </mesh>

      {/* Torso / ropa */}
      <mesh position={[0, hipY + torsoH / 2, 0]} castShadow>
        <boxGeometry args={[torsoW, torsoH, 0.28]} />
        <meshStandardMaterial color={outfit.primary} />
      </mesh>
      <mesh position={[0, hipY + torsoH / 2 + 0.05, -0.145]}>
        <boxGeometry args={[torsoW * 0.55, 0.18, 0.02]} />
        <meshStandardMaterial color={outfit.secondary} />
      </mesh>

      {/* Brazos */}
      <mesh position={[-(torsoW / 2 + 0.09), hipY + 0.28, 0]} castShadow>
        <boxGeometry args={[0.14, 0.55, 0.14]} />
        <meshStandardMaterial color={outfit.primary} />
      </mesh>
      <mesh position={[(torsoW / 2 + 0.09), hipY + 0.28, 0]} castShadow>
        <boxGeometry args={[0.14, 0.55, 0.14]} />
        <meshStandardMaterial color={outfit.primary} />
      </mesh>
      <mesh position={[-(torsoW / 2 + 0.09), hipY - 0.03, 0]} castShadow>
        <sphereGeometry args={[0.09, 10, 10]} />
        <meshStandardMaterial color={skinColor} />
      </mesh>
      <mesh position={[(torsoW / 2 + 0.09), hipY - 0.03, 0]} castShadow>
        <sphereGeometry args={[0.09, 10, 10]} />
        <meshStandardMaterial color={skinColor} />
      </mesh>

      {/* Cuello + cabeza */}
      <mesh position={[0, hipY + torsoH + 0.08, 0]} castShadow>
        <cylinderGeometry args={[0.08, 0.1, 0.12, 10]} />
        <meshStandardMaterial color={skinColor} />
      </mesh>
      <mesh position={[0, hipY + torsoH + 0.35, 0]} castShadow>
        <boxGeometry args={[0.34, 0.38, 0.3]} />
        <meshStandardMaterial color={skinColor} />
      </mesh>
      <mesh position={[-0.07, hipY + torsoH + 0.38, -0.16]}>
        <boxGeometry args={[0.04, 0.04, 0.02]} />
        <meshStandardMaterial color="#111827" />
      </mesh>
      <mesh position={[0.07, hipY + torsoH + 0.38, -0.16]}>
        <boxGeometry args={[0.04, 0.04, 0.02]} />
        <meshStandardMaterial color="#111827" />
      </mesh>

      {/* Cabello */}
      {hairstyleId !== "none" && (
        <mesh position={[0, hipY + torsoH + (hairstyleId === "curly" ? 0.58 : 0.56), hairstyleId === "ponytail" ? 0.05 : 0]} castShadow>
          <boxGeometry
            args={
              hairstyleId === "curly" ? [0.38, 0.2, 0.34] :
              hairstyleId === "ponytail" ? [0.34, 0.16, 0.36] :
              hairstyleId === "fade" ? [0.34, 0.12, 0.32] :
              [0.36, 0.18, 0.32]
            }
          />
          <meshStandardMaterial color="#2b1f1a" />
        </mesh>
      )}
      {hairstyleId === "ponytail" && (
        <mesh position={[0, hipY + torsoH + 0.35, 0.2]} castShadow>
          <boxGeometry args={[0.1, 0.28, 0.1]} />
          <meshStandardMaterial color="#2b1f1a" />
        </mesh>
      )}

      {/* Barba */}
      {beardId !== "none" && (
        <mesh position={[0, hipY + torsoH + (beardId === "full_beard" ? 0.2 : 0.24), -0.14]} castShadow>
          <boxGeometry args={[0.26, beardId === "stubble" ? 0.05 : beardId === "full_beard" ? 0.16 : 0.1, 0.08]} />
          <meshStandardMaterial color="#2b1f1a" />
        </mesh>
      )}

      {/* Mochila equipada */}
      {hasBackpack && (
        <group position={[0, hipY + torsoH / 2, 0.22]}>
          <mesh castShadow>
            <boxGeometry args={[0.32, 0.4, 0.18]} />
            <meshStandardMaterial color="#7c3f1d" />
          </mesh>
          <mesh position={[0, 0.05, 0.1]}>
            <boxGeometry args={[0.2, 0.16, 0.04]} />
            <meshStandardMaterial color="#9a5b2e" />
          </mesh>
        </group>
      )}

      <HeldItem itemId={handItemId} />
    </group>
  );
}

type AvatarErrorBoundaryProps = { fallback: ReactNode; children: ReactNode };
type AvatarErrorBoundaryState = { hasError: boolean };

class AvatarErrorBoundary extends Component<AvatarErrorBoundaryProps, AvatarErrorBoundaryState> {
  public override state: AvatarErrorBoundaryState = { hasError: false };
  public static getDerivedStateFromError(): AvatarErrorBoundaryState {
    return { hasError: true };
  }
  public override render(): ReactNode {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

let modelAvailabilityPromise: Promise<boolean> | null = null;
function getModelAvailability(): Promise<boolean> {
  if (modelAvailabilityPromise) return modelAvailabilityPromise;
  modelAvailabilityPromise = (async () => {
    try {
      const res = await fetch("/models/character.glb", { method: "HEAD" });
      if (!res.ok) return false;
      const contentType = res.headers.get("content-type") ?? "";
      // Avoid false-positive HTML fallback from dev server.
      if (contentType.includes("text/html")) return false;
      return true;
    } catch {
      return false;
    }
  })();
  return modelAvailabilityPromise;
}

function resolveAnimState(props: Pick<CharacterAvatarProps, "pose" | "locomotion" | "isAttacking">): CharacterAnimState {
  if (props.pose === "dead") return "dead";
  if (props.pose === "seated") return "sit";
  if (props.isAttacking) return "attack";
  if (props.locomotion === "run" || props.locomotion === "walk") return "run";
  return "idle";
}

export function CharacterAvatar(props: CharacterAvatarProps): React.JSX.Element {
  const { name, isLocal = false, pose = "standing" } = props;
  const nameTex = useMemo(() => makeNameTexture(name, isLocal), [name, isLocal]);
  const outfit = OUTFIT_OPTIONS.find((o) => o.id === props.outfitId) ?? OUTFIT_OPTIONS[0];
  const [modelAvailable, setModelAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    void getModelAvailability().then((ok) => {
      if (mounted) setModelAvailable(ok);
    });
    return () => { mounted = false; };
  }, []);

  const fallback = (
    <GeometricAvatar
      outfitId={props.outfitId}
      bodyType={props.bodyType}
      hairstyleId={props.hairstyleId}
      skinColor={props.skinColor}
      beardId={props.beardId}
      hasBackpack={props.hasBackpack}
      handItemId={props.handItemId}
      pose={pose}
    />
  );

  const showGlb = modelAvailable === true;
  const anim = resolveAnimState(props);

  return (
    <group>
      {showGlb ? (
        <AvatarErrorBoundary fallback={fallback}>
          <Suspense fallback={fallback}>
            <group position={pose === "seated" ? [0, GLB_SEATED_Y_OFFSET, 0] : [0, 0, 0]}>
              <CharacterModelGltf anim={anim} accentColor={outfit.primary} />
              {/* Backpack attached to the model back, not floating beside the body. */}
              {pose !== "dead" && props.hasBackpack && (
                <group position={GLB_BACKPACK_POSITION}>
                  <mesh castShadow receiveShadow>
                    <boxGeometry args={[0.3, 0.38, 0.14]} />
                    <meshStandardMaterial color="#7c3f1d" roughness={0.8} />
                  </mesh>
                  <mesh position={[0, 0.06, 0.08]} castShadow>
                    <boxGeometry args={[0.22, 0.16, 0.04]} />
                    <meshStandardMaterial color="#9a5b2e" roughness={0.8} />
                  </mesh>
                </group>
              )}
              {pose !== "dead" && props.handItemId ? <HeldItem itemId={props.handItemId} /> : null}
            </group>
          </Suspense>
        </AvatarErrorBoundary>
      ) : (
        fallback
      )}

      {/* Etiqueta nombre (siempre visible) */}
      <sprite position={[0, (pose === "seated" ? 1.95 : pose === "dead" ? 0.8 : 2.25), 0]} scale={[1.6, 0.4, 1]}>
        <spriteMaterial map={nameTex} transparent depthTest={false} />
      </sprite>
    </group>
  );
}
