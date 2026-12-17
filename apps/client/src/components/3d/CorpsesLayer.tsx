import { CharacterAvatar } from "./CharacterAvatar";
import { useGameStore } from "../../store/useGameStore";

export function CorpsesLayer(): React.JSX.Element {
  const corpses = useGameStore((s) => s.corpses);

  return (
    <group name="CORPSES_LAYER">
      {corpses.map((c) => (
        <group key={c.id} position={[c.x, 0, c.z]} rotation={[0, c.rotY, 0]}>
          <CharacterAvatar
            name={c.displayName}
            isLocal={false}
            outfitId={c.outfitId}
            bodyType={c.bodyType}
            hairstyleId={c.hairstyleId}
            skinColor={c.skinColor}
            beardId={c.beardId}
            hasBackpack={false}
            handItemId=""
            pose="dead"
          />
        </group>
      ))}
    </group>
  );
}
