import { type GameRecordFilter,selectRecordsThisTurn } from "@engine/abilities/GameRecordSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_EventCondition extends AbilityPart {
    event: GameRecordFilter;

    meetsCondition() {
        return selectRecordsThisTurn(this.ability, this.event).length > 0;
    }
}
