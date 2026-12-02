import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { CardType,type CardPredicate } from "~/defs";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_SpellCast extends AbilityPart_EventTrigger {
    player?: GrammarKey;
    opponentOnly = false;
    predicate?: CardPredicate;
    saveSpellAs?: GrammarKey;
    savePlayerAs?: GrammarKey;
    afterFirstMatching = false;
    requireNoSharedColourWithControlledCreatures = false;

    protected subscribe(prepare: PrepareTrigger) {
        return gameEventManager.records.on(GameRecordType.SpellCast, ({ player, spell }) => {
            if ((!this.player || player === resolveAbilityGrammar(this.player, this.ability))
                && (!this.opponentOnly || player !== this.ability.source.controller)
                && matchesCardPredicate(spell, this.predicate)
                && (!this.requireNoSharedColourWithControlledCreatures || !this.ability.source.controller?.battlefield.objects.some(
                    permanent => permanent.hasType(CardType.Creature) && [...permanent.colours].some(colour => spell.colours.has(colour))))
                && (!this.afterFirstMatching || gameEventManager.records.thisTurn(GameRecordType.SpellCast)
                    .some(previous => previous.spell !== spell && previous.player === player && matchesCardPredicate(previous.spell, this.predicate))))
                prepare({
                    ...(this.saveSpellAs ? { [this.saveSpellAs]: [spell] } : {}),
                    ...(this.savePlayerAs ? { [this.savePlayerAs]: [player] } : {}),
                })();
        });
    }
}
