import { Schema, type } from "@colyseus/schema";
import type { NpcModel } from "@purge/shared";

export class CorpseState extends Schema {
  @type("string") id = "";
  @type("string") playerSessionId = "";
  @type("string") npcModel: NpcModel | "" = "";
  @type("string") displayName = "";
  @type("number") x = 0;
  @type("number") y = 0;
  @type("number") z = 0;
  @type("number") rotY = 0;

  // Apariencia para renderizar cadáver
  @type("string") outfitId = "itla_uniform";
  @type("string") bodyType = "standard";
  @type("string") hairstyleId = "short";
  @type("string") skinColor = "#C69066";
  @type("string") beardId = "none";

  constructor(
    id: string,
    playerSessionId: string,
    displayName: string,
    x: number,
    y: number,
    z: number,
    rotY: number,
    appearance: { npcModel?: NpcModel | ""; outfitId: string; bodyType: string; hairstyleId: string; skinColor: string; beardId: string },
  ) {
    super();
    this.id = id;
    this.playerSessionId = playerSessionId;
    this.npcModel = appearance.npcModel ?? "";
    this.displayName = displayName;
    this.x = x;
    this.y = y;
    this.z = z;
    this.rotY = rotY;
    this.outfitId = appearance.outfitId;
    this.bodyType = appearance.bodyType;
    this.hairstyleId = appearance.hairstyleId;
    this.skinColor = appearance.skinColor;
    this.beardId = appearance.beardId;
  }
}
