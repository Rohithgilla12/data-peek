import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() })
}))

import { stripLeadingComments } from '../lib/parse-statements'

describe('stripLeadingComments', () => {
  it('strips comment lines before the statement', () => {
    expect(stripLeadingComments('-- Data for posts\n--\nSELECT 1;')).toBe('SELECT 1;')
  })

  it('strips block comments before the statement', () => {
    expect(stripLeadingComments('/* header */\n-- note\nSELECT 1;')).toBe('SELECT 1;')
  })

  it('keeps lines starting with -- inside a string literal', () => {
    const stmt = "INSERT INTO posts (body) VALUES ('---\ntitle: Hello\n---\nBody\n\n-- \nJane');"
    expect(stripLeadingComments(stmt)).toBe(stmt)
  })
})
