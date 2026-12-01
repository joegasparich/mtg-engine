import { ManaUtility } from "@engine/mana";
import { UIChaosOrbThrow } from "./chaosOrb/UIChaosOrbThrow";
import { setCardText } from "./cardSymbols";
import type Player from "@engine/Player";
import { DamageAllocationAction } from "@engine/effects/DamagePrevention";
import { type NumberResolutionChoice,CardChoicePresentation,CardChoiceVisibility,type DamagePreventionAllocationChoice,type ManaAmountPaymentChoice,ManaPaymentDecision,OptionalDecision,type ResolutionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { type CardObject,Permanent } from "@engine/GameObject";
import { UICardSelection } from "@ui/UICardSelection";
import type UIRoot from "@ui/UIRoot";
import { colourNames } from "~/defs";

export class UIResolutionChoice {
    private readonly panel = document.createElement("section");
    private readonly status = document.createElement("p");
    private readonly confirm = document.createElement("button");
    readonly cardSelection?: UICardSelection;
    private readonly optionsList?: HTMLUListElement;
    private readonly orbThrow?: UIChaosOrbThrow;
    private firstInput?: HTMLInputElement;

    get player() { return this.choice.player; }

    constructor(private readonly root: UIRoot, private readonly choice: ResolutionChoice, private readonly chooser: Player) {
        const heading = document.createElement("h2");
        heading.id = "resolution-choice-heading";
        heading.textContent = `${choice.sourceName} · Player ${this.chooser.id}`;
        this.panel.className = "card-selection-panel resolution-choice-panel";
        this.panel.setAttribute("aria-labelledby", heading.id);
        this.panel.append(heading);

        if (choice.kind === ResolutionChoiceKind.Card && choice.presentation === CardChoicePresentation.ChaosOrbThrow) {
            this.orbThrow = new UIChaosOrbThrow(root, choice.source, choice.prompt, this.panel,
                hits => choice.submit(chooser, hits.filter(card => choice.options.includes(card))));
            return;
        }
        if (choice.kind === ResolutionChoiceKind.ManaSpend) {
            const form = document.createElement("form");
            form.className = "numeric-choice-form";
            const prompt = document.createElement("p");
            prompt.textContent = `Choose the ${choice.total} mana to spend on X.`;
            const inputs = ["White", "Blue", "Black", "Red", "Green", "Colorless"].map(colour =>
                this.addNumberInput(form, colour, choice.total));
            const payment = () => inputs.map(input => input.valueAsNumber);
            const update = () => {
                const spend = payment();
                this.confirm.disabled = !ManaUtility.isAmount(spend) || !choice.canPay(spend);
            };
            form.addEventListener("input", update);
            form.addEventListener("submit", event => {
                event.preventDefault();
                const spend = payment();
                if (ManaUtility.isAmount(spend)) choice.submit(chooser, spend);
            });
            const cancel = document.createElement("button");
            cancel.type = "button";
            cancel.textContent = "Cancel";
            cancel.onclick = () => choice.submit(chooser, null);
            this.confirm.textContent = "Pay";
            form.append(this.confirm, cancel);
            this.panel.append(prompt, form);
            update();
            return;
        }
        if (choice.kind === ResolutionChoiceKind.ManaPayment) {
            const decline = document.createElement("button");
            setCardText(this.confirm, `Pay ${choice.cost}`);
            decline.textContent = "Decline";
            this.confirm.addEventListener("click", () => choice.submit(this.chooser, ManaPaymentDecision.Pay));
            decline.addEventListener("click", () => choice.submit(this.chooser, ManaPaymentDecision.Decline));
            this.panel.append(this.confirm, decline);
            return;
        }
        if (choice.kind === ResolutionChoiceKind.Optional) {
            const prompt = document.createElement("p");
            const accept = document.createElement("button");
            setCardText(prompt, choice.prompt);
            setCardText(this.confirm, choice.declineLabel);
            setCardText(accept, choice.acceptLabel);
            this.confirm.addEventListener("click", () => choice.submit(this.chooser, OptionalDecision.Decline));
            accept.addEventListener("click", () => choice.submit(this.chooser, OptionalDecision.Accept));
            this.panel.append(prompt, this.confirm, accept);
            return;
        }
        if (choice.kind === ResolutionChoiceKind.CounterCount || choice.kind === ResolutionChoiceKind.X || choice.kind === ResolutionChoiceKind.TargetCount || choice.kind === ResolutionChoiceKind.ManaAmountPayment) {
            this.addNumberForm(choice);
            return;
        }
        if (choice.kind === ResolutionChoiceKind.SpellMode) {
            const prompt = document.createElement("p");
            prompt.textContent = "Choose one mode.";
            const list = this.optionsList = document.createElement("ul");
            list.className = "resolution-card-options";
            choice.options.forEach(({ text, enabled }, mode) => {
                const item = document.createElement("li");
                const option = document.createElement("button");
                setCardText(option, text);
                option.disabled = !enabled;
                option.addEventListener("click", () => choice.submit(this.chooser, mode));
                item.append(option);
                list.append(item);
            });
            this.panel.append(prompt, list);
            if (choice.required) return;
            const cancel = document.createElement("button");
            cancel.textContent = "Cancel";
            cancel.addEventListener("click", () => choice.submit(this.chooser, null));
            this.panel.addEventListener("keydown", event => {
                if (event.key === "Escape")
                    choice.submit(this.chooser, null);
            });
            this.panel.append(cancel);
            return;
        }
        if (choice.kind === ResolutionChoiceKind.BasicLandType || choice.kind === ResolutionChoiceKind.Colour || choice.kind === ResolutionChoiceKind.ReplacementOrder
            || choice.kind === ResolutionChoiceKind.ManaAbility || choice.kind === ResolutionChoiceKind.Option) {
            const prompt = document.createElement("p");
            const prompts = {
                [ResolutionChoiceKind.ReplacementOrder]: "Choose the effect to apply next.",
                [ResolutionChoiceKind.ManaAbility]: "Choose a mana ability to activate next.",
            };
            setCardText(prompt, "prompt" in choice ? choice.prompt : prompts[choice.kind]);
            const list = this.optionsList = document.createElement("ul");
            list.className = "resolution-card-options";
            let options: { label: string; select: () => void }[];
            switch (choice.kind) {
                case ResolutionChoiceKind.Colour:
                    options = choice.options.map(colour => ({ label: colourNames[colour], select: () => choice.submit(this.chooser, colour) }));
                    break;
                case ResolutionChoiceKind.BasicLandType:
                    options = choice.options.map(type => ({ label: type, select: () => choice.submit(this.chooser, type) }));
                    break;
                default:
                    options = choice.options.map((label, index) => ({ label, select: () => choice.submit(this.chooser, index) }));
            }
            for (const { label, select } of options) {
                const item = document.createElement("li");
                const option = document.createElement("button");
                setCardText(option, label);
                option.addEventListener("click", select);
                item.append(option);
                list.append(item);
            }
            this.panel.append(prompt, list);
            return;
        }
        if (choice.kind === ResolutionChoiceKind.DamagePreventionAllocation) {
            this.addDamageAllocationForm(choice);
            return;
        }

        const prompt = document.createElement("p");
        setCardText(prompt, choice.prompt);
        this.panel.append(prompt);

        if (choice.presentation === CardChoicePresentation.Look) {
            const list = document.createElement("ul");
            for (const card of choice.options) {
                const item = document.createElement("li");
                item.textContent = card.displayName;
                list.append(item);
            }
            if (!choice.options.length) prompt.textContent += " is empty.";
            this.confirm.textContent = "Done";
            this.confirm.addEventListener("click", () => choice.submit(this.chooser, []));
            this.panel.append(list, this.confirm);
            return;
        }

        if (choice.cancel) {
            const cancel = document.createElement("button");
            cancel.textContent = "Cancel";
            cancel.addEventListener("click", () => choice.cancel(this.chooser));
            this.panel.append(cancel);
        }
        if (choice.presentation === CardChoicePresentation.SingleCardOnBoard || choice.presentation === CardChoicePresentation.SingleCardList) {
            const select = (card: CardObject) => choice.submit(this.chooser, [card]);
            this.cardSelection = new UICardSelection((card, selected) => {
                if (selected)
                    select(card);
                this.cardSelection.setCards(choice.options);
            }, choice.count);
            this.cardSelection.setCards(choice.options);
            if (choice.presentation === CardChoicePresentation.SingleCardOnBoard) return;

            const list = this.optionsList = document.createElement("ul");
            list.className = "resolution-card-options";
            for (const card of choice.options) {
                const item = document.createElement("li");
                const option = document.createElement("button");
                const player = card.controller ?? card.owner;
                const location = card.zone?.name.toLowerCase() ?? "left its zone";
                const tapped = card instanceof Permanent && card.tapped && !card.retired ? ", tapped" : "";
                option.textContent = `${choice.optionName?.(card) ?? card.displayName} · Player ${player.id}, ${location}${tapped}`;
                option.addEventListener("click", () => select(card));
                item.append(option);
                list.append(item);
            }
            this.panel.append(list);
            return;
        }

        this.cardSelection = new UICardSelection(() => this.update(), choice.count);
        this.cardSelection.setCards(choice.options);
        this.status.setAttribute("role", "status");
        this.panel.append(this.status);

        if (choice.visibility === CardChoiceVisibility.Public && choice.earlierChoices.length) {
            const list = document.createElement("ul");
            list.className = "earlier-public-choices";
            for (const { player, cards, label } of choice.earlierChoices) {
                const item = document.createElement("li");
                const names = cards.map(card => card instanceof Permanent && card.tapped ? `${card.displayName} (tapped)` : card.displayName);
                const heading = label ? `Player ${player.id} · ${label} ·` : `Player ${player.id} keeps`;
                item.textContent = `${heading} ${names.join(", ") || "none"}`;
                list.append(item);
            }
            this.panel.append(list);
        }

        this.confirm.textContent = "Confirm selection";
        this.confirm.addEventListener("click", () => choice.submit(this.chooser, this.cardSelection.selection));
        this.panel.append(this.confirm);
        this.update();
    }

    private addNumberForm(choice: NumberResolutionChoice | ManaAmountPaymentChoice) {
        const form = document.createElement("form");
        form.className = "numeric-choice-form";
        const labels = {
            [ResolutionChoiceKind.CounterCount]: `Counters to put on (0–${choice.max})`,
            [ResolutionChoiceKind.X]: "Value of X",
            [ResolutionChoiceKind.TargetCount]: `Number of targets (0–${choice.max})`,
            [ResolutionChoiceKind.ManaAmountPayment]: "Mana to pay",
        };
        const input = this.addNumberInput(form, labels[choice.kind], choice.max);
        this.confirm.textContent = choice.kind === ResolutionChoiceKind.ManaAmountPayment ? "Confirm payment" : "Continue";
        if (choice.kind !== ResolutionChoiceKind.ManaAmountPayment && !choice.required) {
            const cancel = document.createElement("button");
            cancel.type = "button";
            cancel.textContent = "Cancel";
            cancel.addEventListener("click", () => choice.submit(this.chooser, null));
            form.addEventListener("keydown", event => {
                if (event.key === "Escape")
                    choice.submit(this.chooser, null);
            });
            form.append(cancel);
        }
        form.addEventListener("submit", event => {
            event.preventDefault();
            choice.submit(this.chooser, input.valueAsNumber);
        });
        form.append(this.confirm);
        this.panel.append(form);
    }

    private addDamageAllocationForm(choice: DamagePreventionAllocationChoice) {
        const form = document.createElement("form");
        form.className = "numeric-choice-form";
        const prompt = document.createElement("p");
        const recipient = choice.hits[0].recipientName;
        const redirecting = choice.action === DamageAllocationAction.Redirect;
        prompt.textContent = redirecting
            ? `Redirect ${choice.total} damage from ${recipient}.`
            : `Prevent ${choice.total} damage to ${recipient}.`;
        form.append(prompt);
        const inputs = choice.hits.map(hit => this.addNumberInput(form, `${hit.source.displayName} · ${hit.amount} damage`, hit.amount));
        this.status.setAttribute("role", "status");
        this.confirm.textContent = redirecting ? "Confirm redirection" : "Confirm prevention";
        const update = () => {
            const assigned = inputs.reduce((sum, input) => sum + (input.valueAsNumber || 0), 0);
            this.status.textContent = `${assigned} of ${choice.total} damage selected`;
            this.confirm.disabled = assigned !== choice.total || inputs.some(input => !input.validity.valid);
        };
        form.addEventListener("input", update);
        form.addEventListener("submit", event => {
            event.preventDefault();
            choice.submit(this.chooser, inputs.map(input => input.valueAsNumber));
        });
        form.append(this.status, this.confirm);
        this.panel.append(form);
        update();
    }

    private addNumberInput(form: HTMLFormElement, description: string, max: number) {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "number";
        input.value = "0";
        input.min = "0";
        input.max = String(max);
        input.required = true;
        this.firstInput ??= input;
        label.append(description, input);
        form.append(label);
        return input;
    }

    close() {
        this.orbThrow?.close();
        this.panel.remove();
    }

    open() {
        document.body.append(this.panel);
        if (this.orbThrow) return this.orbThrow.focus();
        if (this.choice.kind === ResolutionChoiceKind.ManaPayment || this.choice.kind === ResolutionChoiceKind.Optional
            || (this.choice.kind === ResolutionChoiceKind.Card && this.choice.presentation === CardChoicePresentation.Look))
            this.confirm.focus();
        else if (this.firstInput) {
            this.firstInput.focus();
            this.firstInput.select();
        } else if (this.optionsList)
            this.panel.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
        else
            this.root.focusCardSelection();
    }

    private update() {
        if (this.choice.kind === ResolutionChoiceKind.Card) {
            this.status.textContent = `${this.cardSelection.count} of ${this.choice.count} selected`;
            this.confirm.disabled = this.cardSelection.count < (this.choice.minCount ?? this.choice.count);
            this.choice.preview?.(this.cardSelection.selection);
        }
    }
}
