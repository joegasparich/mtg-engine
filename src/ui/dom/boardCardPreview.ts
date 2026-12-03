import type { Sprite } from "pixi.js";
import { CARD_WIDTH } from "../cardDimensions";
import { fitCardPreview } from "../cardPreviewLayout";

// Use the live card textures in a pointer-transparent top-layer canvas.
export class BoardCardPreview {
    private canvas?: HTMLCanvasElement;
    private context?: CanvasRenderingContext2D;

    show(face: Sprite, original?: Sprite, counters?: string, copied = false, scoreLabel?: string) {
        const image = face.texture.source.resource;
        if (typeof HTMLCanvasElement === "undefined" || !(image instanceof HTMLCanvasElement)) {
            this.hide();
            return;
        }
        const originalImage = original?.texture.source.resource;
        const bounds = face.getBounds();
        const other = originalImage instanceof HTMLCanvasElement ? original.getBounds() : undefined;
        const left = Math.min(bounds.left, other?.left ?? bounds.left);
        const top = Math.min(bounds.top, other?.top ?? bounds.top);
        const width = Math.max(bounds.right, other?.right ?? bounds.right) - left;
        const height = Math.max(bounds.bottom, other?.bottom ?? bounds.bottom) - top;
        if (!width || !height) {
            this.hide();
            return;
        }
        const fitted = fitCardPreview({ width: window.innerWidth, height: window.innerHeight }, { left, top, width, height });
        if (!this.canvas) {
            const canvas = document.createElement("canvas");
            const context = canvas.getContext("2d");
            if (!context) return;
            this.canvas = canvas;
            this.context = context;
            canvas.className = "board-card-preview";
            canvas.popover = "manual";
            canvas.setAttribute("aria-hidden", "true");
            document.body.append(canvas);
            canvas.showPopover();
        }
        const { canvas, context } = this;
        const ratio = window.devicePixelRatio || 1;
        const pixelWidth = Math.ceil(fitted.width * ratio), pixelHeight = Math.ceil(fitted.height * ratio);
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        canvas.style.left = `${fitted.left}px`;
        canvas.style.top = `${fitted.top}px`;
        canvas.style.width = `${fitted.width}px`;
        canvas.style.height = `${fitted.height}px`;
        context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
        context.clearRect(0, 0, width, height);
        context.drawImage(image, bounds.left - left, bounds.top - top, bounds.width, bounds.height);
        if (other) context.drawImage(originalImage, other.left - left, other.top - top, other.width, other.height);

        const scale = bounds.width / CARD_WIDTH;
        context.translate(bounds.left - left, bounds.top - top);
        if (copied) {
            context.save();
            context.scale(scale, scale);
            context.beginPath();
            context.arc(6, 7, 10, 0, 2 * Math.PI);
            context.fillStyle = "#17384a";
            context.fill();
            context.strokeStyle = "#9de5e5";
            context.strokeRect(1, 1, 7, 9);
            context.fillRect(4, 4, 7, 9);
            context.strokeStyle = "#fff";
            context.strokeRect(4, 4, 7, 9);
            context.restore();
        }
        if (counters) {
            context.font = `bold ${12 * scale}px Arial, sans-serif`;
            context.textBaseline = "top";
            context.fillStyle = "#fff";
            context.strokeStyle = "#19171c";
            context.lineWidth = 3 * scale;
            counters.split("\n").forEach((counter, index) => {
                const y = bounds.height * 0.28 + index * 14 * scale;
                context.strokeText(counter, bounds.width * 0.08, y);
                context.fillText(counter, bounds.width * 0.08, y);
            });
        }
        if (scoreLabel) {
            const labelHeight = 15 * scale;
            const y = 33 * scale - labelHeight / 2;
            context.font = `bold ${10 * scale}px system-ui, sans-serif`;
            context.textBaseline = "middle";
            const width = context.measureText(scoreLabel).width + 10 * scale;
            const x = (bounds.width - width) / 2;
            context.fillStyle = "#081b24";
            context.fillRect(x, y, width, labelHeight);
            context.fillStyle = "#f6e3b7";
            context.fillText(scoreLabel, x + 5 * scale, y + labelHeight / 2);
        }
    }

    hide() {
        if (!this.canvas) return;
        this.canvas.remove();
        this.canvas = undefined;
        this.context = undefined;
    }
}
