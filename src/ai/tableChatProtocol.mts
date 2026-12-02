export enum TableChatAction {
    Post = "post",
    PostAndWait = "postAndWait",
    OptionalPost = "optionalPost",
    Banter = "banter",
    BigPlay = "bigPlay",
    OpponentPlay = "opponentPlay",
}

export enum TableChatMessageKind {
    Comment = "comment",
    Deal = "deal",
    DealResponse = "dealResponse",
}

export type TableChatMessage = {
    id: number;
    seat: number;
    name: string;
    text: string;
    kind: TableChatMessageKind;
};

export type TableChatDraft = { message: string; kind: TableChatMessageKind } | { message: null; kind: null };

export function tableChatMessageKinds(action: TableChatAction): readonly TableChatMessageKind[] {
    return action === TableChatAction.Banter || action === TableChatAction.BigPlay || action === TableChatAction.OpponentPlay
        ? [TableChatMessageKind.Comment] : [TableChatMessageKind.Deal, TableChatMessageKind.DealResponse];
}

export function isDealMessage(message: TableChatMessage) {
    return message?.kind === TableChatMessageKind.Deal || message?.kind === TableChatMessageKind.DealResponse;
}

export const tableChatMessageLimit = 360;
