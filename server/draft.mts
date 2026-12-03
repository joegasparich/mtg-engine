import { DecisionModel } from "../src/ai/decisionModel.mjs";
import { DraftDecisionKind,type DraftRequest } from "../src/ai/draftProtocol.mjs";
import { compactModelInput } from "../src/ai/modelInput.mjs";

const basicLandGuidance = "After the draft you may add any number of Plains, Islands, Swamps, Mountains, and Forests for free, even if you drafted none.";
const curveGuidance = "The manaCurve array counts nonland cards in your drafted pool at mana values 0, 1, 2, 3, 4, 5, 6, and 7 or more, in that order. Check which of those cards fit your planned colours before deciding where your deck needs help.";

const pickGuidance = [
    "Select exactly one card by its ID from the current pack. Your pool lists only your past picks.",
    basicLandGuidance,
    "Prioritize useful spells and nonbasic lands that fix mana or provide utility. Take an ordinary basic land only when it is forced or every other card is less useful.",
    curveGuidance,
    "Read your previous plan, when present, before choosing. Update your strategy after this pick in one or two short sentences, ideally no more than 220 characters. Name the key drafted cards or interactions and the most important gap to fill. Keep the direction when the new pick supports it and explain any meaningful pivot.",
    "On the first two picks of pack one, propose a provisional archetype and one or two likely colours. Use the actual cards you pick to ground your plan. Update it on later picks if playable cards keep arriving in a different colour.",
    "For these early sets, look for a workable plan such as evasive tempo, creature midrange, or removal-heavy control. These sets have uneven colour depth and few strong synergy packages.",
    "Prioritize powerful threats, efficient removal, repeatable effects, evasion and reliable creatures you can cast on curve. Repeatable value and blockers matter in four-player free-for-all. Pick a cheap creature over another expensive spell when your curve needs it.",
    "Early core sets have strong removal such as Lightning Bolt and Swords to Plowshares, alongside many narrow colour hosers. In Arabian Nights, Desert and Cuombajj Witches punish one-toughness attackers.",
    "Stay flexible early and read signals from late playable cards. Avoid narrow hosers, weak combat tricks and shallow splashes.",
].join(" ");

const buildGuidance = [
    "Build a 40-card Limited deck from this pool for four-player free-for-all. Normally play about 23 spells and 17 total lands. Adjust for curve, mana acceleration and repeatable mana sinks.",
    basicLandGuidance,
    curveGuidance,
    "Read your latest draft plan and check it against the full pool. Build around the best-supported strategy and adapt if your picks support a stronger deck.",
    "Return each chosen drafted copy by its unique ID, including any drafted lands you want. Any other drafted cards can stay in the sideboard. There is no four-copy limit.",
    "Return the counts of the extra basic lands in this exact order: Plains, Island, Swamp, Mountain, Forest. Count coloured pips and prioritize sources for your early spells and double-pip costs.",
    "Prefer one or two main colours, an early creature curve, removal, and ways to win longer games. An extra colour needs real fixing and a payoff. Include a short gameplay plan for piloting this exact deck.",
].join(" ");

export function draftBody(request: DraftRequest) {
    if (!Object.values(DecisionModel).includes(request?.model) || !Array.isArray(request.pool) || !Array.isArray(request.manaCurve)) return;
    const pick = request.kind === DraftDecisionKind.Pick;
    if (pick ? !Array.isArray(request.pack) || request.pack.length < 2 : request.kind !== DraftDecisionKind.Build) return;
    const { model, kind, pool, plan, manaCurve } = request;
    const state = request.kind === DraftDecisionKind.Pick
        ? { pool, plan, manaCurve, pack: request.pack, round: request.round, rounds: request.rounds, pick: request.pick, set: request.set }
        : { pool, plan, manaCurve };
    const properties = pick ? {
        id: { type: "integer" },
        archetype: { type: "string" },
        colours: { type: "array", items: { type: "string", enum: ["W", "U", "B", "R", "G"] } },
        strategy: { type: "string" },
    } : {
        cards: { type: "array", items: { type: "integer" } },
        basicLands: { type: "array", items: { type: "integer" } },
        guidance: { type: "string" },
    };
    return {
        model, store: false, reasoning: { effort: "low" },
        input: [
            { role: "developer", content: pick ? pickGuidance : buildGuidance },
            { role: "user", content: JSON.stringify(compactModelInput(state)) },
        ],
        text: { format: { type: "json_schema", name: `draft_${kind}`, strict: true, schema: {
            type: "object", properties, required: Object.keys(properties), additionalProperties: false,
        } } },
    };
}
