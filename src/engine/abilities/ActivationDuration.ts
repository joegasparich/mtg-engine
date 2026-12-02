import type { Ability } from "@engine/abilities/Ability";
import type { LayerCondition } from "@engine/effects/Layers";
import { GameEvent_ActivateAbility } from "@engine/events/GameEvent_ActivateAbility";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import type { GameEvent_StackAbilityChanged } from "@engine/events/GameEvent_StackAbilityChanged";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";

export function sourceRemainsTapped({ source }: Ability): LayerCondition {
    return () => source instanceof Permanent && source.zone instanceof Battlefield && source.tapped;
}

export function watchActivationDuration(ability: Ability, duration: (occurrence: Ability) => LayerCondition, lapsed: WeakSet<Ability>) {
    // CR 611.2b: A duration can end while the ability that would create it is on the stack.
    return gameEventManager.records.beforeBatch(actions => {
        if (!actions.some(action => action instanceof GameEvent_ActivateAbility && action.ability === ability)) return;
        return records => {
            for (const record of records) {
                if (record.type !== GameRecordType.AbilityActivated || record.ability !== ability
                    || !record.stackAbility || record.stackAbility.retired) continue;
                const { stackAbility } = record;
                const occurrence = stackAbility.ability;
                const stop = gameEventManager.effects.layers.watchDuration(duration(occurrence), () => lapsed.add(occurrence));
                gameEventManager.onGamePerformed<GameEvent_StackAbilityChanged>(GameEventType.StackAbilityChanged, stop, {
                    once: true, matches: event => !event.onStack && event.ability === stackAbility,
                });
            }
        };
    });
}
