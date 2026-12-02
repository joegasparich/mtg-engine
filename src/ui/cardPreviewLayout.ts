export const PREVIEW_MARGIN = 8;

type Viewport = { width: number; height: number };
type PreviewBounds = Viewport & { left: number; top: number };

export function fitCardPreview(viewport: Viewport, bounds: PreviewBounds, reservedWidth = 0) {
    const marginX = Math.min(PREVIEW_MARGIN, viewport.width / 4);
    const marginY = Math.min(PREVIEW_MARGIN, viewport.height / 4);
    const scale = Math.min(1, Math.max(1, viewport.width - reservedWidth - 2 * marginX) / bounds.width,
        (viewport.height - 2 * marginY) / bounds.height);
    const width = bounds.width * scale;
    const height = bounds.height * scale;
    return {
        left: Math.max(marginX, Math.min(bounds.left + (bounds.width - width) / 2, viewport.width - marginX - width)),
        top: Math.max(marginY, Math.min(bounds.top + (bounds.height - height) / 2, viewport.height - marginY - height)),
        width, height, scale,
    };
}
