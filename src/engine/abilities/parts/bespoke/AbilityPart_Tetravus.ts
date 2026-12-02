import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CounterKind,CounterOperation } from "@engine/Counters";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import { GameEvent_CreateToken } from "@engine/events/GameEvent_CreateToken";
import { CardChoiceVisibility,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import { tokenDefinitions } from "~/index";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

enum TetravusOperation {
    Create = "Create",
    Reclaim = "Reclaim",
}

const createdBy = new WeakMap<CardObject, CardObject>();

@RegisterAbilityPart
export class AbilityPart_Tetravus extends AbilityPart_Effect {
    operation: TetravusOperation;

    perform(effect: OneShotEffect) {
        const { source, controller } = this.ability;
        if (!controller) return;
        if (this.operation === TetravusOperation.Create) this.create(effect, source, controller);
        else this.reclaim(effect, source, controller);
    }

    private create(effect: OneShotEffect, source: CardObject, player: Player) {
        if (!(source.zone instanceof Battlefield)) return;
        const kind = CounterKind.PlusOnePlusOne;
        const max = source.counters.get(kind) ?? 0;
        if (!max) return;
        game.requestNumberChoice({
            kind: ResolutionChoiceKind.CounterCount, player, sourceName: source.name, required: true, max,
            prompt: "How many +1/+1 counters do you want to remove?",
        }, amount => {
            if (!amount) return;
            const remove = new GameEvent_ChangeCounters(source, kind, CounterOperation.Remove, amount);
            effect.emit(remove);
            effect.continueResolution(() => {
                const removed = gameEventManager.records.thisTurn(GameRecordType.CountersRemoved)
                    .find(record => record.cause === remove)?.amount ?? 0;
                const creates = Array.from({ length: removed }, () => new GameEvent_CreateToken(player, tokenDefinitions.Tetravite));
                if (!creates.length) return;
                effect.performSimultaneous(creates);
                effect.continueResolution(() => {
                    for (const creation of creates)
                        if (creation.newObject instanceof Permanent) createdBy.set(creation.newObject, source);
                });
            });
        });
    }

    private reclaim(effect: OneShotEffect, source: CardObject, player: Player) {
        // CR 607.2: Tokens are linked to the specific Tetravus that made them, regardless of control.
        const options = game.remainingPlayers.flatMap(participant => participant.battlefield.objects)
            .filter(token => createdBy.get(token) === source);
        if (!options.length) return;
        game.requestResolutionChoice({
            player, sourceName: source.name, prompt: "Choose any number of linked tokens to exile.",
            options, minCount: 0, count: options.length, visibility: CardChoiceVisibility.Public, earlierChoices: [],
        }, tokens => {
            if (!tokens.length) return;
            const exiles = tokens.map(token => new GameEvent_ChangeCardZone(token, game.exile));
            effect.performSimultaneous(exiles);
            effect.continueResolution(() => {
                const amount = exiles.filter(move => move.newObject && move.newZone === game.exile).length;
                if (amount && source.zone instanceof Battlefield)
                    effect.emit(new GameEvent_ChangeCounters(source, CounterKind.PlusOnePlusOne, CounterOperation.Put, amount));
            });
        });
    }
}
