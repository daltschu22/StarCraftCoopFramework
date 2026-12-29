// One case list for the two-client runner and the evidence audit.
import { maps } from './results.mjs'

const main = [
  'BZ03:BZ04g', 'BZ03:BZ04h', 'BZ09:bonus', 'BZ09:finale', 'T02:loss', 'T02:win',
  'T03:survive', 'T03:lose-first', 'T03:lose-second', 'BT04:labs', 'BT04:silos',
  'BZ03:under-fire', 'BZ09:late-switch',
]
export const groups = {
  core: main,
  splits: [...maps.keys()].filter(k => /^BZ04[a-u]$/.test(k)).map(k => 'BZ03:' + k),
  openings: [...maps.keys()],
  journeys: ['T02:rescue-first', 'T02:rescue-second', 'T03:warnings', 'T01:rally-first',
    'T01:rally-second', 'T04:security-first', 'T04:security-second'],
  stories: ['BT04:story-labs', 'BT04:story-silos', 'BZ09:story-bonus', 'BZ09:story-finale',
    'BZ09:story-timeout', 'P05:story-rescue-first', 'P05:story-rescue-second', 'Z01:story-development',
    'Z02:story-expired', 'Z02:story-recover'],
  operations: ['BP05:story-sectors', 'BP05:story-reverse', 'BT07:story-reactor', 'BT07:story-meltdown'],
  pickup: ['BP06:story-drone-first', 'BP06:story-probe-first'],
  remission: ['BP06:story-remission', 'BP06:story-revival'],
  colonies: ['T05:story-revolt', 'T06:story-flotilla', 'T08:story-landing', 'T09:story-swarm'],
  garrison: ['T10:story-garrison'],
  emitter: ['BZ02:story-together', 'BZ02:story-carrier', 'BZ02:story-after',
    'BZ02:story-delayed', 'BZ02:story-overrun'],
  objectives: ['P09:story-east', 'P09:story-west', 'BZ07:story-beacons', 'BZ07:story-backtrack',
    'Z06:story-duel', 'BZ10:story-terran', 'BZ10:story-protoss',
    'BP08:story-ritual', 'BP08:story-collapse'],
  retreat: ['P07:story-stagger', 'P07:story-retreat', 'P07:story-early', 'P07:story-fallen',
    'P08:story-fallen', 'P08:story-council'],
  rescues: ['Z04:story-hatch', 'Z04:story-loss', 'BP01:story-shuttle',
    'BP04:story-crystal', 'BP04:story-loss', 'BP07:story-escape'],
  boarding: ['BT02:story-fleet', 'BT02:story-loss'],
  ambush: ['BP02:story-gap-20', 'BP02:story-gap-02'],
  outposts: ['P01:story-antioch', 'BP01:story-allies'],
  defenders: ['20', '02', '11', '00', '01', '10', '12', '21', '22', '30', '04']
    .map(split => 'BP02:story-wave-' + split),
  events: ['BZ06:story-counter', 'Z05:story-doors', 'Z05:story-bypass',
    'Z08:story-west', 'Z08:story-east', 'Z08:story-south', 'Z08:story-intercept'],
  expedition: ['BT03:story-pass', 'BT03:story-loss', 'BT05a:story-escape', 'BT05b:story-escape',
    'BT06:story-stranded', 'BT06:story-ferry', 'BT06:story-loss',
    'BT08:story-medics', 'BT08:story-cleared', 'BT08:story-flank'],
  strongholds: ['BZ01:story-hives', 'BZ01:story-loss', 'BZ05:story-revenge', 'BZ05:story-loss',
    'BZ08:story-templar', 'BZbonus:story-signals', 'BZbonus:story-loss'],
  crystals: ['Z09:story-mine-first', 'Z09:story-mine-second', 'Z10:story-temple'],
  fronts: ['Z03:story-army', 'Z03:story-outpost', 'Z07:story-perimeter', 'P03:story-hive', 'P03:story-lair',
    'BZ03:story-demolition'],
  korhal: [...maps.keys()].filter(k => /^BZ04[a-u]$/.test(k)).map(k => k + ':story-coalition'),
  escorts: ['P02:story-relief', 'P02:story-fallen', 'P04:story-evacuation', 'P06:story-cell',
    'BT01:story-alliance', 'BT01:story-fallen'],
  vigil: ['BP08:story-vigil'],
  boundaries: ['BZ03:contested', 'BT04:both', 'BT04:labs-first', 'BT04:silos-first',
    'BZ09:story-300', 'BZ09:story-299'],
  defense: ['T03:full-clock'],
  idle: ['T07:idle', 'T03:idle'],
  intro: ['P10:supply', 'P10:overlap', 'P10:shared-start', 'P10:shared-late'],
  shortcut: ['T03:no-shortcut'],
  economy: ['P10:supply', 'T07:delivery', 'T07:exposed', 'T07:covered', 'T07:story-withdraw', 'BP03:relief'],
  victories: [...maps.values()].filter(m => m.next !== 'branch')
    .map(m => m.id + (m.id === 'T03' ? ':survive' : ':win')),
  defeats: [...maps.keys()].map(id => id + (id === 'T03' ? ':lose-first' : ':loss')),
  quick: ['T02:loss', 'BZ03:BZ04h', 'BZ09:bonus', 'BT04:silos'],
}

