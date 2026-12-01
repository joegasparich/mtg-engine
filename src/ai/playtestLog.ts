import type Game from "@engine/Game";
import { publicAction } from "@engine/PlayerObservation";
import { GameRecordType } from "@engine/events/GameRecord";
import gameEventManager from "@engine/events/GameEventManager";
import { Step } from "@engine/Step";

export type LogEntry = { type: string; [field: string]: unknown };
type Envelope = { gameId: string; startedAt: number; sequence: number; entry: LogEntry };

async function upload(envelope: Envelope) {
    const body = JSON.stringify(envelope);
    const response = await fetch(`${import.meta.env.BASE_URL}api/game-log`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body,
        keepalive: new Blob([body]).size < 48_000, signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok || !(await response.json()).saved) throw new Error(`Game log write failed (HTTP ${response.status})`);
}

export class PlaytestLog {
    private readonly gameId = crypto.randomUUID();
    private readonly startedAt = Date.now();
    private readonly queue: Envelope[] = [];
    private sequence = 0;
    private qualified = false;
    private writing = false;

    constructor(private readonly game: Game, private readonly send = upload) {
        gameEventManager.records.onBatch(records => {
            for (const record of records) {
                const action = publicAction(record);
                if (action) this.record({ type: "publicAction", action }, true);
                else if (record.type === GameRecordType.TurnStarted)
                    this.record({ type: "turnStarted", player: record.player.id }, game.turnNumber > 0);
                else if (record.type === GameRecordType.Attacks)
                    this.record({ type: record.type, attacker: record.attacker.id, defender: record.defender.id }, true);
                else if (record.type === GameRecordType.BecomesBlockedBy)
                    this.record({ type: record.type, attacker: record.attacker.id, blocker: record.blocker.id }, true);
                else if (record.type === GameRecordType.PlayerLost)
                    this.record({ type: record.type, player: record.player.id, reason: record.reason });
            }
        });
    }

    record(entry: LogEntry, qualifies = false) {
        this.queue.push({
            gameId: this.gameId, startedAt: this.startedAt, sequence: ++this.sequence,
            entry: { at: new Date().toISOString(), turn: this.game.turnNumber, step: Step.toString(this.game.currentStepIndex), ...entry },
        });
        this.qualified ||= qualifies;
        if (this.qualified && !this.writing) void this.flush();
    }

    private async flush() {
        this.writing = true;
        while (this.queue.length) {
            try {
                await this.send(this.queue[0]);
                this.queue.shift();
            } catch {
                console.warn("Could not save the latest game log. Retrying in five seconds.");
                await new Promise(resolve => setTimeout(resolve, 5000));
            }
        }
        this.writing = false;
    }
}
