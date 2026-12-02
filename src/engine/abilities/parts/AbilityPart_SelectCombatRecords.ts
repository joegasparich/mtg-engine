import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_SlateValue } from "./AbilityPart_SlateValue";

export enum CombatRecordRelation {
    BlockedBy = "BlockedBy",
    Blocked = "Blocked",
}

@RegisterAbilityPart
export class AbilityPart_SelectCombatRecords extends AbilityPart_SlateValue {
    relation: CombatRecordRelation;
    source: GrammarKey;
    allCombatsThisTurn = false;

    protected values() {
        const source = resolveAbilityGrammar(this.source, this.ability);
        const sourceKey = this.relation === CombatRecordRelation.BlockedBy ? "blocker" : "attacker";
        const others = gameEventManager.records.thisTurn(GameRecordType.BecomesBlockedBy)
            .filter(record => record[sourceKey] === source && (this.allCombatsThisTurn || record.combatNumber === CombatManager.combatNumber))
            .map(record => this.relation === CombatRecordRelation.BlockedBy ? record.attacker : record.blocker);
        return [...new Set(others)];
    }
}
