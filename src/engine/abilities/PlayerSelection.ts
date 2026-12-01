import { type Ability,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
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
