import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { type DamageRecipient,GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { CardObject,Permanent } from "@engine/GameObject";
import Player from "@engine/Player";
import { type GrammarKey,resolveAbilityGrammar } from "../..";
import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import { RegisterAbilityPart } from "../../registry";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

type DamageAssignment = { target: GrammarKey; amount: AbilityAmount };

@RegisterAbilityPart
export class AbilityPart_Effect_DealDamage extends AbilityPart_Effect {
    source: GrammarKey;
    assignments: readonly DamageAssignment[];
    saveAs?: string;
    beforeDamageSignal?: string;
    afterDamageSignal?: string;
    onDamageToRecipientSignal?: string;

    perform(effect: OneShotEffect) {
        const source = resolveAbilityGrammar(this.source, this.ability);
        const amounts = new Map<DamageRecipient, number>();
        // CR 608.2f,h: Read recipients on resolution and deal one instruction's damage simultaneously.
        for (const { target: key, amount } of this.assignments) {
            const targets = this.ability.slate[key] ?? [resolveAbilityGrammar(key, this.ability)];
            const damage = resolveAbilityAmount(amount, this.ability);
            // 107.1b, 120.8: Zero or negative damage produces no event.
            if (damage === undefined || damage <= 0)
                continue;
            for (const target of targets) {
                if (target instanceof Permanent || target instanceof Player)
                    amounts.set(target, (amounts.get(target) ?? 0) + damage);
            }
        }

        const events = source instanceof CardObject
            ? Array.from(amounts, ([target, amount]) => new GameEvent_DealDamage(source, target, amount)) : [];
        if (this.saveAs)
            this.ability.slate[this.saveAs] = events;
        if (!events.length) {
            if (this.afterDamageSignal) effect.continueResolution(() => this.ability.fireSignal(this.afterDamageSignal));
            return;
        }
        if (this.beforeDamageSignal)
            this.ability.fireSignal(this.beforeDamageSignal);
        let dealtToRecipient = false;
        const stop = this.onDamageToRecipientSignal && gameEventManager.records.on(GameRecordType.DamageDealt, record => {
            // CR 120.8: Prevented damage and damage redirected away from the intended recipient do not count.
            if (record.cause.effect === effect && amounts.has(record.recipient)) dealtToRecipient = true;
        });
        if (events.length === 1)
            effect.emit(events[0]);
        else
            effect.performSimultaneous(events);
        if (stop || this.afterDamageSignal) effect.continueResolution(() => {
            stop?.();
            if (dealtToRecipient) this.ability.fireSignal(this.onDamageToRecipientSignal);
            if (this.afterDamageSignal) this.ability.fireSignal(this.afterDamageSignal);
        });
    }
}
