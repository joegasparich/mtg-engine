import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_AttacksUnblocked extends AbilityPart_EventTrigger {
    saveDefenderAs?: string;

    protected subscribe(prepare: PrepareTrigger) {
        return gameEventManager.records.on(GameRecordType.AttacksUnblocked, ({ defender }) =>
            prepare(this.saveDefenderAs ? { [this.saveDefenderAs]: [defender] } : {})(), {
            matches: ({ attacker }) => attacker === this.ability.source,
        });
    }
}
