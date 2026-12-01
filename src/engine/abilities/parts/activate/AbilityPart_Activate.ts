import type { ActionResult } from "@engine/ActionResult";
import type { ManaCost } from "@engine/mana";
import { AbilityPart } from "../AbilityPart";

export abstract class AbilityPart_Activate extends AbilityPart {
    outSignal = "default";
    saveManaSpentOnXAs?: string;

    get variableManaSymbols() { return 0; }
    addManaCost?(total: ManaCost): void;

    canActivate(): boolean {
        return true;
    }

    payCost(): ActionResult {
        return true;
    }

    resolve() {
        this.ability.fireSignal(this.outSignal);
    }
}
