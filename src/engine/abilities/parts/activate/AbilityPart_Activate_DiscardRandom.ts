import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DiscardCause,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { randInt } from "@utility/randomUtility";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_DiscardRandom extends AbilityPart_Activate {
    canActivate() {
        return this.ability.activator.hand.objects.length > 0;
    }

    payCost() {
        const player = this.ability.activator;
        const { objects } = player.hand;
        // CR 701.9b: Select from the actual hand when the activation cost is paid.
        return objects.length > 0 && gameEventManager.performForPayment(
            new GameEvent_DiscardCard(player, objects[randInt(0, objects.length)], DiscardCause.Cost));
    }
}
