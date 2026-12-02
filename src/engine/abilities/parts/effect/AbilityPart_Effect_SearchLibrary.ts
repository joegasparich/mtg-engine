import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardChoicePresentation,CardChoiceVisibility,OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import type { CardObject } from "@engine/GameObject";
import Player from "@engine/Player";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_SearchLibrary extends AbilityPart_Effect {
    player: GrammarKey = "CONTROLLER";
    predicate?: CardPredicate;
    count = 1;
    optional = false;
    saveAs: GrammarKey;
    prompt = "Search your library.";
    outSignal?: string;

    perform() {
        const player = resolveAbilityGrammar(this.player, this.ability);
        if (!(player instanceof Player) || player.lossReason !== undefined) return;

        const finish = (cards: readonly CardObject[]) => {
            this.ability.slate[this.saveAs] = cards;
            if (this.outSignal) this.ability.fireSignal(this.outSignal);
        };
        const search = () => {
            const options = player.library.objects.filter(card => matchesCardPredicate(card, this.predicate));
            if (options.length === 0) return finish([]);
            // CR 701.23b: When searching a hidden zone for cards with a quality, finding none is legal.
            const count = Math.min(options.length, this.count);
            game.requestResolutionChoice({ player, sourceName: this.ability.source.name, prompt: this.prompt,
                options, count, minCount: this.predicate ? 0 : count,
                presentation: CardChoicePresentation.MultiCardList, lookAtOptions: true, visibility: CardChoiceVisibility.Private,
            }, finish);
        };
        if (!this.optional) return search();
        game.requestOptionalChoice({ player, sourceName: this.ability.source.name, prompt: this.prompt,
            acceptLabel: "Search", declineLabel: "Decline",
        }, decision => { if (decision === OptionalDecision.Accept) search(); });
    }
}
