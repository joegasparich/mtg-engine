import Card,{ CardKind } from "@engine/Card";
import { CopyUtility } from "@engine/CopyUtility";
import { game } from "@engine/Game";
import { type CardObject,Spell } from "@engine/GameObject";
import type Player from "@engine/Player";
import { type CardDef,CardType } from "~/defs";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type RecordRulesEvent,RulesEventType } from "./RulesEvent";

export class GameEvent_CopySpell extends GameEvent {
    type = GameEventType.CopySpell;

    readonly copy: Spell;

    constructor(readonly original: Spell, controller: Player, definition: Readonly<CardDef> = CopyUtility.getCopiableDefinition(original)) {
        super();
        // 707.10: Bind fresh abilities to the copy and inherit the original casting decisions.
        const card = new Card(definition, controller, CardKind.SpellCopy);
        this.copy = new Spell(card, controller, original.targets, original.chosenX, original.chosenMode, original.additionalCostCard);
        this.label = `Player ${controller.id} copied ${original.logName}`;
    }

    perform(record: RecordRulesEvent) {
        if (this.original.zone !== game.stack || this.copy.zone || this.copy.retired
            || !(this.original.hasType(CardType.Instant) || this.original.hasType(CardType.Sorcery))) return false;
        // 707.10c: Put the copy directly on the stack with its final targets.
        game.stack.onEnter(this.copy);
        record({ type: RulesEventType.SpellCopied, original: this.original, copy: this.copy });
        return true;
    }
}

export class GameEvent_CeaseToExist extends GameEvent {
    type = GameEventType.CeaseToExist;
    readonly zone = this.object.zone;

    constructor(readonly object: CardObject) {
        super();
        this.label = `The copy of ${object.name} ceased to exist`;
    }

    perform() {
        if (this.object.card.kind !== CardKind.SpellCopy || !this.zone || this.zone === game.stack || this.object.zone !== this.zone)
            return false;
        this.zone.onLeave(this.object);
        return true;
    }
}
