import { resolveAbilityGrammar,type GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { PlayerAction_PlayCard } from "@engine/actions/PlayerAction_PlayCard";
import { game } from "@engine/Game";
import { CardObject,Spell } from "@engine/GameObject";
import Player from "@engine/Player";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_WordOfCommand extends AbilityPart_Effect {
    player: GrammarKey;
    card: GrammarKey;

    perform() {
        const { source } = this.ability;
        const player = resolveAbilityGrammar(this.player, this.ability);
        const card = resolveAbilityGrammar(this.card, this.ability);
        if (!(source instanceof Spell) || !(player instanceof Player) || !(card instanceof CardObject)) return;

        const controller = source.controller;
        const control = (spell: Spell) => game.controlPlayerDuringResolution(spell, player, controller);
        control(source);
        new PlayerAction_PlayCard(card, { source, card, mustSpendProducedMana: true, allowManaSource: land => land.hasType(CardType.Land), onCast: control })
            .perform(player);
    }
}
