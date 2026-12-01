import type { ManaCost } from "@engine/mana";
import { AbilityPart } from "../AbilityPart";

export abstract class AbilityPart_Activate extends AbilityPart {
    outSignal = "default";

    get variableManaSymbols() { return 0; }
    addManaCost?(total: ManaCost): void;

    canActivate(): boolean {
        return true;
    }

    payCost(): boolean {
        return true;
    }

    resolve() {
        this.ability.fireSignal(this.outSignal);
    }
}
