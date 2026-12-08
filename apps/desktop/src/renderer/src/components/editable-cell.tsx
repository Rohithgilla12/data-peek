import * as React from 'react'
import {
  BracesIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  FileTextIcon,
  MaximizeIcon,
  UndoIcon
} from '@/components/icons'
import {
  Input,
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription
} from '@data-peek/ui'

import { JsonCellEditor } from '@/components/json-cell-value'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'

/**
 * Check if a data type is a text type that could benefit from multiline editing
 */
function isTextType(dataType: string): boolean {
  const lower = dataType.toLowerCase()
  return (
    lower === 'text' ||
    lower === 'longtext' ||
    lower === 'mediumtext' ||
    lower.startsWith('varchar') ||
    lower.startsWith('char') ||
    lower.startsWith('character') ||
    lower.includes('text')
  )
}

/**
 * Text cell editor for multiline text editing
 */
function TextCellEditor({
  value,
  columnName,
  onSave,
  onCancel
}: {
  value: unknown
  columnName?: string
  onSave: (value: unknown) => void
  onCancel: () => void
}) {
  const [editValue, setEditValue] = React.useState(() =>
    value === null || value === undefined ? '' : String(value)
  )
  const { copied, copy } = useCopyToClipboard()

  const handleSave = () => {
    if (editValue === '') {
      onSave(null)
    } else {
      onSave(editValue)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Allow Cmd/Ctrl+Enter to save
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      handleSave()
    }
    // Escape to cancel
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    }
  }

  return (
    <Sheet open={true} onOpenChange={(open) => !open && onCancel()}>
      <SheetContent side="right" className="w-[500px] sm:max-w-[500px] flex flex-col">
        <SheetHeader className="shrink-0">
          <SheetTitle className="flex items-center gap-2">
            <FileTextIcon className="size-4 text-primary" />
            Edit {columnName || 'Text'}
          </SheetTitle>
          <SheetDescription>Edit text content in the editor below</SheetDescription>
        </SheetHeader>

        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {/* Toolbar */}
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 h-7"
              onClick={() => copy(editValue)}
            >
              {copied ? (
                <>
                  <CheckIcon className="size-3 text-success" />
                  Copied!
                </>
              ) : (
                <>
                  <CopyIcon className="size-3" />
                  Copy
                </>
              )}
            </Button>
            <div className="text-xs text-muted-foreground">{editValue.length} characters</div>
            <div className="flex-1" />
            <Button variant="ghost" size="sm" className="h-7" onClick={onCancel}>
              Cancel
            </Button>
            <Button size="sm" className="h-7 gap-1.5" onClick={handleSave}>
              <CheckIcon className="size-3" />
              Save
            </Button>
          </div>

          <div className="text-xs text-muted-foreground">
            Press <kbd className="px-1 py-0.5 bg-muted rounded text-2xs">⌘/Ctrl + Enter</kbd> to
            save
          </div>

          {/* Text Editor */}
          <div className="flex-1 min-h-0 overflow-hidden bg-muted/30 rounded-lg border border-border/50">
            <textarea
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={handleKeyDown}
              className="w-full h-full min-h-[300px] bg-transparent text-sm leading-relaxed resize-none focus:outline-none p-3"
              placeholder="Enter text here..."
              autoFocus
            />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}

interface EditableCellProps {
  value: unknown
  originalValue: unknown
  dataType: string
  isEditing: boolean
  isModified: boolean
  isNewRow?: boolean
  isDeleted?: boolean
  enumValues?: string[]
  columnName?: string
  onStartEdit: () => void
  onSave: (value: unknown) => void
  onCancel: () => void
  onRevert?: () => void
}

/**
 * Integer column types. A plain `includes('int')` also matches `interval` and `point`.
 */
export function isIntegerType(lower: string): boolean {
  return /(^|[^a-z])(u?int\d*|integer|(tiny|small|medium|big)int|(small|big)?serial\d?)\b/.test(
    lower
  )
}

/**
 * Get appropriate input type based on column data type
 */
function getInputType(dataType: string): string {
  const lower = dataType.toLowerCase()
  if (isIntegerType(lower) || lower.includes('numeric') || lower.includes('decimal')) {
    return 'number'
  }
  if (lower.includes('date') && !lower.includes('time')) {
    return 'date'
  }
  if (lower === 'time' || lower === 'timetz') {
    return 'time'
  }
  return 'text'
}

/**
 * Parse input value to appropriate type
 */
