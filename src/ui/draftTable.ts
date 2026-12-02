import { DraftAI } from "~/ai/draftAI";
import type { DecisionModel } from "~/ai/decisionModel.mjs";
import type { DraftPlan } from "~/ai/draftProtocol.mjs";
import type { DeckList } from "~/decks/deckCollections";
import { boosterSets,type BoosterSet } from "~/draft/formats";
import { basicLands,buildDraftDeck,draftDeckMinimum,draftDeckSize } from "~/draft/deck";
import { Draft,type DraftCard,DraftPhase } from "~/draft/draft";
import { suggestDraftDeck } from "~/draft/localDraft";
import { draftManaCurveCounts,draftManaCurveLabels } from "~/draft/manaCurve";
import { CardType,colourNames } from "~/defs";
import { CARD_HEIGHT,CARD_WIDTH } from "./cardDimensions";
import { cardImage } from "./cardImage";
import { CardHoverPreview } from "./dom/cardHoverPreview";
import { DraftSpeed,draftSpeeds,waitForDraftSpeed } from "./draftSpeed";
import { handFan } from "./handFan";
import { createDecisionUsageCounter } from "./playerStatus";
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

function draftCard(card: DraftCard, hover: CardHoverPreview, parent: HTMLElement, action?: () => void) {
    const view = button("", action ?? (() => hover.show(view, card.definition, parent)), "draft-card");
    const image = cardImage(card.definition, CARD_WIDTH * 2);
    view.setAttribute("aria-label", card.definition.name);
    image.setAttribute("aria-hidden", "true");
    view.append(element("span", "draft-card-name", card.definition.name), image);
    hover.bind(view, view, card.definition, parent);
    view.addEventListener("focus", () => {
        if (view.matches(":focus-visible")) hover.show(view, card.definition, parent);
    });
    view.addEventListener("blur", () => hover.hideFor(view));
    return view;
}

function layoutPack(fan: HTMLElement) {
    const { clientWidth, clientHeight, children } = fan;
    if (!clientWidth || !clientHeight || !children.length) return;
    const scale = Math.min(1, clientWidth / CARD_WIDTH, clientHeight / (CARD_HEIGHT + 32));
    const { cards } = handFan(children.length, clientWidth / scale);
    for (const [index, { x, y, angle }] of cards.entries()) {
        const card = children[index] as HTMLButtonElement;
        card.style.width = `${CARD_WIDTH * scale}px`;
        card.style.transform = `translate(-50%, -50%) translate(${x * scale}px, ${y * scale}px) rotate(${angle}deg)`;
    }
}

