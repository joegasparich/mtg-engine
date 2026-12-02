import { resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_AttachPermanent } from "@engine/events/GameEvent_AttachPermanent";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_EnchantmentAlteration extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const aura = resolveAbilityGrammar("AURA", this.ability);
        const player = this.ability.controller ?? this.ability.source.controller;
        if (!(aura instanceof Permanent) || !(aura.attachedTo instanceof Permanent) || !player) return;
        const current = aura.attachedTo;
        // CR 303.4j: A player can move the Aura only to a legal attachment sharing the required type.
        const types = [CardType.Creature, CardType.Land].filter(type => current.hasType(type));
        const options = game.remainingPlayers.flatMap(seat => seat.battlefield.objects).filter(candidate =>
            candidate !== current && types.some(type => candidate.hasType(type)) && aura.canAttachTo(candidate));
        if (!options.length) return;
        game.requestResolutionChoice({ player, sourceName: this.ability.source.name, prompt: "Choose a new permanent for the Aura.",
            visibility: CardChoiceVisibility.Public, earlierChoices: [], options, count: 1,
        }, ([recipient]) => { if (recipient) effect.emit(new GameEvent_AttachPermanent(aura, recipient)); });
    }
}