export function parseValue(value: string, dataType: string): unknown {
  if (value === '' || value === 'NULL') return null

  const lower = dataType.toLowerCase()

  // Numbers. Values a JS number can't hold exactly (bigint past 2^53, numeric/decimal)
  // stay text; the database casts them.
  if (isIntegerType(lower)) {
    if (!/^[+-]?\d+$/.test(value.trim())) return value
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) ? parsed : value
  }
  if (lower.includes('numeric') || lower.includes('decimal')) {
    return value
  }
  if (lower.includes('float') || lower.includes('double') || lower.includes('real')) {
    const parsed = parseFloat(value)
    return isNaN(parsed) ? value : parsed
  }

  // Booleans
  if (lower === 'boolean' || lower === 'bool') {
    const lowVal = value.toLowerCase()
    if (lowVal === 'true' || lowVal === 't' || lowVal === '1') return true
    if (lowVal === 'false' || lowVal === 'f' || lowVal === '0') return false
    return value
  }

  // JSON
  if (lower.includes('json')) {
    try {
      return JSON.parse(value)
    } catch {
      return value
    }
  }

  return value
}

/**
 * Format value for display in input
 */
function formatForInput(value: unknown, dataType: string): string {
  if (value === null || value === undefined) return ''

  const lower = dataType.toLowerCase()

  if (lower.includes('json') && typeof value === 'object') {
    return JSON.stringify(value)
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false'
  }

  return String(value)
}

