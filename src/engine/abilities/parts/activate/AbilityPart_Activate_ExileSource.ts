import { RegisterAbilityPart } from "@engine/abilities/registry";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_ExileSource extends AbilityPart_Activate {
    canActivate() {
        const { source } = this.ability;
        return source.zone instanceof Battlefield && gameEventManager.checkEvent(new GameEvent_ChangeCardZone(source, game.exile));
    }

    payCost() {
        const { source } = this.ability;
        return source.zone instanceof Battlefield && gameEventManager.performForPayment(new GameEvent_ChangeCardZone(source, game.exile));
    }
}
