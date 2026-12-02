import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { CardObject } from "@engine/GameObject";
import type { ZoneKind } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

type Destination = ZoneKind.Hand | ZoneKind.Graveyard;

@RegisterAbilityPart
export class AbilityPart_Effect_MoveMatchingName extends AbilityPart_Effect {
    card: GrammarKey;
    nameFrom: GrammarKey;
    matchDestination: Destination;
    otherwiseDestination: Destination;

    perform(effect: OneShotEffect) {
        const card = resolveAbilityGrammar(this.card, this.ability);
        const name = resolveAbilityGrammar(this.nameFrom, this.ability);
        if (!(card instanceof CardObject) || !card.zone || typeof name !== "string") return;
        const destination = card.owner[card.name === name ? this.matchDestination : this.otherwiseDestination];
        effect.emit(new GameEvent_ChangeCardZone(card, destination));
    }
}
