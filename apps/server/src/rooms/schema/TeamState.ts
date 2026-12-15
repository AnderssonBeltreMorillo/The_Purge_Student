import { ArraySchema, Schema, type } from "@colyseus/schema";

export class TeamState extends Schema {
  @type("string") id = "";
  @type("number") teamNumber = 0;
  @type("string") name = "";
  @type("number") points = 0;
  @type(["string"]) memberSessionIds = new ArraySchema<string>();

  constructor(id: string, teamNumber: number, name: string) {
    super();
    this.id = id;
    this.teamNumber = teamNumber;
    this.name = name;
  }
}
