import { CombatManager } from "@engine/CombatManager";
import { game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_AttackersDeclared extends GameEvent {
    type = GameEventType.AttackersDeclared;
    label = "Attackers declared";

    constructor(readonly attacks: ReadonlyMap<Permanent, Player>) {
        super();
    }

    perform(record: AppendGameRecord): boolean {
        // 508.1k–m: Only the creatures in the completed declaration have attacked.
        for (const [attacker, defender] of this.attacks) {
            attacker.lastAttackedTurn = game.turnNumber;
            record({ type: GameRecordType.Attacks, attacker, defender, combatNumber: CombatManager.combatNumber });
        }
        return true;
    }
}
