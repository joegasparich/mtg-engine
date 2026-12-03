import type { GameSnapshot,TableSnapshot } from "./protocol";
import type { SendCommand } from "./setupView";

export type BoardFrameState = {
    game: GameSnapshot;
    table: TableSnapshot;
    connected: boolean;
    notice?: string;
};

export type BoardFrameConnection = {
    send: SendCommand;
    subscribe(listener: (state: BoardFrameState) => void): () => void;
};

export type MountedBoardFrame = HTMLIFrameElement & { boardConnection?: BoardFrameConnection };

type Frame = {
    element: MountedBoardFrame;
    depth: number;
    state: BoardFrameState;
    opener?: HTMLDialogElement;
    update(state: BoardFrameState): void;
};

export class OnlineBoardFrame {
    readonly #frames = new Map<string, Frame>();
    #active?: Frame;
    #connected = true;
    #notice?: string;

    constructor(private readonly root: HTMLElement, private readonly send: SendCommand) {
        root.replaceChildren();
        document.body.classList.add("online-playing");
    }

    #open(key: string, state: BoardFrameState) {
        const element = document.createElement("iframe") as MountedBoardFrame;
        let listener: (state: BoardFrameState) => void;
        const entry: Frame = { element, depth: state.game.depth, state, update(current) {
            entry.state = current;
            listener?.(current);
        } };
        element.title = state.game.depth ? "Magic subgame" : "Game board";
        element.className = "shared-game-board";
        element.boardConnection = {
            send: this.send,
            subscribe(receive) {
                listener = receive;
                receive(entry.state);
                return () => { if (listener === receive) listener = undefined; };
            },
        };
        element.src = new URL("online-board.html", location.href).href;
        if (entry.depth) {
            const dialog = entry.opener = document.createElement("dialog");
            dialog.className = "subgame-board";
            const heading = document.createElement("header");
            heading.textContent = entry.depth === 1 ? "Shahrazad · Subgame" : "Shahrazad · Subgame " + entry.depth;
            dialog.setAttribute("aria-label", "Magic subgame");
            dialog.addEventListener("cancel", event => event.preventDefault());
            dialog.append(heading, element);
            this.root.append(dialog);
            dialog.showModal();
        } else this.root.append(element);
        this.#frames.set(key, entry);
        return entry;
    }

    #remove(key: string, entry: Frame) {
        entry.opener?.close();
        (entry.opener ?? entry.element).remove();
        this.#frames.delete(key);
    }

    update(table: TableSnapshot) {
        const game = table.game;
        const key = game.context + "/" + game.view.viewer;
        for (const [id, frame] of this.#frames)
            if (frame.depth > game.depth || (frame.depth === game.depth && id !== key)) this.#remove(id, frame);
        const state = { game, table, connected: this.#connected, notice: this.#notice };
        this.#active = this.#frames.get(key) ?? this.#open(key, state);
        this.#active.update(state);
    }

    connection(connected: boolean, notice?: string) {
        this.#connected = connected;
        this.#notice = notice;
        if (this.#active)
            this.#active.update({ ...this.#active.state, connected, notice });
    }

    close() {
        for (const [key, frame] of this.#frames) this.#remove(key, frame);
        this.#active = undefined;
        document.body.classList.remove("online-playing");
    }
}
