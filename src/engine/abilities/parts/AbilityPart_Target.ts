import { CombatManager } from "@engine/CombatManager";
import type { PlayInstruction } from "@engine/CastingCost";
import playerActionManager,{ type ActionTarget,getTargetTypeKey,TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { selectPlayers } from "@engine/abilities/PlayerSelection";
import { getSelectionZones } from "@engine/abilities/ZoneSelection";
import { GameEvent_CheckTarget } from "@engine/events/GameEvent_CardInteractionChecks";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { CardObject,Spell } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { ZoneKind } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart } from "./AbilityPart";

// 400.2: Hand and library are hidden zones.
export type TargetZone = ZoneKind.Battlefield | ZoneKind.Stack | ZoneKind.Graveyard;

export enum TargetCount {
    Any = "Any",
}

type TargetChoiceOptions = {
    required?: boolean;
    originalTargets?: readonly ActionTarget[];
    x?: number;
    canPayForCount?: (count: number) => boolean;
};

const getTargetTypesByZone: Record<TargetZone, () => readonly TargetTypeKeys[]> = {
    [ZoneKind.Battlefield]: () => [TargetTypeKeys.Permanent],
    [ZoneKind.Stack]: () => [TargetTypeKeys.Spell],
    [ZoneKind.Graveyard]: () => [],
};

function usesCastingX(predicate?: CardPredicate): boolean {
    return predicate?.manaValueEquals === "THIS.chosenX"
        || !!predicate?.anyOf?.some(usesCastingX) || !!predicate?.noneOf?.some(usesCastingX);
}

@RegisterAbilityPart
export class AbilityPart_Target extends AbilityPart {
    controlledByDefendingPlayer?: boolean;
    excludeSource = false;
    saveAs: string;
    validTargets: TargetTypeKeys[] = [];
    zone?: TargetZone;
    zoneOf?: GrammarKey;
    controlledBy?: GrammarKey;
    opponentsOf?: GrammarKey;
    count: number | GrammarKey = 1;
    predicate?: CardPredicate;

    get requiredCount(): number {
        if (this.count === TargetCount.Any) return 0;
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
            for (const player of game.remainingPlayers) {
                yield player;
                yield* player.battlefield.objects;
            }
            yield* game.stack.objects;
        }
    }

    chooseTargets(player: Player, finish: (targets: readonly ActionTarget[]) => void,
        { required = false, originalTargets, x = this.ability.source.chosenX, canPayForCount = () => true }: TargetChoiceOptions = {}) {
        const source = this.ability.source;
        const canSelectTarget = (target: ActionTarget) => source.withCastingX(x, () => this.canTarget(target));
        const choose = (count: number) => {
            if (!canPayForCount(count)) return;
            if (count === 0) {
                finish([]);
                return;
            }
            playerActionManager.startTargeting(source, this.targetTypes, count,
                targets => targets.length === count && source.withCastingX(x, () => this.validateTargets(targets, originalTargets)) && canPayForCount(count),
                finish, this.zone, { player, required, candidates: () => this.candidates(), canSelectTarget, originalTargets,
                    effect: this.ability.getRulesText() });
        };
        if (originalTargets) {
            // 707.10c: A copy inherits the announced count and goes on the stack after target selection.
            if ([...this.candidates()].some(target => canSelectTarget(target) && originalTargets.some(original => original !== target)))
                choose(originalTargets.length);
            else
                finish(originalTargets);
            return;
        }
        if (this.count !== TargetCount.Any) {
            // 603.3d: A trigger with insufficient legal targets is removed before priority.
            if (source.withCastingX(x, () => this.hasLegalTargets()))
                choose(source.withCastingX(x, () => this.requiredCount));
            return;
        }

        // 601.2c: Announce a variable target count before choosing the individual targets.
        let max = [...this.candidates()].filter(canSelectTarget).length;
        while (max > 0 && !canPayForCount(max)) max--;
        if (max === 0) {
            choose(0);
            return;
        }
        game.requestNumberChoice({ kind: ResolutionChoiceKind.TargetCount, player, sourceName: source.name, required, max },
            choose, canPayForCount);
    }

    hasLegalTargetMatching(matches: (target: ActionTarget) => boolean): boolean {
        for (const candidate of this.candidates())
            if (matches(candidate) && this.canTarget(candidate)) return true;
        return false;
    }

    hasLegalTargets(instruction?: PlayInstruction): boolean {
        const required = this.requiredCount;
        if (required === 0)
            return true;
        const source = this.ability.source;
        if (source.chosenX === undefined && source.zone === source.owner.hand && source.variableManaSymbols > 0
            && usesCastingX(this.predicate)) {
            // 601.2b–c: All targets must be legal for the same affordable X.
            const maxX = playerActionManager.maxAffordableX(source, source.owner, instruction);
            const values = new Set<number>();
            for (const target of this.candidates())
                if (target instanceof CardObject) values.add(ManaUtility.getManaValue(target.cost));
            // Every X outside the candidate mana values gives the same equality results, including inside noneOf.
            let unmatchedX = 0;
            while (values.has(unmatchedX)) unmatchedX++;
            values.add(unmatchedX);
            return [...values].some(x => x <= maxX && (!instruction || playerActionManager.canPayForSpell(source, source.owner, x, instruction)) && source.withCastingX(x, () => this.hasLegalTargets()));
        }
        let count = 0;
        for (const candidate of this.candidates()) {
            if (this.canTarget(candidate) && ++count === required)
                return true;
        }
        return false;
    }

    validateTargets(targets: readonly ActionTarget[], originalTargets?: readonly ActionTarget[]): boolean {
        // 115.7d–e: An unchanged target can be illegal. Validate changes together in their final slots.
        const validCount = originalTargets ? targets.length === originalTargets.length
            : this.count === TargetCount.Any || targets.length === this.requiredCount;
        return validCount && new Set(targets).size === targets.length
            && targets.every((target, i) => (originalTargets && target === originalTargets[i]) || this.canTarget(target));
    }

    applyLegalTargets(targets: readonly ActionTarget[]): boolean {
        // 608.2b: A spell or ability still resolves if at least one chosen target remains legal.
        const legal = targets.filter(target => this.canTarget(target));
        this.ability.slate[this.saveAs] = legal;
        return targets.length === 0 || legal.length > 0;
    }

    canTarget(target: ActionTarget): boolean {
        if (this.excludeSource && target === this.ability.source) return false;
        // CR 802.2a: The choice of target identifies the defending player.
        if (this.controlledByDefendingPlayer && (!(target instanceof CardObject)
            || !CombatManager.defendingPlayers.includes(target.controller))) return false;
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
                return !this.opponentsOf || selectPlayers(this.ability, { opponentsOf: this.opponentsOf }).includes(target);
        }

        // 115.5: A spell on the stack can't target itself.
        return target instanceof CardObject && (!(target instanceof Spell) || target !== this.ability.source)
            && matchesCardPredicate(target, this.predicate)
            && gameEventManager.checkEvent(new GameEvent_CheckTarget(this.ability.source, target));
    }
}
