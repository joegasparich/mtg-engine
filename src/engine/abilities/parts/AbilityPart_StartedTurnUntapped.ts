import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_StartedTurnUntapped extends AbilityPart {
    meetsCondition() {
        // CR 502.3, 603.4: Read the pre-untap snapshot, including when the condition is checked again on resolution.
        const [turn] = gameEventManager.records.thisTurn(GameRecordType.TurnStarted);
        const state = turn?.controlledPermanents.find(permanent => permanent.id === this.ability.source.id);
        return state?.tapped === false;
    }
}