export function EditableCell({
  value,
  originalValue,
  dataType,
  isEditing,
  isModified,
  isNewRow = false,
  isDeleted = false,
  enumValues,
  columnName,
  onStartEdit,
  onSave,
  onCancel,
  onRevert
}: EditableCellProps) {
  const [editValue, setEditValue] = React.useState('')
  const [isJsonEditorOpen, setIsJsonEditorOpen] = React.useState(false)
  const [isTextEditorOpen, setIsTextEditorOpen] = React.useState(false)
  const [justSaved, setJustSaved] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const wasEditingRef = React.useRef(false)

  // Detect when cell transitions from editing to not-editing (save)
  React.useEffect(() => {
    if (wasEditingRef.current && !isEditing && isModified) {
      setJustSaved(true)
      const timer = setTimeout(() => setJustSaved(false), 500)
      return () => clearTimeout(timer)
    }
    wasEditingRef.current = isEditing
    return undefined
  }, [isEditing, isModified])

  const isJson = dataType.toLowerCase().includes('json')
  const isText = isTextType(dataType)
  const valueStr = value === null || value === undefined ? '' : String(value)
  // Open text editor for text columns with long content or multiline content
  const shouldUseTextEditor = isText && (valueStr.length > 100 || valueStr.includes('\n'))

  // Initialize edit value when entering edit mode
  React.useEffect(() => {
    if (isEditing) {
      // For JSON fields, open the JSON editor instead
      if (isJson) {
        setIsJsonEditorOpen(true)
        return
      }
      // For text fields with long content, open text editor
      if (shouldUseTextEditor) {
        setIsTextEditorOpen(true)
        return
      }
      setEditValue(formatForInput(value, dataType))
      // Focus input after render
      const timer = setTimeout(() => inputRef.current?.focus(), 0)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [isEditing, value, dataType, isJson, shouldUseTextEditor])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      onSave(parseValue(editValue, dataType))
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Tab') {
      // Tab should save and move to next cell (handled by parent)
      onSave(parseValue(editValue, dataType))
    }
  }

  const handleBlur = () => {
    // Save on blur (clicking outside)
    onSave(parseValue(editValue, dataType))
  }

  // Editing state
  if (isEditing) {
    const inputType = getInputType(dataType)
    const isBoolean = dataType.toLowerCase() === 'boolean' || dataType.toLowerCase() === 'bool'
    const isEnum = Array.isArray(enumValues) && enumValues.length > 0

    // JSON editing uses a sheet editor
    if (isJson && isJsonEditorOpen) {
      return (
        <>
          <div className="flex items-center gap-1.5 text-warning">
            <BracesIcon className="size-3.5" />
            <span className="text-xs">Editing...</span>
          </div>
          <JsonCellEditor
            value={value}
            columnName={columnName}
            onSave={(newValue) => {
              setIsJsonEditorOpen(false)
              onSave(newValue)
            }}
            onCancel={() => {
              setIsJsonEditorOpen(false)
              onCancel()
            }}
          />
        </>
      )
    }

    // Text editing uses a sheet editor for long/multiline content
    if (isTextEditorOpen) {
      return (
        <>
          <div className="flex items-center gap-1.5 text-primary">
            <FileTextIcon className="size-3.5" />
            <span className="text-xs">Editing...</span>
          </div>
          <TextCellEditor
            value={value}
            columnName={columnName}
            onSave={(newValue) => {
              setIsTextEditorOpen(false)
              onSave(newValue)
            }}
            onCancel={() => {
              setIsTextEditorOpen(false)
              onCancel()
            }}
          />
        </>
      )
    }

    return (
      <div className="flex items-center gap-1 -mx-1">
        {isBoolean ? (
          <select
            ref={inputRef as unknown as React.RefObject<HTMLSelectElement>}
            aria-label="Edit value"
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            className="h-7 text-xs px-2 bg-background border border-primary/50 rounded focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="">NULL</option>
            <option value="true">true</option>
            <option value="false">false</option>
          </select>
        ) : isEnum ? (
          <select
            ref={inputRef as unknown as React.RefObject<HTMLSelectElement>}
            aria-label="Edit value"
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            className="h-7 text-xs px-2 bg-background border border-primary/50 rounded focus:outline-none focus:ring-1 focus:ring-primary min-w-[100px]"
          >
            <option value="">NULL</option>
            {enumValues.map((enumVal) => (
              <option key={enumVal} value={enumVal}>
                {enumVal}
              </option>
            ))}
          </select>
        ) : (
          <Input
            data-testid="editable-cell-input"
            ref={inputRef}
            type={inputType}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            placeholder="NULL"
            className="h-7 text-xs px-2 min-w-[100px] max-w-[300px] bg-background border-primary/50 focus-visible:ring-1 focus-visible:ring-primary"
          />
        )}
        <div className="flex items-center gap-0.5">
          {/* Expand button for text columns */}
          {isText && !isEnum && !isBoolean && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 text-primary hover:text-primary hover:bg-primary/10"
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setIsTextEditorOpen(true)
                  }}
                  onMouseDown={(e) => e.preventDefault()} // Prevent blur
                >
                  <MaximizeIcon className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">
                <p className="text-xs">Expand to multiline editor</p>
              </TooltipContent>
            </Tooltip>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-success hover:text-success hover:bg-success/10"
            onClick={() => onSave(parseValue(editValue, dataType))}
          >
            <CheckIcon className="size-3" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-destructive hover:text-destructive hover:bg-destructive/10"
            onClick={onCancel}
          >
            <CloseIcon className="size-3" />
          </Button>
        </div>
      </div>
    )
  }

  // Display state
  const displayValue =
    value === null || value === undefined
      ? 'NULL'
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value)

  const isNull = value === null || value === undefined

  return (
    <TooltipProvider>
      <div
        className={cn(
          'group relative flex items-center gap-1 min-h-[28px] rounded',
          isDeleted && 'opacity-50',
          justSaved && 'animate-cell-save'
        )}
      >
        {/* Modified indicator - amber left border */}
        {isModified && !isNewRow && !isDeleted && (
          <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-warning rounded-full" />
        )}
        {/* New row indicator - green left border */}
        {isNewRow && (
          <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-success rounded-full" />
        )}
        {/* Deleted indicator - red left border */}
        {isDeleted && (
          <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-destructive rounded-full" />
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={onStartEdit}
              disabled={isDeleted}
              className={cn(
                'text-left truncate max-w-[300px] px-1.5 py-0.5 rounded transition-colors cursor-text',
                !isDeleted && 'hover:bg-accent/50',
                isNull && 'text-muted-foreground/50 italic',
                isModified && !isNewRow && 'bg-warning/10',
                isNewRow && 'bg-success/10',
                isDeleted && 'line-through text-muted-foreground cursor-not-allowed'
              )}
            >
              {displayValue}
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-md">
            <div className="space-y-1">
              <p className="text-xs font-mono break-all">{displayValue}</p>
              {isModified && !isNewRow && (
                <p className="text-2xs text-muted-foreground">
                  Original: {formatForInput(originalValue, dataType) || 'NULL'}
                </p>
              )}
              {!isDeleted && <p className="text-2xs text-muted-foreground">Click to edit</p>}
            </div>
          </TooltipContent>
        </Tooltip>

        {/* Revert button for modified cells */}
        {isModified && onRevert && !isDeleted && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-5 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-foreground"
                onClick={onRevert}
              >
                <UndoIcon className="size-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              <p className="text-xs">Revert to original</p>
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </TooltipProvider>
  )
}
