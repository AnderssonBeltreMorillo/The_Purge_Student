import { useFrame } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef } from "react";
import { CanvasTexture, Sprite, SRGBColorSpace, Vector3, type Object3D } from "three";
import type { AnimState, NpcModel } from "@purge/shared";
import { MixamoAvatar } from "./MixamoAvatar";

const colors = {
  Aliado: "#55f0be", Rival: "#ff5c39", Hostil: "#ff8d78", Reclutable: "#ffda74",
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
  comboStep?: number;
  heavyHit?: boolean;
  lastHitAt?: number;
  diedMoving?: boolean;
}

function makePlate({ name, status, hp, maxHp }: Props) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = "bold 30px Arial, sans-serif";
  ctx.font = font;
  canvas.width = Math.max(196, Math.ceil(ctx.measureText(name).width) + 32);
  canvas.height = hp === undefined ? 68 : 80;
  const w = canvas.width, accent = colors[status];
  ctx.fillStyle = "#08192ae6";
  ctx.beginPath();
  ctx.roundRect(0, 0, w, canvas.height, 14);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = font;
  ctx.fillText(name, w / 2, 32);
  ctx.fillStyle = accent;
  ctx.font = "bold 20px Arial, sans-serif";
  ctx.fillText(status === "Chofer" ? "NPC - CHOFER" : "NPC - " + status.toUpperCase(), w / 2, 56);
  if (hp !== undefined && maxHp) {
    ctx.fillStyle = "#3b5063";
    ctx.fillRect(16, 66, w - 32, 6);
    ctx.fillStyle = accent;
    ctx.fillRect(16, 66, (w - 32) * hp / maxHp, 6);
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
  const corpsePlacedRef = useRef(false);
  const elapsedRef = useRef(0);
  useEffect(() => {
    corpsePlacedRef.current = false;
  }, [status]);
  useEffect(() => () => texture.dispose(), [texture]);
  useFrame(({ camera }, dt) => {
    const label = sprite.current;
    if (!label?.parent) return;
    const isCorpse = status === "Caído";
    if (isCorpse && corpsePlacedRef.current) {
      elapsedRef.current += dt;
      if (elapsedRef.current < 0.35) return;
      elapsedRef.current = 0;
      const distance = camera.position.distanceTo(label.getWorldPosition(point));
      const h = Math.min(0.56, Math.max(0.15, distance * 0.033));
      label.scale.set(h * texture.image.width / texture.image.height, h, 1);
      return;
    }
    if (head.current) {
      head.current.getWorldPosition(point);
      label.position.copy(label.parent.worldToLocal(point));
      label.position.y += isCorpse ? 0.18 : 0.30;
      if (isCorpse) corpsePlacedRef.current = true;
    } else {
      label.position.set(0, props.state === "seated" ? 1.45 : 1.9, 0);
    }
    const distance = camera.position.distanceTo(label.getWorldPosition(point));
    const h = Math.min(0.56, Math.max(0.15, distance * 0.033));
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
        comboStep={props.comboStep}
        heavyHit={props.heavyHit}
        lastHitAt={props.lastHitAt}
        diedMoving={props.diedMoving}
        disableClothingTint
        headRef={head}
      />
      <Nameplate props={props} head={head} />
    </group>
  );
});