// A winning path with real intermediate objectives on every map, including
// both destinations at the two story forks. The remaining BZ03 ownership
// choices belong to splits. Keep the full stress and failure matrix separate.
const catalog = new Set(Object.values(groups).flat())
groups.progression = [
  'BP04:story-crystal', 'BZ08:story-templar', 'BZ01:story-hives',
  'T01:rally-first', 'T02:rescue-first', 'T03:full-clock', 'T04:security-first', 'T05:story-revolt',
  'T06:story-flotilla', 'T07:story-withdraw', 'T08:story-landing', 'T09:story-swarm', 'T10:story-garrison',
  'Z01:story-development', 'Z02:story-recover', 'Z03:story-army', 'Z04:story-hatch', 'Z05:story-doors',
  'Z06:story-duel', 'Z07:story-perimeter', 'Z08:story-intercept', 'Z09:story-mine-first', 'Z10:story-temple',
  'P01:story-antioch', 'P02:story-relief', 'P03:story-hive', 'P04:story-evacuation', 'P05:story-rescue-first',
  'P06:story-cell', 'P07:story-retreat', 'P08:story-council', 'P09:story-east', 'P10:shared-start',
  'BP01:story-shuttle', 'BP02:story-wave-20', 'BP03:relief', 'BP05:story-sectors',
  'BP06:story-drone-first', 'BP07:story-escape', 'BP08:story-vigil',
  'BT01:story-alliance', 'BT02:story-fleet', 'BT03:story-pass', 'BT04:story-labs', 'BT04:story-silos',
  'BT05a:story-escape', 'BT05b:story-escape', 'BT06:story-ferry', 'BT07:story-reactor', 'BT08:story-medics',
  'BZ02:story-together', 'BZ03:story-demolition', 'BZ05:story-revenge', 'BZ06:story-counter',
  'BZ07:story-beacons', 'BZ09:story-bonus', 'BZ09:story-finale', 'BZbonus:story-signals',
  'BZ10:story-terran', ...groups.korhal,
]
if (groups.progression.length !== maps.size + 2 || groups.progression.some(key => !catalog.has(key)) ||
    new Set(groups.progression.map(key => key.split(':')[0])).size !== maps.size ||
    new Set(groups.progression).size !== groups.progression.length) throw Error('Invalid progression cases')

// Both the runner and the independent TSV reader enforce the same minimum.
// The two story forks must each lead to two different maps.
export function checkProgression(rows) {
  const forks = new Map([['BT04', new Set(['BT05a', 'BT05b'])], ['BZ09', new Set(['BZbonus', 'BZ10'])]])
  for (const key of groups.progression) {
    const { dialog, result, decision, steps, id } = rows.get(key) ?? {}
    if (id !== key.split(':')[0] || String(dialog) !== 'victory,victory' || String(result) !== '3,3' ||
        !steps?.length || !decision || ['HOLD', 'RETRY'].includes(decision)) {
      throw Error('Missing shared objective victory for ' + key)
    }
    if (forks.has(id) && !forks.get(id).delete(decision)) throw Error('Unexpected destination for ' + key)
  }
  for (const [id, remaining] of forks) if (remaining.size) throw Error('Incomplete fork for ' + id)
}

// 'quick' repeats selected x64 cases on the 32-bit client.
export const fullSuites = Object.keys(groups).filter(name => name !== 'quick')

// Allow delayed landings or transfers two game minutes, and BZ02's
// off-race carrier three. All openings use the untouched scenario.
const delayed = new Set(['T08', 'P10', 'BP03', 'BP04', 'BT02', 'BT03', 'BT06', 'BT07', 'BZ05', 'BZbonus'])
export function openingFrames(id) {
  return id === 'BZ02' ? 2880 : delayed.has(id) ? 1920 : 240
}

if (import.meta.main) {
  if (process.argv[2] === '--suites') console.log([...fullSuites, 'quick'].join('\n'))
  else console.log(JSON.stringify([...new Set(fullSuites.flatMap(name => groups[name]))]))
}
