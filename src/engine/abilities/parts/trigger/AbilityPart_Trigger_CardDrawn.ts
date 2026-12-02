import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_CardDrawn extends AbilityPart_EventTrigger {
    opponentOnly = false;
    savePlayerAs?: string;
    saveCardAs?: string;

    protected subscribe(prepare: PrepareTrigger) {
        return gameEventManager.records.on(GameRecordType.CardDrawn, ({ player, card }) => {
            if (this.opponentOnly && player === this.ability.source.controller) return;
            prepare({
                ...(this.savePlayerAs ? { [this.savePlayerAs]: [player] } : {}),
                ...(this.saveCardAs ? { [this.saveCardAs]: [card] } : {}),
            })();
        });
    }
}
