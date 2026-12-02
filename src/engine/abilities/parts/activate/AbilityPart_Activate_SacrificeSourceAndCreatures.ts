import { actionResult,type ActionResult } from "@engine/ActionResult";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { CardType } from "~/defs";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_SacrificeSourceAndCreatures extends AbilityPart_Activate {
    saveAmountAs: string;
    saveCardsAs: string;

    private canSacrifice(permanent: Permanent) {
        const player = this.ability.activator;
        return permanent.zone instanceof Battlefield && permanent.controller === player
            && gameEventManager.checkEvent(new GameEvent_SacrificePermanent(player, permanent));
    }

    canActivate() {
        return this.ability.source instanceof Permanent && this.canSacrifice(this.ability.source);
    }

    payCost(): ActionResult {
        const { ability } = this;
        const { source,activator: player } = ability;
        if (!(source instanceof Permanent) || !this.canSacrifice(source)) return false;
        const legal = (object: Permanent) => object !== source && object.hasType(CardType.Creature) && this.canSacrifice(object);
        const candidates = player.battlefield.objects.filter(legal);
        return actionResult(finish => {
            const sacrifice = (creatures: readonly Permanent[]) => {
                // CR 118.9, 608.2h: Pay the sacrifices together, retaining the creatures' powers and moved objects.
                ability.slate[this.saveAmountAs] = [creatures.reduce((sum, permanent) => sum + permanent.power, 0)];
                const sacrifices = [source, ...creatures].map(permanent => new GameEvent_SacrificePermanent(player, permanent));
                gameEventManager.performSimultaneous(sacrifices);
                gameEventManager.continueResolution(() => {
                    ability.slate[this.saveCardsAs] = sacrifices.flatMap(move => move.newObject ? [move.newObject] : []);
                    finish(true);
                });
            };
            if (!candidates.length) return sacrifice([]);
            game.requestResolutionChoice({ player, sourceName: source.name, prompt: "Choose creatures to sacrifice.",
                options: candidates, minCount: 0, count: candidates.length, visibility: CardChoiceVisibility.Public, earlierChoices: [] },
            cards => sacrifice(cards.filter(card => card instanceof Permanent)),
            card => card instanceof Permanent && legal(card));
        });
    }
}
