import { CombatDeclarationKind,GameEvent_CheckAttackBand,GameEvent_CheckBlockLimit,GameEvent_CheckCombatDeclarationLimit,GameEvent_CheckRequiredAttack,GameEvent_CheckRequiredBlock,GameEvent_DeclareAttacker,GameEvent_DeclareBlocker,SummoningSicknessAction } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_BeginBlockerDeclaration } from "@engine/events/GameEvent_BeginBlockerDeclaration";
import { GameEvent_BlockersDeclared } from "@engine/events/GameEvent_BlockersDeclared";
import { GameEvent_AttackersDeclared } from "@engine/events/GameEvent_AttackersDeclared";
import { GameEvent_BecomeBlocked } from "@engine/events/GameEvent_BecomeBlocked";
import { type AppendGameRecord,GameRecordType } from "@engine/events/GameRecord";
import { GameEvent_TapAttacker } from "@engine/events/GameEvent_TapCard";
import { type CombatDamageAssignment,GameEvent_CheckCombatDamageAssignment } from "@engine/events/GameEvent_CombatDamageChoice";
import { DamageKind,type DamageRecipient,GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import { Permanent } from "@engine/GameObject";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import gameEventManager from "@engine/events/GameEventManager";
import { CardType,Keyword } from "~/defs";

type Requirement<T> = { readonly object: T; readonly count: number; readonly selected: boolean };

function highestRequirements<T>(choices: Requirement<T>[], limit: number) {
    return choices.filter(choice => choice.count > 0)
        .sort((a, b) => b.count - a.count || Number(b.selected) - Number(a.selected)).slice(0, limit);
}

function requirementCount<T>(choices: readonly Requirement<T>[]) {
    return choices.reduce((total, choice) => total + choice.count, 0);
}

export class CombatManager {
    private static readonly labelGroups = new Map<object, ReadonlyMap<Permanent, string>>();
    private static readonly labelListeners = new Set<() => void>();

    static get labels() { return this.labelGroups.values(); }

    static setLabels(source: object, labels: ReadonlyMap<Permanent, string>) {
        if (labels.size) this.labelGroups.set(source, labels);
        else this.labelGroups.delete(source);
        for (const refresh of this.labelListeners) refresh();
    }

    static onLabelsChanged(refresh: () => void) {
        this.labelListeners.add(refresh);
        return () => this.labelListeners.delete(refresh);
    }

    static combatNumber = 0;
    static attackingPlayer: Player;
    static readonly attackingCreatures = new Map<Permanent, Player>();
    static readonly blockingCreatures = new Map<Permanent, Set<Permanent>>();
    private static bands: Set<Permanent>[] = [];
    private static readonly effectiveBlocks = new Map<Permanent, Set<Permanent>>();
    private static readonly blockedAttackers = new Set<Permanent>();
    private static readonly firstStrikeSources = new Set<Permanent>();
    private static attackersConfirmed = false;
    static declaredAnyAttackers = false;
    private static blocksConfirmed = false;

    static get attackingBands(): readonly ReadonlySet<Permanent>[] { return this.bands; }
    static get defendingPlayers(): Player[] {
        return this.attackingPlayer ? game.opponentsOf(this.attackingPlayer) : [];
    }

    // CR 802.4: Each attacked seat finishes declaring before the next one begins.
    static beginNextBlockerDeclaration(previous?: Player): boolean {
        // Walk forward from the last declaration, stopping at the attacking seat even if a defender has left.
        const attacker = this.attackingPlayer;
        if (!attacker) return false;
        const seats = game.players;
        let index = ((previous ?? attacker).id + 1) % seats.length;
        while (index !== attacker.id) {
            const player = seats[index];
            if (player.lossReason === undefined && this.beingAttacked(player)) {
                gameEventManager.performImmediate(new GameEvent_BeginBlockerDeclaration(player));
                return true;
            }
            index = (index + 1) % seats.length;
        }
        return false;
    }

    static reset() {
        this.labelGroups.clear();
        CombatManager.combatNumber++;
        CombatManager.attackingPlayer = null;
        CombatManager.attackingCreatures.clear();
        CombatManager.blockingCreatures.clear();
        CombatManager.bands = [];
        CombatManager.effectiveBlocks.clear();
        CombatManager.blockedAttackers.clear();
        CombatManager.firstStrikeSources.clear();
        CombatManager.attackersConfirmed = false;
        CombatManager.declaredAnyAttackers = false;
        CombatManager.blocksConfirmed = false;
    }

    // 506.4: A permanent that leaves the battlefield is removed from combat.
    static removeFromCombat(permanent: Permanent) {
        CombatManager.blockingCreatures.delete(permanent);
        CombatManager.effectiveBlocks.delete(permanent);
        if (!CombatManager.attackingCreatures.delete(permanent))
            return false;

        const bandIndex = CombatManager.bands.findIndex(band => band.has(permanent));
        if (bandIndex !== -1) {
            // 702.22e–f: A confirmed band persists when its banding creature leaves combat.
            const band = CombatManager.bands[bandIndex];
            band.delete(permanent);
            if (!band.size || (!CombatManager.attackersConfirmed && !CombatManager.allowsBand(band)))
                CombatManager.bands.splice(bandIndex, 1);
        }

        CombatManager.blockedAttackers.delete(permanent);
        for (const [blocker, attackers] of CombatManager.blockingCreatures) {
            if (attackers.delete(permanent) && !attackers.size)
                CombatManager.blockingCreatures.delete(blocker);
        }
        for (const attackers of CombatManager.effectiveBlocks.values())
            attackers.delete(permanent);
        return true;
    }

    static canSetAttackingBands(player: Player, groups: readonly (readonly Permanent[])[]): boolean {
        return !game.hasPendingPlayerInput && player === game.declarationPlayer && player === CombatManager.attackingPlayer
            && !CombatManager.attackersConfirmed && CombatManager.validBands(player, groups);
    }

    static setAttackingBands(player: Player, groups: readonly (readonly Permanent[])[]): boolean {
        if (!CombatManager.canSetAttackingBands(player, groups))
            return false;

        gameEventManager.revision++;
        CombatManager.bands = groups.map(group => new Set(group));
        return true;
    }

    private static validBands(player: Player, groups: readonly Iterable<Permanent>[],
        attacks: ReadonlyMap<Permanent, Player> = this.attackingCreatures): boolean {
        const assigned = new Set<Permanent>();
        for (const group of groups) {
            const members = new Set<Permanent>();
            let defender: Player;
            for (const member of group) {
                const target = attacks.get(member);
                if (!target || member.controller !== player || assigned.has(member) || (defender && defender !== target))
                    return false;

                defender = target;
                assigned.add(member);
                members.add(member);
            }
            if (!CombatManager.allowsBand(members))
                return false;
        }
        return true;
    }

    private static allowsBand(members: ReadonlySet<Permanent>) {
        const check = new GameEvent_CheckAttackBand(members);
        gameEventManager.checkEvent(check);
        return check.allowed;
    }

    static declarationLimit(kind: CombatDeclarationKind): number {
        const check = new GameEvent_CheckCombatDeclarationLimit(kind);
        gameEventManager.checkEvent(check);
        return check.maxCreatures;
    }

    private static hasAttackSlot(attacker: Permanent) {
        return this.attackingCreatures.has(attacker)
            || this.attackingCreatures.size < this.declarationLimit(CombatDeclarationKind.Attack);
    }

    static canSelectAttacker(attacker: Permanent) {
        return this.hasAttackSlot(attacker) && this.canAttack(attacker);
    }

    static assignAttacker(attacker: Permanent, defender: Player) {
        if (!this.hasAttackSlot(attacker) || !this.canAttack(attacker, defender)) return;
        gameEventManager.revision++;
        this.attackingCreatures.set(attacker, defender);
    }

    private static attackRequirements(attacks: ReadonlyMap<Permanent, Player>): Requirement<Permanent>[] {
        return (this.attackingPlayer?.battlefield.objects ?? []).flatMap(attacker => {
            if (!this.canAttack(attacker)) return [];
            const check = new GameEvent_CheckRequiredAttack(attacker);
            gameEventManager.checkEvent(check);
            return [{ object: attacker, count: check.requirements, selected: attacks.has(attacker) }];
        });
    }

    static canConfirmAttackers(attacks: ReadonlyMap<Permanent, Player> = this.attackingCreatures) {
        const limit = this.declarationLimit(CombatDeclarationKind.Attack);
        if (attacks.size > limit || !this.validBands(this.attackingPlayer, this.bands, attacks)
            || [...attacks].some(([attacker, defender]) => !this.canAttack(attacker, defender))) return false;

        // CR 508.1c–d: Satisfy as many attack requirements as the creature limit permits.
        const requirements = this.attackRequirements(attacks);
        return requirementCount(requirements.filter(requirement => requirement.selected))
            === requirementCount(highestRequirements(requirements, limit));
    }

    static nextAttackEdit(): { attacker: Permanent; withdraw?: boolean } | undefined {
        const attacks = this.attackingCreatures;
        const limit = this.declarationLimit(CombatDeclarationKind.Attack);
        const requirements = highestRequirements(this.attackRequirements(attacks), limit);
        const missing = requirements.find(requirement => !requirement.selected)?.object;
        if (!missing) return;
        if (attacks.size < limit) return { attacker: missing };
        for (const attacker of attacks.keys()) {
            if (!requirements.some(requirement => requirement.object === attacker)) return { attacker, withdraw: true };
        }
    }

    static confirmAttackers() {
        CombatManager.attackersConfirmed = true;
        const attacks = new Map(CombatManager.attackingCreatures);
        CombatManager.declaredAnyAttackers = attacks.size > 0;
        if (attacks.size) {
            // 508.1f, 508.1m: Tap attackers and report the completed declaration, including vigilant attackers.
            gameEventManager.performSimultaneous([
                ...Array.from(attacks.keys(), attacker => new GameEvent_TapAttacker(attacker)),
                new GameEvent_AttackersDeclared(attacks),
            ]);
        }
    }

    static blockLimit(blocker: Permanent): number {
        const check = new GameEvent_CheckBlockLimit(blocker);
        gameEventManager.checkEvent(check);
        return check.maxAttackers;
    }

    private static selectedBlockers(defender: Player, blocks: ReadonlyMap<Permanent, ReadonlySet<Permanent>>) {
        // CR 802.4b: Check each defending player's complete declaration independently.
        return [...blocks].filter(([blocker, targets]) => blocker.controller === defender && targets.size > 0);
    }

    private static hasBlockSlot(blocker: Permanent) {
        return !!this.blockingCreatures.get(blocker)?.size || this.selectedBlockers(blocker.controller, this.blockingCreatures).length
            < this.declarationLimit(CombatDeclarationKind.Block);
    }

    static canSelectBlocker(blocker: Permanent) {
        return this.hasBlockSlot(blocker) && this.canBlockAnyAttackers(blocker);
    }

    static assignBlock(blocker: Permanent, attacker: Permanent) {
        if (!this.hasBlockSlot(blocker) || !this.canBlockAttacker(blocker, attacker))
            return;

        const limit = CombatManager.blockLimit(blocker);
        const assigned = CombatManager.blockingCreatures.get(blocker) ?? new Set<Permanent>();
        if (limit === 1) {
            assigned.clear();
        } else if (assigned.size >= limit) {
            return;
        }
        gameEventManager.revision++;
        assigned.add(attacker);
        CombatManager.blockingCreatures.set(blocker, assigned);
    }

    private static blockRequirements(defender: Player, blocks: ReadonlyMap<Permanent, ReadonlySet<Permanent>>) {
        return defender.battlefield.objects.map(blocker => {
            const assigned = blocks.get(blocker);
            const limit = this.blockLimit(blocker);
            const choices = this.potentialBlockTargetsFor(blocker).map(attacker => {
                const check = new GameEvent_CheckRequiredBlock(blocker, attacker);
                gameEventManager.checkEvent(check);
                return { object: attacker, count: check.requirements, selected: !!assigned?.has(attacker) };
            });
            const required = highestRequirements(choices, limit);
            return { object: { blocker, required }, count: requirementCount(required), selected: !!assigned?.size,
                selectedCount: requirementCount(choices.filter(choice => choice.selected)) };
        });
    }

    static canConfirmBlocks(blocks: ReadonlyMap<Permanent, ReadonlySet<Permanent>> = this.blockingCreatures): boolean {
        const defender = game.declarationPlayer;
        if (!defender) return true;
        const limit = this.declarationLimit(CombatDeclarationKind.Block);
        const selected = this.selectedBlockers(defender, blocks);
        // CR 509.1a–b: Check the number of distinct blockers and each creature's declaration.
        if (selected.length > limit || selected.some(([blocker, assigned]) => assigned.size > this.blockLimit(blocker)
            || [...assigned].some(attacker => !this.canBlockAttacker(blocker, attacker)))) return false;

        // CR 509.1c: Maximize requirements across the declaration, including multi-blockers.
        const requirements = this.blockRequirements(defender, blocks);
        return requirements.reduce((total, requirement) => total + requirement.selectedCount, 0)
            === requirementCount(highestRequirements(requirements, limit));
    }

    static nextBlockEdit(): { blocker: Permanent; attacker?: Permanent } | undefined {
        const defender = game.declarationPlayer;
        if (!defender) return;
        const blocks = this.blockingCreatures;
        const limit = this.declarationLimit(CombatDeclarationKind.Block);
        const selected = this.selectedBlockers(defender, blocks);
        const choices = highestRequirements(this.blockRequirements(defender, blocks), limit).map(choice => choice.object);
        for (const { blocker, required } of choices) {
            const missing = required.find(requirement => !requirement.selected)?.object;
            if (!missing) continue;
            const assigned = blocks.get(blocker);
            if (!assigned?.size && selected.length >= limit) {
                const replace = selected.find(([candidate]) => !choices.some(choice => choice.blocker === candidate));
                if (replace) return { blocker: replace[0] };
                continue;
            }
            const blockerLimit = this.blockLimit(blocker);
            return blockerLimit > 1 && assigned?.size >= blockerLimit ? { blocker } : { blocker, attacker: missing };
        }
    }

    static confirmBlocks() {
        if (CombatManager.blocksConfirmed)
            return;

        CombatManager.blocksConfirmed = true;
        const blocks = [...CombatManager.blockingCreatures].flatMap(([blocker, attackers]) =>
            Array.from(attackers, attacker => new GameEvent_BecomeBlocked(attacker, blocker)));
        gameEventManager.performSimultaneous([...blocks, new GameEvent_BlockersDeclared()]);
    }

    private static bandMembers(attacker: Permanent): Iterable<Permanent> {
        return CombatManager.bands.find(band => band.has(attacker)) ?? [attacker];
    }

    // 702.22h–i: A declared blocker or an effect that makes a creature blocked applies to its whole band.
    static markBlocked(attacker: Permanent, blocker: Permanent | undefined, record: AppendGameRecord): boolean {
        if (!CombatManager.attackingCreatures.has(attacker)
            || (blocker && (!(blocker.zone instanceof Battlefield) || !blocker.hasType(CardType.Creature))))
            return false;

        const members = CombatManager.bandMembers(attacker);
        for (const member of members) {
            // CR 509.3c: This transition happens only when the attacker was unblocked.
            if (!CombatManager.blockedAttackers.has(member))
                record({ type: GameRecordType.BecomesBlocked, attacker: member, combatNumber: CombatManager.combatNumber });
            CombatManager.blockedAttackers.add(member);
        }

        if (blocker) {
            const blocked = CombatManager.effectiveBlocks.get(blocker) ?? new Set<Permanent>();
            for (const member of members) {
                if (blocked.has(member)) continue;
                blocked.add(member);
                // 509.3d: Each new attacker/blocker pair counts, including blocks created by effects.
                record({ type: GameRecordType.BecomesBlockedBy, attacker: member, attackerController: member.controller,
                    blocker, combatNumber: CombatManager.combatNumber });
            }
            CombatManager.effectiveBlocks.set(blocker, blocked);
        }
        return true;
    }

    static markUnblocked(attacker: Permanent) {
        // 509.1h: Only an explicit effect makes a blocked attacker unblocked during combat.
        CombatManager.blockedAttackers.delete(attacker);
    }

    static isBlocked(attacker: Permanent) {
        return CombatManager.blockedAttackers.has(attacker);
    }

    static isAttacking(creature: Permanent): boolean {
        // 508.1k: Chosen creatures become attackers when the declaration is complete.
        return CombatManager.attackersConfirmed && CombatManager.attackingCreatures.has(creature);
    }

    static isUnblocked(creature: Permanent): boolean {
        // 509.1h: An attacker becomes unblocked only after blockers have been declared.
        return CombatManager.blocksConfirmed && CombatManager.attackingCreatures.has(creature)
            && !CombatManager.isBlocked(creature);
    }

    static isBlocking(creature: Permanent): boolean {
        // 509.1g: A declared blocker remains a blocker even if every attacker it blocked leaves combat.
        return CombatManager.effectiveBlocks.has(creature);
    }

    static *blockRelationships(): IterableIterator<[Permanent, Permanent]> {
        if (!CombatManager.blocksConfirmed) {
            for (const [blocker, attackers] of CombatManager.blockingCreatures) {
                const members = new Set([...attackers].flatMap(attacker => [...CombatManager.bandMembers(attacker)]));
                for (const member of members)
                    yield [blocker, member];
            }
        } else {
            for (const [blocker, attackers] of CombatManager.effectiveBlocks) {
                for (const attacker of attackers)
                    yield [blocker, attacker];
            }
        }
    }

    static canAttack(attacker: Permanent, defender?: Player): boolean {
        if (!defender) return this.defendingPlayers.some(target => this.canAttack(attacker, target));
        if (!this.defendingPlayers.includes(defender)) return false;
        if (attacker.controller !== CombatManager.attackingPlayer)
            return false;

        if (!(attacker.zone instanceof Battlefield))
            return false;

        if (!attacker.hasType(CardType.Creature))
            return false;

        if (attacker.tapped || attacker.hasSummoningSickness(SummoningSicknessAction.Attack))
            return false;

        // 508.1c: Check restrictions on declaring this creature as an attacker.
        return gameEventManager.checkEvent(new GameEvent_DeclareAttacker(attacker, defender));
    }

    static canBlock(blocker: Permanent) {
        if (!CombatManager.beingAttacked(blocker.controller))
            return false;

        if (!(blocker.zone instanceof Battlefield))
            return false;

        if (!blocker.hasType(CardType.Creature))
            return false;

        if (blocker.tapped)
            return false;

        return true;
    }

    static canBlockAnyAttackers(blocker: Permanent) {
        if (!CombatManager.canBlock(blocker) || CombatManager.blockLimit(blocker) <= 0)
            return false;

        for (const attacker of CombatManager.attackingCreatures.keys()) {
            if (CombatManager.canBlockAttacker(blocker, attacker))
                return true;
        }

        return false;
    }

    static canBlockAttacker(blocker: Permanent, attacker: Permanent) {
        // 509.1a: A creature can only block an attacker attacking its controller.
        if (CombatManager.attackingCreatures.get(attacker) !== blocker.controller || !CombatManager.canBlock(blocker))
            return false;

        return gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, attacker));
    }

    static hasAnyAttackers(player: Player): boolean {
        if (!player || this.declarationLimit(CombatDeclarationKind.Attack) <= 0) return false;
        for (const permanent of player.battlefield.objects) {
            if (CombatManager.canAttack(permanent))
                return true;
        }

        return false;
    }

    static hasAnyBlockers(player: Player): boolean {
        if (this.declarationLimit(CombatDeclarationKind.Block) <= 0) return false;
        for (const permanent of player.battlefield.objects) {
            if (CombatManager.canBlockAnyAttackers(permanent))
                return true;
        }

        return false;
    }

    static beingAttacked(player: Player) {
        for (const attacker of CombatManager.attackingCreatures.keys()) {
            if (CombatManager.attackingCreatures.get(attacker) == player)
                return true;
        }

        return false;
    }

    static prepareFirstStrikeDamage(): boolean {
        // 510.4: Use the keywords at the start of the step, even if a creature assigns no damage.
        const creatures = [...CombatManager.attackingCreatures.keys(), ...CombatManager.effectiveBlocks.keys()];
        CombatManager.firstStrikeSources.clear();
        for (const creature of creatures) {
            if (creature.hasKeyword(Keyword.FirstStrike) || creature.hasKeyword(Keyword.DoubleStrike))
                CombatManager.firstStrikeSources.add(creature);
        }
        return CombatManager.firstStrikeSources.size > 0;
    }

    static assignCombatDamage(firstStrike = false) {
        const assignSide = (sources: IterableIterator<Permanent>, attacking: boolean,
            finish: (damage: GameEvent_DealDamage[]) => void) => {
            const assignments: CombatDamageAssignment[] = [];
            const next = () => {
                const entry = sources.next();
                if (entry.done) {
                    // CR 802.5: Multiple players assign combat damage in APNAP order.
                    const ordered = game.turnOrder().flatMap(player => assignments.filter(item => item.player === player));
                    return assignDamageForSide(ordered, finish);
                }
                const source = entry.value;
                // 510.4: Eligibility for this damage step is established before assignment.
                const struckFirst = CombatManager.firstStrikeSources.has(source);
                if (firstStrike ? !struckFirst : struckFirst && !source.hasKeyword(Keyword.DoubleStrike)) return next();

                const propose = () => {
                    if (source.power <= 0) return;
                    const defending = CombatManager.attackingCreatures.get(source);
                    const blockedAttackers = CombatManager.effectiveBlocks.get(source);
                    if (attacking ? !defending : !blockedAttackers) return;
                    const recipients = attacking
                        ? [...CombatManager.effectiveBlocks].filter(([, attackers]) => attackers.has(source)).map(([blocker]) => blocker)
                        : [...blockedAttackers];
                    const check = new GameEvent_CheckCombatDamageAssignment(source, recipients);
                    if (!gameEventManager.checkEvent(check)) return;
                    // 510.1b–d: An attacker can assign to the defender if unblocked or trampling.
                    if (attacking && defending.lossReason === undefined && (CombatManager.isUnblocked(source) || check.canAssignExcess))
                        check.defender = defending;
                    if (check.recipients.length || check.defender) return check;
                };
                gameEventManager.resolveQuery(propose, GameEvent_CheckCombatDamageAssignment, check => {
                    if (check) {
                        const recipients: DamageRecipient[] = [...check.recipients];
                        if (check.defender) recipients.push(check.defender);
                        assignments.push({ player: check.player, source, recipients, total: source.power });
                    }
                    next();
                });
            };
            next();
        };

        // 510.1–2: Assign attackers first, then blockers, before dealing any damage.
        assignSide(CombatManager.attackingCreatures.keys(), true, attackers => {
            assignSide(CombatManager.effectiveBlocks.keys(), false, blockers => {
                const damage = [...attackers, ...blockers];
                if (damage.length)
                    gameEventManager.performSimultaneous(damage);
            });
        });
    }

    static potentialAttackTargetsFor(attacker: Permanent): Player[] {
        return this.defendingPlayers.filter(player => this.canAttack(attacker, player));
    }

    static potentialBlockTargetsFor(blocker: Permanent): Permanent[] {
        const blockTargets: Permanent[] = [];

        for (const attacker of CombatManager.attackingCreatures.keys()) {
            if (CombatManager.canBlockAttacker(blocker, attacker))
                blockTargets.push(attacker);
        }

        return blockTargets;
    }
}

