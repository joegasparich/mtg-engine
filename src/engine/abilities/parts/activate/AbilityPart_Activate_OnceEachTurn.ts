import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_OnceEachTurn extends AbilityPart_Activate {
    canActivate() {
        // CR 602.5b: Changing controllers does not reset an ability's activation limit.
        return !gameEventManager.records.thisTurn(GameRecordType.AbilityActivated)
            .some(record => record.ability === this.ability);
    }
}
