export function productRows(input: string, format: 'csv' | 'json'): unknown[] {
  if (input.length > 65536) throw new Error('Import exceeds 64 KiB.')
  if (format === 'json') {
    const value: unknown = JSON.parse(input)
    if (!Array.isArray(value) || value.length < 1 || value.length > 25) throw new Error('Use an array of one to 25 products.')
    return value
  }
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (char === '"' && quoted && input[i + 1] === '"') { cell += '"'; i++; continue }
    if (char === '"' && (quoted || !cell.length)) { quoted = !quoted; continue }
    if (quoted || ![',', '\n', '\r'].includes(char)) { cell += char; continue }
    row.push(cell.trim())
    cell = ''
    if (char !== ',') {
      if (row.some(Boolean)) rows.push(row)
      row = []
      if (char === '\r' && input[i + 1] === '\n') i++
    }
  }
  if (quoted) throw new Error('A CSV value has an unclosed quote.')
  row.push(cell.trim())
  if (row.some(Boolean)) rows.push(row)
  const [header, ...records] = rows
  const fields = new Set(['sku','name','type','description','category','currency','priceMinor','units','url','expectedRevision'])
  if (!header || header.some((field) => !fields.has(field)) || new Set(header).size !== header.length
    || !['sku','name','type','description','expectedRevision'].every((field) => header.includes(field))
    || !records.length || records.length > 25) throw new Error('Check the required CSV headings and one to 25 data rows.')
  return records.map((record) => {
    if (record.length !== header.length) throw new Error('A CSV row has the wrong number of columns.')
    return Object.fromEntries(header.flatMap((field,index) => {
      const value = record[index]
      return value ? [[field,['units','priceMinor','expectedRevision'].includes(field) && /^\d+$/.test(value) ? Number(value) : value]] : []
    }))
  })
}
