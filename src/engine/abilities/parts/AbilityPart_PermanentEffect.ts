import { EffectDuration } from "@engine/abilities/EffectDuration";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import type { LayerChange } from "@engine/effects/Layers";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import type { GameEvent_StepEnd } from "@engine/events/GameEvent_Step";
import { StepIndex } from "@engine/Step";
import { GameRecordType } from "@engine/events/GameRecord";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_ModeEffect } from "./AbilityPart_ModeEffect";

export abstract class AbilityPart_PermanentEffect extends AbilityPart_ModeEffect {
    permanentsFrom: string;
    duration?: EffectDuration;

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
            kind: ContinuousEffectKind.Layered, timestamp, effect: { select: () => recipients, changes: activeChanges },
        });
        if (this.duration === EffectDuration.UntilEndOfTurn) {
            gameEventManager.onGamePerformed(GameEventType.Cleanup, end, { once: true });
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
