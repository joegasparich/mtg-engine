import { CardType,isCardColour } from "~/defs";
import { abilityRulesText,isBasicLandType,spellModeText } from "~/rulesWords";
import { getBasicLandMana } from "@engine/abilities/BasicLandMana";
import { boosterSets } from "~/draft/formats";
import { basicLands,buildDraftDeck,type DraftDeck } from "~/draft/deck";
import type { Draft,DraftCard } from "~/draft/draft";
import { localPick,suggestDraftDeck } from "~/draft/localDraft";
import { draftManaCurveCounts } from "~/draft/manaCurve";
import { DecisionModel } from "./decisionModel.mjs";
import type { DecisionUsage } from "./decisionUsage";
import { DraftDecisionKind,type DraftCardDescription,type DraftPlan,type DraftRequest } from "./draftProtocol.mjs";

function draftCardDescription({ id, definition }: DraftCard): DraftCardDescription {
    const { name, types, subtypes = [], abilities = [], cost = "", power, toughness, powerToughnessText, spellModes } = definition;
    const basicMana = subtypes.map(getBasicLandMana).filter(Boolean).map(ability => abilityRulesText(ability));
    return {
        id, name, cost,
        type: [isBasicLandType(name) ? "Basic Land" : types.join(" "), subtypes.join(" ")].filter(Boolean).join(" — "),
        stats: types.includes(CardType.Creature) ? powerToughnessText ?? `${power}/${toughness}` : undefined,
        rules: [...abilities.map(ability => abilityRulesText(ability)), ...basicMana,
            ...(spellModes ?? []).map(mode => spellModeText(mode))].filter(Boolean).join("\n"),
    };
}

class DraftModelUnavailable extends Error {}

type SendDraft = typeof requestDraft;

type RecordUsage = (usage: DecisionUsage | undefined, model: DecisionModel) => void;

async function requestDraft(request: DraftRequest, recordUsage: RecordUsage) {
    const response = await fetch("/api/draft", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
        signal: AbortSignal.timeout(35_000),
    }).catch(() => { throw new DraftModelUnavailable(); });
    if ([401, 403, 404, 503].includes(response.status)) throw new DraftModelUnavailable();
    if (!response.ok) throw new Error("Draft model request failed.");
    const { answer, usage } = await response.json();
    recordUsage(usage, request.model);
    return answer;
}

export class DraftAI {
    readonly #plans = new Map<number, DraftPlan>();
    #local = false;
    #usedFallback = false;

    constructor(private readonly getModel: () => DecisionModel, private readonly recordUsage: RecordUsage,
        private readonly send: SendDraft = requestDraft, private readonly allowFallback = true) {}

    get usingLocalBots() { return this.#local; }
    get usedFallback() { return this.#usedFallback; }
    planFor(seat: number) { return this.#plans.get(seat); }

    #playLocal<T>(error: unknown, fallback: () => T) {
        if (!this.allowFallback) throw error;
        this.#usedFallback = true;
        if (error instanceof DraftModelUnavailable) this.#local = true;
        return fallback();
    }

    async pick(draft: Draft, seat: number) {
        const { pack, pool } = draft.view(seat);
        if (pack.length === 1) return pack[0].id;
        const plan = this.planFor(seat);
        const fallback = () => localPick(pack, pool, plan);
        const result = this.#local ? fallback() : await this.send({
            model: this.getModel(), kind: DraftDecisionKind.Pick, plan, set: boosterSets[draft.set].label,
            round: draft.round, rounds: draft.roundCount, pick: draft.pickNumber,
            pool: pool.map(draftCardDescription), manaCurve: draftManaCurveCounts(pool), pack: pack.map(draftCardDescription),
        }, this.recordUsage).then(answer => {
            if (!pack.some(card => card.id === answer?.id) || typeof answer.archetype !== "string" || !answer.archetype.trim()
                || answer.archetype.length > 160 || !Array.isArray(answer.colours) || answer.colours.length > 2
                || new Set(answer.colours).size !== answer.colours.length || !answer.colours.every(isCardColour)
                || typeof answer.strategy !== "string" || !answer.strategy.trim() || answer.strategy.length > 500) {
                throw new Error("Invalid draft pick.");
            }
            const plan: DraftPlan = { archetype: answer.archetype.trim(), colours: answer.colours, strategy: answer.strategy.trim() };
            return { id: answer.id as number, plan };
        }).catch(error => this.#playLocal(error, fallback));
        this.#plans.set(seat, result.plan);
        return result.id;
    }

    async build(pool: readonly DraftCard[], seat: number) {
        const plan = this.planFor(seat);
        const fallback = () => {
            const { deck, guidance } = suggestDraftDeck(pool, plan);
            return buildDraftDeck(pool, deck, guidance).main;
        };
        if (this.#local) return fallback();
        return this.send({
            model: this.getModel(), kind: DraftDecisionKind.Build, plan, pool: pool.map(draftCardDescription),
            manaCurve: draftManaCurveCounts(pool),
        }, this.recordUsage).then(answer => {
            if (!Array.isArray(answer?.cards) || !Array.isArray(answer.basicLands) || answer.basicLands.length !== basicLands.length
                || !answer.basicLands.every((count: number) => Number.isInteger(count) && count >= 0 && count <= 40)
                || typeof answer.guidance !== "string" || !answer.guidance.trim() || answer.guidance.length > 1000)
                throw new Error("Invalid draft deck response.");
            const deck: DraftDeck = {
                cards: answer.cards, lands: Object.fromEntries(basicLands.map((land, index) => [land, answer.basicLands[index]])),
            };
            const built = buildDraftDeck(pool, deck, answer.guidance);
            if (!built) throw new Error("Invalid draft deck.");
            return built.main;
        }).catch(error => this.#playLocal(error, fallback));
    }
}
