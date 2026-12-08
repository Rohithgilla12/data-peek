import { describe, it, expect } from 'vitest'
import { parseValue } from '@/components/editable-cell'

describe('parseValue', () => {
  it('keeps bigint values past 2^53 as typed', () => {
    expect(parseValue('1234567890123456789', 'int8')).toBe('1234567890123456789')
    expect(parseValue('42', 'bigint')).toBe(42)
  })

  it('leaves non-integer text in an integer column for the database to cast', () => {
    expect(parseValue('1e3', 'integer')).toBe('1e3')
    expect(parseValue('1.5', 'int4')).toBe('1.5')
    expect(parseValue('-7', 'int4')).toBe(-7)
  })

  it('keeps numeric values as typed', () => {
    expect(parseValue('12345678901234567.25', 'numeric')).toBe('12345678901234567.25')
  })

  it('does not treat interval as an integer type', () => {
    expect(parseValue('3 days', 'interval')).toBe('3 days')
  })
})
