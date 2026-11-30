import { CardKind } from "@engine/Card";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardType } from "~/defs";
import { AbilityPart } from "../AbilityPart";

@RegisterAbilityPart
export class AbilityPart_NetherShadowGraveyardCondition extends AbilityPart {
    meetsCondition() {
        const { source } = this.ability;
        const cards = source.owner.graveyard.objects;
        const position = cards.indexOf(source);
        // CR 404.2: The top of the graveyard is the end of the array.
        return position >= 0 && cards.slice(position + 1)
            .filter(card => card.card.kind === CardKind.Card && card.hasType(CardType.Creature)).length >= 3;
    }
}
