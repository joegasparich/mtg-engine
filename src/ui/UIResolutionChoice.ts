import { boardGame } from "./boardSource";
import { ManaUtility } from "@engine/mana";
import { UIChaosOrbThrow } from "./chaosOrb/UIChaosOrbThrow";
import { setCardText } from "./cardSymbols";
import { CardHoverPreview } from "./dom/cardHoverPreview";
import { cardImage } from "./cardImage";
import { dragDecisionPanel } from "./dom/dragDecisionPanel";
import { DecisionKind,type PlayerDecision } from "@engine/PlayerDecision";
import { DamageAllocationAction } from "@engine/effects/DamagePrevention";
import { CardChoicePresentation,CardChoiceVisibility,type CardResolutionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { type CardObject,Permanent } from "@engine/GameObject";
import { ZoneKind } from "@engine/Zone";
import { UICardSelection } from "@ui/UICardSelection";
import type UIRoot from "@ui/UIRoot";
type Choice = Extract<PlayerDecision, { choiceKind: ResolutionChoiceKind }>;

export class UIResolutionChoice {
    private readonly panel = document.createElement("section");
    private readonly preview = new CardHoverPreview();
    private readonly status = document.createElement("p");
    private readonly confirm = document.createElement("button");
    readonly cardSelection?: UICardSelection;
    private readonly optionsList?: HTMLUListElement;
    private readonly orbThrow?: UIChaosOrbThrow;
    private firstInput?: HTMLInputElement;


    labelFor(card: CardObject) {
        if (this.choice.kind === DecisionKind.Cards) return this.choice.options[this.board.options.indexOf(card)]?.label;
    }

    constructor(private readonly root: UIRoot, private readonly choice: Choice, private readonly board?: CardResolutionChoice) {
        const heading = document.createElement("h2");
        heading.id = "resolution-choice-heading";
        heading.textContent = `${choice.sourceName} · ${boardGame().players[choice.chooser].name}`;
        this.panel.className = "card-selection-panel resolution-choice-panel";
        this.panel.setAttribute("aria-labelledby", heading.id);
        this.panel.append(heading);
        dragDecisionPanel(this.panel, heading);

        if (choice.kind === DecisionKind.Cards && board?.presentation === CardChoicePresentation.ChaosOrbThrow) {
            this.orbThrow = new UIChaosOrbThrow(root, board.source, choice.prompt, this.panel,
                hits => this.selectCards(hits.filter(card => board.options.includes(card))));
            return;
        }
        if (choice.kind === DecisionKind.ManaSpend) {
            const form = document.createElement("form");
            form.className = "numeric-choice-form";
            const prompt = document.createElement("p");
            prompt.textContent = `Choose the ${choice.total} mana to spend on X.`;
            const inputs = ["White", "Blue", "Black", "Red", "Green", "Colorless"].map(colour =>
                this.addNumberInput(form, colour, choice.total));
            const payment = () => inputs.map(input => input.valueAsNumber);
            const update = () => {
                const spend = payment();
                this.confirm.disabled = !ManaUtility.isAmount(spend) || !boardGame().canSubmitDecision(choice.chooser, choice.id, spend);
            };
            form.addEventListener("input", update);
            form.addEventListener("submit", event => {
                event.preventDefault();
                const spend = payment();
                if (ManaUtility.isAmount(spend)) this.submit(spend);
            });
            const cancel = document.createElement("button");
            cancel.type = "button";
            cancel.textContent = "Cancel";
            cancel.onclick = () => this.submit(null);
            this.confirm.textContent = "Pay";
            form.append(this.confirm, cancel);
            this.panel.append(prompt, form);
            update();
            return;
        }
        if (choice.kind === DecisionKind.Options) {
            const prompt = document.createElement("p");
            const fallback: Partial<Record<ResolutionChoiceKind, string>> = {
                [ResolutionChoiceKind.ReplacementOrder]: "Choose the effect to apply next.",
                [ResolutionChoiceKind.ManaAbility]: "Choose a mana ability to activate next.",
                [ResolutionChoiceKind.Mode]: "Choose one mode.",
            };
            setCardText(prompt, choice.prompt ?? fallback[choice.choiceKind] ?? "");
            const list = this.optionsList = document.createElement("ul");
            list.className = "resolution-card-options";
            choice.options.forEach((label, index) => {
                const item = document.createElement("li");
                const option = document.createElement("button");
                setCardText(option, label);
                option.addEventListener("click", () => this.submit(index));
                item.append(option);
                list.append(item);
            });
            this.panel.append(prompt, list);
            if (choice.cancellable) {
                const cancel = document.createElement("button");
                cancel.textContent = "Cancel";
                cancel.onclick = () => this.submit(null);
                this.panel.append(cancel);
                this.panel.addEventListener("keydown", event => { if (event.key === "Escape") this.submit(null); });
            }
            return;
        }
        if (choice.kind === DecisionKind.Number) {
            this.addNumberForm(choice);
            return;
        }
        if (choice.kind === DecisionKind.DamageAllocation) {
            this.addDamageAllocationForm(choice);
            return;
        }

        const prompt = document.createElement("p");
        setCardText(prompt, choice.prompt);
        this.panel.append(prompt);

        if (choice.presentation === CardChoicePresentation.Look) {
            const list = this.cardOptionsList(choice);
            if (!choice.options.length) prompt.textContent += " is empty.";
            this.confirm.textContent = "Done";
            this.confirm.addEventListener("click", () => this.submit([]));
            this.panel.append(list, this.confirm);
            return;
        }

        if (choice.cancellable) {
            const cancel = document.createElement("button");
            cancel.textContent = "Cancel";
            cancel.addEventListener("click", () => this.submit(null));
            this.panel.append(cancel);
        }
        if (choice.presentation === CardChoicePresentation.SingleCardOnBoard || choice.presentation === CardChoicePresentation.SingleCardList) {
            const select = (card: CardObject) => this.selectCards([card]);
            this.cardSelection = new UICardSelection((card, selected) => {
                if (selected)
                    select(card);
                this.cardSelection.setCards(board.options);
            }, choice.max);
            this.cardSelection.setCards(board.options);
            if (choice.presentation === CardChoicePresentation.SingleCardOnBoard) return;

            this.optionsList = this.cardOptionsList(choice, index => this.submit([index]));
            this.panel.append(this.optionsList);
            return;
        }

        this.cardSelection = new UICardSelection(() => this.update(), choice.max);
        this.cardSelection.setCards(board.options);
        if (choice.presentation === CardChoicePresentation.MultiCardList) {
            this.optionsList = this.cardOptionsList(choice, index => this.cardSelection.toggle(board.options[index]));
            this.panel.append(this.optionsList);
        }
        this.status.setAttribute("role", "status");
        this.panel.append(this.status);

        if (choice.visibility === CardChoiceVisibility.Public && choice.earlierChoices.length) {
            const list = document.createElement("ul");
            list.className = "earlier-public-choices";
            for (const { player, cards, label } of board.visibility === CardChoiceVisibility.Public ? board.earlierChoices : []) {
                const item = document.createElement("li");
                const names = cards.map(card => card instanceof Permanent && card.tapped ? `${card.displayName} (tapped)` : card.displayName);
                const heading = label ? `${player.name} · ${label} ·` : `${player.name} keeps`;
                item.textContent = `${heading} ${names.join(", ") || "none"}`;
                list.append(item);
            }
            this.panel.append(list);
        }

        this.confirm.textContent = "Confirm selection";
        this.confirm.addEventListener("click", () => this.selectCards(this.cardSelection.selection));
        this.panel.append(this.confirm);
        this.update();
    }

    private cardOptionsList(choice: Extract<Choice, { kind: DecisionKind.Cards }>, select?: (index: number) => void) {
        const list = document.createElement("ul");
        const library = choice.options.length > 0 && this.board?.lookAtOptions
            && choice.options.every(entry => entry.zone === ZoneKind.Library && entry.card);
        if (library) {
            this.panel.classList.add("library-choice-panel");
            list.className = "card-pile-grid";
        } else if (select) list.className = "resolution-card-options";

        choice.options.forEach((entry, index) => {
            const item = document.createElement("li");
            const content = select ? document.createElement("button") : item;
            if (library) {
                const card = this.board.options[index];
                const image = cardImage(card);
                content.append(image, entry.label);
                this.preview.bind(item, image, card, this.panel);
            } else if (select) {
                const player = entry.card?.controller ?? entry.owner;
                const tapped = entry.card?.tapped ? ", tapped" : "";
                content.textContent = `${entry.label} · ${boardGame().players[player].name}, ${entry.zone ?? "left its zone"}${tapped}`;
            } else content.textContent = entry.label;
            if (select) {
                content.addEventListener("click", () => select(index));
                item.append(content);
            }
            list.append(item);
        });
        return list;
    }

    private addNumberForm(choice: Extract<Choice, { kind: DecisionKind.Number }>) {
        const form = document.createElement("form");
        form.className = "numeric-choice-form";
        const labels: Partial<Record<ResolutionChoiceKind, string>> = {
            [ResolutionChoiceKind.CounterCount]: `Counters to put on (0–${choice.max})`,
            [ResolutionChoiceKind.X]: "Value of X",
            [ResolutionChoiceKind.TargetCount]: `Number of targets (0–${choice.max})`,
            [ResolutionChoiceKind.ManaAmountPayment]: "Mana to pay",
        };
        const label = choice.prompt === ResolutionChoiceKind[choice.choiceKind] ? labels[choice.choiceKind] : choice.prompt;
        const input = this.addNumberInput(form, label, choice.max, choice.min);
        this.confirm.textContent = choice.choiceKind === ResolutionChoiceKind.ManaAmountPayment ? "Confirm payment" : "Continue";
        if (choice.cancellable) {
            const cancel = document.createElement("button");
            cancel.type = "button";
            cancel.textContent = "Cancel";
            cancel.addEventListener("click", () => this.submit(null));
            form.addEventListener("keydown", event => {
                if (event.key === "Escape")
                    this.submit(null);
            });
            form.append(cancel);
        }
        form.addEventListener("submit", event => {
            event.preventDefault();
            this.submit(input.valueAsNumber);
        });
        const update = () => { this.confirm.disabled = !boardGame().canSubmitDecision(choice.chooser, choice.id, input.valueAsNumber); };
        input.addEventListener("input", update);
        update();
        form.append(this.confirm);
        this.panel.append(form);
    }

    private addDamageAllocationForm(choice: Extract<Choice, { kind: DecisionKind.DamageAllocation }>) {
        const form = document.createElement("form");
        form.className = "numeric-choice-form";
        const prompt = document.createElement("p");
        const recipient = choice.hits[0].recipientName;
        const redirecting = choice.action === DamageAllocationAction.Redirect;
        prompt.textContent = redirecting
            ? `Redirect ${choice.total} damage from ${recipient}.`
            : `Prevent ${choice.total} damage to ${recipient}.`;
        form.append(prompt);
        const inputs = choice.hits.map(hit => this.addNumberInput(form, `${hit.sourceName} · ${hit.max} damage`, hit.max));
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
            this.submit(inputs.map(input => input.valueAsNumber));
        });
        form.append(this.status, this.confirm);
        this.panel.append(form);
        update();
    }

    private addNumberInput(form: HTMLFormElement, description: string, max: number, min = 0) {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "number";
        input.value = String(min);
        input.min = String(min);
        input.max = String(max);
        input.required = true;
        this.firstInput ??= input;
        label.append(description, input);
        form.append(label);
        return input;
    }

    private submit(answer: number | number[] | null) {
        boardGame().submitDecision(this.choice.chooser, this.choice.id, answer);
    }

    private selectCards(cards: readonly CardObject[]) {
        this.submit(cards.map(card => this.board.options.indexOf(card)));
    }

    close() {
        this.orbThrow?.close();
        this.preview.hide();
        this.panel.remove();
    }

    open() {
        document.body.append(this.panel);
        if (this.orbThrow) return this.orbThrow.focus();
        if (this.choice.kind === DecisionKind.Cards && this.choice.presentation === CardChoicePresentation.Look)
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
        if (this.choice.kind === DecisionKind.Cards) {
            this.status.textContent = `${this.cardSelection.count} of ${this.choice.max} selected`;
            this.confirm.disabled = this.cardSelection.count < (this.choice.min);
            if (this.choice.presentation === CardChoicePresentation.MultiCardList) {
                this.optionsList.querySelectorAll("button").forEach((button, index) => {
                    const state = this.cardSelection.stateFor(this.board.options[index]);
                    button.disabled = !state;
                    button.setAttribute("aria-pressed", String(state === "selected"));
                });
            }
            this.board?.preview?.(this.cardSelection.selection);
        }
    }
}
