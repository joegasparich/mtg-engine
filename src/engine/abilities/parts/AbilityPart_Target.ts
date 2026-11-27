import playerActionManager,{ type ActionTarget,getTargetTypeKey,TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesTargetValidator } from "@engine/abilities/TargetValidator";
import { getSelectionZones } from "@engine/abilities/ZoneSelection";
import { GameEvent_CheckTarget } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { CardObject,Spell } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { ZoneKind } from "@engine/Zone";
import type { TargetValidator } from "~/defs";
import { AbilityPart } from "./AbilityPart";

// 400.2: Hand and library are hidden zones.
export type TargetZone = ZoneKind.Battlefield | ZoneKind.Stack | ZoneKind.Graveyard;

const getTargetTypesByZone: Record<TargetZone, () => readonly TargetTypeKeys[]> = {
    [ZoneKind.Battlefield]: () => [TargetTypeKeys.Permanent],
    [ZoneKind.Stack]: () => [TargetTypeKeys.Spell],
    [ZoneKind.Graveyard]: () => [],
};

@RegisterAbilityPart
export class AbilityPart_Target extends AbilityPart {
    saveAs: string;
    validTargets: TargetTypeKeys[] = [];
    zone?: TargetZone;
    zoneOf?: GrammarKey;
    controlledBy?: GrammarKey;
    count: number | GrammarKey = 1;
    targetValidator?: TargetValidator;

    get requiredCount(): number {
        const count = typeof this.count === "number" ? this.count : resolveAbilityGrammar(this.count, this.ability);
        // 107.3g: Before a spell's X is announced, its value outside the stack is zero.
        return typeof count === "number" ? count : 0;
    }

    get targetTypes(): readonly TargetTypeKeys[] {
        return this.zone ? getTargetTypesByZone[this.zone]?.() ?? [] : this.validTargets;
    }

    private get targetZones() {
        return Object.hasOwn(getTargetTypesByZone, this.zone)
            ? getSelectionZones(this.ability, { zone: this.zone, zoneOf: this.zoneOf }) : [];
    }

    private *candidates(): Iterable<ActionTarget> {
        if (this.zone) {
            for (const zone of this.targetZones)
                yield* zone.objects;
        } else {
            for (const player of game.players) {
                yield player;
                yield* player.battlefield.objects;
            }
            yield* game.stack.objects;
        }
    }

    chooseTriggerTargets(player: Player, finish: (targets: readonly ActionTarget[]) => void) {
        if (!this.requiredCount) {
            finish([]);
            return;
        }
        // 603.3d: A trigger with insufficient legal targets is removed before priority.
        if (!this.hasLegalTargets())
            return;

        playerActionManager.startTargeting(this.ability.source, this.targetTypes, this.requiredCount,
            targets => this.validateTargets(targets), finish, this.zone, {
                player, required: true, canSelectTarget: target => this.canTarget(target),
            });
    }

    hasLegalTargets(): boolean {
        const required = this.requiredCount;
        if (required === 0)
            return true;
        const source = this.ability.source;
        const needsX = source.chosenX === undefined && source.zone === source.owner.hand && source.variableManaSymbols > 0
            && typeof this.targetValidator?.manaValueEquals === "string";
        const maxX = needsX ? playerActionManager.maxAffordableX(source, source.owner) : undefined;
        const canChoose = (target: ActionTarget) => {
            if (maxX === undefined)
                return this.canTarget(target);
            if (!(target instanceof CardObject))
                return false;
            // 601.2b–c: For each candidate, try the only X that could make it legal.
            const x = ManaUtility.getManaValue(target.cost);
            return x <= maxX && source.withCastingX(x, () => this.canTarget(target));
        };
        let count = 0;
        for (const candidate of this.candidates()) {
            if (canChoose(candidate) && ++count === required)
                return true;
        }
        return false;
    }

    validateTargets(targets: readonly ActionTarget[]): boolean {
        return targets.length === this.requiredCount && new Set(targets).size === targets.length && targets.every(target => this.canTarget(target));
    }

    applyLegalTargets(targets: readonly ActionTarget[]): boolean {
        // 608.2b: A spell or ability still resolves if at least one chosen target remains legal.
        const legal = targets.filter(target => this.canTarget(target));
        this.ability.slate[this.saveAs] = legal;
        return targets.length === 0 || legal.length > 0;
    }

    canTarget(target: ActionTarget): boolean {
        if (this.controlledBy) {
            const controller = resolveAbilityGrammar(this.controlledBy, this.ability);
            if (!controller || !(target instanceof CardObject) || target.controller !== controller)
                return false;
        }
        if (this.zone) {
            // 109.2a and 608.2b: A card target must remain in the specified zone.
            if (!(target instanceof CardObject) || !this.targetZones.includes(target.zone))
                return false;
        } else {
            const targetType = getTargetTypeKey(target);
            if (targetType === TargetTypeKeys.None || !this.validTargets.includes(targetType))
                return false;
            if (target instanceof Player)
                return matchesTargetValidator(target, this);
        }

        // 115.5: A spell on the stack can't target itself.
        return target instanceof CardObject && (!(target instanceof Spell) || target !== this.ability.source)
            && matchesTargetValidator(target, this)
            && gameEventManager.checkEvent(new GameEvent_CheckTarget(this.ability.source, target));
    }
}
