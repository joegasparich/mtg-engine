import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_LandPlayed extends AbilityPart_EventTrigger {
    afterFirst = false;

    protected subscribe(prepare: PrepareTrigger) {
        const records = gameEventManager.records;
        return records.on(GameRecordType.LandPlayed, play => {
            if (play.player !== this.ability.source.controller) return;
            // The first land is fixed even if the enchantment entered later in the turn.
            if (this.afterFirst && records.thisTurn(GameRecordType.LandPlayed).find(record => record.player === play.player) === play)
                return;
            prepare()();
        });
    }
}
