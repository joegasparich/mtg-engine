import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type CounterKind,CounterOperation } from "@engine/Counters";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import type { Permanent,Spell } from "@engine/GameObject";
import { AbilityPart,type FinishEntryReplacement } from "./AbilityPart";

enum EntryCounterAmount {
    X = "X",
}

@RegisterAbilityPart
export class AbilityPart_EntersWithCounters extends AbilityPart {
    kind: CounterKind;
    amount: number | EntryCounterAmount;

    replaceEntry(entering: Permanent, resume: FinishEntryReplacement, spell?: Spell) {
        // 107.3m: An entry replacement uses the X chosen for the resolving spell.
        const count = this.amount === EntryCounterAmount.X ? spell?.chosenX ?? 0 : this.amount;
        resume(count > 0 ? new GameEvent_ChangeCounters(entering, this.kind, CounterOperation.Put, count) : undefined);
    }
}
