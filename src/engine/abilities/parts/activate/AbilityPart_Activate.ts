import type { ActionResult } from "@engine/ActionResult";
import type { CardObject } from "@engine/GameObject";
import type { ManaCost } from "@engine/mana";
import { AbilityPart } from "../AbilityPart";

export interface ActivationCardCost {
    readonly prompt: string;
    readonly saveAs: string;
    options(): readonly CardObject[];
}

export abstract class AbilityPart_Activate extends AbilityPart {
    outSignal = "default";
    saveManaSpentOnXAs?: string;

    get variableManaSymbols() { return 0; }
    get minimumX() { return 0; }
    get cardCost(): ActivationCardCost | undefined { return undefined; }
    addManaCost?(total: ManaCost): void;

    canActivate(): boolean {
        return true;
    }

    payCost(_card?: CardObject): ActionResult {
        return true;
    }

    resolve() {
        this.ability.fireSignal(this.outSignal);
    }
}
