import { sampleBubbleBackground, textColorFor } from './background.js';
import { inset, relToPx } from './geometry.js';
import { fitText } from './fit.js';
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
/** Zones de nettoyage et de texte d'une bulle, ou undefined si la bbox est vide. */
export function planBubble(surface, bbox, options = {}) {
    const box = relToPx(bbox, surface.width, surface.height);
    if (!box)
        return undefined;
    const small = Math.min(box.width, box.height);
    const margin = options.margin ?? clamp(Math.round(small * 0.04), 2, 8);
    const cleanRect = inset(box, margin);
    const padding = options.padding ?? Math.max(2, Math.round(small * 0.06));
    const textRect = inset(cleanRect, padding);
    // Fond : médiane des pixels de la zone effacée (le texte en couvre une minorité), garde-fou sur le bord si la bulle est très chargée.
    const background = sampleBubbleBackground(surface.getPixels(cleanRect), { rim: { inset: 0, band: 3 } });
    return { cleanRect, textRect, background };
}
/** Efface le texte d'origine : remplit chaque zone par la couleur de fond médiane de son intérieur. */
export function cleanBubbles(surface, boxes, options = {}) {
    // Tous les échantillons avant tout remplissage, pour que des bulles voisines ne se contaminent pas.
    const plans = boxes.map((b) => planBubble(surface, b, options));
    const done = [];
    for (const plan of plans) {
        if (!plan)
            continue;
        surface.fillRect(plan.cleanRect, plan.background);
        done.push(plan);
    }
    return done;
}
/** Dessine le texte de chaque bulle, centré, à la plus grande taille qui tient. */
export function letterBubbles(surface, specs, options = {}, plans) {
    const reports = [];
    specs.forEach((spec, i) => {
        const plan = plans?.[i] ?? planBubble(surface, spec.bbox, options);
        if (!plan || spec.text.trim() === '')
            return;
        surface.useTextDirection?.(options.rtl ? 'rtl' : 'ltr');
        const { textRect } = plan;
        const fit = fitText({
            text: spec.text,
            width: textRect.width,
            height: textRect.height,
            measureText: (t, px) => surface.measureText(t, px),
            ...(options.minFont !== undefined ? { minFont: options.minFont } : {}),
            ...(options.maxFont !== undefined ? { maxFont: options.maxFont } : {}),
            ...(options.lineHeight !== undefined ? { lineHeight: options.lineHeight } : {}),
            ...(spec.fontSize ? { fontSize: spec.fontSize } : {}),
            ...(options.lang ? { lang: options.lang } : {}),
        });
        const color = options.textColor ?? textColorFor(plan.background);
        const centerX = textRect.x + textRect.width / 2;
        const top = textRect.y + fit.offsetY;
        fit.lines.forEach((line, n) => {
            surface.drawText(line, centerX, top + n * fit.lineHeightPx, fit.fontSize, color);
        });
        reports.push({ ...plan, fit });
    });
    return reports;
}
/** Page localisée : nettoyage de toutes les bulles puis lettrage. */
export function renderLocalizedPage(surface, specs, options = {}) {
    const plans = specs.map((s) => planBubble(surface, s.bbox, options));
    for (const plan of plans)
        if (plan)
            surface.fillRect(plan.cleanRect, plan.background);
    return letterBubbles(surface, specs, options, plans);
}
//# sourceMappingURL=render.js.map