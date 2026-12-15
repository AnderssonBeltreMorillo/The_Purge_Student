import { ArraySchema, Schema, type } from "@colyseus/schema";

export class MergeProposalState extends Schema {
  @type("string") id = "";
  @type("string") requesterSessionId = "";
  @type(["string"]) pendingVoterIds = new ArraySchema<string>();
  @type(["string"]) acceptedIds = new ArraySchema<string>();
  @type(["string"]) rejectedIds = new ArraySchema<string>();
  @type("number") expiresAt = 0;

  constructor(id: string, requesterSessionId: string, expiresAt: number) {
    super();
    this.id = id;
    this.requesterSessionId = requesterSessionId;
    this.expiresAt = expiresAt;
  }
}
