import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_OneOrMoreAttack extends AbilityPart_EventTrigger {
    controlledBy?: GrammarKey;
    attacker?: GrammarKey;

    protected subscribe(prepare: PrepareTrigger) {
        // 508.3a, 603.2c: One completed declaration can include several matching attackers.
        return gameEventManager.records.onBatch(events => {
            if (events.some(event => event.type === GameRecordType.Attacks
                && (!this.attacker || event.attacker === resolveAbilityGrammar(this.attacker, this.ability))
                && (!this.controlledBy || event.attacker.controller === resolveAbilityGrammar(this.controlledBy, this.ability)))) {
                const queue = prepare();
                queue();
            }
        });
    }
}