function draftManaCurve() {
    const chart = element("figure", "draft-curve");
    const list = element("ol", "draft-curve-bars");
    chart.setAttribute("aria-label", "Mana curve for nonland cards");
    chart.append(element("figcaption", undefined, "Mana curve"), list);
    const buckets = draftManaCurveLabels.map(cost => {
        const column = element("li");
        const count = element("span", "draft-curve-count");
        const track = element("span", "draft-curve-track");
        const bar = element("span", "draft-curve-bar");
        track.append(bar);
        column.append(count, track, element("span", "draft-curve-value", cost));
        list.append(column);
        return { cost, column, count, bar };
    });
    return {
        element: chart,
        update(cards: readonly DraftCard[]) {
            const counts = draftManaCurveCounts(cards);
            const peak = Math.max(1, ...counts);
            for (const [index, { cost, column, count, bar }] of buckets.entries()) {
                count.textContent = String(counts[index]);
                column.setAttribute("aria-label", `${cost} mana value, ${counts[index]} nonland cards`);
                bar.style.height = `${counts[index] / peak * 100}%`;
            }
        },
    };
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
        const landsPanel = element("div", "draft-lands");
        const curve = draftManaCurve();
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
            curve.update(pool.filter(card => selected.has(card.id)));
        }
        for (const card of [...pool].sort((a, b) => a.definition.name.localeCompare(b.definition.name))) {
            const tile = draftCard(card, hover, parent, () => {
                if (selected.has(card.id)) selected.delete(card.id);
                else selected.add(card.id);
                tile.setAttribute("aria-pressed", String(selected.has(card.id)));
                update();
            });
            tile.setAttribute("aria-pressed", "false");
            tile.title = "Toggle card in main deck";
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
        const controls = element("div", "draft-deck-controls");
        controls.append(element("h3", undefined, "Add basic lands"), landsPanel, status, curve.element, suggest, finish);
        preview.append(controls);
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

function draftSeat(name: string, visible: boolean, showPlan: boolean) {
    const panel = element("section", "draft-seat");
    const header = element("header");
    const count = element("span", "draft-seat-count");
    header.append(element("h2", undefined, name), count);
    panel.append(header);

    const packRow = element("div", "draft-pack-row");
    const pack = element("div", "draft-pack");
    const packHeading = element("h3", undefined, "Current pack");
    const packFan = element("div", "draft-pack-fan");
    const packEmpty = element("p", "draft-muted");
    const action = element("div", "draft-seat-action");
    pack.append(packHeading, packFan, packEmpty, action);
    packRow.append(pack);
    const planText = element("p", "draft-plan-body", "Waiting for the first pick.");
    if (showPlan) {
        const planPanel = element("div", "draft-plan");
        planPanel.append(element("h3", undefined, "Deck plan"), planText);
        packRow.append(planPanel);
    }

    const pool = element("div", "draft-pool");
    const poolHeader = element("div", "draft-pool-header");
    const latest = element("p", "draft-last-pick");
    const poolGrid = element("div", "draft-pool-grid");
    const poolContent = element("div", "draft-pool-content");
    poolContent.append(poolGrid);
    const curve = visible ? draftManaCurve() : undefined;
    if (curve) {
        poolContent.append(curve.element);
        curve.update([]);
    }
    const stacks = new Map(draftTypes.map(type => {
        const stack = element("div", "draft-type-stack");
        const label = element("h4", undefined, type);
        const cards = element("div", "draft-stack-cards");
        stack.append(label, cards);
        stack.hidden = true;
        poolGrid.append(stack);
        return [type, { stack, label, cards, count: 0 }];
    }));
    poolHeader.append(element("h3", undefined, "Picked cards"), latest);
    pool.append(poolHeader, poolContent);
    panel.append(packRow, pool);
    let poolSize = 0;
    let previous: HTMLButtonElement;

    return {
        panel, visible, packFan, packEmpty, action,
        update(picks: number, ready: boolean, view: ReturnType<Draft["view"]> | undefined, plan: DraftPlan | undefined,
            hover: CardHoverPreview, parent: HTMLElement) {
            count.textContent = `${picks} ${picks === 1 ? "pick" : "picks"}${ready ? " · Ready" : ""}`;
            panel.className = ready ? "draft-seat draft-seat-ready" : "draft-seat";
            if (!view) {
                packEmpty.textContent = "Pack hidden";
                latest.textContent = "Picks hidden";
                return;
            }
            if (showPlan && plan) {
                const colours = plan.colours.map(colour => colourNames[colour]).join("/");
                planText.textContent = [plan.archetype, colours, plan.strategy].filter(Boolean).join(" · ");
            }
            if (poolSize !== view.pool.length) curve.update(view.pool);
            for (const card of view.pool.slice(poolSize)) {
                const type = draftTypes.find(type => card.definition.types.includes(type));
                const stack = stacks.get(type);
                const tile = draftCard(card, hover, parent);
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
    const usage = createDecisionUsageCounter("AI tokens this draft");
    const bots = new DraftAI(getModel, usage.recordUsage);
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
    const controls = element("div", "draft-table-controls");
    controls.append(pace, usage.element);
    header.append(title, controls);
    const status = element("p", "draft-muted");
    status.setAttribute("role", "status");
    const content = element("div", "draft-content");
    const board = element("div", "draft-board");
    const seats = names.map((name, seat) => draftSeat(name, !hasHuman || seat === 0, !hasHuman));
    // Match the game board's four seat positions.
    board.append(...[1, 2, 0, 3].map(seat => seats[seat].panel));
    content.append(board);
    parent.append(header, status, content);
    const fanObserver = new ResizeObserver(entries => {
        for (const { target } of entries) layoutPack(target as HTMLElement);
    });
    for (const seat of seats) if (seat.visible) fanObserver.observe(seat.packFan);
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
            panel.update(picks, ready, panel.visible ? draft.view(seat) : undefined,
                panel.visible ? bots.planFor(seat) : undefined, hover, parent);
        }
    }

    function renderPacks(choose?: (card: DraftCard) => void) {
        for (const [seat, panel] of seats.entries()) {
            if (!panel.visible) continue;
            hover.hideWithin(panel.packFan);
            const { pack } = draft.view(seat);
            panel.packEmpty.textContent = pack.length ? "" : "Pack finished";
            panel.packFan.replaceChildren(...pack.map(card => {
                const selectable = choose && seat === 0;
                const tile = draftCard(card, hover, parent, selectable ? () => choose(card) : undefined);
                if (selectable) tile.setAttribute("aria-pressed", "false");
                return tile;
            }));
            layoutPack(panel.packFan);
        }
    }

    function humanPick() {
        const panel = seats[0];
        const { pack } = draft.view(0);
        return new Promise<void>(resolve => {
            let selected: DraftCard;
            const confirm = button("Draft selected card", () => {
                if (!selected || !draft.pick(0, selected.id)) return;
                hover.hideWithin(panel.packFan);
                panel.packFan.replaceChildren();
                panel.packEmpty.textContent = "Pick locked";
                panel.action.replaceChildren();
                updateSeats();
                renderProgress("Waiting for the table…");
                resolve();
            }, "draft-primary");
            confirm.disabled = true;
            function choose(card: DraftCard) {
                selected = card;
                for (const [index, tile] of [...panel.packFan.children].entries())
                    tile.setAttribute("aria-pressed", String(pack[index] === card));
                confirm.textContent = `Draft ${card.definition.name}`;
                confirm.disabled = false;
            }
            renderPacks(choose);
            if (pack.length === 1) choose(pack[0]);
            panel.action.replaceChildren(confirm);
        });
    }

    try {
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
    } finally {
        fanObserver.disconnect();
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
