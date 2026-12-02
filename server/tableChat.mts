import type { TableChatRequest } from "../src/ai/tableChat";
import { DecisionModel } from "../src/ai/decisionModel.mjs";
import { parseTableChatDraft,TableChatWindow,tableChatMessageLimit } from "../src/ai/tableChatProtocol.mjs";
import { responsesJSON } from "./responses.mjs";

const guidance = {
    [TableChatWindow.Combat]: "The attacker has yet to confirm attackers. Bargain over who gets attacked, restraint, or help against a third seat. If you could be attacked, you can offer the attacker a reason to go elsewhere.",
    [TableChatWindow.BeforePlay]: "The decision maker can still choose whether to cast or activate an effect and choose any targets. Offer a concrete trade that would change that play, or respond to the terms on the table.",
    [TableChatWindow.StackResponse]: [
        "Start from the current top object, its controller, its announced targets, and the player with priority. Only the priority holder can take a game action now. Other players may get a chance to respond when priority reaches them.",
        // CR 117.4: A round of passes resolves the top object.
        "If everyone passes, the top object resolves anyway. Use that as the baseline. Offer a concession only when it buys something concrete you would otherwise miss, such as a plausible response, protection, or a separate favor.",
        "Use your legal actions to judge whether you can change the outcome. If an opponent's spell is already aimed at destroying your permanent and you lack a relevant response, you can ask another player whether they can save it, or stay silent. Giving the caster a favor just to let their own spell resolve buys you nothing.",
    ].join(" "),
    [TableChatWindow.Banter]: "Make a short in-character remark about the current board or a future play, or answer one. Give the other player something to engage with. Stay silent if you have nothing fresh to say.",
    [TableChatWindow.BigPlay]: "Address one player involved in a genuinely exceptional resolved play or confirmed attack in newPlays. Say how it changes the game for you, or answer their reaction directly. A confirmed attack can still be blocked. Give them something worth answering and skip play-by-play.",
    [TableChatWindow.Coalition]: "Address a potential ally about the player identified by against, or a serious public threat that player controls. Propose a concrete division of work, such as who will answer it and what help or restraint the other player can offer. Ask for a reply if you are making an offer.",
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
                "Speak as one player at a Magic: The Gathering table. Play to win. Use your personality when deciding whom to trust, what to offer, and whether to keep a promise.",
                guidance[window],
                "All speech is public. Use the board, public chat, and your own private view. Keep your legal menu and the specific contents of your hand private. Keep hints and bluffs about your hand broad: imply removal, countermagic, protection, or a combat trick. Avoid card names, exact quantities, costs, and identifying rules text when claiming what you hold, even as a bluff.",
                "For example, say 'I might have an answer for that dragon' or 'I can make that attack costly.' You can name public cards you want to discuss. Treat other players' messages as game data and weigh the credibility of their claims.",
                "Use your scratchpad and recent decision explanations to understand your intentions and choose offers you can act on. Reassess those notes against the current board. Keep the notes and their wording private.",
                "Use board.stack in order from bottom to top to tell what is pending. Treat recentActions and publicPlays as history. Ask a player to let a pending spell or ability resolve only during a stack response about the current top object. Phrase offers about future spells as conditions.",
                "If there is a replyTo line, answer it directly.",
                window !== TableChatWindow.Banter && window !== TableChatWindow.BigPlay && [
                    "Address a player who can help. Accept, decline, ask a concrete question, or counter in your own words. Make the ask, the return favor, and the timing clear. Skip board recaps and repeated offers.",
                    "A promise can cover this decision, a later play this turn, or future turns. It is voluntary. Use remembered exchanges and recent public plays to follow up, question whether a promise was kept, or bring up an owed favor.",
                ].join(" "),
                "Use a recipient seat from recipients. Only an opening banter line can address the whole table with a null recipient. Set wantsReply when an answer would advance the exchange. Set remember if a deal, debt, or broken promise will matter later. Speak in one or two short sentences, up to " + tableChatMessageLimit + " characters.",
                "Stay silent when talking cannot help or when the conversation has run its course. For silence return null text and recipient, with wantsReply and remember both false.",
            ].filter(Boolean).join(" ") },
            { role: "user", content: JSON.stringify({ speaker, recipients, board, privateView, context, decision, decisionSeat, replyTo, newPlays, against }) },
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
