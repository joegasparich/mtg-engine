import type { Ability,ManaOutput } from "@engine/abilities/Ability";
import type Player from "@engine/Player";
import type { Permanent } from "@engine/GameObject";
import type { RestrictedMana } from "@engine/ManaRestrictions";
import { type ManaAmount,type ManaColour,ManaUtility } from "@engine/mana";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";

export interface ManaProductionPlan {
    mana: ManaAmount;
    activationChoices: readonly ManaAmount[];
    choices: ReadonlyMap<Ability, readonly ManaAmount[]>;
    restricted?: readonly RestrictedMana[];
    activationValues?: ManaOutput["activationValues"];
}

type ProducedManaColour = Exclude<ManaColour, ManaColour.Generic>;

// Payment previews must count triggered mana and preserve any choices used to pay the cost (CR 605.4a).
export class GameEvent_CheckTappedMana extends GameEvent {
    type = GameEventType.CheckTappedMana;
    readonly bonuses = new Map<Ability, readonly ManaOutput[]>();
    private readonly transformations: { from: ProducedManaColour; to: ProducedManaColour }[] = [];

    private constructor(readonly permanent: Permanent, readonly player: Player, private readonly original: ManaAmount) { super(); }

    get produced() { return this.transform(this.original); }

    replaceColour(from: ProducedManaColour, to: ProducedManaColour) {
        this.transformations.push({ from, to });
    }

    private transform(amount: Readonly<ManaAmount>): ManaAmount {
        const mana: ManaAmount = [...amount];
        for (const { from, to } of this.transformations) {
            if (from === to) continue;
            mana[to] += mana[from];
            mana[from] = 0;
        }
        return mana;
    }

    static plans(permanent: Permanent, ability: Ability): ManaProductionPlan[] {
        const plans = new Map<string, ManaProductionPlan>();
        for (const base of ability.manaOutputOptions(ability.activator, ability.activationSignal)) {
            for (const plan of this.withBonuses(permanent, ability, base)) {
                const key = JSON.stringify([plan.mana, plan.restricted]);
                if (!plans.has(key)) plans.set(key, plan);
            }
        }
        return [...plans.values()];
    }

    private static withBonuses(permanent: Permanent, ability: Ability, base: ManaOutput): ManaProductionPlan[] {
        const { mana,choices: activationChoices,activationValues } = base;
        let plans: ManaProductionPlan[] = [{ mana, activationChoices, choices: new Map(), restricted: base.restricted, activationValues }];
        if (!ability.tapsSource || !mana.some(n => n > 0)) return plans;
        const check = new GameEvent_CheckTappedMana(permanent, ability.activator, mana);
        gameEventManager.checkEvent(check);
        if (check.transformations.length) plans = [{ ...plans[0], mana: check.produced,
            restricted: base.restricted?.map(restriction => ({ ...restriction, mana: check.transform(restriction.mana) })) }];
        for (const [trigger, options] of check.bonuses) {
            const totals = new Map<string, ManaProductionPlan>();
            for (const plan of plans) {
                for (const option of options) {
                    const total: ManaAmount = [...plan.mana];
                    ManaUtility.addMana(total, option.mana);
                    const choices = new Map(plan.choices);
                    if (option.choices.length) choices.set(trigger, option.choices);
                    const restricted = plan.restricted || option.restricted
                        ? [...(plan.restricted ?? []), ...(option.restricted ?? [])] : undefined;
                    totals.set(JSON.stringify([total, restricted]), { ...plan, mana: total, choices, restricted });
                }
            }
            plans = [...totals.values()];
        }
        return plans;
    }
}
