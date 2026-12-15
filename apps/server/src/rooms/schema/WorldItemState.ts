import { Schema, type } from "@colyseus/schema";

/** Objeto físico en el mundo (loot/drop). */
export class WorldItemState extends Schema {
  @type("string") id = "";
  @type("string") itemKey = "";
  @type("number") x = 0;
  @type("number") y = 0;
  @type("number") z = 0;
  @type("boolean") isBackpack = false;

  constructor(id: string, itemKey: string, x: number, y: number, z: number, isBackpack = false) {
    super();
    this.id = id;
    this.itemKey = itemKey;
    this.x = x;
    this.y = y;
    this.z = z;
    this.isBackpack = isBackpack;
  }
}
