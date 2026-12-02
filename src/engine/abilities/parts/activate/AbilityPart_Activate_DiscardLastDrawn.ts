import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DiscardCause,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_DiscardLastDrawn extends AbilityPart_Activate {
    private discardEvent() {
        const { activator } = this.ability;
        const lastDraw = gameEventManager.records.thisTurn(GameRecordType.CardDrawn)
            .findLast(record => record.player === activator);
        // CR 400.7: A card that left the hand is a different object even if it returns.
        if (lastDraw?.card.zone === activator.hand)
            return new GameEvent_DiscardCard(activator, lastDraw.card, DiscardCause.Cost);
    }

    canActivate() {
        const event = this.discardEvent();
        return !!event && gameEventManager.checkEvent(event);
    }

    payCost() {
        const event = this.discardEvent();
        return !!event && gameEventManager.performForPayment(event);
    }
}
