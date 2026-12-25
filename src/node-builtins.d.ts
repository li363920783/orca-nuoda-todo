// Minimal Node typings for what the trusted worker uses. This plugin ships no node_modules (its
// symlinks break Orca's content hash), so @types/node is not available; keep this file lean.
declare const process: {
  platform: string
  execPath: string
  env: Record<string, string | undefined>
}

declare module 'node:child_process' {
  export type ExecFileError = Error & { stdout?: string; stderr?: string }
  export type ExecFileOptions = {
    env?: Record<string, string | undefined>
    timeout?: number
    maxBuffer?: number
    shell?: boolean
    windowsHide?: boolean
  }
  export function execFile(
    file: string,
    args: readonly string[],
    options: ExecFileOptions,
    callback: (error: ExecFileError | null, stdout: string, stderr: string) => void
  ): void
}

declare module 'node:path' {
  export const delimiter: string
  export function dirname(file: string): string
}
