import { useFrame } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef } from "react";
import { CanvasTexture, Group, MathUtils, SRGBColorSpace, Vector3 } from "three";
import { ATTACK_ANIMATION_MS, BODY_TYPE_OPTIONS, OUTFIT_OPTIONS, type AnimState } from "@purge/shared";
import { bake, PaintedMesh, useOwnedGeometry } from "./LowPoly";
import { ItemModel } from "./ItemModel";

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
  readonly pose?: "standing" | "seated" | "dead";
  readonly locomotion?: "idle" | "walk" | "run";
  readonly isAttacking?: boolean;
  readonly animState?: AnimState;
}

function NameBadge({ name, local, height }: { name: string; local: boolean; height: number }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 384;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = local ? "#07cab0" : "#102340e6";
      ctx.beginPath();
      ctx.roundRect(0, 0, 384, 72, 24);
      ctx.fill();
      ctx.fillStyle = local ? "#082538" : "#ffffff";
      ctx.font = "bold 40px Arial";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(name, 192, 38, 350);
    }
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    return tex;
  }, [local, name]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <sprite position={[0, height, 0]} scale={[0.86, 0.161, 1]}>
      <spriteMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </sprite>
  );
}

const HAIR = "#241d24";
const HAIR_LIGHT = "#412c2b";
const INK = "#162039";
const SNOW = "#edf5ff";

function makeHead(skin: string, hair: string, beard: string) {
  return bake((m) => {
    m.contour(skin, [
      [-0.15, 0.072, 0.103], [-0.107, 0.126, 0.129], [-0.014, 0.148, 0.152],
      [0.088, 0.144, 0.153], [0.145, 0.114, 0.115], [0.173, 0.052, 0.057],
    ], 10);
    for (const s of [-1, 1]) {
      m.orb(skin, [s * 0.143, -0.021, 0.015], [0.061, 0.091, 0.06]);
      m.orb(INK, [s * 0.056, -0.009, -0.14], [0.036, 0.054, 0.024]);
      m.box(HAIR, [s * 0.058, 0.026, -0.142], [0.057, 0.012, 0.012], [0, -s * 0.47, s * 0.11]);
    }
    m.orb(skin, [0, -0.041, -0.147], [0.032, 0.037, 0.035]);
    m.box("#773c37", [0, -0.079, -0.138], [0.057, 0.009, 0.008]);
    if (beard !== "none") {
      const length = beard === "full_beard" ? 0.211 : beard === "short_beard" ? 0.172 : 0.149;
      const color = beard === "stubble" ? "#62463c" : HAIR;
      m.contour(color, [[-length, 0.077, 0.109], [-0.118, 0.13, 0.148], [-0.099, 0.136, 0.139]]);
      for (const s of [-1, 1]) m.orb(color, [s * 0.106, -0.082, -0.07], [0.07, 0.134, 0.113]);
    }
    if (hair === "none") return;
    m.contour(HAIR, [[hair === "fade" ? 0.091 : 0.053, 0.154, 0.164], [0.135, 0.159, 0.164], [0.19, 0.1, 0.099]]);
    m.orb(HAIR, [0, 0.054, 0.084], [0.338, 0.243, 0.206]);
    if (hair === "curly") {
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        m.orb(i % 2 ? HAIR_LIGHT : HAIR, [Math.sin(angle) * 0.116, 0.13, Math.cos(angle) * 0.117], [0.181, 0.199, 0.181]);
      }
      m.orb(HAIR, [0, 0.178, 0], [0.266, 0.187, 0.266]);
    } else if (hair === "ponytail") {
      m.orb("#08c8b1", [0, 0.067, 0.173], [0.139, 0.139, 0.106]);
      m.orb(HAIR, [0, -0.079, 0.217], [0.155, 0.395, 0.161], [-0.26, 0, 0]);
    } else if (hair === "short") {
      m.orb(HAIR_LIGHT, [-0.023, 0.135, -0.094], [0.327, 0.187, 0.193], [0, 0.1, 0.25]);
      m.orb(HAIR, [0.091, 0.097, -0.118], [0.138, 0.156, 0.13]);
    }
  });
}

