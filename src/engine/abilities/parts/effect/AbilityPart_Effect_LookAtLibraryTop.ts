import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_LookAtLibraryTop extends AbilityPart_Effect {
    player: GrammarKey;
    chooser: GrammarKey = "CONTROLLER";
    count = 1;
    outSignal?: string;

    perform() {
        const owner = resolveAbilityGrammar(this.player, this.ability);
        const player = resolveAbilityGrammar(this.chooser, this.ability);
        if (!(owner instanceof Player) || !(player instanceof Player)) return;

        const finish = () => { if (this.outSignal) this.ability.fireSignal(this.outSignal); };
        const options = owner.library.getTopXCards(this.count).reverse();
        if (!options.length) return finish();
        // CR 701.20e: Only the specified player looks at the cards, without changing their order.
        game.requestResolutionChoice({ player, sourceName: this.ability.source.name, prompt: "Look at the top of the library.",
            options, count: 0, presentation: CardChoicePresentation.Look, lookAtOptions: true, visibility: CardChoiceVisibility.Private,
        }, finish);
    }
}
