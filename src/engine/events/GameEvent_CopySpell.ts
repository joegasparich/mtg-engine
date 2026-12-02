import Card,{ CardKind } from "@engine/Card";
import { CopyUtility } from "@engine/CopyUtility";
import { game } from "@engine/Game";
import { Spell } from "@engine/GameObject";
import type Player from "@engine/Player";
import { type CardDef,CardType } from "~/defs";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_CopySpell extends GameEvent {
    type = GameEventType.CopySpell;

    readonly copy: Spell;

    constructor(readonly original: Spell, controller: Player, definition: Readonly<CardDef> = CopyUtility.getCopiableDefinition(original)) {
        super();
        // 707.10: Bind fresh abilities to the copy and inherit the original casting decisions.
        const card = new Card(definition, controller, CardKind.SpellCopy);
        this.copy = new Spell(card, controller, original.targets, original.chosenX, original.chosenMode, original.additionalCostCard,
            false, original.targetDivision);
        this.label = `Player ${controller.id} copied ${original.logName}`;
    }

    perform(record: AppendGameRecord) {
        if (this.copy.owner.lossReason !== undefined || this.original.zone !== game.stack || this.copy.zone || this.copy.retired
            || !(this.original.hasType(CardType.Instant) || this.original.hasType(CardType.Sorcery))) return false;
        // 707.10c: Put the copy directly on the stack with its final targets.
        game.stack.onEnter(this.copy);
        record({ type: GameRecordType.SpellCopied, original: this.original, copy: this.copy });
        return true;
    }
}
