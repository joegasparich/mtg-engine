import { type Ability,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import Player from "@engine/Player";

export interface PlayerSelection {
    target?: GrammarKey;
    opponentsOf?: GrammarKey;
    saveAs: string;
}

export function selectPlayers(ability: Ability, { target, opponentsOf }: Omit<PlayerSelection, "saveAs">): Player[] {
    let players = game.remainingPlayers;
    if (target !== undefined) {
        const player = resolveAbilityGrammar(target, ability);
        players = player instanceof Player && players.includes(player) ? [player] : [];
    }
    if (opponentsOf === undefined)
        return [...players];

    // CR 102.2, 102.3: In a game without teams, all other players are opponents.
    const player = resolveAbilityGrammar(opponentsOf, ability);
    return player instanceof Player ? players.filter(other => other !== player) : [];
}

export function chooseOpponent(player: Player, sourceName: string, finish: (opponent?: Player) => void) {
    const opponents = game.opponentsOf(player);
    if (opponents.length <= 1) {
        finish(opponents[0]);
        return;
    }

    const choice: OptionChoice = {
        kind: ResolutionChoiceKind.Option, player, sourceName, prompt: "Choose an opponent.",
        options: opponents.map(opponent => opponent.name),
        submit: (actor, index) => game.submitResolutionChoice(choice, actor,
            () => Number.isInteger(index) && index >= 0 && index < opponents.length,
            () => finish(opponents[index])),
    };
    game.openResolutionChoice(choice);
}
