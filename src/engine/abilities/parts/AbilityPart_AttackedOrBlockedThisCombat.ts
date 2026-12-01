import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_AttackedOrBlockedThisCombat extends AbilityPart {
    meetsCondition() {
        // CR 506.4: Removal from combat doesn't undo an attack or block that already happened.
        const { source } = this.ability;
        const { combatNumber } = CombatManager;
        const { records } = gameEventManager;
        return records.thisTurn(GameRecordType.Attacks).some(record => record.attacker === source && record.combatNumber === combatNumber)
            || records.thisTurn(GameRecordType.BecomesBlockedBy).some(record => record.blocker === source && record.combatNumber === combatNumber);
    }
}
