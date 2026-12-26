import type { DNode } from "./types";

/** Whether a layer has proportions to keep: a line has no height, and a text's height follows its words. */
export const canKeepAspect = (n: DNode): boolean => n.type !== "line" && n.type !== "text" && n.type !== "page";

/** Whether resizing one side of a layer changes the other with it. */
export const keepsAspect = (n: DNode): boolean => !!n.lockAspect && canKeepAspect(n) && n.width > 0 && n.height > 0;

/** A scale that leaves both sides at least 1, so that a tiny size doesn't lose the proportions. */
export const scaleKeepingAspect = (width: number, height: number, k: number): number => Math.max(k, 1 / width, 1 / height);
