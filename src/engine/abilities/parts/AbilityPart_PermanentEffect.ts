import type { Ability } from "@engine/abilities/Ability";
import { EffectDuration } from "@engine/abilities/EffectDuration";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import type { LayerChange,LayerCondition } from "@engine/effects/Layers";
import { GameEvent_ActivateAbility } from "@engine/events/GameEvent_ActivateAbility";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import type { GameEvent_StackAbilityChanged } from "@engine/events/GameEvent_StackAbilityChanged";
import type { GameEvent_StepEnd,GameEvent_StepStart } from "@engine/events/GameEvent_Step";
import { GameRecordType } from "@engine/events/GameRecord";
import { StepIndex } from "@engine/Step";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_ModeEffect } from "./AbilityPart_ModeEffect";

const lapsedControlDurations = new WeakSet<Ability>();

function sourceRemainsControlled({ source, controller }: Ability): LayerCondition {
    return states => source.zone instanceof Battlefield && !!controller && controller.lossReason === undefined
        && states.get(source)?.controller === controller;
}

export abstract class AbilityPart_PermanentEffect extends AbilityPart_ModeEffect {
    permanentsFrom: string;
    duration?: EffectDuration;
    private stopWatchingActivations?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        if (this.continuous || this.duration !== EffectDuration.WhileSourceControlled || !(ability.source.zone instanceof Battlefield)) return;
        // CR 611.2b: Losing control while an activation is on the stack can end its duration.
        this.stopWatchingActivations = gameEventManager.records.beforeBatch(actions => {
            if (!actions.some(action => action instanceof GameEvent_ActivateAbility && action.ability === ability)) return;
            return records => {
                for (const record of records) {
                    if (record.type !== GameRecordType.AbilityActivated || record.ability !== ability
                        || !record.stackAbility || record.stackAbility.retired) continue;
                    const occurrence = record.stackAbility.ability;
                    const stop = gameEventManager.effects.layers.watchDuration(sourceRemainsControlled(occurrence),
                        () => lapsedControlDurations.add(occurrence));
                    gameEventManager.onGamePerformed<GameEvent_StackAbilityChanged>(GameEventType.StackAbilityChanged, stop, {
                        once: true, matches: event => !event.onStack && event.ability === record.stackAbility,
                    });
                }
            };
        });
    }

    cleanup() {
        this.stopWatchingActivations?.();
        this.stopWatchingActivations = undefined;
    }

    protected recipients() {
        return getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield);
    }

    protected abstract layerChanges(timestamp: () => number): readonly LayerChange[];

    layerEffect() {
        if (!this.continuous) return;
        return { selectionKey: this.permanentsFrom, select: () => this.recipients(),
            changes: this.layerChanges(() => this.ability.timestamp) };
    }

    perform() {
        const { source } = this.ability;
        const whileSourceRemains = this.duration === EffectDuration.UntilSourceLeaves;
        const whileSourceControlled = this.duration === EffectDuration.WhileSourceControlled;
        if (whileSourceControlled && lapsedControlDurations.has(this.ability)) return;
        // CR 611.2b–c: The duration must still be able to begin. Fix the recipients at resolution.
        if (whileSourceRemains && !(source.zone instanceof Battlefield)) return;
        const recipients = this.recipients();
        if (!recipients.length) return;
        const layers = gameEventManager.effects.layers;
        const timestamp = layers.nextTimestamp();
        const changes = this.layerChanges(() => timestamp);
        if (!changes.length) return;
        // Source departure ends the effect immediately, including during zone-change record collection.
        const activeChanges = whileSourceRemains ? changes.map(part => ({
            ...part, prepare: object => source.zone instanceof Battlefield ? part.prepare(object) : undefined,
        } satisfies LayerChange)) : changes;
        const remainsControlled = whileSourceControlled && sourceRemainsControlled(this.ability);
        const end = gameEventManager.effects.startContinuous(this.ability, {
            kind: ContinuousEffectKind.Layered, timestamp,
            forAsLongAs: remainsControlled ? states => remainsControlled(states) && recipients.some(object => !object.retired) : undefined,
            effect: { select: () => recipients, changes: activeChanges },
        });
        if (this.duration === EffectDuration.UntilEndOfTurn) {
            gameEventManager.onGamePerformed(GameEventType.Cleanup, end, { once: true });
        } else if (this.duration === EffectDuration.UntilNextUpkeep) {
            // 611.2a: The controller is fixed when the effect is created.
            const controller = this.ability.controller ?? source.controller ?? source.owner;
            gameEventManager.onGamePerformed<GameEvent_StepStart>(GameEventType.StepStart, end, {
                once: true, matches: event => event.stepIndex === StepIndex.Upkeep && event.player === controller,
            });
        } else if (this.duration === EffectDuration.UntilEndOfCombat) {
            // CR 511.2: The effect lasts through the end of combat step.
            gameEventManager.onGamePerformed<GameEvent_StepEnd>(GameEventType.StepEnd, end, {
                once: true, matches: event => event.stepIndex === StepIndex.EndOfCombat,
            });
        } else if (whileSourceRemains) {
            const stop = gameEventManager.records.on(GameRecordType.ZoneChanged, ({ oldObject }) => {
                if (oldObject === source || recipients.every(object => object.retired)) {
                    stop();
                    end();
                }
            });
        }
    }
}
