import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";
import { AbilityPart_SlateValue } from "./AbilityPart_SlateValue";

@RegisterAbilityPart
export class AbilityPart_SelectAttachments extends AbilityPart_SlateValue {
    target: GrammarKey;
    predicate?: CardPredicate;

    protected values() {
        const target = resolveAbilityGrammar(this.target, this.ability);
        if (!(target instanceof CardObject)) return [];
        // CR 701.3a: Use actual battlefield attachments.
        return game.remainingPlayers.flatMap(player => player.battlefield.objects.filter(permanent =>
            permanent.attachedTo === target && matchesCardPredicate(permanent, this.predicate)));
    }
}
