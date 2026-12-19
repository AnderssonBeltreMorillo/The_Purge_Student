import { useFrame } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef } from "react";
import { CanvasTexture, Sprite, SRGBColorSpace, Vector3, type Object3D } from "three";
import type { AnimState, NpcModel } from "@purge/shared";
import { MixamoAvatar } from "./MixamoAvatar";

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

export const NpcAvatar = memo(function NpcAvatar(props: Props) {
  const head = useRef<Object3D | null>(null);
  return (
    <group name={"NPC_" + props.model}>
      <MixamoAvatar
        model={props.model}
        state={props.state}
        hp={props.hp}
        maxHp={props.maxHp}
        grounded={props.grounded}
        item={props.item}
        attackAt={props.attackAt}
        disableClothingTint
        headRef={head}
      />
      <Nameplate props={props} head={head} />
    </group>
  );
});
