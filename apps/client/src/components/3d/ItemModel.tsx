import { memo } from "react";
import { BackSide, TorusGeometry, type BufferGeometry } from "three";
import { isItemId, type ItemId } from "@purge/shared";
import { bake, PaintedMesh, type ModelBuilder } from "./LowPoly";

const dark = "#14243b";
const steel = "#aac3d4";
const white = "#f4fafb";
const gold = "#ffac1f";
const blue = "#126dbe";
const horizontal: [number, number, number] = [Math.PI / 2, 0, 0];
const sides = [-1, 1];

function drawItem(m: ModelBuilder, id: ItemId): void {
  switch (id) {
    case "STONE":
      m.orb("#858098", [0, 0, 0], [0.28, 0.23, 0.24], [0.4, 0.3, 0.2]);
      break;
    case "ETHERNET_CABLE":
      for (const s of sides) {
        m.shape(new TorusGeometry(0.146, 0.014, 4, 12), "#12c786", [0, 0, s * 0.015], [1, 1, 1]);
        m.box("#12c786", [s * 0.14, s * 0.096, 0], [0.028, 0.2, 0.028]);
        m.box(white, [s * 0.14, s * 0.21, 0], [0.056, 0.07, 0.04]);
        m.box(gold, [s * 0.14, s * 0.228, 0], [0.036, 0.023, 0.048]);
      }
      break;
    case "BOOK":
      m.box("#fff0cb", [0, 0, 0], [0.23, 0.31, 0.05]);
      for (const s of sides) {
        m.box(blue, [0, 0, s * 0.031], [0.25, 0.33, 0.014]);
        m.box(white, [0.02, 0.068, s * 0.039], [0.14, 0.032, 0.005]);
      }
      m.box(gold, [-0.108, 0, 0], [0.041, 0.33, 0.078]);
      break;
    case "KEYBOARD":
      m.box(dark, [0, 0, 0], [0.49, 0.19, 0.045]);
      for (let i = 0; i < 4; i++) {
        m.box(i === 3 ? "#6ecbe1" : steel, [0, 0.063 - 0.042 * i, 0.026], [i === 3 ? 0.22 : 0.45, 0.029, 0.014]);
      }
      break;
    case "PHOTO_CAMERA":
      m.box(dark, [0, 0, 0], [0.3, 0.18, 0.12]);
      m.box(steel, [0, 0.085, 0], [0.3, 0.032, 0.12]);
      m.box(dark, [0, 0.115, 0], [0.11, 0.05, 0.08]);
      m.tube(dark, [0, 0, 0.103], 0.08, 0.08, 0.11, horizontal);
      m.tube("#2fbde2", [0, 0, 0.16], 0.057, 0.057, 0.012, horizontal);
      break;
    case "MECHATRONICS_TOOLS":
      m.tube(gold, [0.096, -0.07, 0], 0.037, 0.037, 0.21);
      m.tube(steel, [0.096, 0.105, 0], 0.01, 0.013, 0.15);
      m.box(steel, [-0.046, -0.035, 0], [0.063, 0.38, 0.039]);
      for (const s of sides) m.box(steel, [-0.046 + 0.06 * s, 0.155, 0], [0.05, 0.125, 0.04], [0, 0, -s * 0.35]);
      break;
    case "MEDKIT":
      m.box("#ec3245", [0, 0, 0], [0.37, 0.26, 0.18]);
      m.box(dark, [0, 0.15, 0], [0.16, 0.05, 0.04]);
      m.box("#ef5560", [0, 0, 0], [0.38, 0.038, 0.182]);
      for (const s of sides) {
        m.box(white, [0, 0, 0.094 * s], [0.158, 0.05, 0.012]);
        m.box(white, [0, 0, 0.094 * s], [0.05, 0.158, 0.012]);
      }
      break;
    case "BACKPACK":
      m.contour("#18466a", [[-0.225, 0.167, 0.094], [-0.17, 0.201, 0.115], [0.14, 0.2, 0.11], [0.225, 0.136, 0.082]]);
      m.box(dark, [0, 0.234, 0], [0.126, 0.055, 0.038]);
      m.box("#246082", [0, -0.062, 0.113], [0.273, 0.209, 0.082]);
      m.box(gold, [0, -0.008, 0.157], [0.269, 0.023, 0.01]);
      m.box(white, [0, 0.117, 0.107], [0.091, 0.053, 0.018]);
      for (const s of sides) m.box(dark, [s * 0.112, 0, -0.096], [0.047, 0.41, 0.082]);
      break;
    case "MOP":
    case "BROOM":
      m.tube(id === "BROOM" ? "#b77948" : steel, [0, 0, 0], 0.023, 0.023, 1.18);
      m.tube(dark, [0, -0.55, 0], 0.031, 0.031, 0.18);
      if (id === "BROOM") {
        m.box(gold, [0, 0.55, 0], [0.4, 0.058, 0.11]);
        m.box("#e58325", [0, 0.634, 0], [0.393, 0.12, 0.105]);
      } else {
        m.tube(blue, [0, 0.56, 0], 0.095, 0.034, 0.08);
        m.tube(white, [0, 0.67, 0], 0.157, 0.09, 0.14);
      }
      break;
    case "SMALL_TRASH_CAN":
      m.tube("#227e6e", [0, 0, 0], 0.221, 0.154, 0.442);
      m.tube(dark, [0, 0.223, 0], 0.203, 0.203, 0.01);
      m.shape(new TorusGeometry(0.215, 0.022, 4, 10), "#30b599", [0, 0.217, 0], [1, 1, 1], horizontal);
      break;
    case "LAPTOP":
    case "MONITOR":
      m.box(dark, [0, 0.043, -0.045], [0.49, 0.309, 0.041]);
      m.box("#2ba2ed", [0, 0.046, -0.023], [0.453, 0.26, 0.005]);
      m.box("#aef5ff", [-0.092, 0.093, -0.019], [0.175, 0.02, 0.004]);
      if (id === "LAPTOP") {
        m.box(steel, [0, -0.115, 0.097], [0.494, 0.027, 0.33]);
        m.box(dark, [0, -0.098, 0.074], [0.44, 0.012, 0.186]);
      } else {
        m.box(steel, [0, -0.148, -0.045], [0.072, 0.09, 0.045]);
        m.box(dark, [0, -0.198, -0.038], [0.27, 0.02, 0.17]);
      }
      break;
    case "ROBOT_ARM":
      m.box(gold, [0.04, -0.128, 0], [0.144, 0.3, 0.135], [0, 0, 0.31]);
      m.box(steel, [0.04, 0.128, 0], [0.103, 0.27, 0.092], [0, 0, -0.31]);
      m.tube(dark, [0, 0, 0], 0.092, 0.092, 0.175, horizontal);
      for (const s of sides) m.box(dark, [0.083 + 0.062 * s, 0.286, 0], [0.038, 0.115, 0.044], [0, 0, -s * 0.3]);
      break;
    case "CHAIR":
      m.box(blue, [0, 0, 0], [0.426, 0.058, 0.41]);
      m.box(blue, [0, 0.249, -0.19], [0.423, 0.265, 0.048]);
      for (const x of [-0.165, 0.165]) {
        m.box(steel, [x, -0.195, 0.17], [0.034, 0.39, 0.034]);
        m.box(steel, [x, -0.091, -0.178], [0.034, 0.6, 0.034]);
      }
  }
}

// Bounded by the shared catalogue. Ground, hand, backpack and projectile use one geometry per type.
const models = new Map<ItemId, BufferGeometry>();
export function getItemModel(id: ItemId): BufferGeometry {
  const cached = models.get(id);
  if (cached) return cached;
  const model = bake((m) => drawItem(m, id));
  model.computeBoundingBox();
  models.set(id, model);
  return model;
}

export function highlightColor(id: string): string {
  return id === "BACKPACK" ? "#ffcc43" : id === "MEDKIT" ? "#ff6385" : "#74f8ff";
}

export const ItemModel = memo(function ItemModel({ itemId, outline = false }: { itemId: string; outline?: boolean }) {
  if (!isItemId(itemId)) return null;
  const geometry = getItemModel(itemId);
  return (
    <>
      <PaintedMesh geometry={geometry} cast={false} />
      {outline && (
        <mesh geometry={geometry} scale={1.105}>
          <meshBasicMaterial side={BackSide} toneMapped={false} color={highlightColor(itemId)} />
        </mesh>
      )}
    </>
  );
});
