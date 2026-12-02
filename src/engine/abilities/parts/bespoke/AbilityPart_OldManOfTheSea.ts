import type { GrammarKey } from "@engine/abilities";
import type { Ability } from "@engine/abilities/Ability";
import { AbilityPart_Effect } from "@engine/abilities/parts/effect/AbilityPart_Effect";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { change,type Characteristics,Layer,type LayerCondition } from "@engine/effects/Layers";
import { GameEvent_ActivateAbility } from "@engine/events/GameEvent_ActivateAbility";
import type { GameEvent_StackAbilityChanged } from "@engine/events/GameEvent_StackAbilityChanged";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent,type StackAbility } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { CardType } from "~/defs";

const lapsedActivations = new WeakSet<Ability>();

@RegisterAbilityPart
export class AbilityPart_OldManOfTheSea extends AbilityPart_Effect {
    target: GrammarKey;
    private stopListening?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield)) return;
        // Capture the listener before paying the cost, which can remove the source's ability.
        this.stopListening = gameEventManager.records.beforeBatch(actions => {
            if (!actions.some(action => action instanceof GameEvent_ActivateAbility && action.ability === ability)) return;
            return records => {
                for (const record of records) {
                    if (record.type === GameRecordType.AbilityActivated && record.ability === ability && record.stackAbility)
                        this.watchActivation(record.stackAbility);
                }
            };
        });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }

    private watchActivation(stackAbility: StackAbility) {
        const [target] = stackAbility.targets;
        if (!(target instanceof Permanent) || stackAbility.retired) return;

        // CR 611.2b: Untapping or exceeding the source's power can end the duration before resolution.
        const { ability } = stackAbility;
        const stop = gameEventManager.effects.layers.watchDuration(durationFor(ability, target), () => {
            lapsedActivations.add(ability);
        });
        gameEventManager.onGamePerformed<GameEvent_StackAbilityChanged>(GameEventType.StackAbilityChanged, stop, {
            once: true, matches: event => !event.onStack && event.ability === stackAbility,
        });
    }

    perform() {
        if (lapsedActivations.has(this.ability)) return;
        const [target] = getObjectsFromSlateInZones(this.ability, this.target, Battlefield);
        const { controller } = this.ability;
        if (!target || !controller) return;

        // CR 113.8 and 611.2c: The activating player gains control of the original target.
        gameEventManager.effects.startContinuous(this.ability, {
            kind: ContinuousEffectKind.Layered,
            forAsLongAs: durationFor(this.ability, target),
            effect: {
                select: () => [target],
                changes: [change(Layer.Control, () => [controller] as const,
                    (state, controller) => { state.controller = controller; })],
            },
        });
    }
}

function durationFor(ability: Ability, target: Permanent): LayerCondition {
    const { source, controller } = ability;
    return states => source instanceof Permanent && source.zone instanceof Battlefield && source.tapped
        && target.zone instanceof Battlefield && !!controller && controller.lossReason === undefined
        && powerForComparison(states.get(target)) <= powerForComparison(states.get(source));
}

// CR 107.2 and 208.3: A noncreature permanent has no power. Use zero for the comparison.
function powerForComparison(state: Readonly<Characteristics> | undefined): number {
    return state?.types.includes(CardType.Creature) ? state.power : 0;
}
