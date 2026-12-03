import { boardGame,boardRevealed } from "./boardSource";
import { cardBackUrl } from "./cardFace";
import { cardImage } from "./cardImage";
import { Matrix,Point } from "pixi.js";
import { CARD_WIDTH } from "./cardDimensions";
import type { UITargeter } from "./UITargeter";
import { CardHoverPreview } from "./dom/cardHoverPreview";
import { dragDecisionPanel } from "./dom/dragDecisionPanel";
import { pixi,uiRoot } from "./UIRoot";
import type { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";
import { CommandZone,Exile,Graveyard,Library,type Zone } from "@engine/Zone";
import { ActionKind } from "@engine/PlayerDecision";
import { actionMenu } from "./playerInput";

type CardPile = {
    zone: Zone<CardObject>;
    label: string;
    control: HTMLElement;
    surface: HTMLElement;
    caption: HTMLElement;
    owner?: Player;
    tax?: HTMLElement;
    cards: readonly CardObject[];
    displayedTop?: CardObject;
};

export class UICardPiles {
    private readonly piles: CardPile[] = [];
    private readonly dialog = document.createElement("dialog");
    private readonly heading = document.createElement("h2");
    private readonly prompt = document.createElement("p");
    private readonly pileChoices = document.createElement("div");
    private readonly empty = document.createElement("p");
    private readonly grid = document.createElement("ul");
    private readonly closeButton = document.createElement("button");
    private readonly preview = new CardHoverPreview();
    private previewedPile?: CardPile;
    private pile?: CardPile;
    private targeter?: UITargeter;
    private targetPiles: readonly CardPile[] = [];

    constructor() {
        this.dialog.className = "spell-target-dialog card-pile-dialog";
        this.heading.id = "card-pile-heading";
        this.dialog.setAttribute("aria-labelledby", this.heading.id);
        this.prompt.className = "card-pile-prompt";
        this.pileChoices.className = "spell-target-choices card-pile-choices";
        this.grid.className = "card-pile-grid";
        this.closeButton.addEventListener("click", () => this.dismiss());
        this.dialog.addEventListener("cancel", event => {
            event.preventDefault();
            this.dismiss();
        });

        this.dialog.addEventListener("pointermove", event => {
            if (this.targeter) pixi.renderer.events.mapPositionToPoint(uiRoot.mousePos, event.clientX, event.clientY);
        });
        this.dialog.addEventListener("keydown", event => {
            if (this.targeter && event.key === "Escape") this.dismiss();
        });

        const header = document.createElement("header");
        header.append(this.heading, this.closeButton);
        dragDecisionPanel(this.dialog, this.heading);
        this.dialog.append(header, this.prompt, this.pileChoices, this.empty, this.grid);
        document.body.append(this.dialog);
    }

    addPile(zone: Zone<CardObject>, label: string, owner?: Player) {
        const control = document.createElement(zone instanceof Library ? "div" : "button");
        const surface = document.createElement("span");
        const caption = document.createElement("span");
        control.className = `board-pile pile-${zone.kind}`;
        surface.className = "pile-surface";
        caption.className = "pile-caption";
        control.append(surface, caption);
        const pile: CardPile = { zone, label, control, surface, caption, owner, cards: [] };
        if (zone instanceof Library) {
            const back = document.createElement("img");
            back.src = cardBackUrl;
            back.alt = "";
            surface.append(back);
            control.setAttribute("role", "img");
        } else if (zone instanceof CommandZone) {
            pile.tax = document.createElement("span");
            pile.tax.className = "commander-tax";
            pile.tax.setAttribute("aria-hidden", "true");
            control.append(pile.tax);
            control.addEventListener("click", () => {
                const card = pile.cards[0];
                if (card) this.commanderCastAction(card)?.select();
            });
        } else {
            // CR 400.2: Graveyards and exile are public.
            control.setAttribute("aria-haspopup", "dialog");
            control.addEventListener("click", () => this.open(pile));
        }
        if (zone instanceof Graveyard || zone instanceof CommandZone) {
            const show = () => {
                this.previewedPile = pile;
                const top = pile.cards.at(-1);
                if (top) this.preview.show(surface, top, document.body);
            };
            const hide = () => {
                if (this.previewedPile === pile) this.previewedPile = undefined;
                this.preview.hideFor(surface);
            };
            control.addEventListener("pointerenter", (event: PointerEvent) => {
                if (event.pointerType !== "touch") show();
            });
            control.addEventListener("pointerleave", hide);
            if (zone instanceof CommandZone) {
                control.addEventListener("focus", show);
                control.addEventListener("blur", hide);
            }
        }
        this.piles.push(pile);
        this.capturePile(zone, owner)();
        return control;
    }

    private pileFor(zone?: Zone, owner?: Player) {
        return this.piles.find(pile => pile.zone === zone && (!pile.owner || pile.owner === owner));
    }

    capturePile(zone?: Zone, owner?: Player) {
        const pile = this.pileFor(zone, owner);
        if (!pile) return () => {};
        const cards = zone instanceof Library ? [] : pile.zone.objects.filter(card => !pile.owner || card.owner === pile.owner);
        const count = zone instanceof Library ? zone.objects.length : cards.length;
        const showsFace = zone instanceof Graveyard || zone instanceof CommandZone;
        const top = showsFace ? cards.at(-1) : undefined;
        return () => {
            const { surface, caption, control } = pile;
            control.classList.toggle("empty", count === 0);
            control.classList.toggle("stacked", count > 1);
            if (showsFace && pile.cards.at(-1) !== top) {
                this.preview.hideFor(surface);
                surface.replaceChildren(...(top ? [cardImage(top)] : []));
                if (top && this.previewedPile === pile) this.preview.show(surface, top, document.body);
            }
            pile.cards = cards;
            if (zone instanceof CommandZone) {
                caption.textContent = "Command";
                this.refreshCommander(pile);
            } else {
                const label = `${pile.label} (${count})${top ? ` · ${top.displayName}` : ""}`;
                control.setAttribute("aria-label", label);
                if (!(zone instanceof Graveyard)) control.title = label;
                caption.textContent = zone instanceof Exile ? zone.name : `${zone.name} · ${count}`;
            }
            if (zone instanceof Exile)
                surface.textContent = String(count);
            if (this.pile === pile) this.renderPile();
            if (zone instanceof Library) this.refreshLibrary(pile, zone);
        };
    }

    refreshPiles() {
        for (const { zone, owner } of this.piles) this.capturePile(zone, owner)();
    }

    refreshRevealedLibraries() {
        for (const pile of this.piles)
            if (pile.zone instanceof Library) this.refreshLibrary(pile, pile.zone);
    }

    refreshCommanders() {
        for (const pile of this.piles)
            if (pile.tax) this.refreshCommander(pile);
    }

    private refreshCommander(pile: CardPile) {
        const commander = boardGame().commander.commanderFor(pile.owner);
        const tax = boardGame().commander.tax(commander);
        const card = pile.cards[0];
        const action = card && this.commanderCastAction(card);
        const label = `${action ? `Cast ${card.displayName} from the command zone`
            : `${pile.label}${card ? ` · ${card.displayName}` : " · Empty"}`} · Commander tax ${tax}`;
        pile.tax.textContent = String(tax);
        pile.control.title = label;
        pile.control.setAttribute("aria-label", label);
        pile.control.setAttribute("aria-disabled", String(!action));
    }

    private refreshLibrary(pile: CardPile, library: Library) {
        const top = library.getTopCard();
        const revealed = top && boardRevealed(top) ? top : undefined;
        const label = `${pile.label} (${library.objects.length})${revealed ? ` · ${revealed.displayName}` : ""}`;
        pile.control.title = label;
        pile.control.setAttribute("aria-label", label);
        if (pile.displayedTop === revealed) return;
        pile.displayedTop = revealed;
        if (revealed) pile.surface.replaceChildren(cardImage(revealed));
        else {
            const back = document.createElement("img");
            back.src = cardBackUrl;
            back.alt = "";
            pile.surface.replaceChildren(back);
        }
    }

    openForTargeting(targeter: UITargeter) {
        this.close();
        this.targeter = targeter;
        targeter.onSelectionChanged = () => { if (this.pile) this.renderPile(); };
        this.targetPiles = this.piles.filter(pile => !(pile.zone instanceof Library)
            && pile.zone.objects.some(card => (!pile.owner || card.owner === pile.owner) && targeter.canSelect(card)));
        if (this.targetPiles.length) this.open(this.targetPiles[0]);
        else if (targeter.request.onCancelled) targeter.cancel();
    }

    closeTargeting() {
        if (this.targeter) this.close();
    }

    pileTransform(zone?: Zone, owner?: Player) {
        const pile = this.pileFor(zone, owner);
        if (!pile) return;
        const bounds = pile.surface.getBoundingClientRect();
        const center = new Point();
        pixi.renderer.events.mapPositionToPoint(center, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        const edge = new Point();
        pixi.renderer.events.mapPositionToPoint(edge, bounds.right, bounds.y + bounds.height / 2);
        const scale = (edge.x - center.x) * 2 / CARD_WIDTH;
        return new Matrix(scale, 0, 0, scale, center.x, center.y);
    }

    cardPosition(card: CardObject) {
        if (card.zone instanceof CommandZone) {
            const pile = this.pileFor(card.zone, card.owner);
            if (pile) return elementPosition(pile.surface);
        }
        const button = this.grid.querySelector<HTMLButtonElement>(`[data-target-id="${card.id}"]`);
        if (!button || !this.dialog.open) return;
        return elementPosition(button);
    }

    private open(pile: CardPile) {
        if (this.targeter && !this.targetPiles.includes(pile)) return;
        this.previewedPile = undefined;
        this.showPile(pile);
        this.closeButton.hidden = !!this.targeter && !this.targeter.request.onCancelled;
        this.closeButton.textContent = this.targeter ? "Cancel" : "Close";
        if (!this.dialog.open) {
            this.dialog.classList.toggle("targeting-cards", !!this.targeter);
            if (this.targeter) this.dialog.show();
            else this.dialog.showModal();
        }
        (this.grid.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? this.closeButton).focus();
    }

    private showPile(pile: CardPile) {
        this.pile = pile;
        this.heading.textContent = pile.label;
        this.empty.textContent = pile.zone instanceof Graveyard ? "This graveyard is empty." : `No cards in ${pile.label.toLowerCase()}.`;
        this.prompt.hidden = !this.targeter;
        if (this.targeter)
            this.prompt.textContent = `Choose a target for ${this.targeter.request.source.name}.`;
        this.pileChoices.replaceChildren();
        if (this.targetPiles.length > 1) {
            for (const choice of this.targetPiles) {
                const button = document.createElement("button");
                button.textContent = choice.label;
                button.setAttribute("aria-pressed", String(choice === pile));
                button.addEventListener("click", () => {
                    this.showPile(choice);
                    this.pileChoices.querySelector<HTMLButtonElement>("[aria-pressed=true]").focus();
                });
                this.pileChoices.append(button);
            }
        }
        this.renderPile();
    }

    private renderPile() {
        this.preview.hide();
        const { pile, targeter } = this;
        const cards = pile.cards;
        this.empty.hidden = cards.length > 0;
        this.grid.setAttribute("aria-label", `${pile.label}, newest first`);
        // 404.1: The most recently added card is on top of the graveyard.
        this.grid.replaceChildren(...cards.slice().reverse().map(card => {
            const item = document.createElement("li");
            const image = cardImage(card);
            this.preview.bind(item, image, card, this.dialog);
            if (!targeter) {
                item.append(image);
                if (pile.zone instanceof Exile)
                    item.append(`Owner: ${card.owner.name}`);
                return item;
            }

            const button = document.createElement("button");
            button.dataset.targetId = String(card.id);
            button.disabled = !targeter.canSelect(card);
            button.setAttribute("aria-pressed", String(targeter.isSelected(card)));
            button.addEventListener("click", () => targeter.select(card));
            button.append(image);
            item.append(button);
            return item;
        }));
    }

    private dismiss() {
        if (this.targeter) this.targeter.cancel();
        else this.close();
    }

    private commanderCastAction(card: CardObject) {
        return actionMenu()?.options.find(option => option.kind === ActionKind.Play && option.source === card.id);
    }

    private close() {
        this.preview.hide();
        this.pile = undefined;
        if (this.targeter) this.targeter.onSelectionChanged = undefined;
        this.targeter = undefined;
        this.targetPiles = [];
        this.dialog.close();
    }
}

export function elementPosition(element: HTMLElement) {
    const bounds = element.getBoundingClientRect();
    const point = new Point();
    pixi.renderer.events.mapPositionToPoint(point, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    return point;
}
