import type { ManaOutput } from "@engine/abilities/Ability";
import { counterRemovalCost } from "@engine/abilities/CounterRemovalCost";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_AddMana } from "@engine/events/GameEvent_AddMana";
import gameEventManager from "@engine/events/GameEventManager";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ManaBattery extends AbilityPart_Effect {
    mana: string;
    countFrom: string;
    counterKind: CounterKind;

    private amount(count: number): ManaAmount {
        const unit = ManaUtility.parseManaString<ManaAmount>(this.mana);
        return unit.slice(0, 6).map(amount => amount * count) as ManaAmount;
    }

    manaOutputs(player: Player, signal: string): ManaOutput[] {
        if (player !== this.ability.activator || signal !== this.inSignal) return [];
        const holder = this.ability.source;
        const max = holder.counters.get(this.counterKind) ?? 0;
        const result: ManaOutput[] = [];
        for (let count = 0; count <= max; count++) {
            const payment = count && counterRemovalCost(holder, this.counterKind, count);
            if (!count || !!payment && gameEventManager.checkEvent(payment))
                result.push({ mana: this.amount(1 + count), choices: [], activationValues: { [this.countFrom]: count } });
        }
        return result;
    }

    perform(effect: OneShotEffect) {
        const player = this.ability.controller ?? this.ability.activator;
        const [count] = this.ability.readSlateValues(this.countFrom);
        if (player && typeof count === "number")
            effect.performImmediate(new GameEvent_AddMana(player, this.amount(1 + count)));
    }
}
