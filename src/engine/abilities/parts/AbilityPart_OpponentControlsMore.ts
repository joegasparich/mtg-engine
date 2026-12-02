import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import type { CardPredicate } from "~/defs";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_OpponentControlsMore extends AbilityPart {
    player: GrammarKey = "CONTROLLER";
    predicate?: CardPredicate;

    meetsCondition() {
        const player = resolveAbilityGrammar(this.player, this.ability);
        if (!(player instanceof Player)) return false;
        const count = (controller: Player) => controller.battlefield.objects.filter(permanent =>
            matchesCardPredicate(permanent, this.predicate)).length;
        const own = count(player);
        // CR 603.4: An intervening if condition checks when the ability triggers and when it resolves.
        return game.opponentsOf(player).some(opponent => count(opponent) > own);
    }
}
