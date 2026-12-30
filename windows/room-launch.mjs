// A user runs one desktop worker per player. The room audit loads both
// packages into one Node process, so both launchers temporarily change the
// same SB_COOP_SLOTS and other child settings. Let each restore process.env
// before the next start. Both games must continue running at the same time.
export function pairedLaunches() {
  let next = Promise.resolve()
  return async (launch, args) => {
    const previous = next
    const started = Promise.withResolvers()
    next = started.promise
    await previous
    try {
      return await launch({ ...args, notify(type, data) {
        // runtime/game.mjs emits this after the child's environment is restored.
        if (type === 'process') started.resolve()
        args.notify(type, data)
      } })
    } finally {
      // A cancelled or failed launch may never reach the process event.
      started.resolve()
    }
  }
}
