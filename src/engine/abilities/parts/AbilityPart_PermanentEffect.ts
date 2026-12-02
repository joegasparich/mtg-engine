import type { Ability } from "@engine/abilities/Ability";
import { sourceRemainsTapped,watchActivationDuration } from "@engine/abilities/ActivationDuration";
import { EffectDuration } from "@engine/abilities/EffectDuration";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import type { LayerChange,LayerCondition } from "@engine/effects/Layers";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import type { GameEvent_StepEnd,GameEvent_StepStart } from "@engine/events/GameEvent_Step";
import { GameRecordType } from "@engine/events/GameRecord";
import { StepIndex } from "@engine/Step";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_ModeEffect } from "./AbilityPart_ModeEffect";

const lapsedDurations = new WeakSet<Ability>();

function sourceRemainsControlled({ source, controller }: Ability): LayerCondition {
    return states => source.zone instanceof Battlefield && !!controller && controller.lossReason === undefined
        && states.get(source)?.controller === controller;
}

function activationDuration(duration: EffectDuration) {
    if (duration === EffectDuration.WhileSourceControlled) return sourceRemainsControlled;
    if (duration === EffectDuration.WhileSourceTapped) return sourceRemainsTapped;
    if (duration === EffectDuration.WhileSourceControlledAndTapped) return (ability: Ability): LayerCondition => {
        const controlled = sourceRemainsControlled(ability);
        const tapped = sourceRemainsTapped(ability);
        return states => controlled(states) && tapped(states);
    };
}

export abstract class AbilityPart_PermanentEffect extends AbilityPart_ModeEffect {
    permanentsFrom: string;
    duration?: EffectDuration;
    private stopWatchingActivations?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        const duration = activationDuration(this.duration);
        if (!this.continuous && duration && ability.source.zone instanceof Battlefield)
            this.stopWatchingActivations = watchActivationDuration(ability, duration, lapsedDurations);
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
        const duration = activationDuration(this.duration)?.(this.ability);
        if (duration && lapsedDurations.has(this.ability)) return;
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
        const end = gameEventManager.effects.startContinuous(this.ability, {
            kind: ContinuousEffectKind.Layered, timestamp,
            forAsLongAs: duration ? states => duration(states) && recipients.some(object => !object.retired) : undefined,
            effect: { select: () => recipients, changes: activeChanges },
        });
        if (this.duration === EffectDuration.UntilEndOfTurn) {
            gameEventManager.onGamePerformed(GameEventType.Cleanup, end, { once: true });
        } else if (this.duration === EffectDuration.UntilNextUpkeep || this.duration === EffectDuration.UntilEndOfNextUpkeep) {
            // 611.2a: The controller is fixed when the effect is created.
            const controller = this.ability.controller ?? source.controller ?? source.owner;
            const upkeep = { once: true, matches: (event: GameEvent_StepStart | GameEvent_StepEnd) =>
                event.stepIndex === StepIndex.Upkeep && event.player === controller };
            const endOfNext = this.duration === EffectDuration.UntilEndOfNextUpkeep;
            gameEventManager.onGamePerformed<GameEvent_StepStart>(GameEventType.StepStart, () => {
                if (endOfNext) gameEventManager.onGamePerformed<GameEvent_StepEnd>(GameEventType.StepEnd, end, upkeep);
                else end();
            }, upkeep);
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
