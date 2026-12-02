import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { change,Layer } from "@engine/effects/Layers";
import { GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { type BasicLandType,CardType } from "~/defs";
import { AbilityPart,type FinishEntryReplacement } from "../AbilityPart";

// CR 400.7: Retain the count only for this battlefield object.
const sacrificedForests = new WeakMap<Permanent, number>();

@RegisterAbilityPart
export class AbilityPart_WoodElemental extends AbilityPart {
    landType: BasicLandType;

    replaceEntry(entering: Permanent, resume: FinishEntryReplacement) {
        const player = entering.controller;
        const legal = (permanent: Permanent) => permanent.controller === player
            && matchesCardPredicate(permanent, { cardType: CardType.Land, cardSubtype: this.landType, tapped: false })
            && gameEventManager.checkEvent(new GameEvent_SacrificePermanent(player, permanent));
        const options = player.battlefield.objects.filter(legal);
        if (!options.length) return resume();
        game.requestResolutionChoice({ player, sourceName: entering.name, prompt: "Choose any number of untapped Forests to sacrifice.",
            options, minCount: 0, count: options.length, visibility: CardChoiceVisibility.Public, earlierChoices: [] }, cards => {
            const sacrifices = cards.flatMap(card => card instanceof Permanent ? [new GameEvent_SacrificePermanent(player, card)] : []);
            resume({ beforeEntry: sacrifices, apply: () => {
                sacrificedForests.set(entering, sacrifices.filter(move => move.newObject).length);
            } });
        }, card => card instanceof Permanent && legal(card));
    }
}

@RegisterAbilityPart
export class AbilityPart_WoodElementalStats extends AbilityPart {
    layerEffect() {
        const source = this.ability.source;
        return { characteristicDefining: true, select: () => [source], changes: [
            change(Layer.DefinePT, () => [source instanceof Permanent ? sacrificedForests.get(source) ?? 0 : 0] as const,
                (state, count) => { state.power = state.toughness = count; }),
        ] };
    }
}
