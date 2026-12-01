import { setBasicLandType } from "@engine/abilities/BasicLandTypeChange";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CounterKind,CounterOperation } from "@engine/Counters";
import { ContinuousEffectKind,type OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { CardObject,Permanent } from "@engine/GameObject";
import { BasicLandType,CardType } from "~/defs";
import { readWord,WordKind } from "~/rulesWords";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

// CR 400.7, 607.1: Each battlefield object remembers its own placements and removals.
const marked = new WeakMap<CardObject, WeakSet<Permanent>>();
const cleared = new WeakMap<CardObject, WeakSet<Permanent>>();

@RegisterAbilityPart
export class AbilityPart_CyclopeanTomb extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        if (this.ability.triggered) return this.chooseLand(effect);
        const land = this.ability.slate.LAND?.[0];
        if (!(land instanceof Permanent) || land.retired) return;
        const type = readWord(BasicLandType.Swamp, WordKind.BasicLandType, this.ability.wordReplacements);
        this.changeCounters(effect, land, CounterOperation.Put, 1);
        effect.continueResolution(() => {
            if (land.retired || !land.counters.has(CounterKind.Mire)) return;
            const end = gameEventManager.effects.startContinuous(this.ability, {
                kind: ContinuousEffectKind.Layered,
                effect: { select: () => [land], changes: [setBasicLandType(() => land.counters.has(CounterKind.Mire) ? type : undefined)] },
            });
            // CR 611.2b: Once the last counter is gone, later counters cannot restart this effect.
            const stop = gameEventManager.records.onBatch(() => {
                if (land.retired || !land.counters.has(CounterKind.Mire)) {
                    stop();
                    end();
                }
            });
        });
    }

    private chooseLand(effect: OneShotEffect) {
        const { source, controller } = this.ability;
        const eligible = (land: CardObject) => land instanceof Permanent && !land.retired && land.hasType(CardType.Land)
            && land.counters.has(CounterKind.Mire) && marked.get(source)?.has(land) && !cleared.get(source)?.has(land);
        const lands = game.players.flatMap(player => player.battlefield.objects).filter(eligible);
        const remove = (land: Permanent) => this.changeCounters(effect, land, CounterOperation.Remove, land.counters.get(CounterKind.Mire));
        if (lands.length === 1) remove(lands[0]);
        else if (lands.length > 1)
            game.requestResolutionChoice({ player: controller, sourceName: source.name, prompt: "Choose a land to remove all mire counters from.",
                options: lands, count: 1, visibility: CardChoiceVisibility.Public, earlierChoices: [] },
            ([land]) => { if (land instanceof Permanent) remove(land); }, eligible);
    }

    private changeCounters(effect: OneShotEffect, land: Permanent, operation: CounterOperation, amount: number) {
        const { source } = this.ability;
        const putting = operation === CounterOperation.Put;
        const history = putting ? marked : cleared;
        // A prevented change leaves the land’s eligibility untouched.
        const stop = gameEventManager.records.on(putting ? GameRecordType.CountersPut : GameRecordType.CountersRemoved, record => {
            if (record.holder !== land || record.kind !== CounterKind.Mire || record.cause.effect !== effect) return;
            if (!history.has(source)) history.set(source, new WeakSet());
            history.get(source).add(land);
        });
        effect.performImmediate(new GameEvent_ChangeCounters(land, CounterKind.Mire, operation, amount));
        effect.continueResolution(stop);
    }
}
