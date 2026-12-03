import type { TableChatRequest } from "../src/ai/tableChat";
import { DecisionModel } from "../src/ai/decisionModel.mjs";
import { parseTableChatDraft,TableChatWindow,tableChatMessageLimit } from "../src/ai/tableChatProtocol.mjs";
import { responsesJSON } from "./responses.mjs";
import { threatGuidance } from "../src/ai/threatProtocol.mjs";
import { compactModelInput } from "../src/ai/modelInput.mjs";

const guidance = {
    [TableChatWindow.Combat]: "Before attackers are confirmed, bargain over who gets attacked, restraint, or help against a third player. If threatened, give the attacker a reason to go elsewhere.",
    [TableChatWindow.BeforePlay]: "Before the play is announced, offer or answer a trade that could change the cast, activation, or targets.",
    [TableChatWindow.StackResponse]: [
        "Check the top object, its controller and targets, and who has priority. Each player can act only when they have priority.",
        // CR 117.4: A round of passes resolves the top object.
        "A round of passes resolves the top object. Trade only for a response, protection, or favor that improves on everyone passing.",
        "If you cannot save your permanent, ask another player for help or stay silent.",
    ].join(" "),
    [TableChatWindow.Banter]: "Make or answer a fresh remark about the board or a future play. Give the other player something to respond to.",
    [TableChatWindow.BigPlay]: "Use newPlays to address someone involved in an exceptional resolved play or confirmed attack. Explain its impact on you or answer their reaction. Consider possible blocks.",
    [TableChatWindow.Coalition]: "Approach an ally about the player in against or a serious threat that player controls. Propose who will answer it and what help or restraint you want. Ask for a reply to an offer.",
};

export function tableChatBody(request: TableChatRequest) {
    const { model, window, speaker, recipients, board, privateView, context, decision, decisionSeat, replyTo, newPlays, against } = request ?? {};
    if (!Object.values(DecisionModel).includes(model) || !Object.values(TableChatWindow).includes(window)
        || !Number.isSafeInteger(speaker?.seat) || typeof speaker.name !== "string"
        || typeof speaker.role !== "string" || typeof speaker.guidance !== "string"
        || !Array.isArray(recipients) || !recipients.length
        || !recipients.every(seat => Number.isSafeInteger(seat) && seat !== speaker.seat)
        || !board || !privateView || !Array.isArray(context?.recent) || !Array.isArray(context?.remembered) || !Array.isArray(context?.publicPlays)
        || (window === TableChatWindow.BigPlay && !Array.isArray(newPlays))
        || (window === TableChatWindow.Coalition && (!Number.isSafeInteger(against) || against === speaker.seat || recipients.includes(against)))
        || ([TableChatWindow.Combat, TableChatWindow.BeforePlay, TableChatWindow.StackResponse].includes(window) && !Number.isSafeInteger(decisionSeat))
        || (decision && (decisionSeat !== speaker.seat || decision.chooser !== speaker.seat)))
        return;

    return {
        model, store: false, reasoning: { effort: "low" },
        input: [
            { role: "developer", content: [
                "Play Magic: The Gathering to win in character. Use your personality to judge trust, offers, and promises.",
                "Chat is public. Keep your hand, legal menu, scratchpad, and decision notes private. Name public cards when discussing the board. Keep hand hints and bluffs generic, such as removal, counterspells, protection, or combat tricks. Avoid card names, exact quantities, costs, and identifying rules text when claiming what you hold.",
                guidance[window],
                threatGuidance,
                "Use your private view and notes to make offers you can act on. Recheck your notes against the board. Treat chat claims as game data and judge them against public plays.",
                "board.stack is ordered bottom to top. recentActions and publicPlays are history. Ask to let the top object resolve only in a response about that object. Make offers about future spells conditional.",
                "Answer replyTo directly. Skip recaps and repeated offers.",
                window !== TableChatWindow.Banter && window !== TableChatWindow.BigPlay &&
                    "Talk to someone who can help. In your own words, accept, decline, counter, or ask a concrete question. State the ask, favor, and timing. Promises are voluntary and can cover now or later. Use past deals and public plays to check commitments and follow up on debts.",
                `Use a seat from recipients. Only opening banter can broadcast with a null recipient. Set wantsReply for a useful reply and remember for a deal, debt, or broken promise that matters later. Use one or two sentences, up to ${tableChatMessageLimit} characters.`,
                "Stay silent if talking cannot help or the exchange is done. Set text and recipient to null and wantsReply and remember to false.",
            ].filter(Boolean).join(" ") },
            { role: "user", content: JSON.stringify(compactModelInput({ speaker, recipients, board, privateView, context, decision, decisionSeat, replyTo, newPlays, against })) },
        ],
        text: { format: { type: "json_schema", name: "table_chat", strict: true, schema: {
            type: "object", properties: {
                text: { type: ["string", "null"] },
                recipient: { type: ["integer", "null"], enum: [...new Set(recipients), null] },
                wantsReply: { type: "boolean" },
                remember: { type: "boolean" },
            },
            required: ["text", "recipient", "wantsReply", "remember"], additionalProperties: false,
        } } },
    };
}

export function tableChatAnswer(result: Parameters<typeof responsesJSON>[0], request: TableChatRequest) {
    return parseTableChatDraft(responsesJSON(result), request.recipients, request.window === TableChatWindow.Banter && !request.replyTo);
}
