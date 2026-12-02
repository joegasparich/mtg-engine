import { CombatManager } from "@engine/CombatManager";
import { Permanent } from "@engine/GameObject";
import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ObjectSelection,selectObjects } from "@engine/abilities/ZoneSelection";
import type { CardPredicate } from "~/defs";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_SlateValue } from "./AbilityPart_SlateValue";

export enum CombatRelation {
    BandedWith = "BandedWith",
    BlockingOrBlockedBy = "BlockingOrBlockedBy",
}

@RegisterAbilityPart
export class AbilityPart_SelectObjects extends AbilityPart_SlateValue implements ObjectSelection {
    target?: GrammarKey;
    zone?: ObjectSelection["zone"];
    zoneOf?: GrammarKey;
    controlledBy?: ObjectSelection["controlledBy"];
    ownedBy?: GrammarKey;
    opponentsOf?: GrammarKey;
    predicate?: CardPredicate;
    excludeSource?: boolean;
    combatRelation?: CombatRelation;
    ifAnyFrom?: GrammarKey;
    protected readonly activeZone = ZoneKind.Battlefield;

    protected values() {
        if (this.ifAnyFrom && !this.ability.readSlateValues(this.ifAnyFrom).length) return [];
        const selected = selectObjects(this.ability, this);
        if (!this.combatRelation) return selected;
        const [creature] = selected;
        if (!(creature instanceof Permanent)) return [];
        if (this.combatRelation === CombatRelation.BandedWith) {
            if (!CombatManager.isAttacking(creature)) return [];
            return [...(CombatManager.attackingBands.find(band => band.has(creature)) ?? [creature])];
        }
        // CR 509.1g–h: Use the actual blocking relationships, including blocks of a band.
        if (!CombatManager.isAttacking(creature) && !CombatManager.isBlocking(creature)) return [];
        return [...CombatManager.blockRelationships()].flatMap(([blocker, attacker]) =>
            blocker === creature ? [attacker] : attacker === creature && CombatManager.isBlocking(blocker) ? [blocker] : []);
    }
}
