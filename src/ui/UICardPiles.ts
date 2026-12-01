import { createFaceCanvas,faceValues,frameLayers,loadCardFace } from "./cardFace";
import { Point } from "pixi.js";
import type { UITargeter } from "./UITargeter";
import { UIKeywordReminders } from "./UIKeywordReminders";
import { pixi,uiRoot } from "./UIRoot";
import type { CardObject } from "@engine/GameObject";
import { Exile,type Zone } from "@engine/Zone";

type CardPile = { zone: Zone<CardObject>; label: string; button: HTMLButtonElement };

export class UICardPiles {
    private readonly piles: CardPile[] = [];
    private readonly dialog = document.createElement("dialog");
    private readonly heading = document.createElement("h2");
    private readonly prompt = document.createElement("p");
    private readonly pileChoices = document.createElement("div");
    private readonly empty = document.createElement("p");
    private readonly grid = document.createElement("ul");
    private readonly closeButton = document.createElement("button");
    private readonly reminders = new UIKeywordReminders();
    private hoveredImage?: HTMLCanvasElement;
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
        this.grid.addEventListener("scroll", () => this.hideReminders());
        window.addEventListener("resize", () => this.hideReminders());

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
        this.dialog.append(header, this.prompt, this.pileChoices, this.empty, this.grid);
        document.body.append(this.dialog);
    }

    addPile(zone: Zone<CardObject>, label: string) {
        const button = document.createElement("button");
        button.className = "card-pile-button";
        button.setAttribute("aria-haspopup", "dialog");
        // 404.2 and 406.3: Any player may examine a graveyard or face-up exiled cards.
        const pile = { zone, label, button };
        button.addEventListener("click", () => this.open(pile));
        this.piles.push(pile);
        this.updateButton(pile);
        return button;
    }

    captureCounts(...zones: Zone[]) {
        const changed = this.piles.filter(pile => zones.includes(pile.zone))
            .map(pile => ({ pile, count: pile.zone.objects.length }));
        return () => {
            for (const { pile, count } of changed) this.updateButton(pile, count);
            if (this.pile && zones.includes(this.pile.zone)) this.renderPile();
        };
    }

    openForTargeting(targeter: UITargeter) {
        this.close();
        this.targeter = targeter;
        targeter.onSelectionChanged = () => { if (this.pile) this.renderPile(); };
        this.targetPiles = this.piles.filter(pile => pile.zone.objects.some(card => targeter.canSelect(card)));
        if (this.targetPiles.length) this.open(this.targetPiles[0]);
        else if (targeter.request.onCancelled) targeter.cancel();
    }

    closeTargeting() {
        if (this.targeter) this.close();
    }

    pilePosition(zone: Zone) {
        const pile = this.piles.find(pile => pile.zone === zone);
        if (pile) return elementPosition(pile.button);
    }

    cardPosition(card: CardObject) {
        const button = this.grid.querySelector<HTMLButtonElement>(`[data-target-id="${card.id}"]`);
        if (!button || !this.dialog.open) return;
        return elementPosition(button);
    }

    private updateButton({ button, zone, label }: CardPile, count = zone.objects.length) {
        button.textContent = `${zone.name} (${count})`;
        button.setAttribute("aria-label", `${label} (${count})`);
    }

    private open(pile: CardPile) {
        uiRoot.animations.finish();
        if (this.targeter && !this.targetPiles.includes(pile)) return;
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
        this.hideReminders();
        const { pile, targeter } = this;
        const cards = pile.zone.objects;
        this.empty.hidden = cards.length > 0;
        this.grid.setAttribute("aria-label", `${pile.label}, newest first`);
        // 404.1: The most recently added card is on top of the graveyard.
        this.grid.replaceChildren(...cards.slice().reverse().map(card => {
            const item = document.createElement("li");
            const image = createFaceCanvas();
            image.setAttribute("role", "img");
            const state = card.characteristics;
            const def = state.definition;
            const values = faceValues(def, state);
            image.setAttribute("aria-label", [values.name, values.rulesText].filter(Boolean).join(". "));
            item.addEventListener("pointerenter", () => {
                this.hideReminders();
                this.hoveredImage = image;
                this.reminders.update(card.characteristics, this.dialog);
                const bounds = image.getBoundingClientRect();
                const shift = this.reminders.place(bounds.left, bounds.top, bounds.width);
                if (shift) image.style.translate = `${shift}px 0`;
            });
            item.addEventListener("pointerleave", () => {
                if (this.hoveredImage === image) this.hideReminders();
            });
            loadCardFace(def, frameLayers(def, state, card.card.kind)).then(face => {
                if (face && image.isConnected)
                    face.draw(image, values);
            });

            if (!targeter) {
                item.append(image);
                if (pile.zone instanceof Exile)
                    item.append(`Owner: Player ${card.owner.id}`);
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

    private hideReminders() {
        this.reminders.hide();
        if (this.hoveredImage) this.hoveredImage.style.translate = "";
        this.hoveredImage = undefined;
    }

    private dismiss() {
        if (this.targeter) this.targeter.cancel();
        else this.close();
    }

    private close() {
        this.hideReminders();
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
