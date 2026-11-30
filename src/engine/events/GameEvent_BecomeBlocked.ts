import { CombatManager } from "@engine/CombatManager";
import type { Permanent } from "@engine/GameObject";
import { GameEvent,GameEventType } from "./GameEventManager";
import type { AppendGameRecord } from "./GameRecord";

export class GameEvent_BecomeBlocked extends GameEvent {
    type = GameEventType.BecomeBlocked;

    constructor(readonly attacker: Permanent, readonly blocker?: Permanent) {
        super();
        this.label = blocker ? `${attacker.name} is blocked by ${blocker.name}` : `${attacker.name} becomes blocked`;
    }

    perform(record: AppendGameRecord): boolean {
        return CombatManager.markBlocked(this.attacker, this.blocker, record);
    }
}