// CR 510.1e, 702.19b: Check shared blockers against the entire side's assignment.
function assignDamageForSide(assignments: readonly CombatDamageAssignment[], finish: (damage: GameEvent_DealDamage[]) => void) {
    const damage: GameEvent_DealDamage[] = [];
    const needsLethal = new Set<Permanent>();
    let index = 0;
    let reassign = false;

    function remainingToughness(creature: Permanent) {
        return creature.toughness - creature.damageTaken - damage.reduce((sum, hit) =>
            sum + (hit.recipient === creature ? hit.amount : 0), 0);
    }

    function assignNext() {
        while (index < assignments.length) {
            const assignment = assignments[index++];
            const { source, recipients, total } = assignment;
            const defender = recipients.at(-1) instanceof Player;
            const blockers = defender ? recipients.filter(recipient => recipient instanceof Permanent) : [];
            // A later attacker may help cover a shared blocker. Check the actual split after all choices.
            const minimums = blockers.map(blocker => remainingToughness(blocker) - assignments.slice(index)
                .reduce((sum, other) => sum + (other.recipients.includes(blocker) ? other.total : 0), 0));
            if (recipients.length === 1 || (blockers.length === 1 && minimums[0] >= total)) {
                damage.push(new GameEvent_DealDamage(source, recipients[0], total, DamageKind.Combat));
                continue;
            }

            const allowsSplit = (amounts: readonly number[]) => !defender || amounts.at(-1) === 0
                || minimums.every((needed, i) => amounts[i] >= needed);
            game.requestCombatDamageChoice(assignment, reassign, allowsSplit, amounts => {
                if (defender && amounts.at(-1) > 0)
                    blockers.forEach(blocker => needsLethal.add(blocker));
                recipients.forEach((recipient, i) => {
                    if (amounts[i] > 0)
                        damage.push(new GameEvent_DealDamage(source, recipient, amounts[i], DamageKind.Combat));
                });
                assignNext();
            });
            return;
        }

        if ([...needsLethal].some(blocker => remainingToughness(blocker) > 0)) {
            damage.length = 0;
            needsLethal.clear();
            index = 0;
            reassign = true;
            assignNext();
        } else {
            finish(damage);
        }
    }
    assignNext();
}
