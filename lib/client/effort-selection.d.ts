import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types';
import type { ModelDirectory, ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client';
import type { ReasoningEffortTranslate } from './locales.js';
export interface EffortLevel {
    readonly id: string | undefined;
    readonly name: string;
}
export declare function currentModel(state: ModelDirectoryState): import("@deepseek-ai/dsh-api-settings-controller/types").ModelCatalogModel | undefined;
export declare function offeredEfforts(state: ModelDirectoryState, selection?: ModelSelection | null): readonly import("@deepseek-ai/dsh-api-settings-controller/types").ModelReasoningEffort[];
export declare function sliderLevels(state: ModelDirectoryState, t: ReasoningEffortTranslate): readonly EffortLevel[];
export declare function effortIndex(levels: readonly EffortLevel[], id: string | undefined): number;
export declare function clampIndex(value: number, count: number): number;
/** Apply a remembered effort only to an actual model switch and a still-valid route. */
export declare function restoreRememberedEffort(state: ModelDirectoryState, selection: ModelSelection): ModelSelection;
/** Revalidate a captured route and effort ID, never a position in a new catalog. */
export declare function selectEffort(directory: ModelDirectory, target: ModelSelection, signal: AbortSignal, t: ReasoningEffortTranslate, timeoutMs?: number): Promise<ModelDirectoryState>;
