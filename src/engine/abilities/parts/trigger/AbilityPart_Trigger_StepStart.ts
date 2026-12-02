import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import type { Ability } from "@engine/abilities/Ability";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { GameEvent_StepStart } from "@engine/events/GameEvent_Step";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { StepIndex } from "@engine/Step";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_StepStart extends AbilityPart_EventTrigger {
    step?: keyof typeof StepIndex;
    steps?: readonly (keyof typeof StepIndex)[];
    player?: GrammarKey;
    savePlayerAs?: GrammarKey;
    saveValues?: Readonly<Record<string, GrammarKey>>;

    protected subscribe(prepare: PrepareTrigger) {
        // 603.2b, 503.1a: Step-start triggers go on the stack before the first priority pass.
        return gameEventManager.onGamePerformed<GameEvent_StepStart>(GameEventType.StepStart, event => {
            const inputs: Ability["slate"] = this.savePlayerAs ? { [this.savePlayerAs]: event.player ? [event.player] : [] } : {};
            for (const [key, from] of Object.entries(this.saveValues ?? {})) {
                const value = resolveAbilityGrammar(from, this.ability);
                inputs[key] = value === undefined ? [] : [value];
            }
            prepare(inputs)();
        }, {
            matches: event => (this.steps ? this.steps.some(step => event.stepIndex === StepIndex[step]) : event.stepIndex === StepIndex[this.step])
                && (!this.player || event.player === resolveAbilityGrammar(this.player, this.ability)),
        });
    }
}
