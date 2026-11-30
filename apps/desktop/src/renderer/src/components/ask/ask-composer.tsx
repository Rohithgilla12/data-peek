import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { AiIcon, CaretDownIcon, CaretRightIcon, ReturnKeyIcon } from '@/components/icons'
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@data-peek/ui'
import { providerNeedsKey } from '@shared/index'
import { classifyInput, type AskMode } from '@/lib/ask-input'
import { useAskProvider } from '@/hooks/use-ask-provider'

export interface AskComposerHandle {
  focus: () => void
  fill: (text: string, mode?: AskMode) => void
}

export interface ComposerEntry {
  text: string
  mode: AskMode
  locked: boolean
}

interface AskComposerProps {
  connectionName: string
  history: ComposerEntry[]
  /** A question is still being answered; SQL can still run meanwhile. */
  thinking: boolean
  onSubmit: (entry: ComposerEntry) => void
}

const isMac = window.electron.process.platform === 'darwin'

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-border bg-muted px-1 font-mono text-2xs text-muted-foreground">
      {children}
    </kbd>
  )
}

const MODES = [
  { mode: 'ask', label: 'Ask', hint: 'Ask in plain English', Icon: AiIcon },
  { mode: 'sql', label: 'SQL', hint: 'Run SQL directly', Icon: CaretRightIcon }
] as const

const MODE_TINT: Record<AskMode, string> = {
  ask: 'bg-primary/10 text-primary',
  sql: 'bg-success/10 text-success'
}

const pillClass =
  'flex items-center gap-1.5 whitespace-nowrap rounded px-1.5 py-0.5 text-2xs transition-colors'

/**
 * Which AI answers, and whether it runs on a subscription or a metered key.
 * Always one single-line control: it sits in the titlebar, where a row of
 * per-CLI buttons wrapped and crowded out Ask.
 */
