import { animateArtifactByManaValue } from "@engine/abilities/ArtifactAnimation";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_AnimateByManaValue extends AbilityPart_PermanentEffect {
    protected layerChanges() {
        return animateArtifactByManaValue();
    }
}
