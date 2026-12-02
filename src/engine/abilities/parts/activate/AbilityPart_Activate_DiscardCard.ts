import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CardObject } from "@engine/GameObject";
import { DiscardCause,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_DiscardCard extends AbilityPart_Activate {
    prompt: string;
    saveAs: string;

    override get cardCost() {
        return { prompt: this.prompt, saveAs: this.saveAs, options: () => this.ability.activator.hand.objects };
    }

    payCost(card?: CardObject) {
        const player = this.ability.activator;
        return !!card && card.zone === player.hand && gameEventManager.performForPayment(
            new GameEvent_DiscardCard(player, card, DiscardCause.Cost));
    }
}
