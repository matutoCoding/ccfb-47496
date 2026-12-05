/// <reference types="vite/client" />

interface Window {
  /** 自动化验证 / 外部调试入口（由 main.ts 挂载） */
  __SILO__?: SiloDebugApi;
  __SILO_READY__?: boolean;
}

interface SiloDebugApi {
  version: string;
  ready: Promise<void>;
  getFps(): number;
  getLive(): unknown;
  /** 用指定物料 + 仓型 + 助流装置跑一次无头基准仿真，返回指标 */
  runBenchmark(opts: {
    materialId?: string;
    siloIds?: string[];
    aidIds?: string[];
    count?: number;
    maxSimSec?: number;
    onProgress?: (p: unknown) => void;
  }): Promise<unknown[]>;
  navigate(hash: string): void;
  /** 仿真页控制 */
  simControl(action: 'load' | 'discharge' | 'pause' | 'resume' | 'reset' | 'fireCannon' | 'toggleVibrator'): void;
}
