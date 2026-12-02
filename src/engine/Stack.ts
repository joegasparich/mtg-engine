import { actionResult,observeResult,type ActionResult } from "@engine/ActionResult";
import playerActionManager from "@engine/actions/PlayerActionManager";
import type { CastingPayment,PlayInstruction } from "@engine/CastingCost";
import type { ActionTarget } from "@engine/actions";
import { Ability,HardcodedSignals } from "@engine/abilities";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_StackAbilityChanged } from "@engine/events/GameEvent_StackAbilityChanged";
import gameEventManager from "@engine/events/GameEventManager";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { CardObject,Spell,StackAbility,TriggeredStackAbility } from "@engine/GameObject";
import { ManaPaymentSelection,type RequiredManaSpend } from "@engine/SelectedManaPayment";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { ManaColour,type ManaAmount } from "@engine/mana";
import type Player from "@engine/Player";
import { Zone,ZoneKind } from "@engine/Zone";
import { CardType } from "~/defs";

export class Stack extends Zone<Spell | StackAbility> {
    readonly kind = ZoneKind.Stack;
    name = "Stack";
    private currentObject?: Spell | StackAbility;
    get resolvingObject() { return this.currentObject; }
    private resolutionScheduled = false;
    private completeResolution?: () => void;
    private readonly waitingTriggers: TriggeredStackAbility[] = [];

    get isResolving() { return this.resolutionScheduled || !!this.completeResolution || !!this.resolvingObject; }

    override onEnter(object: Spell | StackAbility) {
        super.onEnter(object);
        if (object instanceof StackAbility)
            gameEventManager.addEvent(new GameEvent_StackAbilityChanged(object, true));
    }

    override onLeave(object: Spell | StackAbility) {
        if (object.zone !== this)
            return;

        super.onLeave(object);
        if (object instanceof StackAbility)
            gameEventManager.addEvent(new GameEvent_StackAbilityChanged(object, false));
    }

    spellCast(caster: Player, card: CardObject, targets: readonly ActionTarget[] = [], chosenX = 0,
        chosenMode?: number, payment: CastingPayment = {}, instruction?: PlayInstruction): ActionResult {
        const origin = card.zone;
        const proposed = card.proposedSpell(instruction);
        if (game.isOver || game.hasPendingPlayerInput || !card.canPlayFrom(caster, instruction) || proposed.hasType(CardType.Land)
            || (origin.kind === ZoneKind.Command && !card.withCastingX(chosenX, () => card.canPlay())))
            return false;

        const variable = proposed.variableManaSymbols;
        const generic = (proposed.cost?.[ManaColour.Generic] ?? 0) + variable * chosenX;
        if (!Number.isSafeInteger(chosenX) || chosenX < 0 || !Number.isSafeInteger(generic) || (!variable && chosenX !== 0))
            return false;

        // 107.3a and 601.2b–c: Validate mode and targets with this cast's announced X.
        const legal = proposed.withCastingX(chosenX, () => {
            if (proposed.def.spellModes ? !proposed.canChooseSpellMode(chosenMode) : chosenMode !== undefined)
                return false;
            const targeter = proposed.getSpellTargeter(chosenMode);
            return targeter ? targeter.validateTargets(targets) && targeter.validateTargetDivision(targets, payment.targetDivision)
                : targets.length === 0 && payment.targetDivision === undefined;
        });
        if (!legal)
            return false;
        const cost = proposed.getCastingCost(chosenMode);
        if (cost ? !cost.options().includes(payment.card) : payment.card !== undefined)
            return false;
        const manaCost = GameEvent_CheckManaCost.forSpell(proposed, chosenX, targets.length);
        if (instruction && (instruction.source !== this.resolvingObject || instruction.card !== card)) return false;
        let requiredSpend: RequiredManaSpend | undefined;
        if (!game.infiniteMana && (instruction || payment.selectedMana)) {
            const selection = instruction ? ManaPaymentSelection.forInstruction(caster, instruction, payment.card)
                : ManaPaymentSelection.forAutoPay(caster, payment.card);
            requiredSpend = payment.selectedMana && selection.requiredSpend(manaCost, payment.selectedMana);
            if (!requiredSpend) return false;
        } else if (payment.payMana && !playerActionManager.canAutoPayManaCost(manaCost, caster, payment.card)) return false;

        const move = new GameEvent_ChangeCardZone(card, this, { controller: caster, faceDown: instruction?.faceDown,
            targets, chosenX, chosenMode, additionalCostCard: payment.card, targetDivision: payment.targetDivision });
        // 601.2a,g–i: Put the spell on the stack, then pay its locked-in costs before priority.
        let cast: ActionResult = false;
        move.then(() => {
            const spell = move.newObject;
            if (!(spell instanceof Spell)) return;
            const payAdditional = () => !cost || spell.getCastingCost()?.pay(payment.card) === true;
            let spent: ManaAmount | undefined = payment.selectedMana && !game.infiniteMana ? payment.selectedMana.spend : undefined;
            const paid = payment.selectedMana && !game.infiniteMana
                ? playerActionManager.paySelectedMana(caster, manaCost, payment.selectedMana, payAdditional, requiredSpend)
                : payment.payMana ? playerActionManager.payManaCost(manaCost, caster, payAdditional, payment.card, amount => { spent = amount; }) : payAdditional();
            cast = actionResult(finish => observeResult(paid, success => {
                if (success) {
                    // CR 601.2i: The spell becomes cast only after all costs have been paid.
                    game.commander?.onCast(spell.card, origin);
                    gameEventManager.records.publish([{ type: GameRecordType.SpellCast, player: caster, spell,
                        ...(spent ? { manaPayment: { spent, cost: manaCost } } : {}) }], []);
                    instruction?.onCast(spell);
                } else {
                    gameEventManager.performImmediate(new GameEvent_ChangeCardZone(spell, origin, { failedCast: true }));
                }
                finish(success);
            }));
        });
        if (gameEventManager.performingEvents)
            gameEventManager.performImmediate(move);
        else
            gameEventManager.addEvent(move);
        return cast;
    }

