import type { NpcModel } from "@purge/shared";
import { useGameStore } from "../../store/useGameStore";
import { MixamoAvatar } from "./MixamoAvatar";
import { NpcAvatar } from "./NpcAvatar";

export function CorpsesLayer(): React.JSX.Element {
  const corpses = useGameStore((s) => s.corpses);

  return (
    <group name="CORPSES_LAYER">
      {corpses.map((c) => (
        <group key={c.id} position={[c.x, c.y, c.z]} rotation={[0, c.rotY, 0]}>
          {c.npcModel ? (
            <NpcAvatar
              model={c.npcModel as NpcModel}
              name={c.displayName}
              status="Caído"
              state="dead"
              diedMoving={c.diedMoving}
            />
          ) : (
            <MixamoAvatar
              model={c.modelId}
              name={c.displayName}
              state="death"
              diedMoving={c.diedMoving}
              outfitId={c.outfitId}
              clothingColor={c.clothingColor}
              groupName={`CORPSE_${c.id}`}
            />
          )}
        </group>
      ))}
    </group>
  );
}
