import { type ManaCost,ManaUtility } from "@engine/mana";
import { RegisterAbilityPart } from "../../registry";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_Mana extends AbilityPart_Activate {
    cost: string;

    get variableManaSymbols() { return ManaUtility.countVariableSymbols(this.cost); }

    addManaCost(total: ManaCost) {
        const cost = ManaUtility.parseManaString<ManaCost>(this.cost);
        for (let i = 0; i < cost.length; i++)
            total[i] += cost[i];
    }
}
