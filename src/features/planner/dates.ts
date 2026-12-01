export function localParts(date: Date, zone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({type,value}) => [type,value]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

export function toInstant(input: string, zone: string) {
  if (!input) return null
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) throw new Error('Choose a valid local date and time.')
  const naive = Date.parse(input + ':00Z')
  if (!Number.isFinite(naive)) throw new Error('Choose a valid local date and time.')
  const offsets = new Set([-36,0,36].map((hours) => {
    const sample = naive + hours * 3600000
    return Date.parse(localParts(new Date(sample),zone) + ':00Z') - sample
  }))
  const candidates = [...offsets].map((offset) => naive-offset)
    .filter((value) => localParts(new Date(value),zone) === input).sort((a,b) => a-b)
  if (!candidates.length) throw new Error('That local time does not exist in the selected time zone.')
  return new Date(candidates[0]).toISOString()
}

export function addDays(day: string, amount: number) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + amount)
  return date.toISOString().slice(0,10)
}

export function daysFor(day: string, view: 'month'|'week') {
  const date = new Date((view === 'month' ? day.slice(0,7) + '-01' : day) + 'T00:00:00Z')
  const start = addDays(date.toISOString().slice(0,10), -(date.getUTCDay()+6)%7)
  return Array.from({length:view === 'month' ? 42 : 7}, (_,index) => addDays(start,index))
}
