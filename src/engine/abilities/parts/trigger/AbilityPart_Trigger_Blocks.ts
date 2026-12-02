import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_BecomeBlocked } from "@engine/events/GameEvent_BecomeBlocked";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_Blocks extends AbilityPart_EventTrigger {
    protected subscribe(prepare: PrepareTrigger) {
        const source = this.ability.source;
        if (!(source instanceof Permanent)) return () => {};

        return gameEventManager.records.beforeBatch(actions => {
            // CR 509.3a: Declaring multiple blocks together triggers once. A later effect triggers
            // only if it makes a creature that wasn't blocking become a blocker.
            if (CombatManager.isBlocking(source) || !actions.some(action => action instanceof GameEvent_BecomeBlocked && action.blocker === source))
                return;
            return records => {
                if (records.some(record => record.type === GameRecordType.BecomesBlockedBy && record.blocker === source))
                    prepare()();
            };
        });
    }
}
