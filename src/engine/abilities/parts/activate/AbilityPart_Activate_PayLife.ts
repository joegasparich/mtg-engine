import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_PayLife extends AbilityPart_Activate {
    amount: number;

    private get payer() { return this.ability.controller ?? this.ability.activator; }

    canActivate() {
        // CR 119.4: A player may pay their last life, and may always pay zero.
        return Number.isSafeInteger(this.amount) && this.amount >= 0
            && (this.amount === 0 || this.payer.life >= this.amount);
    }

    payCost() {
        if (!this.canActivate()) return false;
        this.payer.life -= this.amount;
        return true;
    }
}
