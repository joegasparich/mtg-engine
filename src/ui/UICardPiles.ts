import { cardBackUrl } from "./cardFace";
import { cardImage } from "./cardImage";
import { Matrix,Point } from "pixi.js";
import { CARD_WIDTH } from "./cardDimensions";
import type { UITargeter } from "./UITargeter";
import { CardHoverPreview } from "./dom/cardHoverPreview";
import { dragDecisionPanel } from "./dom/dragDecisionPanel";
import { pixi,uiRoot } from "./UIRoot";
import type { CardObject } from "@engine/GameObject";
import { isPubliclyRevealed } from "@engine/PlayerObservation";
import { Exile,Graveyard,Library,type Zone } from "@engine/Zone";

type CardPile = {
    zone: Zone<CardObject>;
    label: string;
    control: HTMLElement;
    surface: HTMLElement;
    caption: HTMLElement;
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
    private hoveredGraveyard?: CardPile;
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

    addPile(zone: Zone<CardObject>, label: string) {
        const control = document.createElement(zone instanceof Library ? "div" : "button");
        const surface = document.createElement("span");
        const caption = document.createElement("span");
        control.className = `board-pile pile-${zone.kind}`;
        surface.className = "pile-surface";
        caption.className = "pile-caption";
        control.append(surface, caption);
        const pile: CardPile = { zone, label, control, surface, caption, cards: [] };
        if (zone instanceof Library) {
            const back = document.createElement("img");
            back.src = cardBackUrl;
            back.alt = "";
            surface.append(back);
            control.setAttribute("role", "img");
        } else {
            // CR 404.2 and 406.3: Any player may examine a graveyard or face-up exiled cards.
            control.setAttribute("aria-haspopup", "dialog");
            control.addEventListener("click", () => this.open(pile));
        }
        if (zone instanceof Graveyard) {
            control.addEventListener("pointerenter", (event: PointerEvent) => {
                if (event.pointerType === "touch") return;
                this.hoveredGraveyard = pile;
                const top = pile.cards.at(-1);
                if (top) this.preview.show(surface, top, document.body);
            });
            control.addEventListener("pointerleave", () => {
                if (this.hoveredGraveyard === pile) this.hoveredGraveyard = undefined;
                this.preview.hideFor(surface);
            });
        }
        this.piles.push(pile);
        this.capturePile(zone)();
        return control;
    }

    capturePile(zone?: Zone) {
        const pile = this.piles.find(pile => pile.zone === zone);
        if (!pile) return () => {};
        const count = pile.zone.objects.length;
        const cards = zone instanceof Library ? [] : pile.zone.objects.slice();
        const top = zone instanceof Graveyard ? cards.at(-1) : undefined;
        return () => {
            const { surface, caption, control } = pile;
            const label = `${pile.label} (${count})${top ? ` · ${top.displayName}` : ""}`;
            control.setAttribute("aria-label", label);
            if (!(zone instanceof Graveyard)) control.title = label;
            control.classList.toggle("empty", count === 0);
            control.classList.toggle("stacked", count > 1);
            if (zone instanceof Exile) {
                surface.textContent = String(count);
                caption.textContent = zone.name;
            } else {
                caption.textContent = `${zone.name} · ${count}`;
                if (zone instanceof Graveyard && pile.cards.at(-1) !== top) {
                    this.preview.hideFor(surface);
                    surface.replaceChildren(...(top ? [cardImage(top)] : []));
                    if (top && this.hoveredGraveyard === pile) this.preview.show(surface, top, document.body);
                }
            }
            pile.cards = cards;
            if (this.pile === pile) this.renderPile();
            if (zone instanceof Library) this.refreshLibrary(pile, zone);
        };
    }

    refreshRevealedLibraries() {
        for (const pile of this.piles)
            if (pile.zone instanceof Library) this.refreshLibrary(pile, pile.zone);
    }

    private refreshLibrary(pile: CardPile, library: Library) {
        const top = library.getTopCard();
        const revealed = top && isPubliclyRevealed(top) ? top : undefined;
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
        this.targetPiles = this.piles.filter(pile => !(pile.zone instanceof Library) && pile.zone.objects.some(card => targeter.canSelect(card)));
        if (this.targetPiles.length) this.open(this.targetPiles[0]);
        else if (targeter.request.onCancelled) targeter.cancel();
    }

    closeTargeting() {
        if (this.targeter) this.close();
    }

    pileTransform(zone?: Zone) {
        const pile = this.piles.find(pile => pile.zone === zone);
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
        const button = this.grid.querySelector<HTMLButtonElement>(`[data-target-id="${card.id}"]`);
        if (!button || !this.dialog.open) return;
        return elementPosition(button);
    }

    private open(pile: CardPile) {
        if (this.targeter && !this.targetPiles.includes(pile)) return;
        this.hoveredGraveyard = undefined;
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
        this.empty.textContent = pile.zone instanceof Exile ? "No cards in exile." : "This graveyard is empty.";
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
