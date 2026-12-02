import { CombatManager } from "@engine/CombatManager";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_BlockersDeclared extends GameEvent {
    type = GameEventType.BlockersDeclared;
    label = "Blockers declared";

    perform(record: AppendGameRecord) {
        // CR 509.1h–i and 509.3g: Check the final blocking status once, including attacks without a declaration.
        for (const [attacker, defender] of CombatManager.attackingCreatures) {
            if (CombatManager.isUnblocked(attacker))
                record({ type: GameRecordType.AttacksUnblocked, attacker, defender, combatNumber: CombatManager.combatNumber });
        }
        return true;
    }
}
