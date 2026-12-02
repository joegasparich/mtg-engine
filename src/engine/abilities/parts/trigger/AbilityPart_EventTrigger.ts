import type { Ability } from "@engine/abilities/Ability";
import { getSelectionZones } from "@engine/abilities/ZoneSelection";
import { game } from "@engine/Game";
import { TriggeredStackAbility } from "@engine/GameObject";
import type Player from "@engine/Player";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_Trigger } from "./AbilityPart_Trigger";

// Leaves-the-battlefield triggers capture the pre-move state and queue only after a successful move.
export type PrepareTrigger = (inputs?: Ability["slate"], beforeMoveSignal?: string) => (committedInputs?: Ability["slate"]) => void;

export abstract class AbilityPart_EventTrigger extends AbilityPart_Trigger {
    sourceZone: ZoneKind.Battlefield | ZoneKind.Graveyard | ZoneKind.Exile = ZoneKind.Battlefield;
    private stopListening?: () => void;

    protected abstract subscribe(prepare: PrepareTrigger): () => void;

    setup(ability: Ability) {
        super.setup(ability);
        // 113.6: A printed trigger listens while its source is in the specified zone.
        if (getSelectionZones(ability, { zone: this.sourceZone }).includes(ability.source.zone))
            this.stopListening ??= this.listen();
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }

    listen(delayedController?: Player, recurring = false) {
        const { ability } = this;
        let consumed = false;
        const stop = this.subscribe((inputs, beforeMoveSignal) => {
            const controller = delayedController ?? ability.source.controller ?? ability.source.owner;
            const trigger = TriggeredStackAbility.create(controller, ability, this.outSignal, inputs);
            if (beforeMoveSignal) trigger?.ability.fireSignal(beforeMoveSignal);
            return committedInputs => {
                if (consumed) return;
                if (delayedController && !recurring) {
                    // 603.7b: Consume the one-shot registration at the specified event.
                    consumed = true;
                    stop();
                }
                if (trigger) {
                    Object.assign(trigger.ability.slate, committedInputs);
                    game.stack.queueTrigger(trigger);
                }
            };
        });
        return stop;
    }
}
