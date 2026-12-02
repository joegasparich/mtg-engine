import { DraftAI,draftCardDescription } from "~/ai/draftAI";
import type { DecisionModel } from "~/ai/decisionModel.mjs";
import type { DeckList } from "~/decks/deckCollections";
import { boosterSets,type BoosterSet } from "~/draft/formats";
import { basicLands,buildDraftDeck,draftDeckMinimum,draftDeckSize } from "~/draft/deck";
import { Draft,type DraftCard,DraftPhase } from "~/draft/draft";
import { suggestDraftDeck } from "~/draft/localDraft";
import { CardType } from "~/defs";
import { loadCardFace } from "./cardFace";
import { CardHoverPreview } from "./dom/cardHoverPreview";
import { DraftSpeed,draftSpeeds,waitForDraftSpeed } from "./draftSpeed";
import { selectPreference } from "./selectPreference";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

function button(label: string, action: () => void, style?: string) {
    const control = element("button", style, label);
    control.type = "button";
    control.onclick = action;
    return control;
}

function cardTile(card: DraftCard, hover: CardHoverPreview, parent: HTMLElement, action?: () => void) {
    const { name, cost, type, stats } = draftCardDescription(card);
    const tile = button("", action ?? (() => hover.show(tile, card.definition, parent)), "draft-card");
    const art = element("img");
    art.alt = "";
    art.loading = "lazy";
    art.src = card.definition.image_url;
    const heading = element("span", "draft-card-name");
    heading.append(element("strong", undefined, name), element("span", "draft-mana-cost", cost));
    tile.append(heading, art, element("span", "draft-card-type", stats ? `${type} · ${stats}` : type));
    hover.bind(tile, tile, card.definition, parent);
    tile.addEventListener("focus", () => {
        if (tile.matches(":focus-visible")) hover.show(tile, card.definition, parent);
    });
    tile.addEventListener("blur", () => hover.hideFor(tile));
    return tile;
}

function cardPreview(container: HTMLElement, card?: DraftCard) {
    if (!card) {
        container.replaceChildren(element("p", "draft-muted", "Select a card to see its details."));
        return;
    }
    const { name, cost, type, stats, rules } = draftCardDescription(card);
    const printing = element("p", "draft-muted", boosterSets[card.set].label);
    const title = element("h3", undefined, name);
    const details = element("div", "draft-preview-text");
    details.append(element("p", "draft-mana-cost", cost), element("p", undefined, stats ? `${type} · ${stats}` : type),
        element("p", "draft-rules", rules), element("p", "draft-muted", card.definition.artist));
    container.replaceChildren(printing, title, details);
    void loadCardFace(card.definition).then(face => {
        if (!face || !title.isConnected) return;
        const canvas = element("canvas");
        canvas.width = face.canvas.width;
        canvas.height = face.canvas.height;
        canvas.getContext("2d")?.drawImage(face.canvas, 0, 0);
        canvas.setAttribute("aria-hidden", "true");
        details.classList.add("draft-preview-alternative");
        title.after(canvas);
    }).catch(() => { /* Keep the text preview if artwork or fonts fail to load. */ });
}

function openDeckBuilder(parent: HTMLElement, pool: readonly DraftCard[], hover: CardHoverPreview) {
    return new Promise<DeckList>(resolve => {
        const builder = element("div", "draft-builder");
        const section = element("section");
        const heading = element("h2", undefined, "Build your deck");
        const instruction = element("p", "draft-muted",
            "Choose at least 40 cards from your picks and any number of basic lands. Eligible cards you leave out go to your sideboard.");
        const poolGrid = element("div", "draft-grid");
        const preview = element("aside", "draft-preview");
        const detail = element("div", "draft-deck-detail");
        const landsPanel = element("div", "draft-lands");
        const status = element("p", "draft-deck-count");
        status.setAttribute("aria-live", "polite");
        const suggested = suggestDraftDeck(pool).deck;
        const selected = new Set<number>();
        const tiles = new Map<number, HTMLButtonElement>();
        const lands = new Map(basicLands.map(land => {
            const label = element("label", undefined, land);
            const input = element("input");
            input.type = "number";
            input.min = "0";
            input.step = "1";
            input.value = "0";
            input.addEventListener("input", update);
            label.append(input);
            landsPanel.append(label);
            return [land, input];
        }));
        const finish = button("Lock deck", () => {
            const built = currentDeck();
            if (built) resolve(built.main);
        }, "draft-primary");
        function deck() {
            return {
                cards: [...selected],
                lands: Object.fromEntries([...lands].map(([land, input]) => [land, input.valueAsNumber])),
            };
        }
        function currentDeck() {
            return buildDraftDeck(pool, deck(), "Play to the board early and hold removal for threats you cannot race or block.");
        }
        function update() {
            const size = draftDeckSize(deck());
            status.textContent = Number.isFinite(size) ? `${size} cards · ${draftDeckMinimum} minimum · ${selected.size} drafted` : "Enter a basic land count.";
            finish.disabled = !currentDeck();
        }
        for (const card of [...pool].sort((a, b) => a.definition.name.localeCompare(b.definition.name))) {
            const tile = cardTile(card, hover, parent, () => {
                cardPreview(detail, card);
                if (selected.has(card.id)) selected.delete(card.id);
                else selected.add(card.id);
                tile.setAttribute("aria-pressed", String(selected.has(card.id)));
                update();
            });
            tile.setAttribute("aria-pressed", "false");
            tile.title = "Toggle card in main deck";
            tile.addEventListener("focus", () => cardPreview(detail, card));
            tiles.set(card.id, tile);
            poolGrid.append(tile);
        }
        const suggest = button("Suggest a deck", () => {
            selected.clear();
            suggested.cards.forEach(id => selected.add(id));
            for (const [id, tile] of tiles) tile.setAttribute("aria-pressed", String(selected.has(id)));
            for (const [land, input] of lands) input.value = String(suggested.lands[land] ?? 0);
            update();
        });
        section.append(heading, instruction, poolGrid);
        cardPreview(detail);
        const controls = element("div", "draft-deck-controls");
        controls.append(element("h3", undefined, "Add basic lands"), landsPanel, status, suggest, finish);
        preview.append(controls, detail);
        builder.append(section, preview);
        parent.replaceChildren(builder);
        update();
        heading.tabIndex = -1;
        heading.focus();
    });
}

