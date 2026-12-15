import { CharacterAvatar } from "./CharacterAvatar";
import { useGameStore } from "../../store/useGameStore";

export function CorpsesLayer(): React.JSX.Element {
  const corpses = useGameStore((s) => s.corpses);

  return (
    <group name="CORPSES_LAYER">
      {corpses.map((c) => (
        <group key={c.id} position={[c.x, 0.15, c.z]} rotation={[Math.PI / 2, 0, c.rotY]} >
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
            pose="standing"
          />
        </group>
      ))}
    </group>
  );
}
