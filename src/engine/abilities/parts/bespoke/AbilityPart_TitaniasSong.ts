import { animateArtifactByManaValue } from "@engine/abilities/ArtifactAnimation";
import type { Ability } from "@engine/abilities/Ability";
import { beforePermanentLeaves } from "@engine/abilities/beforePermanentLeaves";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { Battlefield } from "@engine/Zone";
import { CardType } from "~/defs";
import { AbilityPart } from "../AbilityPart";

@RegisterAbilityPart
export class AbilityPart_TitaniasSong extends AbilityPart {
    private stopListening?: () => void;

    layerEffect() {
        return {
            select: () => game.remainingPlayers.flatMap(player => player.battlefield.objects)
                .filter(permanent => permanent.hasType(CardType.Artifact) && !permanent.hasType(CardType.Creature)),
            changes: animateArtifactByManaValue(true),
        };
    }

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield)) return;
        this.stopListening = beforePermanentLeaves(() => ability.source, () => {
            const timestamp = ability.timestamp;
            return () => {
                // The same live selection and original timestamp persist through cleanup.
                const end = gameEventManager.effects.layers.register(this.layerEffect(), timestamp);
                gameEventManager.onGamePerformed(GameEventType.Cleanup, end, { once: true });
            };
        });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }
}
