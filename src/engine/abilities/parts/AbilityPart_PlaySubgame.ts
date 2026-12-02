import { RegisterAbilityPart } from "@engine/abilities/registry";
import { game } from "@engine/Game";
import gameEventManager from "@engine/events/GameEventManager";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_PlaySubgame extends AbilityPart_Effect {
    nonwinnerAs: string;
    outSignal: string;

    perform() {
        gameEventManager.continueResolution(() => game.playSubgame(nonwinners => {
            for (const player of nonwinners) {
                this.ability.slate[this.nonwinnerAs] = [player];
                this.ability.fireSignal(this.outSignal);
            }
        }));
    }
}
