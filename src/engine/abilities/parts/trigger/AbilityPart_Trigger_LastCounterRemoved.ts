import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_LastCounterRemoved extends AbilityPart_EventTrigger {
    holder: GrammarKey = "THIS";
    kind: CounterKind;
    by?: GrammarKey;

    protected subscribe(prepare: PrepareTrigger) {
        // CR 122.2: Counters disappearing on a zone change do not count as removals.
        return gameEventManager.records.on(GameRecordType.CountersRemoved, () => prepare()(), {
            matches: ({ holder, kind, total, cause }) => holder === resolveAbilityGrammar(this.holder, this.ability)
                && kind === this.kind && total === 0 && (!this.by || cause.effect?.ability.controller === resolveAbilityGrammar(this.by, this.ability)),
        });
    }
}
