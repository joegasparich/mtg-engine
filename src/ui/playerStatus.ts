import { boardEvents,boardGame,boardSeat } from "./boardSource";
import { viewingPlayer } from "./playerInput";
import { GameEventType } from "@engine/events/GameEventManager";
import type Player from "@engine/Player";
import type { DecisionModel } from "~/ai/decisionModel.mjs";
import { estimatedDecisionCostUSD,type DecisionUsage } from "~/ai/decisionUsage";

export function createDecisionUsageCounter(label = "AI tokens this game") {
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
        summary.textContent = `${label} · ${total.toLocaleString()}${missing ? "+" : ""} · est. ${dollars.format(estimatedCost)}${missing ? "+" : ""}`;
        const lines = [`${input.toLocaleString()} input · ${output.toLocaleString()} output`];
        lines.push(`Input includes ${reads.toLocaleString()} cache read · ${writes.toLocaleString()} cache write`);
        if (missing) lines.push(`Usage unavailable for ${missing} ${missing === 1 ? "response" : "responses"}`);
        breakdown.textContent = lines.join("\n");
    };
    render();
    return { element, recordUsage };
}

export function playerLifeText(player: Player) {
    const counts = Array.from(player.counters, ([kind, count]) => `${count} × ${kind}`);
    if (player.lossReason !== undefined) return "Out";
    return [String(player.life), ...counts].join(" · ");
}

export function createPlayerStatus(player: Player, schedule = (apply: () => void) => apply()) {
    const element = document.createElement("div");
    element.className = "player-status";
    element.dataset.seat = String(player.id);
    const position = boardSeat(player.id);
    element.dataset.position = String(position);
    const name = document.createElement("span");
    name.className = "player-name";
    const life = document.createElement("span");
    life.className = "player-life";
    life.setAttribute("aria-live", "polite");
    const threat = document.createElement("span");
    threat.className = "player-threat";
    threat.hidden = true;
    const right = boardGame().players.length > 2 && position >= 2;
    element.append(...(right ? [life, name, threat] : [name, life, threat]));
    const commanderDamage = boardGame().commander && document.createElement("span");
    if (commanderDamage) {
        commanderDamage.className = "commander-damage";
        commanderDamage.setAttribute("aria-live", "polite");
        element.append(commanderDamage);
    }
    let previousLife: string;
    let previousDamage: string;
    let hadPriority: boolean;
    const refresh = () => {
        const displayName = player === viewingPlayer() ? "You" : player.name;
        if (name.textContent !== displayName) name.textContent = displayName;
        const hasPriority = boardGame().priorityPlayer === player;
        if (hasPriority !== hadPriority) {
            name.setAttribute("aria-current", hasPriority ? "true" : "false");
            hadPriority = hasPriority;
        }
        const text = playerLifeText(player);
        if (commanderDamage) {
            const damage = boardGame().commander.damageTo(player).map(({ name, amount }) => `${name} ${amount}/21`).join(" · ");
            if (damage !== previousDamage) {
                previousDamage = damage;
                schedule(() => { commanderDamage.textContent = damage; });
            }
        }
        if (text === previousLife) return;
        previousLife = text;
        schedule(() => {
            life.textContent = text;
            life.setAttribute("aria-label", text === "Out" ? "Eliminated" : `Life: ${text}`);
        });
    };

    refresh();
    boardEvents().onGamePerformed(GameEventType.All, refresh);
    const setThreat = (score?: number | null) => {
        const text = score === undefined || player.lossReason !== undefined ? "" : `Threat ${score ?? "—"}`;
        if (threat.textContent !== text) threat.textContent = text;
        threat.hidden = !text;
    };
    return { element, life, setThreat };
}
