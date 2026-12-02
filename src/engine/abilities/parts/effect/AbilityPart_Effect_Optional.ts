import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_Optional extends AbilityPart_Effect {
    player: GrammarKey = "CONTROLLER";
    prompt: string;
    acceptLabel: string;
    declineLabel: string;
    onAccept?: string;
    onDecline?: string;

    perform() {
        const player = resolveAbilityGrammar(this.player, this.ability);
        if (!(player instanceof Player)) return;
        const { prompt, acceptLabel, declineLabel } = this;
        game.requestOptionalChoice({ player, sourceName: this.ability.source.name, prompt, acceptLabel, declineLabel }, decision => {
            const signal = decision === OptionalDecision.Accept ? this.onAccept : this.onDecline;
            if (signal) this.ability.fireSignal(signal);
        });
    }
}
