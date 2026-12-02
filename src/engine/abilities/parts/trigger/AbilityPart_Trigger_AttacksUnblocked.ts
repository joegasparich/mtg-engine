import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_AttacksUnblocked extends AbilityPart_EventTrigger {
    protected subscribe(prepare: PrepareTrigger) {
        return gameEventManager.records.on(GameRecordType.AttacksUnblocked, () => prepare()(), {
            matches: ({ attacker }) => attacker === this.ability.source,
        });
    }
}
