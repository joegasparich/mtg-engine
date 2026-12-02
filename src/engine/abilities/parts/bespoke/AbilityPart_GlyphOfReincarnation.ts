import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { ResolutionPreview } from "@engine/abilities/ResolutionPreview";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone,GameEvent_DestroyPermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { Battlefield,Graveyard } from "@engine/Zone";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_GlyphOfReincarnation extends AbilityPart_Effect {
    private blockedCreatures() {
        const [wall] = this.ability.readSlateValues("TARGET");
        if (!(wall instanceof Permanent)) return;
        return new Map(gameEventManager.records.thisTurn(GameRecordType.BecomesBlockedBy)
            .filter(record => record.blocker === wall).map(record => [record.attacker, record.attackerController]));
    }

    perform(effect: OneShotEffect) {
        const players = this.blockedCreatures();
        if (!players) return;
        const destroys = [...players.keys()].filter(creature => creature.zone instanceof Battlefield)
            .map(creature => new GameEvent_DestroyPermanent(creature, { canRegenerate: false }));
        if (!destroys.length) return;
        effect.performSimultaneous(destroys);
        effect.continueResolution(() => {
            const selection = destroys.filter(destroy => destroy.newObject?.zone instanceof Graveyard);
            const choose = (index: number, moves: GameEvent_ChangeCardZone[]) => {
                const destroy = selection[index];
                if (!destroy) {
                    if (moves.length) effect.performSimultaneous(moves);
                    return;
                }
                const priorController = players.get(destroy.permanent);
                const options = () => priorController.graveyard.objects.filter(card =>
                    card.hasType(CardType.Creature) && !moves.some(move => move.oldObject === card));
                const player = this.ability.controller;
                if (!options().length) return choose(index + 1, moves);
                game.requestResolutionChoice({ player, sourceName: this.ability.source.name,
                    prompt: `Choose a creature card in ${priorController.name}'s graveyard.`,
                    options: options(), count: 1, visibility: CardChoiceVisibility.Public, earlierChoices: [],
                    presentation: CardChoicePresentation.SingleCardList }, ([card]) =>
                    choose(index + 1, [...moves, new GameEvent_ChangeCardZone(card, card.owner.battlefield, { controller: card.owner })]),
                card => options().includes(card));
            };
            choose(0, []);
        });
    }

    previewResolution(signal: string, preview: ResolutionPreview) {
        if (signal !== this.inSignal) return;
        for (const creature of this.blockedCreatures()?.keys() ?? []) preview.destroy(creature, { canRegenerate: false });
    }
}