function makeTorso(outfit: typeof OUTFIT_OPTIONS[number], skin: string, backpack: boolean) {
  const { primary, secondary, id } = outfit;
  return bake((m) => {
    m.contour(INK, [[-0.09, 0.164, 0.109], [0.016, 0.192, 0.125], [0.086, 0.162, 0.105]]);
    m.contour(primary, [
      [id === "lab_coat" ? -0.105 : 0.028, 0.195, 0.137], [0.18, 0.17, 0.117],
      [0.364, 0.221, 0.139], [0.459, 0.226, 0.119], [0.519, 0.124, 0.097],
    ]);
    m.tube(skin, [0, 0.542, 0], 0.076, 0.084, 0.134);
    m.tube(secondary, [0, 0.514, 0], 0.098, 0.119, 0.032);
    if (id === "casual_hoodie") {
      m.orb(secondary, [0, 0.429, 0.107], [0.346, 0.29, 0.216]);
      for (const s of [-1, 1]) m.box(SNOW, [s * 0.045, 0.415, -0.125], [0.009, 0.148, 0.01]);
    } else if (id === "streetwear") {
      m.box(secondary, [0, 0.297, 0.128], [0.238, 0.065, 0.022], [0, 0, -0.26]);
      m.box(secondary, [0, 0.297, -0.128], [0.238, 0.065, 0.022], [0, 0, 0.26]);
    } else {
      for (const s of [-1, 1]) {
        m.box(secondary, [s * 0.041, 0.434, -0.127], [0.021, 0.16, 0.012], [0, 0, -s * 0.49]);
        m.box(secondary, [s * 0.072, 0.358, 0.128], [0.102, 0.018, 0.009], [0, 0, -s * 0.19]);
      }
      m.box(SNOW, [0, 0.307, -0.133], [0.07, 0.103, 0.012]);
      m.box("#049bce", [0, 0.32, -0.141], [0.049, 0.036, 0.007]);
    }
    if (backpack) {
      for (const s of [-1, 1]) {
        m.box(INK, [s * 0.146, 0.33, -0.094], [0.053, 0.355, 0.047], [0, 0, -s * 0.077]);
        m.box(INK, [s * 0.146, 0.483, 0.01], [0.054, 0.046, 0.221]);
      }
    }
  });
}

const thigh = bake((m) => m.contour("#263551", [[-0.417, 0.074, 0.084], [-0.173, 0.092, 0.104], [0, 0.102, 0.106]]));
const shin = bake((m) => {
  m.contour(INK, [[-0.382, 0.061, 0.06], [-0.112, 0.079, 0.089], [0.019, 0.073, 0.082]]);
  m.orb("#273651", [0, -0.408, -0.041], [0.19, 0.176, 0.32]);
  m.box(SNOW, [0, -0.457, -0.042], [0.149, 0.037, 0.26]);
  m.box("#36bed3", [0, -0.399, 0.078], [0.091, 0.046, 0.013]);
});

const SIDES = [-1, 1] as const;

