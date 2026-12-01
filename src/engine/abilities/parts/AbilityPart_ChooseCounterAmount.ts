import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ChooseCounterAmount extends AbilityPart_Effect {
    recipient: GrammarKey;
    kind: CounterKind;
    upTo: GrammarKey;
    maxTotal: number;
    saveAs: string;
    outSignal: string;

    perform() {
        const { ability } = this;
        const holder = resolveAbilityGrammar(this.recipient, ability);
        const upTo = resolveAbilityGrammar(this.upTo, ability);
        if (!(holder instanceof CardObject) || holder.retired || typeof upTo !== "number") return;

        // CR 608.2d: Choose the amount on resolution, using the current counter total.
        const max = Math.min(upTo, this.maxTotal - (holder.counters.get(this.kind) ?? 0));
        const finish = (amount: number) => {
            ability.slate[this.saveAs] = [amount];
            ability.fireSignal(this.outSignal);
        };
        if (max <= 0) return finish(0);
        game.requestNumberChoice({ kind: ResolutionChoiceKind.CounterCount, player: ability.controller,
            sourceName: ability.source.name, required: true, max }, finish);
    }
}
