import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_BecomeBlocked } from "@engine/events/GameEvent_BecomeBlocked";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_AttacksOrBlocks extends AbilityPart_EventTrigger {
    subject: GrammarKey = "THIS";
    saveAs?: GrammarKey;

    protected subscribe(prepare: PrepareTrigger) {
        const subject = () => resolveAbilityGrammar(this.subject, this.ability);
        const trigger = (creature: Permanent) => prepare(this.saveAs ? { [this.saveAs]: [creature] } : {})();
        const stopAttacks = gameEventManager.records.on(GameRecordType.Attacks, ({ attacker }) => {
            if (attacker === subject()) trigger(attacker);
        });
        const stopBlocks = gameEventManager.records.beforeBatch(actions => {
            const creature = subject();
            // CR 509.3a: A creature becoming a blocker triggers once even if blocking several attackers.
            if (!(creature instanceof Permanent) || CombatManager.isBlocking(creature)
                || !actions.some(action => action instanceof GameEvent_BecomeBlocked && action.blocker === creature)) return;
            return records => {
                if (records.some(record => record.type === GameRecordType.BecomesBlockedBy && record.blocker === creature))
                    trigger(creature);
            };
        });
        return () => { stopAttacks(); stopBlocks(); };
    }
}
