import { Schema, type } from "@colyseus/schema";
import { DEFAULT_CHARACTER_APPEARANCE, type NpcModel } from "@purge/shared";

export class CorpseState extends Schema {
  @type("string") id = "";
  @type("string") playerSessionId = "";
  @type("string") npcModel: NpcModel | "" = "";
  @type("string") displayName = "";
  @type("number") x = 0;
  @type("number") y = 0;
  @type("number") z = 0;
  @type("number") rotY = 0;

  // Apariencia para renderizar cadáver con modelo GLB y ropa sincronizada
  @type("string") modelId: string = DEFAULT_CHARACTER_APPEARANCE.modelId;
  @type("string") outfitId: string = DEFAULT_CHARACTER_APPEARANCE.outfitId;
  @type("string") clothingColor: string = DEFAULT_CHARACTER_APPEARANCE.clothingColor;
  @type("string") bodyType: string = DEFAULT_CHARACTER_APPEARANCE.bodyType;
  @type("string") hairstyleId: string = DEFAULT_CHARACTER_APPEARANCE.hairstyleId;
  @type("string") skinColor: string = DEFAULT_CHARACTER_APPEARANCE.skinColor;
  @type("string") beardId: string = DEFAULT_CHARACTER_APPEARANCE.beardId;
  @type("boolean") diedMoving = false;

  constructor(
    id: string,
    playerSessionId: string,
    displayName: string,
    x: number,
    y: number,
    z: number,
    rotY: number,
    appearance: {
      npcModel?: NpcModel | "";
      modelId?: string;
      outfitId: string;
      clothingColor?: string;
      bodyType: string;
      hairstyleId: string;
      skinColor: string;
      beardId: string;
      diedMoving?: boolean;
    },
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
    this.modelId = appearance.modelId ?? DEFAULT_CHARACTER_APPEARANCE.modelId;
    this.outfitId = appearance.outfitId;
    this.clothingColor = appearance.clothingColor ?? DEFAULT_CHARACTER_APPEARANCE.clothingColor;
    this.bodyType = appearance.bodyType;
    this.hairstyleId = appearance.hairstyleId;
    this.skinColor = appearance.skinColor;
    this.beardId = appearance.beardId;
    this.diedMoving = appearance.diedMoving === true;
  }
}
