import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { CardPredicate } from "~/defs";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_SpellCast extends AbilityPart_EventTrigger {
    player?: GrammarKey;
    predicate?: CardPredicate;

    protected subscribe(prepare: PrepareTrigger) {
        return gameEventManager.records.on(GameRecordType.SpellCast, ({ player, spell }) => {
            if ((!this.player || player === resolveAbilityGrammar(this.player, this.ability))
                && matchesCardPredicate(spell, this.predicate))
                prepare()();
        });
    }
}
