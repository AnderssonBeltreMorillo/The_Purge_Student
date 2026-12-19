import { createPortal, useFrame, useLoader } from "@react-three/fiber";
import { Component, memo, Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import {
  AnimationMixer, CanvasTexture, LoopOnce, LoopRepeat, SkinnedMesh, Sprite, SRGBColorSpace, Vector3,
  type AnimationAction, type Object3D, type Skeleton,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  ATTACK_ANIMATION_MS, DEFAULT_CHARACTER_APPEARANCE, MEDKIT_USE_MS, NPC_ANIMATIONS_URL,
  npcModelUrl, type AnimState, type NpcModel,
} from "@purge/shared";
import { CharacterAvatar } from "./CharacterAvatar";
import { ItemModel } from "./ItemModel";

const colors = {
  Aliado: "#55f0be", Hostil: "#ff8d78", Reclutable: "#ffda74",
  Chofer: "#7bdcff", "Caído": "#c1c8d6",
} as const;
type Status = keyof typeof colors;
interface Props {
  model: NpcModel;
  name: string;
  status: Status;
  state: AnimState;
  hp?: number;
  maxHp?: number;
  grounded?: boolean;
  item?: string;
  attackAt?: number;
}

function makePlate({ name, status, hp, maxHp }: Props) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = "bold 42px Arial, sans-serif";
  ctx.font = font;
  canvas.width = Math.max(290, Math.ceil(ctx.measureText(name).width) + 56);
  canvas.height = hp === undefined ? 100 : 116;
  const w = canvas.width, accent = colors[status];
  ctx.fillStyle = "#08192aed";
  ctx.beginPath();
  ctx.roundRect(0, 0, w, canvas.height, 21);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = font;
  ctx.fillText(name, w / 2, 47);
  ctx.fillStyle = accent;
  ctx.font = "bold 28px Arial, sans-serif";
  ctx.fillText(status === "Chofer" ? "NPC - CHOFER" : "NPC - " + status.toUpperCase(), w / 2, 83);
  if (hp !== undefined && maxHp) {
    ctx.fillStyle = "#3b5063";
    ctx.fillRect(22, 96, w - 44, 8);
    ctx.fillStyle = accent;
    ctx.fillRect(22, 96, (w - 44) * hp / maxHp, 8);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function Nameplate({ props, head }: { props: Props; head: React.RefObject<Object3D | null> }) {
  const { name, status, hp, maxHp } = props;
  const texture = useMemo(() => makePlate(props), [name, status, hp, maxHp]);
  const sprite = useRef<Sprite>(null);
  const point = useMemo(() => new Vector3(), []);
  useEffect(() => () => texture.dispose(), [texture]);
  useFrame(({ camera }) => {
    const label = sprite.current;
    if (!label?.parent) return;
    if (head.current) {
      head.current.getWorldPosition(point);
      label.position.copy(label.parent.worldToLocal(point));
      label.position.y += status === "Caído" ? 0.23 : 0.38;
    } else {
      label.position.set(0, props.state === "seated" ? 1.5 : 1.95, 0);
    }
    const distance = camera.position.distanceTo(label.getWorldPosition(point));
    const h = Math.min(0.84, Math.max(0.22, distance * 0.05));
    label.scale.set(h * texture.image.width / texture.image.height, h, 1);
  });
  return (
    <sprite ref={sprite} center={[0.5, 0]}>
      <spriteMaterial map={texture} transparent depthWrite={false} toneMapped={false} fog={false} />
    </sprite>
  );
}

// Solo se clonan los huesos y el estado de animacion. Las mallas y los
// materiales del cargador se comparten, incluso entre cadaver y reanimado.
function Rig({ props, head }: { props: Props; head: React.RefObject<Object3D | null> }) {
  const model = useLoader(GLTFLoader, npcModelUrl(props.model));
  const library = useLoader(GLTFLoader, NPC_ANIMATIONS_URL);
  const instance = useMemo(() => {
    const root = clone(model.scene);
    const skeletons = new Set<Skeleton>();
    root.traverse((node) => {
      if (node instanceof SkinnedMesh) skeletons.add(node.skeleton);
    });
    const hand = root.getObjectByName("RightHand")!;
    const hips = root.getObjectByName("Hips")!;
    const mixer = new AnimationMixer(root);
    return {
      root, skeletons, hand, hips, mixer, head: root.getObjectByName("Head")!,
      gripScale: 0.82 / hand.getWorldScale(new Vector3()).x,
      hipRest: hips.position.z,
      current: null as AnimationAction | null,
      previous: null as Props | null,
      alternate: false, elapsed: 0,
    };
  }, [model]);
  useEffect(() => {
    head.current = instance.head;
    return () => {
      head.current = null;
      instance.mixer.stopAllAction().uncacheRoot(instance.root);
      instance.skeletons.forEach((skeleton) => skeleton.dispose());
      instance.current = null;
      instance.previous = null;
    };
  }, [head, instance]);

  function play(name: string, duration?: number) {
    const clip = library.animations.find((c) => c.name === name)!;
    const action = instance.mixer.clipAction(clip);
    const once = duration !== undefined || name === "Dying";
    if (instance.current === action && !once) return;
    const blend = instance.current && instance.current !== action;
    if (blend) instance.current?.fadeOut(0.1);
    action.reset().setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity);
    action.clampWhenFinished = once;
    action.setDuration(duration ?? clip.duration);
    if (blend) action.fadeIn(0.1);
    instance.current = action.play();
  }

  const point = useMemo(() => new Vector3(), []);
  useFrame(({ camera }, dt) => {
    const { root, mixer, hips, previous, current } = instance;
    if (props.state === "dead" && current?.paused) return;
    instance.elapsed += dt;
    // Throttle distant skeletons, not their authoritative transforms or labels.
    const far = root.getWorldPosition(point).distanceToSquared(camera.position) > 20 ** 2;
    if (previous === props && far && instance.elapsed < 1 / 12) return;
    const attacking = props.state === "attack";
    const attack = attacking && (previous?.state !== "attack" || previous.attackAt !== props.attackAt);
    const swing = ATTACK_ANIMATION_MS / 1000;
    if (props.state === "dead") {
      if (!current) play("Dying");
    } else if (attack) {
      instance.alternate = !instance.alternate;
      play(!props.grounded ? "Jump_Attack" : previous?.item && !props.item ? "Throw"
        : instance.alternate ? "Melee_Attack" : "Melee_Attack_2", swing * 1.5);
    } else if (previous?.hp !== undefined && props.hp !== undefined && props.hp < previous.hp) {
      play("Hit_Reaction", swing);
    } else if (props.state === "heal" && previous?.state !== "heal") {
      play("Pick_Up", MEDKIT_USE_MS / 1000);
    } else if (previous && !previous.item && props.item && props.state !== "seated") {
      play("Pick_Up", swing * 2);
    } else if (!current?.clampWhenFinished || current.paused || previous?.state === "heal" && props.state !== "heal") {
      play(props.state === "seated" ? "Sitting_Idle" : props.grounded === false ? "Jump"
        : props.state === "run" ? "Running" : props.state === "walk" ? "Walking" : "Idle");
    }
    instance.previous = props;
    mixer.update(instance.elapsed);
    instance.elapsed = 0;
    // El Rig de estos GLB gira +90° sobre X: XY local = XZ del campus.
    // La trayectoria es de Colyseus; conservar el cabeceo y la caida, no el avance del clip.
    hips.position.x = hips.position.y = 0;
    if (props.grounded === false) hips.position.z = instance.hipRest;
  });

  return (
    <>
      <primitive object={instance.root} rotation-y={Math.PI} dispose={null} />
      {props.item && createPortal(
        <group position={[0, 7, 0]} rotation={[0, 0, -1.85]} scale={instance.gripScale}>
          <ItemModel itemId={props.item} />
        </group>, instance.hand,
      )}
    </>
  );
}

class ModelBoundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export const NpcAvatar = memo(function NpcAvatar(props: Props) {
  const head = useRef<Object3D | null>(null);
  const fallback = <CharacterAvatar {...DEFAULT_CHARACTER_APPEARANCE} animState={props.state}
    name="" hasBackpack={false} handItemId={props.item ?? ""} />;
  return (
    <group name={"NPC_" + props.model}>
      <ModelBoundary fallback={fallback}>
        <Suspense fallback={fallback}>
          <Rig props={props} head={head} />
        </Suspense>
      </ModelBoundary>
      <Nameplate props={props} head={head} />
    </group>
  );
});
