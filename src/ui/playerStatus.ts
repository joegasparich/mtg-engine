import { viewingPlayer } from "./playerInput";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import type Player from "@engine/Player";
import type { DecisionModel } from "~/ai/decisionModel.mjs";
import { estimatedDecisionCostUSD,type DecisionUsage } from "~/ai/decisionUsage";

export function createDecisionUsageCounter() {
    const element = document.createElement("details");
    const summary = document.createElement("summary");
    const breakdown = document.createElement("div");
    const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 });
    element.append(summary, breakdown);
    let total = 0, input = 0, output = 0, reads = 0, writes = 0, missing = 0;
    let estimatedCost = 0;
    const recordUsage = (usage: DecisionUsage | undefined, model: DecisionModel) => {
        if (usage && [usage.total_tokens, usage.input_tokens, usage.output_tokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
            estimatedCost += estimatedDecisionCostUSD(usage, model);
            total += usage.total_tokens;
            input += usage.input_tokens;
            output += usage.output_tokens;
            reads += usage.input_tokens_details?.cached_tokens ?? 0;
            writes += usage.input_tokens_details?.cache_write_tokens ?? 0;
        } else missing++;
        render();
    };
    const render = () => {
        summary.textContent = `AI tokens this game · ${total.toLocaleString()}${missing ? "+" : ""} · est. ${dollars.format(estimatedCost)}${missing ? "+" : ""}`;
        const lines = [`${input.toLocaleString()} input · ${output.toLocaleString()} output`];
        lines.push(`Input includes ${reads.toLocaleString()} cache read · ${writes.toLocaleString()} cache write`);
        if (missing) lines.push(`Usage unavailable for ${missing} ${missing === 1 ? "response" : "responses"}`);
        breakdown.textContent = lines.join("\n");
    };
    render();
    return { element, recordUsage };
}

export function playerStatusText(player: Player) {
    const counts = Array.from(player.counters, ([kind, count]) => `${count} × ${kind}`);
    const four = game.players.length > 2;
    const name = player === viewingPlayer() ? "You" : player.name;
    if (player.lossReason !== undefined) return `${name} · eliminated`;
    if (four) counts.unshift(`${player.hand.objects.length} in hand`);
    return [`${name} · ${player.life} life`, ...counts].join(" · ");
}

export function createPlayerStatusLabel(player: Player, schedule = (apply: () => void) => apply()) {
    const label = document.createElement("span");
    label.setAttribute("aria-live", "polite");
    let previous: string;
    const refresh = () => {
        const text = playerStatusText(player);
        if (text === previous) return;
        previous = text;
        schedule(() => { label.textContent = text; });
    };

    refresh();
    gameEventManager.onGamePerformed(GameEventType.All, refresh);
    return label;
}
