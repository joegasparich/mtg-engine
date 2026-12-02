import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_LimitEachTurn extends AbilityPart_Activate {
    maximum = 1;

    canActivate() {
        // CR 602.5b: Changing controllers does not reset an ability's activation limit.
        return gameEventManager.records.thisTurn(GameRecordType.AbilityActivated)
            .filter(record => record.ability === this.ability).length < this.maximum;
    }
}
