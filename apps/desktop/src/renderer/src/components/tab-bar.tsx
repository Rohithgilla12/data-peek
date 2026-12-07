import { useRef } from 'react'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  horizontalListSortingStrategy
} from '@dnd-kit/sortable'
import { AiIcon, FileCodeIcon, PlusIcon } from '@/components/icons'
import {
  Button,
  cn,
  shortcut,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@data-peek/ui'
import { Tab } from '@/components/tab'
import { useTabStore, useConnectionStore } from '@/stores'

interface TabBarProps {
  className?: string
}

export function TabBar({ className }: TabBarProps) {
  const tabs = useTabStore((s) => s.tabs)
  const activeTabId = useTabStore((s) => s.activeTabId)
  const setActiveTab = useTabStore((s) => s.setActiveTab)
  const createAskTab = useTabStore((s) => s.createAskTab)
  const createQueryTab = useTabStore((s) => s.createQueryTab)
  const closeTab = useTabStore((s) => s.closeTab)
  const closeOtherTabs = useTabStore((s) => s.closeOtherTabs)
  const closeTabsToRight = useTabStore((s) => s.closeTabsToRight)
  const closeAllTabs = useTabStore((s) => s.closeAllTabs)
  const pinTab = useTabStore((s) => s.pinTab)
  const unpinTab = useTabStore((s) => s.unpinTab)
  const reorderTabs = useTabStore((s) => s.reorderTabs)
  const isTabDirty = useTabStore((s) => s.isTabDirty)

  const activeConnectionId = useConnectionStore((s) => s.activeConnectionId)

  // The menu hands focus back to + as it closes, which would steal it from the new tab's
  // input. Opening the tab only once the menu has closed lets the tab keep focus.
  const pendingNewTab = useRef<(() => void) | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8
      }
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates
    })
  )

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const oldIndex = tabs.findIndex((t) => t.id === active.id)
    const newIndex = tabs.findIndex((t) => t.id === over.id)

    // Prevent moving unpinned tabs before pinned tabs
    const pinnedCount = tabs.filter((t) => t.isPinned).length
    if (!tabs[oldIndex].isPinned && newIndex < pinnedCount) {
      return
    }

    // Prevent moving pinned tabs after unpinned tabs
    if (tabs[oldIndex].isPinned && newIndex >= pinnedCount) {
      return
    }

    reorderTabs(oldIndex, newIndex)
  }

  return (
    <div
      className={cn(
        'flex h-9 items-center border-b border-border/40 bg-muted/20 overflow-x-auto overflow-y-hidden [scrollbar-width:none]',
        className
      )}
    >
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={tabs.map((t) => t.id)} strategy={horizontalListSortingStrategy}>
          {tabs.map((tab) => (
            <Tab
              key={tab.id}
              tab={tab}
              isActive={tab.id === activeTabId}
              isDirty={isTabDirty(tab.id)}
              onSelect={() => setActiveTab(tab.id)}
              onClose={() => closeTab(tab.id)}
              onPin={() => pinTab(tab.id)}
              onUnpin={() => unpinTab(tab.id)}
              onCloseOthers={() => closeOtherTabs(tab.id)}
              onCloseToRight={() => closeTabsToRight(tab.id)}
              onCloseAll={closeAllTabs}
            />
          ))}
        </SortableContext>
      </DndContext>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label="New tab"
            className="h-9 w-9 shrink-0 rounded-none border-r border-border/40 hover:bg-muted/50"
          >
            <PlusIcon className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-52"
          onCloseAutoFocus={(event) => {
            const open = pendingNewTab.current
            if (!open) return
            pendingNewTab.current = null
            event.preventDefault()
            open()
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              pendingNewTab.current = () => createAskTab(activeConnectionId)
            }}
          >
            <AiIcon className="text-primary" />
            Ask
            <DropdownMenuShortcut>{shortcut('mod', 'T')}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              pendingNewTab.current = () => createQueryTab(activeConnectionId)
            }}
          >
            <FileCodeIcon className="text-muted-foreground" />
            SQL query
            <DropdownMenuShortcut>{shortcut('mod', 'shift', 'T')}</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
