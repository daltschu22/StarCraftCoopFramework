import { dependency, launcher } from './probe.mjs'

await launcher()
await dependency('ws', '8.22.0')
await dependency('@shieldbattery/broodmap', '0.3.0')
console.log('Verified the three Node dependencies against the ShieldBattery lockfiles')
