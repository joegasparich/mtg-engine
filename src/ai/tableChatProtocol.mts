import type { publicAction } from "@engine/PlayerObservation";
import type { ZoneKind } from "@engine/Zone";

export enum TableChatWindow {
    Combat = "combat",
    BeforePlay = "beforePlay",
    StackResponse = "stackResponse",
    Banter = "banter",
    BigPlay = "bigPlay",
    Coalition = "coalition",
}

export type TableChatMessage = {
    id: number;
    seat: number;
    name: string;
    recipient: number | null;
    replyTo?: number;
    text: string;
    turn: number;
    step: string;
};

export type TableChatContext = {
    recent: readonly TableChatMessage[];
    exchange?: readonly TableChatMessage[];
    remembered: readonly (readonly TableChatMessage[])[];
    publicPlays: readonly TableChatPublicPlay[];
};

export type TableChatPublicPlay = { turn: number; step: string } & (
    { action: NonNullable<ReturnType<typeof publicAction>> }
    | { attacker: number; defender: number; creatures: readonly string[] }
    | { outcomes: readonly (
        { seat: number; damage: number; source: string; actor?: number }
        | { seat: number; card: string; from?: ZoneKind; to: ZoneKind }
    )[] }
);

export type TableChatDraft = {
    text: string | null;
    recipient: number | null;
    wantsReply: boolean;
    remember: boolean;
};

export const tableChatMessageLimit = 360;

export function parseTableChatDraft(value: unknown, recipients: readonly number[], allowBroadcast: boolean): TableChatDraft | undefined {
    if (!value || typeof value !== "object") return;
    const { text, recipient, wantsReply, remember } = value as TableChatDraft;
    if (text === null && recipient === null && wantsReply === false && remember === false)
        return { text, recipient, wantsReply, remember };
    if (typeof text !== "string" || !text.trim() || typeof wantsReply !== "boolean" || typeof remember !== "boolean"
        || !(recipients.includes(recipient) || (allowBroadcast && recipient === null))) return;
    return { text: text.trim().replace(/\s+/g, " ").slice(0, tableChatMessageLimit), recipient, wantsReply, remember };
}
