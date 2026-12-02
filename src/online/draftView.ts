import { DraftPhase } from "~/draft/draft";
import { boosterSets } from "~/draft/formats";
import { CardHoverPreview } from "@ui/dom/cardHoverPreview";
import { renderDraftDeckBuilder } from "@ui/draftTable";
import { cardImage } from "@ui/cardImage";
import { CommandKind,type TableSnapshot } from "./protocol";
import { button,element } from "./dom";
import type { SendCommand } from "./setupView";

export class OnlineDraftView {
    readonly #progress = element("section", undefined, "online-draft-progress");
    readonly #content = element("section", undefined, "online-draft-content");
    readonly #hover = new CardHoverPreview();
    #viewKey?: string;

    constructor(root: HTMLElement) {
        root.replaceChildren(this.#progress, this.#content);
    }

    update(frame: TableSnapshot, send: SendCommand) {
        const draft = frame.draft;
        const view = draft.privateView;
        const phase = draft.phase === DraftPhase.DeckBuilding ? "Build decks"
            : "Pack " + draft.round + " of " + draft.roundCount + " · " + boosterSets[draft.set].label
                + (draft.phase === DraftPhase.Review ? " · Review picks" : " · Pick " + draft.pick + " · Pass " + draft.direction);
        const seats = element("ul", undefined, "online-seats");
        draft.seats.forEach((seat, i) => {
            seats.append(element("li", frame.seats[i].name + " · " + seat.picks + " picks" + (seat.ready ? " · Ready" : "")));
        });
        this.#progress.replaceChildren(element("h2", phase), seats);

        const key = [frame.match, draft.window, frame.seat, view?.ready].join("/");
        if (key === this.#viewKey) return;
        this.#viewKey = key;
        this.#hover.hide();
        this.#content.replaceChildren();
        if (!view || view.ready) {
            this.#content.append(element("p", view ? "Waiting for the table…" : "Spectating the draft."));
            return;
        }
        if (draft.phase === DraftPhase.DeckBuilding) {
            renderDraftDeckBuilder(this.#content, view.pool, this.#hover,
                deck => { void send({ kind: CommandKind.Deck, deck, window: draft.window }); });
            return;
        }

        if (draft.phase === DraftPhase.Picking) {
            const pack = element("div", undefined, "online-draft-cards");
            let selected: number | undefined;
            const confirm = button("Draft selected card", () => {
                if (selected !== undefined) void send({ kind: CommandKind.Pick, window: draft.window, id: selected });
            }, "online-primary");
            confirm.disabled = true;
            for (const card of view.pack) {
                const tile = button("", () => {
                    selected = card.id;
                    for (const item of pack.children) item.setAttribute("aria-pressed", String(item === tile));
                    confirm.disabled = false;
                    confirm.textContent = "Draft " + card.definition.name;
                }, "online-draft-card");
                tile.setAttribute("aria-label", card.definition.name);
                tile.setAttribute("aria-pressed", "false");
                const image = cardImage(card.definition, 260);
                tile.append(image, element("span", card.definition.name));
                this.#hover.bind(tile, tile, card.definition, this.#content);
                pack.append(tile);
            }
            this.#content.append(element("h3", "Your pack"), pack, confirm);
            if (view.pack.length === 1) (pack.firstElementChild as HTMLButtonElement)?.click();
        }
        const pool = element("details");
        pool.open = draft.phase === DraftPhase.Review;
        pool.append(element("summary", "Your picks (" + view.pool.length + ")"));
        const picked = element("ul", undefined, "online-pool");
        for (const card of view.pool) {
            const item = element("li", card.definition.name);
            this.#hover.bind(item, item, card.definition, this.#content);
            picked.append(item);
        }
        pool.append(picked);
        this.#content.append(pool);
        if (draft.phase === DraftPhase.Review)
            this.#content.append(button("Ready for the next pack", () => { void send({ kind: CommandKind.Review, window: draft.window }); },
                "online-primary"));
    }

    close() { this.#hover.hide(); }
}
