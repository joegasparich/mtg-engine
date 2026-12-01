import playerActionManager from "@engine/actions/PlayerActionManager";
import type { CastingPayment,PlayInstruction } from "@engine/CastingCost";
import type { ActionTarget } from "@engine/actions";
import { Ability,HardcodedSignals } from "@engine/abilities";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_StackAbilityChanged } from "@engine/events/GameEvent_StackAbilityChanged";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { CardObject,Spell,StackAbility,TriggeredStackAbility } from "@engine/GameObject";
import { ManaPaymentSelection } from "@engine/SelectedManaPayment";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { Zone,ZoneKind } from "@engine/Zone";
import { CardType } from "~/defs";

export class Stack extends Zone<Spell | StackAbility> {
    readonly kind = ZoneKind.Stack;
    name = "Stack";
    private currentSpell?: Spell;
    get resolvingSpell() { return this.currentSpell; }
    private resolutionScheduled = false;
    private completeResolution?: () => void;
    private readonly waitingTriggers: TriggeredStackAbility[] = [];

    get isResolving() { return this.resolutionScheduled || !!this.completeResolution || !!this.resolvingSpell; }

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

    spellCast(caster: Player, handObject: CardObject, targets: readonly ActionTarget[] = [], chosenX = 0,
        chosenMode?: number, payment: CastingPayment = {}, instruction?: PlayInstruction): boolean {
        if (game.isOver || game.hasPendingPlayerInput || handObject.zone !== caster.hand || handObject.owner !== caster || handObject.hasType(CardType.Land))
            return false;

        const variable = handObject.variableManaSymbols;
        const generic = (handObject.cost?.[ManaColour.Generic] ?? 0) + variable * chosenX;
        if (!Number.isSafeInteger(chosenX) || chosenX < 0 || !Number.isSafeInteger(generic) || (!variable && chosenX !== 0))
            return false;

        // 107.3a and 601.2b–c: Validate mode and targets with this cast's announced X.
        const legal = handObject.withCastingX(chosenX, () => {
            if (handObject.def.spellModes ? !handObject.canChooseSpellMode(chosenMode) : chosenMode !== undefined)
                return false;
            const targeter = handObject.getSpellTargeter(chosenMode);
            return targeter ? targeter.validateTargets(targets) : targets.length === 0;
        });
        if (!legal)
            return false;
        const cost = handObject.getCastingCost(chosenMode);
        if (cost ? !cost.options().includes(payment.card) : payment.card !== undefined)
            return false;
        const manaCost = GameEvent_CheckManaCost.forSpell(handObject, chosenX, targets.length);
        if (instruction && (instruction.source !== this.resolvingSpell || instruction.card !== handObject)) return false;
        if (!game.infiniteMana && (instruction || payment.selectedMana)) {
            const selection = instruction ? new ManaPaymentSelection(caster, instruction.allowManaSource, payment.card)
                : ManaPaymentSelection.forAutoPay(caster, payment.card);
            if (!payment.selectedMana || !selection.validate(manaCost, payment.selectedMana)) return false;
        } else if (payment.mana && !playerActionManager.canAutoPayManaCost(payment.mana, caster)) return false;

        const move = new GameEvent_ChangeCardZone(handObject, this, { controller: caster, targets, chosenX, chosenMode, additionalCostCard: payment.card });
        // 601.2a,g–i: Put the spell on the stack, then pay its locked-in costs before priority.
        let cast = false;
        move.then(() => {
            const spell = move.newObject;
            if (!(spell instanceof Spell)) return;
            const payAdditional = () => !cost || spell.getCastingCost()?.pay(payment.card) === true;
            if (payment.selectedMana && !game.infiniteMana)
                cast = playerActionManager.paySelectedMana(caster, manaCost, payment.selectedMana, payAdditional);
            else
                cast = payment.mana ? playerActionManager.payManaCost(payment.mana, caster, payAdditional) : payAdditional();
            if (cast) {
                // CR 601.2i: The spell becomes cast only after all costs have been paid.
                gameEventManager.records.publish([{ type: GameRecordType.SpellCast, player: caster, spell }], []);
                instruction?.onCast(spell);
            } else
                gameEventManager.performImmediate(new GameEvent_ChangeCardZone(spell, caster.hand));
        });
        if (gameEventManager.performingEvents)
            gameEventManager.performImmediate(move);
        else
            gameEventManager.addEvent(move);
        return cast;
    }

    abilityActivated(caster: Player, ability: Ability, targets: readonly ActionTarget[], chosenX = 0) {
        const inputs: Ability["slate"] = { ACTIVATED_ABILITY: [ability] };
        if (ability.variableManaSymbols) inputs.X = [chosenX];
        this.onEnter(new StackAbility(caster, ability.source, ability, ability.activationSignal, inputs, targets));
    }

    abilityTriggered(controller: Player, ability: Ability, signal: string, inputs: Ability["slate"] = {}) {
        const trigger = TriggeredStackAbility.create(controller, ability, signal, inputs);
        if (trigger)
            this.queueTrigger(trigger);
        return trigger;
    }

    queueTrigger(trigger: TriggeredStackAbility) {
        // CR 605.4a: Triggered mana abilities resolve immediately, including during a payment.
        if (trigger.ability.def.isManaAbility)
            trigger.resolve();
        else
            this.waitingTriggers.push(trigger);
    }

    putWaitingTriggersOnStack(): boolean {
        if (!this.waitingTriggers.length)
            return false;
        do {
            const trigger = this.waitingTriggers.shift();
            trigger.chooseTriggerTargets(() => this.onEnter(trigger));
        } while (this.waitingTriggers.length && !game.hasPendingPlayerInput);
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

        this.currentSpell = spell;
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
            this.currentSpell = undefined;
            return false;
        }

        this.completeResolution = undefined;
        complete();
        return true;
    }

    private resolveSpellEffects(spell: Spell): boolean {
        const target = spell.spellTargeter;
        if (target && !target.applyLegalTargets(spell.targets))
            return false;

        for (const ability of spell.abilities)
            ability.fireSignal(HardcodedSignals.SpellResolve);
        return true;
    }
}
