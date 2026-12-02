import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import type { Spell } from "@engine/GameObject";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Backdraft extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { source } = this.ability;
        const controller = this.ability.controller ?? source.controller;
        const players = game.remainingPlayers;
        const cast = gameEventManager.records.thisTurn(GameRecordType.SpellCast)
            .filter(record => players.includes(record.player) && record.spell.hasType(CardType.Sorcery));
        const byPlayer = Map.groupBy(cast, record => record.player);
        const eligible = [...byPlayer.keys()];
        if (!eligible.length) return;
        const choose = <T>(options: readonly T[], prompt: string, label: (value: T) => string, done: (value: T) => void) => {
            if (options.length === 1) { done(options[0]); return; }
            const choice: OptionChoice = {
                kind: ResolutionChoiceKind.Option, player: controller, sourceName: source.name, prompt,
                options: options.map(label),
                submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                    () => Number.isInteger(index) && index >= 0 && index < options.length, () => done(options[index])),
            };
            game.openResolutionChoice(choice);
        };
        choose(eligible, "Choose a player who cast a sorcery this turn.", player => player.name, player => {
            const spells = byPlayer.get(player).map(record => record.spell);
            const totals = new Map<Spell, number>(spells.map(spell => [spell, 0]));
            for (const hit of gameEventManager.records.thisTurn(GameRecordType.DamageDealt)) {
                const spell = hit.source as Spell;
                if (totals.has(spell)) totals.set(spell, totals.get(spell) + hit.amount);
            }
            choose(spells, "Choose a sorcery to count its damage.", spell => `${spell.name} · ${totals.get(spell)} damage`, spell => {
                const amount = Math.floor(totals.get(spell) / 2);
                if (amount) effect.emit(new GameEvent_DealDamage(source, player, amount));
            });
        });
    }
}