export const CharacterAvatar = memo(function CharacterAvatar({
  name, isLocal = false, outfitId, bodyType, hairstyleId, skinColor, beardId, hasBackpack, handItemId,
  pose = "standing", locomotion = "idle", isAttacking = false, animState,
}: CharacterAvatarProps) {
  const action = animState ?? (pose !== "standing" ? pose : isAttacking ? "attack" : locomotion);
  const seated = action === "seated";
  const dead = action === "dead";
  const outfit = OUTFIT_OPTIONS.find((o) => o.id === outfitId) ?? OUTFIT_OPTIONS[0];
  const body = BODY_TYPE_OPTIONS.find((b) => b.id === bodyType) ?? BODY_TYPE_OPTIONS[1];
  const face = useOwnedGeometry(useMemo(() => makeHead(skinColor, hairstyleId, beardId), [skinColor, hairstyleId, beardId]));
  const shirt = useOwnedGeometry(useMemo(() => makeTorso(outfit, skinColor, hasBackpack), [outfit, skinColor, hasBackpack]));
  const sleeve = useOwnedGeometry(useMemo(() => bake((m) => {
    m.contour(outfit.primary, [[-0.295, 0.064, 0.068], [-0.069, 0.088, 0.09], [0.025, 0.081, 0.084], [0.059, 0.043, 0.046]]);
    m.tube(outfit.secondary, [0, -0.263, 0], 0.072, 0.071, 0.03);
  }), [outfit]));
  const forearm = useOwnedGeometry(useMemo(() => bake((m) => {
    m.contour(outfit.id === "lab_coat" ? outfit.primary : skinColor, [[-0.263, 0.045, 0.046], [-0.061, 0.063, 0.066], [0.022, 0.059, 0.062]]);
    m.tube(INK, [0, -0.227, 0], 0.054, 0.054, 0.029);
    m.orb(skinColor, [0, -0.299, 0], [0.131, 0.176, 0.141]);
  }), [outfit, skinColor]));

  const hips = useRef<Group>(null);
  const chest = useRef<Group>(null);
  const head = useRef<Group>(null);
  const arms = useRef<Group[]>([]);
  const elbows = useRef<Group[]>([]);
  const legs = useRef<Group[]>([]);
  const knees = useRef<Group[]>([]);
  const stride = useRef(0);
  const attack = useRef(0);
  const collapse = useRef(0);
  const standingHeight = body.legScale * 0.88;
  const world = useMemo(() => new Vector3(), []);

  useFrame(({ clock, camera }, dt) => {
    const base = hips.current;
    if (!base || !head.current || !chest.current) return;
    const t = clock.elapsedTime;
    const running = action === "run";
    const moving = action === "walk" || running;
    if (moving) stride.current += dt * (running ? 11 : 7.4);
    attack.current = action === "attack" ? Math.min(1, attack.current + dt * 1000 / ATTACK_ANIMATION_MS) : 0;
    const strike = Math.sin(Math.PI * Math.sqrt(attack.current));
    const cycle = moving ? Math.sin(stride.current) : 0;
    const swing = cycle * (running ? 0.77 : 0.48);
    const healing = action === "heal";
    const breath = Math.sin(t * 2.5) * 0.008;
    if (dead) {
      collapse.current = MathUtils.damp(collapse.current, 1, 9, dt);
      base.rotation.x = collapse.current * Math.PI / 2;
      base.position.y = MathUtils.lerp(standingHeight, 0.186, collapse.current);
      if (collapse.current > 0.999) return;
    } else {
      base.position.y = seated ? 0.567 : standingHeight + breath + Math.abs(cycle) * 0.04;
    }
    if (!isLocal && !seated && !dead && base.getWorldPosition(world).distanceToSquared(camera.position) > 32 ** 2) return;
    const damp = (initial: number, goal: number) => MathUtils.damp(initial, goal, 24, dt);
    chest.current.rotation.x = damp(chest.current.rotation.x, healing || running ? -0.19 : seated ? -0.065 : -0.1 * strike);
    chest.current.rotation.y = damp(chest.current.rotation.y, 0.52 * strike - swing * 0.19);
    head.current.rotation.x = damp(head.current.rotation.x, healing ? -0.37 : running ? 0.13 : 0);
    head.current.rotation.y = dead ? 0.4 : Math.sin(t * 0.84) * 0.056 - 0.32 * strike;
    SIDES.forEach((side, i) => {
      const right = side === 1;
      const leg = legs.current[i], knee = knees.current[i], arm = arms.current[i], elbow = elbows.current[i];
      const bend = Math.max(0, -side * cycle) * (running ? 1.03 : 0.53);
      leg.rotation.x = damp(leg.rotation.x, seated ? 1.57 : swing * side + bend * 0.47);
      knee.rotation.x = damp(knee.rotation.x, seated ? -1.57 : -bend);
      const pump = running ? 0.93 : 0.24;
      arm.rotation.x = damp(arm.rotation.x, seated ? 0.3 : healing ? 0.64 + side * Math.sin(t * 7) * 0.1
        : right && strike > 0 ? strike * 1.94 : -swing * side + breath * 3);
      arm.rotation.z = damp(arm.rotation.z, side * (dead ? 0.64 : healing ? -0.35 : 0.103));
      elbow.rotation.x = damp(elbow.rotation.x, seated ? 1.03 : healing ? 1.61 : dead ? 0.19 : right && handItemId ? 0.65 : pump);
    });
  });

  return (
    <group>
      <group ref={hips} position={[0, seated ? 0.567 : standingHeight, 0]}>
        <group ref={chest}>
          <group scale={[body.torsoScale, 1, body.torsoScale]}>
            <PaintedMesh geometry={shirt} />
          </group>
          {hasBackpack && !dead && (
            <group position={[0, 0.277, 0.221]}>
              <ItemModel itemId="BACKPACK" />
            </group>
          )}
          <group ref={head} position={[0, 0.725, -0.017]}>
            <PaintedMesh geometry={face} />
          </group>
          {SIDES.map((side, i) => (
            <group key={side} ref={(node) => { if (node) arms.current[i] = node; }} position={[side * 0.228 * body.torsoScale, 0.434, 0]}>
              <PaintedMesh geometry={sleeve} />
              <group ref={(node) => { if (node) elbows.current[i] = node; }} position={[0, -0.283, 0]}>
                <PaintedMesh geometry={forearm} />
                {side === 1 && !dead && (
                  <group position={[0.043, -0.311, -0.083]} rotation={[-0.92, 0, -0.33]} scale={0.78}>
                    <ItemModel itemId={action === "heal" ? "MEDKIT" : handItemId} />
                  </group>
                )}
              </group>
            </group>
          ))}
        </group>
        {SIDES.map((side, i) => (
          <group key={side} ref={(node) => { if (node) legs.current[i] = node; }}
            position={[side * 0.102 * body.torsoScale, 0, 0]} scale={body.legScale} rotation={[seated ? 1.57 : 0, 0, side * 0.035]}>
            <PaintedMesh geometry={thigh} />
            <group ref={(node) => { if (node) knees.current[i] = node; }} position={[0, -0.405, 0]} rotation={[seated ? -1.57 : 0, 0, 0]}>
              <PaintedMesh geometry={shin} />
            </group>
          </group>
        ))}
      </group>
      {!dead && name && (seated || !isLocal) && (
        <NameBadge local={isLocal} name={name} height={seated ? 1.694 : 2.025} />
      )}
    </group>
  );
});