    abilityActivated(caster: Player, ability: Ability, targets: readonly ActionTarget[], inputs: Ability["slate"]) {
        const stackAbility = new StackAbility(caster, ability.source, ability, ability.activationSignal, inputs, targets);
        this.onEnter(stackAbility);
        return stackAbility;
    }

    abilityTriggered(controller: Player, ability: Ability, signal: string, inputs: Ability["slate"] = {}) {
        const trigger = TriggeredStackAbility.create(controller, ability, signal, inputs);
        if (trigger)
            this.queueTrigger(trigger);
        return trigger;
    }

    queueTrigger(trigger: TriggeredStackAbility) {
        if (trigger.controller.lossReason !== undefined) return;
        // CR 605.4a: Triggered mana abilities resolve immediately, including during a payment.
        if (trigger.ability.def.isManaAbility)
            trigger.resolve();
        else
            this.waitingTriggers.push(trigger);
    }

    putWaitingTriggersOnStack(): boolean {
        if (!this.waitingTriggers.length)
            return false;
        // CR 603.3b: Finish each controller's triggers in APNAP order before granting priority.
        const batch = this.waitingTriggers.splice(0);
        const groups = game.turnOrder().map(player => batch.filter(trigger => trigger.controller === player));
        const next = () => {
            while (groups.length && (!groups[0].length || groups[0][0].controller.lossReason !== undefined)) groups.shift();
            const group = groups[0];
            if (!group) return;
            const put = (index: number) => {
                const [trigger] = group.splice(index, 1);
                if (trigger.controller.lossReason !== undefined) return gameEventManager.continueResolution(next);
                trigger.chooseTriggerTargets(() => {
                    if (trigger.controller.lossReason !== undefined) return;
                    this.onEnter(trigger);
                    if (trigger.targets.length)
                        gameEventManager.records.publish([{ type: GameRecordType.TriggerTargetsChosen, trigger }], []);
                });
                gameEventManager.continueResolution(next);
            };
            if (group.length === 1) return put(0);
            const choice: OptionChoice = {
                kind: ResolutionChoiceKind.Option, player: group[0].controller, sourceName: "Triggered abilities",
                prompt: "Choose the next ability to put on the stack. The last one added resolves first.",
                options: group.map(trigger => `${trigger.source.displayName} #${trigger.source.id} · ${trigger.ability.getRulesText()} (#${trigger.id})`),
                submit: (player, index) => game.submitResolutionChoice(choice, player,
                    () => Number.isInteger(index) && index >= 0 && index < group.length, () => put(index)),
            };
            game.openResolutionChoice(choice);
        };
        next();
        return true;
    }

