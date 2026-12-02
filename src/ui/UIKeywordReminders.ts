import { type CardObject,Permanent } from "@engine/GameObject";
import { SummoningSicknessAction } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CardDef } from "~/defs";
import { keywordRemindersFor } from "~/keywordReminders";

const GAP = 8;
const MARGIN = 8;

export class UIKeywordReminders {
    private panel?: HTMLElement;
    private entries = new Map<string, string>();

    update(card: CardObject | Readonly<CardDef>, parent?: HTMLElement) {
        const entries = keywordRemindersFor("characteristics" in card ? card.characteristics : card);
        if (card instanceof Permanent) {
            // CR 302.6: Some effects waive the attack restriction only.
            const restrictions = [];
            if (card.hasSummoningSickness(SummoningSicknessAction.Attack)) restrictions.push("attack");
            if (card.hasSummoningSickness(SummoningSicknessAction.PayTapCost)) restrictions.push("activate abilities with the tap or untap symbol in their cost");
            if (restrictions.length)
                entries.set("Summoning sickness", `This creature can’t ${restrictions.join(" or ")} until its controller’s next turn.`);
        }
        if (!entries.size) {
            this.hide();
            return;
        }
        if (!this.panel) {
            this.panel = document.createElement("aside");
            this.panel.className = "keyword-reminders";
            this.panel.setAttribute("role", "tooltip");
            this.panel.popover = "manual";
            (parent ?? document.body).append(this.panel);
            this.panel.showPopover();
        }
        const titles = [...entries.keys()];
        if (entries.size !== this.entries.size || titles.some(title => entries.get(title) !== this.entries.get(title))) {
            this.entries = entries;
            this.panel.replaceChildren(...titles.map(title => {
                const box = document.createElement("div");
                const heading = document.createElement("strong");
                const description = document.createElement("p");
                heading.textContent = title;
                description.textContent = entries.get(title);
                box.append(heading, description);
                return box;
            }));
        }
    }

    get reservedWidth() { return this.panel ? this.panel.offsetWidth + GAP : 0; }

    // Keep the column on the left. Move the preview within the viewport independently of its hit area.
    place(left: number, top: number, facesWidth: number) {
        if (!this.panel) return 0;
        const height = this.panel.offsetHeight;
        const width = this.panel.offsetWidth;
        const scale = Math.min(1, (window.innerHeight - 2 * MARGIN) / height,
            Math.max(1, window.innerWidth - facesWidth - 2 * MARGIN - GAP) / width);
        const firstFaceLeft = Math.max(MARGIN + width * scale + GAP, Math.min(left, window.innerWidth - MARGIN - facesWidth));
        const x = firstFaceLeft - GAP - width * scale;
        const y = Math.max(MARGIN, Math.min(top, window.innerHeight - MARGIN - height * scale));
        this.panel.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
        return firstFaceLeft - left;
    }

    hide() {
        if (!this.panel) return;
        this.panel.remove();
        this.panel = undefined;
        this.entries.clear();
    }
}
