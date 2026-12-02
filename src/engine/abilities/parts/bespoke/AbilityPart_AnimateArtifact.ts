import { RegisterAbilityPart } from "@engine/abilities/registry";
import { animateArtifactByManaValue } from "@engine/abilities/ArtifactAnimation";
import { Permanent } from "@engine/GameObject";
import { CardType } from "~/defs";
import { AbilityPart } from "../AbilityPart";

@RegisterAbilityPart
export class AbilityPart_AnimateArtifact extends AbilityPart {
    layerEffect() {
        const source = this.ability.source;
        return {
            select: () => {
                const target = source instanceof Permanent && source.attachedTo;
                return target && target.hasType(CardType.Artifact) && !target.hasType(CardType.Creature) ? [target] : [];
            },
            changes: animateArtifactByManaValue(),
        };
    }
}
