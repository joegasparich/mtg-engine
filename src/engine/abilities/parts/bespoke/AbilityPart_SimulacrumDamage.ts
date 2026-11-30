import { selectRecordsThisTurn } from "@engine/abilities/GameRecordSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_SimulacrumDamage extends AbilityPart_Effect {
    saveAs: string;
    outSignal?: string;

    perform() {
        const events = selectRecordsThisTurn(this.ability, { type: GameRecordType.DamageDealt, recipient: "THIS.controller" });
        this.ability.slate[this.saveAs] = [events.reduce((total, event) => total + event.amount, 0)];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }
}
