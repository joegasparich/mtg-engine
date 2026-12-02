import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DiscardCause } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_DiscardedByOpponent extends AbilityPart_EventTrigger {
    override sourceZone = ZoneKind.Graveyard as const;
    saveAs: GrammarKey;

    protected subscribe(prepare: PrepareTrigger) {
        const { source } = this.ability;
        // CR 603.6c, 701.9c: Watch the card in its public destination and ignore unrevealed discards.
        return gameEventManager.records.onBatch(records => {
            const moved = records.find(record => record.type === GameRecordType.ZoneChanged && record.newObject === source);
            if (!moved || moved.type !== GameRecordType.ZoneChanged) return;
            for (const record of records) {
                if (record.type === GameRecordType.CardDiscarded && record.card === moved.oldObject
                    && record.cause === DiscardCause.Effect && record.effectController && game.opponentsOf(record.player).includes(record.effectController))
                    prepare({ [this.saveAs]: [record.effectController] })();
            }
        });
    }
}
