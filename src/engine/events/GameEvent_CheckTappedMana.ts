import type { Ability,ManaOutput } from "@engine/abilities/Ability";
import type Player from "@engine/Player";
import type { Permanent } from "@engine/GameObject";
import type { RestrictedMana } from "@engine/ManaRestrictions";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";

export interface ManaProductionPlan {
    mana: ManaAmount;
    choices: ReadonlyMap<Ability, readonly ManaAmount[]>;
    restricted?: readonly RestrictedMana[];
}

// Payment previews must count triggered mana and preserve any choices used to pay the cost (CR 605.4a).
export class GameEvent_CheckTappedMana extends GameEvent {
    type = GameEventType.CheckTappedMana;
    readonly bonuses = new Map<Ability, readonly ManaOutput[]>();

    private constructor(readonly permanent: Permanent, readonly player: Player, readonly produced: ManaAmount) { super(); }

    static plans(permanent: Permanent, ability: Ability): ManaProductionPlan[] {
        const base = ability.getPotentialManaOutput();
        const mana = base?.mana ?? [0, 0, 0, 0, 0, 0];
        let plans: ManaProductionPlan[] = [{ mana, choices: new Map(), restricted: base?.restricted }];
        if (!ability.tapsSource || !mana.some(n => n > 0)) return plans;
        const check = new GameEvent_CheckTappedMana(permanent, ability.activator, mana);
        gameEventManager.checkEvent(check);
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
                    totals.set(JSON.stringify([total, restricted]), { mana: total, choices, restricted });
                }
            }
            plans = [...totals.values()];
        }
        return plans;
    }
}
