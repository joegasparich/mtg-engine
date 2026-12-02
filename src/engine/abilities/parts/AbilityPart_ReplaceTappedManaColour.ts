import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_AddMana } from "@engine/events/GameEvent_AddMana";
import { GameEvent_CheckTappedMana } from "@engine/events/GameEvent_CheckTappedMana";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent } from "@engine/GameObject";
import { type ManaAmount,ManaColour } from "@engine/mana";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

type ManaSymbol = Exclude<keyof typeof ManaColour, "Generic"> | "C";

@RegisterAbilityPart
export class AbilityPart_ReplaceTappedManaColour extends AbilityPart_RuleEffect {
    land: GrammarKey;
    fromColour: ManaSymbol;
    toColour: ManaSymbol;

    protected rule(): ContinuousEffect {
        const land = this.reference(this.land);
        const from = this.fromColour === "C" ? ManaColour.Colourless : ManaColour[this.fromColour];
        const to = this.toColour === "C" ? ManaColour.Colourless : ManaColour[this.toColour];
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => {
                const source = land();
                if (!(source instanceof Permanent) || !(source.zone instanceof Battlefield) || from === to) return;

                for (const event of [...check.events]) {
                    if (event instanceof GameEvent_CheckTappedMana && event.permanent === source)
                        event.replaceColour(from, to);
                    if (!(event instanceof GameEvent_AddMana) || !event.mana[from]) continue;
                    const manaAbility = event.effect?.ability;
                    // CR 106.12: Only the mana ability that uses the land's tap symbol makes this land's mana.
                    if (manaAbility?.source !== source || !manaAbility.def.isManaAbility || !manaAbility.tapsSource) continue;
                    const transformed: ManaAmount = [...event.mana];
                    transformed[to] += transformed[from];
                    transformed[from] = 0;
                    check.replace(event, new GameEvent_AddMana(event.player, transformed, event.spellRestriction));
                }
            },
        };
    }

    perform() {
        const object = this.reference(this.land)();
        if (!(object instanceof Permanent) || !(object.zone instanceof Battlefield)) return;
        const end = gameEventManager.effects.startContinuous(this.ability, this.rule());
        const stop = gameEventManager.records.on(GameRecordType.ZoneChanged, () => { stop(); end(); },
            { matches: record => record.oldObject === object });
    }
}
