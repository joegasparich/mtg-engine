import { type ManaCost,ManaUtility } from "@engine/mana";
import { RegisterAbilityPart } from "../../registry";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_Mana extends AbilityPart_Activate {
    cost: string;
    minX = 0;
    xFromCounter?: CounterKind;

    get variableManaSymbols() { return ManaUtility.countVariableSymbols(this.cost); }
    override get minimumX() { return this.xFromCounter ? this.counterCount : this.minX; }
    override get maximumX() { return this.xFromCounter ? this.counterCount : Infinity; }

    private get counterCount() { return this.ability.source.counters.get(this.xFromCounter) ?? 0; }

    addManaCost(total: ManaCost) {
        const cost = ManaUtility.parseManaString<ManaCost>(this.cost);
        for (let i = 0; i < cost.length; i++)
            total[i] += cost[i];
    }
}
import type { CounterKind } from "@engine/Counters";