const draftTypes: readonly CardType[] = [
    CardType.Creature, CardType.Instant, CardType.Sorcery, CardType.Artifact, CardType.Enchantment, CardType.Land,
];

function draftSeat(name: string, visible: boolean) {
    const panel = element("section", "draft-seat");
    const header = element("header");
    const count = element("span", "draft-seat-count");
    header.append(element("h2", undefined, name), count);
    panel.append(header);

    const pack = element("div", "draft-pack");
    const packHeading = element("h3", undefined, "Current pack");
    const packGrid = element("div", "draft-pack-grid");
    const packEmpty = element("p", "draft-muted");
    const action = element("div", "draft-seat-action");
    pack.append(packHeading, packGrid, packEmpty, action);

    const pool = element("div", "draft-pool");
    const latest = element("p", "draft-last-pick");
    const poolGrid = element("div", "draft-pool-grid");
    const stacks = new Map(draftTypes.map(type => {
        const stack = element("div", "draft-type-stack");
        const label = element("h4", undefined, type);
        const cards = element("div", "draft-stack-cards");
        stack.append(label, cards);
        stack.hidden = true;
        poolGrid.append(stack);
        return [type, { stack, label, cards, count: 0 }];
    }));
    pool.append(element("h3", undefined, "Picked cards"), latest, poolGrid);
    panel.append(pack, pool);
    let poolSize = 0;
    let previous: HTMLButtonElement;

    return {
        panel, visible, packGrid, packEmpty, action,
        update(picks: number, ready: boolean, view: ReturnType<Draft["view"]> | undefined,
            hover: CardHoverPreview, parent: HTMLElement) {
            count.textContent = `${picks} ${picks === 1 ? "pick" : "picks"}${ready ? " · Ready" : ""}`;
            panel.className = ready ? "draft-seat draft-seat-ready" : "draft-seat";
            if (!view) {
                packEmpty.textContent = "Pack hidden";
                latest.textContent = "Picks hidden";
                return;
            }
            for (const card of view.pool.slice(poolSize)) {
                const type = draftTypes.find(type => card.definition.types.includes(type));
                const stack = stacks.get(type);
                const tile = cardTile(card, hover, parent);
                stack.stack.hidden = false;
                stack.label.textContent = `${type} · ${++stack.count}`;
                previous?.classList.remove("draft-pick-latest");
                tile.classList.add("draft-pick-latest");
                stack.cards.append(tile);
                previous = tile;
            }
            poolSize = view.pool.length;
            latest.textContent = poolSize ? `Last pick · ${view.pool.at(-1).definition.name}` : "No picks yet";
        },
    };
}

