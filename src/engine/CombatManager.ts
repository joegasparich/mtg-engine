import { AbilityPart_Banding } from "@engine/abilities/parts/AbilityPart_Banding";
import { GameEvent_CheckBlockLimit,GameEvent_CheckRequiredAttack,GameEvent_CheckRequiredBlock,GameEvent_DeclareAttacker,GameEvent_DeclareBlocker,SummoningSicknessAction } from "@engine/events/GameEvent_CardInteractionChecks";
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
            if (!band.size || (!CombatManager.attackersConfirmed && !AbilityPart_Banding.allowsBand(band)))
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

    private static validBands(player: Player, groups: readonly Iterable<Permanent>[]): boolean {
        const assigned = new Set<Permanent>();
        for (const group of groups) {
            const members = new Set<Permanent>();
            let defender: Player;
            for (const member of group) {
                const target = CombatManager.attackingCreatures.get(member);
                if (!target || member.controller !== player || assigned.has(member) || (defender && defender !== target))
                    return false;

                defender = target;
                assigned.add(member);
                members.add(member);
            }
            if (!AbilityPart_Banding.allowsBand(members))
                return false;
        }
        return true;
    }

    static canConfirmAttackers(attacks: ReadonlyMap<Permanent, Player> = CombatManager.attackingCreatures) {
        return CombatManager.validBands(CombatManager.attackingPlayer, CombatManager.bands) && !CombatManager.nextRequiredAttacker(attacks);
    }

    static nextRequiredAttacker(attacks: ReadonlyMap<Permanent, Player> = CombatManager.attackingCreatures) {
        const player = CombatManager.attackingPlayer;
        if (!player) return;

        // 508.1c–d: An attack requirement can only compel a legal attack.
        for (const creature of player.battlefield.objects) {
            if (attacks.has(creature) || !CombatManager.canAttack(creature))
                continue;
            const check = new GameEvent_CheckRequiredAttack(creature);
            gameEventManager.checkEvent(check);
            if (check.required) return creature;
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

    static assignBlock(blocker: Permanent, attacker: Permanent) {
        if (!CombatManager.canBlockAttacker(blocker, attacker))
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

    static canConfirmBlocks(blocks: ReadonlyMap<Permanent, ReadonlySet<Permanent>> = CombatManager.blockingCreatures): boolean {
        const defender = game.declarationPlayer;
        if (!defender)
            return true;

        for (const blocker of defender.battlefield.objects) {
            const limit = CombatManager.blockLimit(blocker);
            const assigned = blocks.get(blocker);
            const legal = CombatManager.potentialBlockTargetsFor(blocker);
            // 509.1a–b: Each declared block must obey the creature's limit and restrictions.
            if (assigned && (assigned.size > limit || [...assigned].some(attacker => !legal.includes(attacker))))
                return false;

            if (CombatManager.nextRequiredBlock(blocker, legal, limit, assigned))
                return false;
        }
        return true;
    }

    static nextRequiredBlock(blocker: Permanent, legal = CombatManager.potentialBlockTargetsFor(blocker), limit = CombatManager.blockLimit(blocker),
        assigned: ReadonlySet<Permanent> = CombatManager.blockingCreatures.get(blocker)) {
        // CR 509.1c: Maximize satisfied requirements. Prefer existing blocks when tied.
        return legal.map(attacker => {
            const check = new GameEvent_CheckRequiredBlock(blocker, attacker);
            gameEventManager.checkEvent(check);
            return { attacker, count: check.requirements, assigned: !!assigned?.has(attacker) };
        }).sort((a, b) => b.count - a.count || Number(b.assigned) - Number(a.assigned))
            .slice(0, limit).find(block => block.count > 0 && !block.assigned)?.attacker;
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
        for (const member of members)
            CombatManager.blockedAttackers.add(member);

        if (blocker) {
            const blocked = CombatManager.effectiveBlocks.get(blocker) ?? new Set<Permanent>();
            for (const member of members) {
                if (blocked.has(member)) continue;
                blocked.add(member);
                // 509.3d: Each new attacker/blocker pair counts, including blocks created by effects.
                record({ type: GameRecordType.BecomesBlockedBy, attacker: member, blocker, combatNumber: CombatManager.combatNumber });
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
        if (!player) return false;
        for (const permanent of player.battlefield.objects) {
            if (CombatManager.canAttack(permanent))
                return true;
        }

        return false;
    }

    static hasAnyBlockers(player: Player): boolean {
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
