import { SubjectKind } from "@engine/PlayerObservation";
import { ManaUtility } from "@engine/mana";
import { GameRecordType } from "@engine/events/GameRecord";
import { setCardText } from "@ui/cardSymbols";
import { CardHoverPreview } from "@ui/dom/cardHoverPreview";
import { cardDefinition,decisionControls,onlineCardImage,visibleObjects,type ChoiceControls,type VisibleCard } from "./choices";
import { button,element } from "./dom";
import { CardType } from "~/defs";
import { CommandKind,type GameSnapshot } from "./protocol";
import type { SendCommand } from "./setupView";
import { showThrow } from "./throwView";

type View = GameSnapshot["view"];
type Seat = View["players"][number];

export class OnlineBoard {
    readonly #board = element("section", undefined, "online-board");
    readonly #decision = element("section", undefined, "online-decision");
    readonly #hover = new CardHoverPreview();
    #closeThrow?: () => void;
    #decisionKey?: string;
    #viewKey?: string;
    #controls: ChoiceControls = {};
    #version: string;

    constructor(private readonly root: HTMLElement) {
        root.replaceChildren(this.#board, this.#decision);
        document.addEventListener("keyup", this.#keyboard);
    }

    #keyboard = (event: KeyboardEvent) => {
        if (event.code === "Space" && event.target === document.body && !this.root.inert) this.#controls.advance?.();
    };

    #card(card: VisibleCard, detail = "") {
        const label = card.faceDown ? card.inspectedName ? card.name + " · " + card.inspectedName : card.name : card.name;
        const tile = button("", () => {
            if (!this.#controls.focus?.(SubjectKind.Object, card.id)) {
                const definition = cardDefinition(card);
                if (definition) this.#hover.show(tile, definition, this.root);
            }
        }, "online-card");
        const face = card.faceDown ? undefined : onlineCardImage(card);
        if (face) tile.append(face);
        else if (card.faceDown) tile.append(element("span", "", "online-card-back"));
        const stats = !card.types.includes(CardType.Creature) ? ""
            : " · " + card.power + "/" + card.toughness;
        const counters = Object.entries(card.counters).map(([kind, count]) => count + " " + kind).join(", ");
        const badges = [card.tapped ? "Tapped" : "", card.damage ? card.damage + " damage" : "", counters, detail].filter(Boolean);
        tile.append(element("span", label + stats), ...badges.length ? [element("small", badges.join(" · "))] : []);
        tile.setAttribute("aria-label", [label, card.tapped ? "tapped" : "", detail].filter(Boolean).join(", "));
        const definition = cardDefinition(card);
        if (definition) {
            this.#hover.bind(tile, tile, definition, this.root);
            tile.onfocus = () => { if (tile.matches(":focus-visible")) this.#hover.show(tile, definition, this.root); };
            tile.onblur = () => this.#hover.hideFor(tile);
        }
        return tile;
    }

    #pile(title: string, cards: readonly VisibleCard[], key = title) {
        const details = element("details", undefined, "online-pile");
        details.dataset.pile = key;
        details.append(element("summary", title + " (" + cards.length + ")"));
        const list = element("div", undefined, "online-card-row");
        list.append(...cards.map(card => this.#card(card)));
        details.append(list);
        return details;
    }

    #seat(player: Seat, view: View) {
        const room = element("section", undefined, "online-player");
        if (view.turnPlayer === player.id) room.classList.add("online-turn");
        if (view.viewer === player.id) room.classList.add("online-your-seat");
        const heading = element("header", undefined, "online-player-heading");
        const name = button(player.name + (view.viewer === player.id ? " (you)" : ""),
            () => { this.#controls.focus?.(SubjectKind.Player, player.id); });
        heading.append(name, element("strong", player.lossReason === undefined ? player.life + " life" : "Eliminated"));
        room.append(heading);

        const mana = ManaUtility.formatAmount(player.manaPool);
        const summary = element("p", undefined, "online-player-summary");
        const counters = Object.entries(player.counters).map(([kind, count]) => count + " " + kind);
        setCardText(summary, ["Library " + player.librarySize, ...mana && mana !== "{0}" ? ["Mana " + mana] : [],
            ...counters, ...player.commander ? [player.commander.name + " · Tax " + player.commander.tax] : []].join(" · "));
        room.append(summary);

        const field = element("div", undefined, "online-card-row online-field");
        const objects = visibleObjects(view);
        for (const card of player.battlefield) {
            const attack = view.attackers.find(entry => entry.attacker === card.id);
            const blocked = view.blocks.filter(entry => entry.blocker === card.id).map(block => objects.get(block.attacker)?.name);
            const combatDetail = attack ? "Attacks " + view.players[attack.defender]?.name + (attack.blocked ? " · Blocked" : "")
                : blocked.length ? "Blocks " + blocked.join(", ") : "";
            const band = view.bands.findIndex(group => group.includes(card.id));
            const details = [combatDetail, band >= 0 ? "Band " + (band + 1) : "",
                card.attachedTo !== undefined ? "Attached to " + (objects.get(card.attachedTo)?.name ?? "a permanent") : ""]
                .filter(Boolean).join(" · ");
            field.append(this.#card(card, details));
        }
        if (!player.battlefield.length) field.append(element("p", "Empty battlefield"));
        room.append(field);

        const hand = element("div", undefined, "online-card-row online-hand");
        hand.setAttribute("aria-label", player.name + "’s hand");
        for (const card of player.hand ?? []) hand.append(this.#card(card));
        const hidden = player.handSize - (player.hand?.length ?? 0);
        if (hidden > 0) hand.append(element("span", hidden + (hidden === 1 ? " hidden card" : " hidden cards"), "online-hidden-hand"));
        const status = element("div", undefined, "online-zones");
        status.append(this.#pile("Graveyard", player.graveyard, "graveyard/" + player.id));
        if (player.libraryTop) status.append(this.#pile("Revealed library top", [player.libraryTop], "library/" + player.id));
        if (player.commanderDamageTaken) {
            const damage = Object.entries(player.commanderDamageTaken).filter(([, count]) => Number(count) > 0);
            if (damage.length) status.append(element("p", "Commander damage " + damage.map(([seat, count]) =>
                (view.players[Number(seat)]?.name ?? seat) + " " + count).join(" · ")));
        }
        room.append(hand, status);
        return room;
    }

    #renderBoard(frame: GameSnapshot) {
        const view = frame.view;
        const key = JSON.stringify([frame.context, view, frame.chat]);
        if (key === this.#viewKey) return;
        if (this.#version !== frame.context) this.#board.replaceChildren();
        this.#version = frame.context;
        const expanded = new Set([...this.#board.querySelectorAll<HTMLDetailsElement>("details[open]")].map(item => item.dataset.pile));
        this.#hover.hide();
        this.#viewKey = key;
        const title = frame.depth ? "Shahrazad · Subgame " + frame.depth : "Battlefield";
        const status = view.isOver ? view.winner === undefined ? "Draw" : view.players[view.winner]?.name + " wins"
            : view.chooser !== undefined ? "Waiting for " + view.players[view.chooser]?.name : "Resolving";
        const header = element("header", undefined, "online-board-heading");
        header.append(element("h2", title), element("strong", status),
            element("p", "Turn " + (view.turn + 1) + " · " + (view.stepName || "Opening hands")));
        const playerGrid = element("div", undefined, "online-players");
        for (const player of view.players) playerGrid.append(this.#seat(player, view));

        const shared = element("aside", undefined, "online-shared-zones");
        const stack = element("section");
        stack.append(element("h3", "Stack"));
        for (const object of [...view.stack].reverse()) {
            if ("source" in object) stack.append(button(object.name + " · " + object.rules,
                () => { this.#controls.focus?.(SubjectKind.Object, object.id); }));
            else stack.append(this.#card(object));
        }
        if (view.resolving) stack.append(element("p", "Resolving " + view.resolving.name));
        if (!view.stack.length && !view.resolving) stack.append(element("p", "Empty"));
        const zones = element("section", undefined, "online-zones");
        zones.append(this.#pile("Exile", view.exile));
        if (view.commandZone) zones.append(this.#pile("Command zone", view.commandZone));
        shared.append(stack, zones);

        if (view.recentPublicActions.length) {
            const activity = element("details");
            activity.dataset.pile = "activity";
            activity.append(element("summary", "Recent plays"));
            const list = element("ol");
            for (const action of view.recentPublicActions.slice(-12).reverse()) {
                const name = view.players[action.player]?.name ?? "Player";
                const verbs = { [GameRecordType.SpellCast]: "cast", [GameRecordType.SpellCopied]: "copied",
                    [GameRecordType.AbilityActivated]: "activated an ability of", [GameRecordType.TriggerTargetsChosen]: "chose targets for",
                    [GameRecordType.LandPlayed]: "played", [GameRecordType.CardRevealed]: "revealed" };
                list.append(element("li", [name, verbs[action.type], action.source.name].filter(Boolean).join(" ")));
            }
            activity.append(list);
            shared.append(activity);
        }
        if (frame.chat.length) {
            const chat = element("section");
            const messages = element("ul");
            [...frame.chat].reverse().forEach(line => messages.append(element("li", line.name + " · " + line.text)));
            chat.append(element("h3", "Bot chat"), messages);
            shared.append(chat);
        }
        this.#board.replaceChildren(header, playerGrid, shared);
        for (const details of this.#board.querySelectorAll("details"))
            if (expanded.has(details.dataset.pile)) details.open = true;
    }

    update(frame: GameSnapshot, send: SendCommand) {
        this.#renderBoard(frame);
        const decision = frame.decision;
        const key = frame.context + "/" + (decision?.id ?? "");
        if (this.#decisionKey === key) return;
        this.#decisionKey = key;
        this.#closeThrow?.();
        this.#decision.hidden = !decision;
        this.#decision.replaceChildren();
        this.#controls = {};
        if (!decision) return;
        if (frame.throwBoard) {
            this.#closeThrow = showThrow(this.#decision, frame.throwBoard, visibleObjects(frame.view), aim => {
                void send({ kind: CommandKind.Throw, context: frame.context, id: decision.id, aim });
            });
        } else {
            this.#controls = decisionControls(this.#decision, decision, frame.view, answer => {
                void send({ kind: CommandKind.Decide, context: frame.context, id: decision.id, answer });
            });
        }
    }

    close() {
        this.#hover.hide();
        this.#closeThrow?.();
        document.removeEventListener("keyup", this.#keyboard);
    }
}
