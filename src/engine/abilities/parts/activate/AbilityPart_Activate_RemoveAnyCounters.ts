import { actionResult,observeResult,type ActionResult } from "@engine/ActionResult";
import type { ManaOutput } from "@engine/abilities/Ability";
import { counterRemovalCost } from "@engine/abilities/CounterRemovalCost";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import gameEventManager from "@engine/events/GameEventManager";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import type { CardObject } from "@engine/GameObject";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_RemoveAnyCounters extends AbilityPart_Activate {
    kind: CounterKind;
    saveAs: string;

    override get hasFreeAlternative() { return true; }

    payCost(_card?: CardObject, values?: ManaOutput["activationValues"]): ActionResult {
        const { ability,kind } = this;
        const holder = ability.source;
        const player = ability.activator;
        const max = holder.counters.get(kind) ?? 0;
        const canChoose = (amount: number) => {
            const payment = amount && counterRemovalCost(holder, kind, amount);
            return !amount || !!payment && gameEventManager.checkEvent(payment);
        };
        const remove = (amount: number): ActionResult => {
            if (!canChoose(amount)) return false;
            ability.slate[this.saveAs] = [amount];
            const event = amount && counterRemovalCost(holder, kind, amount);
            return !amount || !!event && gameEventManager.performForPayment(event);
        };
        const planned = values?.[this.saveAs];
        if (!max || planned !== undefined) return remove(planned ?? 0);
        // CR 602.2b: Announce the choice before paying the removable-counter cost.
        return actionResult(finish => game.requestNumberChoice({
            kind: ResolutionChoiceKind.CounterCount, player, sourceName: holder.name, required: true,
            prompt: `Choose how many ${kind} counters to remove.`, max,
        }, amount => observeResult(remove(amount), finish), canChoose));
    }
}
