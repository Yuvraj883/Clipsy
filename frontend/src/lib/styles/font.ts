/**
 * Reads a font's family name from a TrueType/OpenType file (or the first font
 * of a collection), so captions can ask libass for it by name.
 * Returns "" for anything that isn't a font it understands.
 */
export function fontFamilyName(buffer: Buffer): string {
  try {
    let base = 0
    if (buffer.toString("latin1", 0, 4) === "ttcf") {
      if (buffer.readUInt32BE(8) < 1) return ""
      base = buffer.readUInt32BE(12)
    }
    const version = buffer.readUInt32BE(base)
    const tag = buffer.toString("latin1", base, base + 4)
    if (version !== 0x00010000 && tag !== "OTTO" && tag !== "true") return ""
    const numTables = buffer.readUInt16BE(base + 4)
    let nameOffset = -1
    for (let i = 0; i < numTables; i++) {
      const record = base + 12 + i * 16
      if (buffer.toString("latin1", record, record + 4) === "name") {
        nameOffset = buffer.readUInt32BE(record + 8)
        break
      }
    }
    if (nameOffset < 0) return ""
    const count = buffer.readUInt16BE(nameOffset + 2)
    const strings = nameOffset + buffer.readUInt16BE(nameOffset + 4)
    const found: Record<number, string> = {}
    for (let i = 0; i < count; i++) {
      const record = nameOffset + 6 + i * 12
      const platform = buffer.readUInt16BE(record)
      const language = buffer.readUInt16BE(record + 4)
      const nameId = buffer.readUInt16BE(record + 6)
      const length = buffer.readUInt16BE(record + 8)
      const offset = strings + buffer.readUInt16BE(record + 10)
      if (nameId !== 1 && nameId !== 16) continue
      if (offset + length > buffer.length) continue
      let value = ""
      if (platform === 3 || platform === 0) {
        // UTF-16BE. Prefer English (0x409) but take any when that's all there is.
        if (platform === 3 && language !== 0x409 && found[nameId]) continue
        const swapped = Buffer.from(buffer.subarray(offset, offset + length))
        swapped.swap16()
        value = swapped.toString("utf16le")
      } else if (platform === 1) {
        if (found[nameId]) continue
        value = buffer.toString("latin1", offset, offset + length)
      }
      value = value.replace(/\0/g, "").trim()
      if (value) found[nameId] = value
    }
    // 16 is the typographic family ("Inter"); 1 can be "Inter Bold".
    return (found[16] || found[1] || "").slice(0, 60)
  } catch {
    return ""
  }
}
