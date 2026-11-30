import { type GameRecordFilter,selectRecordsThisTurn } from "@engine/abilities/GameRecordSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_CountEvents extends AbilityPart_Effect {
    event: GameRecordFilter;
    saveAs: string;
    outSignal?: string;

    perform() {
        this.ability.slate[this.saveAs] = [selectRecordsThisTurn(this.ability, this.event).length];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }
}
