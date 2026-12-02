import type { CardObject } from "@engine/GameObject";
import type { CardDef } from "~/defs";
import { CARD_HEIGHT,CARD_WIDTH,HOVER_SCALE } from "../cardDimensions";
import { fitCardPreview } from "../cardPreviewLayout";
import { UIKeywordReminders } from "../UIKeywordReminders";
import { cardImage } from "../cardImage";

type PreviewCard = CardObject | Readonly<CardDef>;

// A top-layer copy can expand beyond a scrollable grid while the original keeps its hit area.
export class CardHoverPreview {
    private readonly reminders = new UIKeywordReminders();
    private anchor?: HTMLElement;
    private face?: HTMLCanvasElement;

    bind(item: HTMLElement, image: HTMLElement, card: PreviewCard, parent: HTMLElement) {
        item.addEventListener("pointerenter", event => {
            if (event.pointerType !== "touch") this.show(image, card, parent);
        });
        item.addEventListener("pointerleave", () => this.hideFor(image));
    }

    hideFor(anchor: HTMLElement) {
        if (this.anchor === anchor) this.hide();
    }

    hideWithin(container: HTMLElement) {
        if (this.anchor && container.contains(this.anchor)) this.hide();
    }

    show(anchor: HTMLElement, card: PreviewCard, parent: HTMLElement) {
        this.hide();
        this.anchor = anchor;
        const bounds = anchor.getBoundingClientRect();
        const face = this.face = cardImage(card);
        face.className = "card-hover-preview";
        face.popover = "manual";
        face.setAttribute("aria-hidden", "true");
        parent.append(face);
        face.showPopover();
        this.reminders.update(card, parent);
        const widthAtFullSize = CARD_WIDTH * HOVER_SCALE, heightAtFullSize = CARD_HEIGHT * HOVER_SCALE;
        const { left, top, width, height } = fitCardPreview({
            width: window.innerWidth, height: window.innerHeight,
        }, {
            left: bounds.left + (bounds.width - widthAtFullSize) / 2, top: bounds.top + (bounds.height - heightAtFullSize) / 2,
            width: widthAtFullSize, height: heightAtFullSize,
        }, this.reminders.reservedWidth);
        const shift = this.reminders.place(left, top, width);
        Object.assign(face.style, { left: `${left + shift}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
        face.style.setProperty("--initial-scale", String(bounds.width / width));
        window.addEventListener("scroll", this.hide, true);
        window.addEventListener("resize", this.hide);
    }

    readonly hide = () => {
        if (!this.face) return;
        window.removeEventListener("scroll", this.hide, true);
        window.removeEventListener("resize", this.hide);
        this.face.remove();
        this.face = undefined;
        this.anchor = undefined;
        this.reminders.hide();
    };
}
