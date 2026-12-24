import { create } from 'zustand'
import {
  ConnectionConfig,
  ConnectionEnvironment,
  SchemaInfo,
  TableInfo,
  ColumnInfo,
  DatabaseType,
  CustomTypeInfo,
  SequenceInfo,
  MSSQLConnectionOptions,
  SSHConfig,
  SQLiteConnectionOptions,
  SSLConnectionOptions
} from '@shared/index'
import { notify } from './notification-store'

// Helper to format timestamp as relative time
function formatRelativeTime(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000)

  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} minutes ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hours ago`
  return `${Math.floor(seconds / 86400)} days ago`
}

export interface Connection {
  id: string
  name: string
  host: string
  port: number
  database: string
  /** Default schema (PostgreSQL only) — pins search_path and pre-focuses the explorer */
  schema?: string
  user?: string // Optional for MSSQL with Azure AD authentication
  password?: string
  ssl?: boolean
  ssh?: boolean
  dstPort: number
  sshConfig?: SSHConfig
  group?: string
  dbType: DatabaseType
  sslOptions?: SSLConnectionOptions
  mssqlOptions?: MSSQLConnectionOptions
  sqliteOptions?: SQLiteConnectionOptions
  environment?: ConnectionEnvironment
}

export interface ConnectionWithStatus extends Connection {
  isConnected: boolean
  isConnecting: boolean
  error?: string
}

// Re-export shared types for convenience
export type Column = ColumnInfo
export type Table = TableInfo
export type Schema = SchemaInfo

interface ConnectionState {
  // Connection management
  connections: ConnectionWithStatus[]
  activeConnectionId: string | null
  isInitialized: boolean
  /** Whether saved credentials are encrypted at rest; null until the main process answers */
  credentialsEncrypted: boolean | null

  // Schema for active connection
  schemas: Schema[]
  customTypes: CustomTypeInfo[]
  sequences: SequenceInfo[]
  isLoadingSchema: boolean
  schemaError: string | null
  schemaFromCache: boolean
  schemaFetchedAt: number | null
  isRefreshingSchema: boolean // Background refresh in progress

  // Actions
  initializeConnections: () => Promise<void>
  setConnections: (connections: ConnectionWithStatus[]) => void
  addConnection: (connection: Connection) => void
  removeConnection: (id: string) => Promise<void>
  /** Replace the connection list, dropping the active connection if it no longer exists */
  pruneConnections: (connections: ConnectionWithStatus[]) => void
  updateConnection: (id: string, updates: Partial<Connection>) => Promise<void>

  setActiveConnection: (id: string | null) => void
  selectConnection: (id: string | null) => void
  setConnectionStatus: (
    id: string,
    status: Partial<Pick<ConnectionWithStatus, 'isConnected' | 'isConnecting' | 'error'>>
  ) => void

  setSchemas: (schemas: Schema[]) => void
  setLoadingSchema: (loading: boolean) => void
  fetchSchemas: (connectionId?: string, forceRefresh?: boolean) => Promise<void>
  refreshSchemasInBackground: (connectionId?: string) => Promise<void>

  // Multi-window sync
  refreshConnections: () => Promise<void>
  setupConnectionSync: () => () => void

  // Computed
  getActiveConnection: () => ConnectionWithStatus | null
  getEnumValues: (dataType: string) => string[] | undefined
}

// Helper to convert ConnectionConfig to ConnectionWithStatus
const toConnectionWithStatus = (config: ConnectionConfig): ConnectionWithStatus => ({
  ...config,
  // Default to postgresql for backward compatibility with existing connections
  dbType: config.dbType || 'postgresql',
  // Ensure dstPort is set (defaults to port if not specified)
  dstPort: config.dstPort || config.port,
  isConnected: false,
  isConnecting: false
})

// Bumped on every schema fetch so a slow sequences response from an older fetch is ignored.
let sequenceRequestId = 0

const INSECURE_STORAGE_NOTICE_KEY = 'data-peek:insecure-credential-storage-notice-shown'

/**
 * Ask the main process whether connection credentials are encrypted at rest. When OS
 * secure storage is unavailable (e.g. a Linux session without an unlocked keyring) the
 * main process falls back to a plaintext store; surface that once in-app, since users
 * who launch from a desktop launcher never see the terminal log.
 */
async function loadCredentialStorageStatus(): Promise<void> {
  try {
    const result = await window.api.connections.storageStatus()
    if (!result.success || !result.data) return

    const encrypted = result.data.encrypted
    useConnectionStore.setState({ credentialsEncrypted: encrypted })
    if (encrypted) {
      // Re-arm the notice, so losing secure storage later is reported again
      localStorage.removeItem(INSECURE_STORAGE_NOTICE_KEY)
      return
    }

    let alreadyShown = false
    try {
      alreadyShown = localStorage.getItem(INSECURE_STORAGE_NOTICE_KEY) === '1'
      localStorage.setItem(INSECURE_STORAGE_NOTICE_KEY, '1')
    } catch {
      // localStorage unavailable — show the notice rather than silently skipping it
    }
    if (!alreadyShown) {
      notify.warning(
        'Credentials are stored unencrypted',
        'Secure storage (OS keyring) is unavailable on this machine, so connection passwords are saved in plain text. Unlock or set up a keyring and restart data-peek to encrypt them.',
        // Long enough to read, but it can't stay: it covers controls in the corner of the window.
        // The connection dialog keeps saying it for as long as it is true.
        { duration: 15_000 }
      )
    }
  } catch (error) {
    console.error('Failed to check credential storage status:', error)
  }
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  // Initial state
  connections: [],
  activeConnectionId: null,
  isInitialized: false,
  credentialsEncrypted: null,
  schemas: [],
  customTypes: [],
  sequences: [],
  isLoadingSchema: false,
  schemaError: null,
  schemaFromCache: false,
  schemaFetchedAt: null,
  isRefreshingSchema: false,

  // Actions
  initializeConnections: async () => {
    if (get().isInitialized) return

    void loadCredentialStorageStatus()

    try {
      const result = await window.api.connections.list()
      if (result.success && result.data) {
        set({
          connections: result.data.map(toConnectionWithStatus),
          isInitialized: true
        })
      } else {
        console.error('Failed to load connections:', result.error)
        set({ isInitialized: true })
      }
    } catch (error) {
      console.error('Failed to initialize connections:', error)
      set({ isInitialized: true })
    }
  },

  setConnections: (connections) => set({ connections }),

  addConnection: (connection) =>
    set((state) => ({
      connections: [
        ...state.connections,
        {
          ...connection,
          dstPort: connection.dstPort || connection.port,
          isConnected: false,
          isConnecting: false
        }
      ]
    })),

  removeConnection: async (id) => {
    try {
      const result = await window.api.connections.delete(id)
      if (!result.success) {
        notify.error('Could not delete connection', result.error)
        return
      }
      get().pruneConnections(get().connections.filter((c) => c.id !== id))
    } catch (error) {
      notify.error(
        'Could not delete connection',
        error instanceof Error ? error.message : String(error)
      )
    }
  },

  pruneConnections: (connections) => {
    set({ connections })
    // Go through setActiveConnection so schemas and the window title are cleared too.
    const { activeConnectionId } = get()
    if (activeConnectionId && !connections.some((c) => c.id === activeConnectionId)) {
      get().setActiveConnection(null)
    }
  },

  updateConnection: async (id, updates) => {
    const connection = get().connections.find((c) => c.id === id)
    if (!connection) return

    const updated = { ...connection, ...updates }
    try {
      const result = await window.api.connections.update(updated)
      if (result.success) {
        set((state) => ({
          connections: state.connections.map((c) => (c.id === id ? { ...c, ...updates } : c))
        }))
      } else {
        console.error('Failed to update connection:', result.error)
      }
    } catch (error) {
      console.error('Failed to update connection:', error)
    }
  },

  selectConnection: (id) => {
    if (!id) {
      get().setActiveConnection(null)
      return
    }
    get().setConnectionStatus(id, { isConnecting: true, error: undefined })
    get().setActiveConnection(id)
  },

  setActiveConnection: (id) => {
    set({ activeConnectionId: id })

    // Update window title with connection database name
    if (id) {
      const connection = get().connections.find((c) => c.id === id)
      window.api.window.setConnectionInfo(connection?.database || connection?.name || null)
    } else {
      window.api.window.setConnectionInfo(null)
    }

    // Fetch schemas when connection changes
    if (id) {
      get().fetchSchemas(id)
    } else {
      set({
        schemas: [],
        customTypes: [],
        schemaError: null,
        schemaFromCache: false,
        schemaFetchedAt: null
      })
    }
  },

  fetchSchemas: async (connectionId?: string, forceRefresh?: boolean) => {
    const id = connectionId ?? get().activeConnectionId
    if (!id) return

    const connection = get().connections.find((c) => c.id === id)
    if (!connection) return

    const requestId = ++sequenceRequestId

    set({
      isLoadingSchema: true,
      schemas: [],
      customTypes: [],
      sequences: [],
      schemaError: null,
      schemaFromCache: false,
      schemaFetchedAt: null
    })

    try {
      // Fetch schemas (with optional force refresh)
      const schemasResult = await window.api.db.schemas(connection, forceRefresh)

      if (schemasResult.success && schemasResult.data) {
        const { schemas, customTypes, fetchedAt, fromCache, stale, refreshError } =
          schemasResult.data

        set({
          schemas,
          customTypes: customTypes ?? [],
          isLoadingSchema: false,
          schemaError: null,
          schemaFromCache: fromCache ?? false,
          schemaFetchedAt: fetchedAt
        })
        get().setConnectionStatus(id, { isConnecting: false, isConnected: true, error: undefined })

        // Sequences come from a separate call. Only some databases return any,
        // and a failure here should not break the schema explorer.
        window.api.ddl
          .getSequences(connection)
          .then((result) => {
            if (get().activeConnectionId !== id || requestId !== sequenceRequestId) return
            set({ sequences: result.success && result.data ? result.data : [] })
          })
          .catch((error) => {
            console.error('Failed to fetch sequences:', error)
          })

        // If loaded from cache, trigger background refresh
        if (fromCache && !stale) {
          // Small delay to let UI render first
          setTimeout(() => {
            get().refreshSchemasInBackground(id)
          }, 100)
        }

        // Show notification if stale cache was used due to error
        if (stale && refreshError) {
          notify.warning(
            'Using cached schema',
            `Could not refresh: ${refreshError}. Using cached data from ${formatRelativeTime(fetchedAt)}.`
          )
        }
      } else {
        set({
          schemas: [],
          customTypes: [],
          sequences: [],
          isLoadingSchema: false,
          schemaError: schemasResult.error || 'Failed to fetch schemas'
        })
        get().setConnectionStatus(id, {
          isConnecting: false,
          isConnected: false,
          error: schemasResult.error || 'Failed to fetch schemas'
        })
      }
    } catch (error) {
      console.error('Failed to fetch schemas:', error)
      const errMessage = error instanceof Error ? error.message : 'Unknown error'
      set({
        schemas: [],
        customTypes: [],
        sequences: [],
        isLoadingSchema: false,
        schemaError: errMessage
      })
      get().setConnectionStatus(id, {
        isConnecting: false,
        isConnected: false,
        error: errMessage
      })
    }
  },

  refreshSchemasInBackground: async (connectionId?: string) => {
    const id = connectionId ?? get().activeConnectionId
    if (!id) return

    const connection = get().connections.find((c) => c.id === id)
    if (!connection) return

    // Don't refresh if already refreshing or if this isn't the active connection anymore
    if (get().isRefreshingSchema || get().activeConnectionId !== id) return

    set({ isRefreshingSchema: true })

    try {
      const schemasResult = await window.api.db.schemas(connection, true) // Force refresh

      // Only update if this is still the active connection
      if (get().activeConnectionId !== id) {
        set({ isRefreshingSchema: false })
        return
      }

      if (schemasResult.success && schemasResult.data) {
        const { schemas, customTypes, fetchedAt } = schemasResult.data
        const currentSchemas = get().schemas

        // Check if schemas actually changed
        const schemasChanged = JSON.stringify(schemas) !== JSON.stringify(currentSchemas)

        if (schemasChanged) {
          set({
            schemas,
            customTypes: customTypes ?? [],
            schemaFromCache: false,
            schemaFetchedAt: fetchedAt,
            isRefreshingSchema: false
          })

          notify.info('Schema updated', 'Database schema has been refreshed with latest changes.')
        } else {
          set({
            schemaFromCache: false,
            schemaFetchedAt: fetchedAt,
            isRefreshingSchema: false
          })
        }
      } else {
        set({ isRefreshingSchema: false })
      }
    } catch (error) {
      console.error('Failed to refresh schemas in background:', error)
      set({ isRefreshingSchema: false })
    }
  },

  setConnectionStatus: (id, status) =>
    set((state) => ({
      connections: state.connections.map((c) => (c.id === id ? { ...c, ...status } : c))
    })),

  setSchemas: (schemas) => set({ schemas }),
  setLoadingSchema: (loading) => set({ isLoadingSchema: loading }),

  getActiveConnection: () => {
    const state = get()
    return state.connections.find((c) => c.id === state.activeConnectionId) || null
  },

  getEnumValues: (dataType: string) => {
    const state = get()
    // Find enum type by name (could be schema.typename or just typename)
    const enumType = state.customTypes.find(
      (t) => t.type === 'enum' && (t.name === dataType || `${t.schema}.${t.name}` === dataType)
    )
    return enumType?.values
  },

  // Multi-window sync: refresh connections from main process
  refreshConnections: async () => {
    try {
      const result = await window.api.connections.list()
      if (result.success && result.data) {
        const currentConnections = get().connections
        const newConnections = result.data.map((config) => {
          // Preserve connection status from existing connections
          const existing = currentConnections.find((c) => c.id === config.id)
          return {
            ...toConnectionWithStatus(config),
            isConnected: existing?.isConnected ?? false,
            isConnecting: existing?.isConnecting ?? false,
            error: existing?.error
          }
        })
        get().pruneConnections(newConnections)
      }
    } catch (error) {
      console.error('Failed to refresh connections:', error)
    }
  },

  // Set up listener for connection updates from other windows
  setupConnectionSync: () => {
    const cleanup = window.api.connections.onConnectionsUpdated(() => {
      get().refreshConnections()
    })
    return cleanup
  }
}))
