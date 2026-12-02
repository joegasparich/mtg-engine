import { DecisionModel } from "../src/ai/decisionModel.mjs";
import { DraftDecisionKind,type DraftRequest } from "../src/ai/draftProtocol.mjs";

const pickGuidance = [
    "Select exactly one card by its ID from the current pack. Your pool lists only your past picks.",
    "On the first two picks of pack one, propose a provisional archetype and one or two likely colours. Use the actual cards you pick to ground your plan. Update it on later picks if playable cards keep arriving in a different colour.",
    "For these early sets, look for a workable plan such as evasive tempo, creature midrange, or removal-heavy control. These sets have uneven colour depth and few strong synergy packages.",
    "Prioritize powerful threats, efficient removal, repeatable effects, evasion and reliable creatures you can cast on curve. Repeatable value and blockers matter in four-player free-for-all. Pick a cheap creature over another expensive spell when your curve needs it.",
    "Early core sets have strong removal such as Lightning Bolt and Swords to Plowshares, alongside many narrow colour hosers. In Arabian Nights, Desert and Cuombajj Witches punish one-toughness attackers.",
    "Stay flexible early and read signals from late playable cards. Avoid narrow hosers, weak combat tricks and shallow splashes. Ordinary basics are free during construction.",
].join(" ");

const buildGuidance = [
    "Build a 40-card Limited deck from this pool for four-player free-for-all. Normally play about 23 spells and 17 total lands. Adjust for curve, mana acceleration and repeatable mana sinks.",
    "Return each chosen drafted copy by its unique ID, including any drafted lands you want. Any other drafted cards can stay in the sideboard. There is no four-copy limit.",
    "Return the counts of the extra basic lands in this exact order: Plains, Island, Swamp, Mountain, Forest. They are freely available. Count coloured pips and prioritize sources for your early spells and double-pip costs.",
    "Prefer one or two main colours, an early creature curve, removal, and ways to win longer games. An extra colour needs real fixing and a payoff. Include a short gameplay plan for piloting this exact deck.",
].join(" ");

export function draftBody(request: DraftRequest) {
    if (!Object.values(DecisionModel).includes(request?.model) || !Array.isArray(request.pool)) return;
    const pick = request.kind === DraftDecisionKind.Pick;
    if (pick ? !Array.isArray(request.pack) || request.pack.length < 2 : request.kind !== DraftDecisionKind.Build) return;
    const { model, kind, pool, plan } = request;
    const state = request.kind === DraftDecisionKind.Pick
        ? { pool, plan, pack: request.pack, round: request.round, rounds: request.rounds, pick: request.pick, set: request.set }
        : { pool, plan };
    const properties = pick ? {
        id: { type: "integer" },
        archetype: { type: "string" },
        colours: { type: "array", items: { type: "string", enum: ["W", "U", "B", "R", "G"] } },
    } : {
        cards: { type: "array", items: { type: "integer" } },
        basicLands: { type: "array", items: { type: "integer" } },
        guidance: { type: "string" },
    };
    return {
        model, store: false, reasoning: { effort: "low" },
        input: [
            { role: "developer", content: pick ? pickGuidance : buildGuidance },
            { role: "user", content: JSON.stringify(state) },
        ],
        text: { format: { type: "json_schema", name: `draft_${kind}`, strict: true, schema: {
            type: "object", properties, required: Object.keys(properties), additionalProperties: false,
        } } },
    };
}
