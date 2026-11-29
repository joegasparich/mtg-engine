import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CastingCost } from "@engine/CastingCost";
import { GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { type CardObject,Permanent } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_Cast_Sacrifice extends AbilityPart implements CastingCost {
    predicate?: CardPredicate;
    prompt: string;
    saveAs: string;

    getCastingCost() { return this; }

    options() {
        const player = this.ability.source.controller ?? this.ability.source.owner;
        return player.battlefield.objects.filter(card => matchesCardPredicate(card, this.predicate)
            && gameEventManager.checkEvent(new GameEvent_SacrificePermanent(player, card)));
    }

    canCast() { return this.options().length > 0; }

    pay(card: CardObject) {
        const player = this.ability.source.controller;
        if (!(card instanceof Permanent) || !this.options().includes(card)
            || !gameEventManager.performImmediate(new GameEvent_SacrificePermanent(player, card)))
            return false;

        // 608.2h: The retired permanent retains its last battlefield characteristics.
        this.ability.slate[this.saveAs] = [card];
        return true;
    }
}
