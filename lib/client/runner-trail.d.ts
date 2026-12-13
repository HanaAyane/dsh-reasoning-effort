import type { RunnerFamily } from './runners.js';
interface Streak {
    start: number;
    end: number;
    y: number;
    height: number;
    opacity: number;
}
export declare function effectColor(family: RunnerFamily, isDark: boolean, index?: number): string;
export declare function drawRunnerStreak(context: CanvasRenderingContext2D, family: RunnerFamily, index: number, isDark: boolean, { start, end, y, height, opacity }: Streak): void;
export declare function drawDragTrail(context: CanvasRenderingContext2D, family: RunnerFamily, isDark: boolean, head: number, height: number, distance: number, amount: number): void;
/** Paint 6-fold hexagonal crystal snowflakes inside the clipped track for `deepseek-winter`. */
export declare function drawWinterSnowflakeTrail(context: CanvasRenderingContext2D, width: number, height: number, fillWidth: number, head: number, time: number, distance: number, dragAmount: number, isDark: boolean): number;
/**
 * Paint the unclipped, supersampled normal-blend 6-fold hexagonal snow crystal overlay
 * exclusively for `deepseek-winter` across both dark and light themes.
 */
export declare function drawWinterSnowOverlay(context: CanvasRenderingContext2D, width: number, height: number, fillWidth: number, head: number, time: number, distance: number, dragAmount: number, isDark: boolean): number;
/**
 * Paint a dedicated normal-blend high-speed aerodynamic slipstream & sonic wind-streak overlay
 * inside the clipped track for all non-winter runners (explicitly excluding `deepseek-winter`).
 */
export declare function drawRunningSpeedLinesOverlay(context: CanvasRenderingContext2D, width: number, height: number, fillWidth: number, anchorX: number, family: RunnerFamily, time: number, distance: number, dragAmount: number, isDark: boolean, runnerVisualScale?: number): number;
/** Paint twinkling 4-point lunar starlight glints across Kimi's track wake. */
export declare function drawKimiLunarStars(context: CanvasRenderingContext2D, width: number, height: number, fillWidth: number, time: number, distance: number, isDark: boolean): number;
/** Paint rising spirit-fox emerald-jade diamond wisps along GLM's track wake. */
export declare function drawGlmFoxFireSparks(context: CanvasRenderingContext2D, width: number, height: number, fillWidth: number, time: number, distance: number, isDark: boolean): number;
/** Paint crisp glacial crystal-prism glints across Qwen's electric turquoise-aqua wake. */
export declare function drawQwenCrystalPrisms(context: CanvasRenderingContext2D, width: number, height: number, fillWidth: number, time: number, distance: number, isDark: boolean): number;
/** Paint iridescent floating pixel pearl bubbles trailing behind MiniMax. */
export declare function drawMinimaxConchPearls(context: CanvasRenderingContext2D, width: number, height: number, fillWidth: number, time: number, distance: number, isDark: boolean): number;
export {};
