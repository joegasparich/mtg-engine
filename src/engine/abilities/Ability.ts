import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import { afterSuccess,performEach,type ActionResult } from "@engine/ActionResult";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { GameEvent_CheckManaCost,ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import { AbilityPart } from "@engine/abilities/parts/AbilityPart";
import { AbilityPart_Trigger } from "./parts/trigger/AbilityPart_Trigger";
import { AbilityPart_Target } from "@engine/abilities/parts/AbilityPart_Target";
import { abilityRulesText,renderRulesText,type WordReplacement } from "~/rulesWords";
import type { CardObject } from "@engine/GameObject";
import gameEventManager from "@engine/events/GameEventManager";
import { type ManaAmount,type ManaCost,ManaUtility } from "@engine/mana";
import type { RestrictedMana } from "@engine/ManaRestrictions";
import type { LayerEffect,TimedEffect } from "@engine/effects/Layers";
import { ManaPaymentSelection,ManaSelectionMode,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import type Player from "@engine/Player";
import { game } from "@engine/Game";
import { AbilityActivator,AbilityDef } from "~/defs";
import { AbilityPart_Activate } from "./parts/activate/AbilityPart_Activate";
import { AbilityPart_Activate_Sacrifice } from "./parts/activate/AbilityPart_Activate_Sacrifice";
import { AbilityPart_Activate_Tap } from "./parts/activate/AbilityPart_Activate_Tap";
import { makeAbility } from ".";

export interface ManaOutput {
    mana: ManaAmount;
    choices: readonly ManaAmount[];
    restricted?: readonly RestrictedMana[];
    activationValues?: Readonly<Record<string, number>>;
}

interface AbilitySlate {
    [key: string]: readonly unknown[];
    THIS?: readonly CardObject[];
    CONTROLLER?: readonly Player[];
}

// Architecture:
// Abilities are made up of several parts, which communicate with signals
// For simple abilities, the signals can be ignored, as triggers and effects have a "default" signal
// Parts can store arbitrary data in the slate for use by other parts
// Effect parts send resolving instructions or continuous effects to the effect system
// Trigger parts are only used by triggered abilities, and are responsible for setting up listeners and firing their signal via onTrigger
// Activate parts are only used by activated abilities, and are activated via the UI, which is accessed through public methods in this class
// Target parts validate choices and store them in the slate when the spell or ability resolves

// This class assumes that once its parts are set up it won't change
// For caching purposes
export class Ability {
    def: AbilityDef;
    originalDefinition: AbilityDef;
    parts: AbilityPart[] = [];
    slate: AbilitySlate;
    source: CardObject;

    constructor(source: CardObject, readonly grantedBy?: CardObject, initialSlate?: AbilityDef["initialSlate"]) {
        this.slate = { ...initialSlate };
        this.slate["THIS"] = [ source ];
        this.source = source;
    }

    // CR 612.3, 113.7a: Granted text belongs to the granting instruction.
    // A stack ability takes a snapshot of the words at activation or trigger time.
    wordSource?: () => readonly WordReplacement[];

    get wordReplacements(): readonly WordReplacement[] {
        return this.wordsFromSource();
    }

    private wordsFromSource(sourceWords?: readonly WordReplacement[]): readonly WordReplacement[] {
        // 207.2a, 612.2: Words in a keyword's reminder text cannot be changed.
        if (this.def.keyword) return [];
        return this.wordSource?.() ?? (this.grantedBy ? [] : sourceWords ?? this.source.characteristics.wordReplacements);
    }

    getRulesText(sourceWords?: readonly WordReplacement[]) {
        return abilityRulesText(this.originalDefinition, this.wordsFromSource(sourceWords));
    }

    readSlateValues(key: string): readonly unknown[] {
        const stored = this.slate[key];
        if (stored !== undefined) return stored;
        // A layer can read a continuous value before setup installs its slate getter.
        for (const part of this.parts) {
            const values = part.continuousValues?.(key);
            if (values !== undefined) return values;
        }
        return [];
    }

    private staticEffects?: TimedEffect[];
    grantTimestamp?: () => number;

    get timestamp() { return Math.max(this.source.timestamp, this.grantTimestamp?.() ?? 0); }

    get layerEffects(): readonly TimedEffect[] {
        if (!this.staticEffects) {
            const groups: LayerEffect[] = [];
            for (const part of this.parts) {
                const effect = part.layerEffect?.();
                if (!effect) continue;
                const previous = effect.selectionKey && groups.find(group => group.selectionKey === effect.selectionKey);
                if (previous) previous.changes = [...previous.changes, ...effect.changes];
                else groups.push(effect);
            }
            this.staticEffects = groups.map(effect => ({ ...effect, timestamp: () => this.timestamp }));
        }
        return this.staticEffects;
    }

    private listening = false;

    addPart(part: AbilityPart) {
        this.parts.push(part);
        part.ability = this;
    }

    setup() {
        this.listening = true;
        gameEventManager.withCheckSource({ object: this.source, keyword: this.def?.keyword, ability: this }, () => {
            this.parts.forEach(part => part.setup(this));
        });
    }

    fireSignal(signal: string) {
        this.parts.forEach(part => part.onSignalFired(signal));
    }

    cleanup() {
        if (this.listening)
            this.parts.forEach(part => part.cleanup(this));
        this.listening = false;
    }

    //-- Getters --//

    get controller(): Player | undefined { return this.slate.CONTROLLER?.[0]; }

    get activator(): Player {
        // CR 602.2: The controller, or owner if there is no controller, activates by default.
        if ((this.def.activator === AbilityActivator.Any || this.def.activator === AbilityActivator.Opponent)
            && game?.priorityHolder) return game.priorityHolder;
        return this.def.activator === AbilityActivator.Owner ? this.source.owner : this.source.controller ?? this.source.owner;
    }

    canBeActivatedBy(player: Player) {
        if (this.def.activator === AbilityActivator.Opponent)
            return game.opponentsOf(this.source.controller ?? this.source.owner).includes(player);
        return this.def.activator === AbilityActivator.Any || this.activator === player;
    }

    private _activationParts?: AbilityPart_Activate[];
    private get activationParts() {
        return this._activationParts ??= this.parts.filter(part => part instanceof AbilityPart_Activate);
    }

    get activateString() {
        const text = this.def.activateString;
        return text && renderRulesText(text, this.wordReplacements);
    }

    get castingCosts() {
        return this.parts.filter(part => part.getCastingCost).map(part => part.getCastingCost());
    }

    get activatable() { return this.activationParts.length > 0; }
    private modes?: readonly Ability[];

    get activationModes(): readonly Ability[] | undefined {
        const { activationModes } = this.originalDefinition;
        if (!activationModes) return;
        return this.modes ??= this.createModes(activationModes);
    }

    get triggerModes(): readonly Ability[] | undefined {
        const { triggerModes } = this.originalDefinition;
        if (!triggerModes) return;
        return this.createModes(triggerModes);
    }

    private createModes(modes: NonNullable<AbilityDef["activationModes"]>) {
        return modes.map(mode => {
            const combined = { ...this.originalDefinition.parts };
            for (const [name, config] of Object.entries(mode.parts))
                combined[name] = combined[name] ? [combined[name], config].flat() : config;
            const ability = makeAbility({ ...this.originalDefinition, activationModes: undefined, triggerModes: undefined,
                rulesText: mode.rulesText, parts: combined }, this.source, this.grantedBy);
            ability.wordSource = () => this.wordReplacements;
            return ability;
        });
    }

    activationForMode(mode?: number): Ability | undefined {
        const modes = this.activationModes;
        if (modes) return Number.isInteger(mode) ? modes[mode] : undefined;
        return mode === undefined ? this : undefined;
    }
    get isFreeTap() {
        return this.activationParts.filter(part => part instanceof AbilityPart_Activate_Tap).length === 1
            && this.activationParts.every(part => part instanceof AbilityPart_Activate_Tap || part.hasFreeAlternative)
            && !this.activationManaCost(ManaCostAction.ActivateAbility).some(amount => amount > 0);
    }
    get triggered() { return this.parts.some(part => part instanceof AbilityPart_Trigger); }
    get targeter() { return this.parts.find(part => part instanceof AbilityPart_Target); }

    get tapsSource() {
        return this.activationParts.some(part => part instanceof AbilityPart_Activate_Tap);
    }

    private get reservedManaSource() {
        return this.tapsSource ? this.source : undefined;
    }

    get sacrificesSource() {
        return this.activationParts.some(part => part instanceof AbilityPart_Activate_Sacrifice);
    }

    get manaSpentOnXKey() {
        return this.activationParts.find(part => part.saveManaSpentOnXAs)?.saveManaSpentOnXAs;
    }

    get variableManaSymbols() {
        return this.activationParts.reduce((sum, part) => sum + part.variableManaSymbols, 0);
    }

    get minimumX() {
        return this.activationParts.reduce((minimum, part) => Math.max(minimum, part.minimumX), 0);
    }

    get maximumX() {
        return this.activationParts.reduce((maximum, part) => Math.min(maximum, part.maximumX), Infinity);
    }

    get activationCardCost() {
        return this.activationParts.find(part => part.cardCost)?.cardCost;
    }

    activationPaymentSelection(player: Player) {
        const reserved = this.reservedManaSource;
        return this.manaSpentOnXKey
            ? new ManaPaymentSelection(player, permanent => permanent !== reserved, undefined, ManaSelectionMode.Unrestricted)
            : ManaPaymentSelection.forAutoPay(player, reserved);
    }

    activationManaCost(action = ManaCostAction.ActivateAbility, x = 0, spentOnX?: ManaAmount) {
        const total: ManaCost = [0, 0, 0, 0, 0, 0, 0];
        for (const part of this.activationParts)
            part.addManaCost?.(total);
        const cost = GameEvent_CheckManaCost.total(action, this.source, ManaUtility.withX(total, this.variableManaSymbols, x));
        if (spentOnX) {
            // Reserve precisely these mana types for the variable portion of the final cost.
            cost[6] -= ManaUtility.asGeneric(spentOnX);
            ManaUtility.addMana(cost, spentOnX);
            return Object.assign(cost, { exactSpend: spentOnX });
        }
        return cost;
    }

    meetsConditions(): boolean {
        return this.parts.every(part => part.meetsCondition?.() ?? true);
    }

    canPayNonmanaActivationCosts(): boolean {
        const cardCost = this.activationCardCost;
        return this.activatable && this.meetsConditions() && (!cardCost || cardCost.options().length > 0)
            && this.activationParts.every(part => part.canActivate());
    }

    canActivate(action = ManaCostAction.ActivateAbility, player = this.controller ?? this.activator): boolean {
        if (this.activationModes) return this.activationModes.some(mode => mode.canActivate(action, player));
        // 602.5: Check activation restrictions before paying any costs.
        const cost = this.activationManaCost(action, this.minimumX);
        return this.canPayNonmanaActivationCosts() && playerActionManager.canFundManaCost(cost, player, this.reservedManaSource)
            && (this.targeter?.hasLegalTargets() ?? true);
    }

    payActivationCost(action = ManaCostAction.ActivateAbility, spend?: ManaAmount, selected?: SelectedManaPayment, x = 0,
        spentOnX?: ManaAmount, player = this.controller ?? this.activator, costCard?: CardObject,
        activationValues?: ManaOutput["activationValues"]): ActionResult {
        if (!Number.isSafeInteger(x) || x < this.minimumX || x > this.maximumX || (x !== 0 && !this.variableManaSymbols)) return false;
        const cardCost = this.activationCardCost;
        if (cardCost ? !cardCost.options().includes(costCard) : costCard !== undefined) return false;
        if (this.manaSpentOnXKey) {
            const total = this.activationManaCost(action, x);
            const variable = Math.min(total[6], x * this.variableManaSymbols);
            if (!ManaUtility.isAmount(spentOnX) || ManaUtility.asGeneric(spentOnX) !== variable) return false;
        } else if (spentOnX) return false;
        const cost = this.activationManaCost(action, x, spentOnX);
        if (!Number.isSafeInteger(ManaUtility.getManaValue(cost))) return false;
        const payParts = () => (!cardCost || cardCost.options().includes(costCard))
            && performEach(this.activationParts, part => part.payCost(part.cardCost ? costCard : undefined, activationValues));
        if (selected) {
            if (!this.activationPaymentSelection(player).validate(cost, selected)) return false;
            return playerActionManager.paySelectedMana(player, cost, selected, payParts);
        }
        if (spend) {
            return GameEvent_CheckManaSpending.forPlayer(player).isExactPayment(cost, player.spendableMana(), spend) && afterSuccess(payParts(), () => {
                player.spendMana(spend);
                return true;
            });
        }
        // 602.2b and 601.2g–h: Produce mana before paying costs and spend it only if the other costs are paid.
        return playerActionManager.payManaCost(cost, player, payParts, this.reservedManaSource);
    }

    get activationSignal() {
        return this.activationParts[0].outSignal;
    }

    resolveActivation() {
        return gameEventManager.effects.resolveFrom(this.source, () => this.activationParts[0].resolve());
    }

    plannedManaChoices?: ManaAmount[];

    manaOutputOptions(player: Player, signal: string): ManaOutput[] {
        let outputs: ManaOutput[] = [{ mana: [0, 0, 0, 0, 0, 0], choices: [] }];
        for (const part of this.parts) {
            const options = part.manaOutputs?.(player, signal);
            if (!options?.length) continue;
            outputs = outputs.flatMap(output => options.map(option => {
                const mana: ManaAmount = [...output.mana];
                ManaUtility.addMana(mana, option.mana);
                const restricted = output.restricted || option.restricted
                    ? [...(output.restricted ?? []), ...(option.restricted ?? [])] : undefined;
                const activationValues = output.activationValues || option.activationValues
                    ? { ...output.activationValues, ...option.activationValues } : undefined;
                return { mana, choices: [...output.choices, ...option.choices], restricted, activationValues };
            }));
        }
        return outputs;
    }

    getPotentialManaOutput(): ManaOutput | undefined {
        if (this.activatable) {
            const options = this.manaOutputOptions(this.activator, this.activationSignal);
            if (options.length === 1) return options[0];
        }
    }

    getPotentialMana(): ManaAmount {
        return this.getPotentialManaOutput()?.mana ?? [0, 0, 0, 0, 0, 0];
    }
}
