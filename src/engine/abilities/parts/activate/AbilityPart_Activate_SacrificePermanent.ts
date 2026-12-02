import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { GameEvent_SacrificePermanent } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { type CardObject,Permanent } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_SacrificePermanent extends AbilityPart_Activate {
    predicate: CardPredicate;
    prompt: string;
    saveAs: string;

    override get cardCost() {
        return { prompt: this.prompt, saveAs: this.saveAs, options: () => {
            const player = this.ability.activator;
            return player.battlefield.objects.filter(permanent => permanent.controller === player
                && matchesCardPredicate(permanent, this.predicate)
                && gameEventManager.checkEvent(new GameEvent_SacrificePermanent(player, permanent)));
        } };
    }

    payCost(card?: CardObject) {
        return card instanceof Permanent && this.cardCost.options().includes(card)
            && gameEventManager.performForPayment(new GameEvent_SacrificePermanent(this.ability.activator, card));
    }
}
