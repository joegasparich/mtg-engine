import type { BotPersonality } from "~/ai/botPersonalities";
import type { AIMode } from "~/ai/decisionModel.mjs";
import type { Subgame } from "@engine/subgame";

export interface SubgameBoard {
    request: Subgame;
    controllers: readonly { guidance: string; personality?: BotPersonality }[];
    botChatEnabled: boolean;
    mode: AIMode;
    close(): void;
}

type BoardFrame = HTMLIFrameElement & { subgameBoard?: SubgameBoard };

// A same-origin frame gives each game its own engine, renderer, input and bot histories.
// The suspended board stays mounted, including its pending spell and combat state.
export function openSubgameBoard(board: Omit<SubgameBoard, "close">, onClose: () => void) {
    const dialog = document.createElement("dialog");
    dialog.className = "subgame-board";
    dialog.setAttribute("aria-label", "Magic subgame");
    dialog.addEventListener("cancel", event => event.preventDefault());
    const frame: BoardFrame = document.createElement("iframe");
    frame.title = "Subgame board";
    const depth = Number(new URL(location.href).searchParams.get("subgame")) + 1;
    const url = new URL(location.href);
    url.searchParams.set("subgame", String(depth));
    const label = document.createElement("header");
    label.textContent = depth === 1 ? "Shahrazad · Subgame" : `Shahrazad · Subgame ${depth}`;
    frame.subgameBoard = { ...board, close: () => {
        dialog.close();
        dialog.remove();
        onClose();
    } };
    frame.src = url.href;
    dialog.append(label, frame);
    document.body.append(dialog);
    dialog.showModal();
    frame.focus();
}

export function enclosingSubgameBoard() {
    return (globalThis.frameElement as BoardFrame | null)?.subgameBoard;
}
