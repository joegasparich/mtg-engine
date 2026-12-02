import { CombatManager } from "@engine/CombatManager";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { Permanent } from "@engine/GameObject";

export function removeCombatant(permanent: Permanent, unblockIfSoleBlocker = false) {
    if (unblockIfSoleBlocker) {
        // CR 509.1h: Removing a blocker leaves its attackers blocked unless an effect explicitly unblocks them.
        const otherBlocks = new Set(gameEventManager.records.thisTurn(GameRecordType.BecomesBlockedBy)
            .filter(record => record.combatNumber === CombatManager.combatNumber && record.blocker !== permanent)
            .map(record => record.attacker));
        for (const [blocker, attacker] of CombatManager.blockRelationships()) {
            if (blocker === permanent && !otherBlocks.has(attacker))
                CombatManager.markUnblocked(attacker);
        }
    }
    CombatManager.removeFromCombat(permanent);
}