export function ProviderPill() {
  const { provider, label, isSubscription, detected, activate, openSettings } = useAskProvider()
  if (provider) {
    return (
      <button
        type="button"
        onClick={openSettings}
        title="AI settings"
        className={cn(pillClass, 'text-muted-foreground hover:bg-muted hover:text-foreground')}
      >
        <span
          className={cn('size-1.5 rounded-full', isSubscription ? 'bg-success' : 'bg-primary')}
        />
        {label}
        <span className="text-muted-foreground/50">
          {isSubscription ? 'your subscription' : providerNeedsKey(provider) ? 'API key' : 'local'}
        </span>
      </button>
    )
  }
  if (detected && detected.length === 1) {
    const [cli] = detected
    return (
      <button
        type="button"
        onClick={() => void activate(cli.id)}
        title={`Answer with your ${cli.label} subscription`}
        className={cn(pillClass, 'text-primary hover:bg-primary/10')}
      >
        <span className="size-1.5 rounded-full border border-primary" />
        Use {cli.label}
        <span className="text-muted-foreground/50">your subscription</span>
      </button>
    )
  }
  if (detected && detected.length > 1) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={cn(pillClass, 'text-primary hover:bg-primary/10')}>
            <span className="size-1.5 rounded-full border border-primary" />
            Choose AI
            <CaretDownIcon className="size-3 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuLabel className="text-2xs font-normal text-muted-foreground">
            Use your subscription
          </DropdownMenuLabel>
          {detected.map((cli) => (
            <DropdownMenuItem key={cli.id} onSelect={() => void activate(cli.id)}>
              <AiIcon className="size-3.5" />
              {cli.label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={openSettings}>Other providers…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  if (detected === null) {
    return (
      <span className={cn(pillClass, 'text-muted-foreground/60')}>Looking for your AI CLI</span>
    )
  }
  return (
    <button
      type="button"
      onClick={openSettings}
      className={cn(pillClass, 'text-muted-foreground hover:bg-muted hover:text-foreground')}
    >
      Connect an AI
    </button>
  )
}

export const AskComposer = forwardRef<AskComposerHandle, AskComposerProps>(function AskComposer(
  { connectionName, history, thinking, onSubmit },
  ref
) {
  const [text, setText] = useState('')
  const [locked, setLocked] = useState<AskMode | null>(null)
  const [recall, setRecall] = useState(-1)
  const area = useRef<HTMLTextAreaElement>(null)
  const { provider } = useAskProvider()
  const mode: AskMode = locked ?? classifyInput(text) ?? 'ask'
  const blocked = mode === 'ask' && (!provider || thinking)

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    fill: (value, nextMode) => {
      setText(value)
      setLocked(nextMode ?? null)
      requestAnimationFrame(() => area.current?.focus())
    }
  }))

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 240)}px`
  }, [text])

  const submit = (): void => {
    if (!text.trim() || blocked) return
    onSubmit({ mode, text, locked: locked !== null })
    setText('')
    setLocked(null)
    setRecall(-1)
  }

  const recallAt = (index: number): void => {
    setRecall(index)
    const entry = index < 0 ? null : history[history.length - 1 - index]
    setText(entry?.text ?? '')
    setLocked(entry?.locked ? entry.mode : null)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      setLocked(mode === 'ask' ? 'sql' : 'ask')
    } else if (e.key === 'Escape') {
      // Tab is taken by the mode switch, so Escape is the keyboard way out.
      if (locked) setLocked(null)
      else e.currentTarget.blur()
    } else if (e.key === 'ArrowUp' && history.length > 0 && !text.includes('\n')) {
      if (text && recall === -1) return
      e.preventDefault()
      recallAt(Math.min(recall + 1, history.length - 1))
    } else if (e.key === 'ArrowDown' && recall >= 0) {
      e.preventDefault()
      recallAt(recall - 1)
    }
  }

  return (
    <div>
      <div
        className={cn(
          'rounded-lg border bg-card shadow-sm transition-colors dark:shadow-lg dark:shadow-black/20',
          mode === 'sql'
            ? 'border-success/40 focus-within:border-success'
            : 'border-border focus-within:border-primary'
        )}
      >
        <textarea
          ref={area}
          autoFocus
          rows={1}
          value={text}
          spellCheck={mode === 'ask'}
          onChange={(e) => {
            setText(e.target.value)
            setRecall(-1)
          }}
          onKeyDown={onKeyDown}
          placeholder={
            mode === 'sql'
              ? `Type SQL to run on ${connectionName}`
              : `Ask about ${connectionName}, or type SQL`
          }
          aria-label="Ask a question or type SQL"
          className={cn(
            'block max-h-60 min-h-[44px] w-full resize-none bg-transparent px-3 pt-3 text-sm leading-[22px] text-foreground outline-none placeholder:text-muted-foreground/80',
            mode === 'sql' ? 'font-mono' : 'font-sans'
          )}
        />
        <div className="flex items-center gap-2 px-2 pb-2 pt-2">
          <div
            role="group"
            aria-label="What the input does"
            className="flex items-center gap-0.5 rounded-md border border-border p-0.5"
          >
            {MODES.map(({ mode: m, label, hint, Icon }) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                title={`${hint} (Tab switches)`}
                onClick={() => {
                  setLocked(m)
                  area.current?.focus()
                }}
                className={cn(
                  'flex h-6 items-center gap-1.5 rounded px-2 font-mono text-xs transition-colors',
                  mode === m
                    ? cn('font-medium', MODE_TINT[m])
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
          <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
            {!locked && text.trim() && (
              <span>{mode === 'sql' ? 'Looks like SQL' : 'Looks like a question'}</span>
            )}
            <Kbd>⇥</Kbd>
            to switch
          </span>
          {!provider && <ProviderPill />}
          <button
            type="button"
            onClick={submit}
            disabled={!text.trim() || blocked}
            className={cn(
              'ml-auto flex h-7 items-center gap-1.5 rounded-md pl-2.5 pr-2 font-mono text-xs font-medium transition-colors disabled:bg-muted disabled:text-muted-foreground',
              mode === 'sql'
                ? 'bg-success text-success-foreground hover:bg-success/90'
                : 'bg-primary text-primary-foreground hover:bg-primary/90'
            )}
          >
            {mode === 'sql' ? 'Run' : 'Ask'}
            <ReturnKeyIcon className="size-3.5" />
          </button>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-3 px-1 text-2xs text-muted-foreground">
        {blocked && text.trim() ? (
          <span className="text-warning">
            {provider
              ? 'Still answering the last question. SQL runs meanwhile.'
              : 'Connect an AI to ask questions. SQL still runs without one.'}
          </span>
        ) : (
          <>
            <span className="flex items-center gap-1.5">
              <Kbd>↑</Kbd> previous
            </span>
            <span className="flex items-center gap-1.5">
              <span className="flex gap-0.5">
                <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
                <Kbd>T</Kbd>
              </span>
              new ask
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>esc</Kbd> {locked ? 'auto-detect' : 'leave'}
            </span>
          </>
        )}
        <span className="ml-auto truncate">
          AI-written SQL that only reads runs on its own. Writes wait for you.
        </span>
      </div>
    </div>
  )
})
