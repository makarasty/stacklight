/** The named values of this plugin in the engine's session store: they outlive a reload of the module and are lost with the process. */
export type StacklightKey = 'copy' | 'own'
declare module 'claude-code' {
  interface PluginState {
    /**
     * `copy`: which copy of this module loaded last in this process; only that one writes. `own`: written by version 1.0.13, whether background work ran at the
     * last turn's end; read once, by the first load after an update from it.
     */
    stacklight: { copy: string; own: boolean }
  }
}