export async function runDraft(parent: HTMLElement, rounds: readonly BoosterSet[], names: readonly string[],
    hasHuman: boolean, getModel: () => DecisionModel) {
    const draft = new Draft(rounds);
    const bots = new DraftAI(getModel);
    const hover = new CardHoverPreview();
    const header = element("header", "draft-table-header");
    const title = element("div");
    const heading = element("h1", undefined, "Booster Draft");
    const progress = element("p", "draft-progress");
    title.append(heading, progress);
    const pace = element("label", "draft-speed", "Pick speed");
    const speed = element("select");
    pace.append(speed);
    const getSpeed = selectPreference(speed, "mtg-engine.draftSpeed", draftSpeeds, DraftSpeed.TwoSeconds);
    header.append(title, pace);
    const status = element("p", "draft-muted");
    status.setAttribute("role", "status");
    const content = element("div", "draft-content");
    const board = element("div", "draft-board");
    const seats = names.map((name, seat) => draftSeat(name, !hasHuman || seat === 0));
    // Match the game board's four seat positions.
    board.append(...[1, 2, 0, 3].map(seat => seats[seat].panel));
    content.append(board);
    parent.append(header, status, content);
    const botSeats = names.map((_, seat) => seat).filter(seat => !hasHuman || seat !== 0);

    function renderProgress(announce = "") {
        progress.textContent = draft.phase === DraftPhase.DeckBuilding ? "Deck construction"
            : `Pack ${draft.round} of ${draft.roundCount} · ${boosterSets[draft.set].label} · ${draft.phase === DraftPhase.Review ? "Review picks" : `Pick ${draft.pickNumber} · Pass ${draft.direction}`}`;
        const fallback = bots.usingLocalBots ? "Draft model unavailable. Using local bots."
            : bots.usedFallback ? "Local bots filled in for some model decisions." : "";
        status.textContent = [announce, fallback].filter(Boolean).join(" ");
    }

    function updateSeats() {
        for (const [seat, { picks, ready }] of draft.publicSeats().entries()) {
            const panel = seats[seat];
            panel.update(picks, ready, panel.visible ? draft.view(seat) : undefined, hover, parent);
        }
    }

    function renderPacks(choose?: (card: DraftCard) => void) {
        for (const [seat, panel] of seats.entries()) {
            if (!panel.visible) continue;
            hover.hideWithin(panel.packGrid);
            const { pack } = draft.view(seat);
            panel.packEmpty.textContent = pack.length ? "" : "Pack finished";
            panel.packGrid.replaceChildren(...pack.map(card => {
                const selectable = choose && seat === 0;
                const tile = cardTile(card, hover, parent, selectable ? () => choose(card) : undefined);
                if (selectable) tile.setAttribute("aria-pressed", "false");
                return tile;
            }));
        }
    }

    function humanPick() {
        const panel = seats[0];
        const { pack } = draft.view(0);
        return new Promise<void>(resolve => {
            let selected: DraftCard;
            const confirm = button("Draft selected card", () => {
                if (!selected || !draft.pick(0, selected.id)) return;
                hover.hideWithin(panel.packGrid);
                panel.packGrid.replaceChildren();
                panel.packEmpty.textContent = "Pick locked";
                panel.action.replaceChildren();
                updateSeats();
                renderProgress("Waiting for the table…");
                resolve();
            }, "draft-primary");
            confirm.disabled = true;
            function choose(card: DraftCard) {
                selected = card;
                for (const [index, tile] of [...panel.packGrid.children].entries())
                    tile.setAttribute("aria-pressed", String(pack[index] === card));
                confirm.textContent = `Draft ${card.definition.name}`;
                confirm.disabled = false;
            }
            renderPacks(choose);
            if (pack.length === 1) choose(pack[0]);
            panel.action.replaceChildren(confirm);
        });
    }

    while (draft.phase !== DraftPhase.DeckBuilding) {
        updateSeats();
        renderProgress(hasHuman ? "" : "Bots are choosing cards…");
        if (draft.phase === DraftPhase.Review) {
            renderPacks();
            if (hasHuman) {
                const next = rounds[draft.round];
                await new Promise<void>(resolve => {
                    seats[0].action.replaceChildren(button(`Open ${boosterSets[next].label} pack`, resolve, "draft-primary"));
                });
            }
            draft.openNextPack();
            continue;
        }

        const human = hasHuman ? humanPick() : undefined;
        if (!hasHuman) renderPacks();
        const started = performance.now();
        const botPicks = Promise.all(botSeats.map(seat => bots.pick(draft, seat)));
        const locked = botPicks.then(async ids => {
            await waitForDraftSpeed(started, speed, getSpeed);
            ids.forEach((id, index) => draft.pick(botSeats[index], id));
            updateSeats();
        });
        await Promise.all([human, locked]);
    }

    renderProgress("Bots are building their decks…");
    renderPacks();
    pace.hidden = true;
    if (hasHuman) hover.hide();
    const human = hasHuman ? openDeckBuilder(content, draft.view(0).pool, hover) : undefined;
    const botDecks = Promise.all(botSeats.map(seat => bots.build(draft.view(seat).pool, seat)));
    const [humanDeck, decks] = await Promise.all([human, botDecks]);
    hover.hide();
    content.replaceChildren();
    renderProgress("Starting the four-player game…");
    return humanDeck ? [humanDeck, ...decks] : decks;
}
