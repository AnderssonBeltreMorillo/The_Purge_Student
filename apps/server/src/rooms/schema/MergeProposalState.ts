import { ArraySchema, Schema, type } from "@colyseus/schema";
import type { MergeProposalKind } from "@purge/shared";

export class MergeProposalState extends Schema {
  @type("string") id = "";
  @type("string") kind: MergeProposalKind = "MERGE";
  @type("string") targetSessionId = "";
  @type("string") requesterSessionId = "";
  @type(["string"]) pendingVoterIds = new ArraySchema<string>();
  @type(["string"]) acceptedIds = new ArraySchema<string>();
  @type(["string"]) rejectedIds = new ArraySchema<string>();
  @type("number") expiresAt = 0;

  constructor(
    id: string,
    requesterSessionId: string,
    expiresAt: number,
    kind: MergeProposalKind = "MERGE",
    targetSessionId = "",
  ) {
    super();
    this.id = id;
    this.kind = kind;
    this.targetSessionId = targetSessionId;
    this.requesterSessionId = requesterSessionId;
    this.expiresAt = expiresAt;
  }
}
