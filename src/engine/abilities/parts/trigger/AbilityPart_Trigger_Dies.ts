import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { selectRecordsThisTurn } from "@engine/abilities/GameRecordSelection";
import { beforeZoneChange,GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import { GameRecordType } from "@engine/events/GameRecord";
import { Graveyard } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_Dies extends AbilityPart_EventTrigger {
    subject: GrammarKey | CardPredicate = "THIS";
    storeAs?: GrammarKey;
    storeAfterAs?: GrammarKey;
    controlledBy?: GrammarKey;
    damagedBy?: GrammarKey;
    excludeSacrifice = false;
    beforeMoveSignal?: string;
    protected subscribe(prepare: PrepareTrigger) {
        const { ability } = this;
        return beforeZoneChange(move => {
            const dying = move.departingPermanent;
            if (!dying || !(move.newZone instanceof Graveyard)
                || (this.excludeSacrifice && move instanceof GameEvent_SacrificePermanent)
                || (this.controlledBy && dying.controller !== resolveAbilityGrammar(this.controlledBy, ability)))
                return;
            const matches = typeof this.subject === "string" ? dying === resolveAbilityGrammar(this.subject, ability)
                : matchesCardPredicate(dying, this.subject);
            if (!matches || (this.damagedBy && !selectRecordsThisTurn(ability, {
                type: GameRecordType.DamageDealt, source: this.damagedBy,
            }).some(record => record.recipient === dying)))
                return;

            // 603.2c, 603.10a: Each matching death reads the pre-move battlefield into its own slate.
            const inputs = this.storeAs ? { [this.storeAs]: [dying] } : {};
            const finish = prepare(inputs, this.beforeMoveSignal);
            return record => finish(this.storeAfterAs ? { [this.storeAfterAs]: [record.newObject] } : undefined);
        });
    }
}