    resolveAll() {
        this.resolveTop(resolved => {
            if (resolved)
                this.resolveAll();
        });
    }

    resolveTop(onFinished: (resolved: boolean) => void): boolean {
        if (game.isOver || this.isResolving || !this.objects.length)
            return false;

        this.resolutionScheduled = true;
        gameEventManager.onIdle(() => {
            const top = this.objects.at(-1);
            if (!top) {
                this.resolutionScheduled = false;
                onFinished(false);
                return;
            }

            try {
                // 608.1: Resolve the top object after pending events and follow-ups settle.
                if (top instanceof Spell)
                    this.resolveSpell(top);
                else {
                    this.currentObject = top;
                    top.resolve();
                    // 608.2n: The ability ceases to exist at the end of resolution.
                    this.completeResolution = () => this.onLeave(top);
                }
            } catch (error) {
                this.resolutionScheduled = false;
                throw error;
            }

            gameEventManager.onIdle(() => {
                this.resolutionScheduled = false;
                onFinished(!this.objects.includes(top));
            });
        });
        return true;
    }

    resolveSpell(spell: Spell) {
        if (spell.zone !== this || this.completeResolution || game.hasPendingResolutionChoice || game.pendingCombatDamageChoice)
            return;

        if (!gameEventManager.performingEvents) {
            gameEventManager.onIdle(() => this.resolveSpell(spell));
            return;
        }

        const permanentSpell = spell.isPermanent;
        if (!permanentSpell && !spell.hasType(CardType.Instant) && !spell.hasType(CardType.Sorcery))
            return;

        this.currentObject = spell;
        if (this.resolveSpellEffects(spell) && permanentSpell) {
            this.completeResolution = () => {
                if (spell.zone !== this)
                    return;

                const resolver = spell.abilities.flatMap(ability => ability.parts).find(part => part.resolvePermanentSpell);
                const event = resolver?.resolvePermanentSpell(spell)
                    ?? new GameEvent_ChangeCardZone(spell, spell.controller.battlefield);
                if (event instanceof GameEvent_ChangeCardZone)
                    event.resolvesPermanentSpell = true;
                // 608.3b–c: Validate and commit permanent entry in the same resolution.
                gameEventManager.performImmediate(event);
            };
            return;
        }
        // 608.2n: Move the spell after the last instruction and its follow-ups.
        this.completeResolution = () => {
            if (spell.zone === this)
                gameEventManager.addEvent(new GameEvent_ChangeCardZone(spell, spell.owner.graveyard));
        };
    }

    finishResolution(): boolean {
        const complete = this.completeResolution;
        if (!complete) {
            // Permanent entry can open a choice during the final zone change.
            this.currentObject = undefined;
            return false;
        }

        this.completeResolution = undefined;
        complete();
        return true;
    }

    private resolveSpellEffects(spell: Spell): boolean {
        const target = spell.spellTargeter;
        if (target && !target.applyLegalTargets(spell.targets, spell.targetDivision))
            return false;

        gameEventManager.effects.resolveFrom(spell, () => {
            const controller = spell.controller;
            for (const ability of spell.abilities) {
                // CR 109.5, 608.2c: "You" in a resolving spell refers to its controller.
                ability.slate.CONTROLLER = [controller];
                ability.fireSignal(HardcodedSignals.SpellResolve);
            }
        });
        return true;
    }
}
