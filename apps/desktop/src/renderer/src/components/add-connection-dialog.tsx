import { useState, useEffect, useRef } from 'react'
import {
  CaretDownIcon,
  DatabaseIcon,
  ErrorIcon,
  EyeIcon,
  EyeSlashIcon,
  FolderOpenIcon,
  LinkIcon,
  SlidersIcon,
  SpinnerIcon,
  SuccessIcon
} from '@/components/icons'
import {
  Button,
  Input,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@data-peek/ui'

import { useConnectionStore, type Connection } from '@/stores'
import { DB_DEFAULTS, parseConnectionString } from '@/lib/connection-string-parser'
import { PostgreSQLIcon, MySQLIcon, MSSQLIcon, ClickHouseIcon, SQLiteIcon } from './database-icons'
import { SSHConfigSection } from './ssh-config-section'
import type { SSHConfig, SSLConnectionOptions } from '@shared/index'
import { DB_TYPE_LABELS, type DatabaseType } from '@shared/index'
import type { ConnectionEnvironment, EnvironmentPreset } from '@shared/index'
import { ENVIRONMENT_PRESETS, CUSTOM_COLOR_PALETTE } from '@/lib/environment'

interface AddConnectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connection?: Connection | null
}

type InputMode = 'manual' | 'connection-string'

const DB_TYPE_OPTIONS: { type: DatabaseType; Icon: typeof PostgreSQLIcon; beta?: true }[] = [
  { type: 'postgresql', Icon: PostgreSQLIcon },
  { type: 'mysql', Icon: MySQLIcon },
  { type: 'mssql', Icon: MSSQLIcon },
  { type: 'sqlite', Icon: SQLiteIcon },
  { type: 'clickhouse', Icon: ClickHouseIcon, beta: true }
]

export function AddConnectionDialog({
  open,
  onOpenChange,
  connection: editConnection
}: AddConnectionDialogProps) {
  const addConnection = useConnectionStore((s) => s.addConnection)
  const updateConnection = useConnectionStore((s) => s.updateConnection)
  const selectConnection = useConnectionStore((s) => s.selectConnection)
  const credentialsEncrypted = useConnectionStore((s) => s.credentialsEncrypted)
  const isEditMode = !!editConnection

  // One id per dialog session rather than one per getConnectionConfig() call. The main
  // process pools by connection id, so minting a fresh id on every Test Connection click
  // left an orphaned pool behind each time.
  const draftIdRef = useRef(crypto.randomUUID())
  useEffect(() => {
    if (open && !editConnection) draftIdRef.current = crypto.randomUUID()
  }, [open, editConnection])

  const [dbType, setDbType] = useState<DatabaseType>('postgresql')
  const [inputMode, setInputMode] = useState<InputMode>('manual')
  const [connectionString, setConnectionString] = useState('')
  const [parseError, setParseError] = useState<string | null>(null)

  const [name, setName] = useState('')
  const [host, setHost] = useState('localhost')
  const [port, setPort] = useState('5432')
  const [database, setDatabase] = useState(DB_DEFAULTS.postgresql.database)
  const [schema, setSchema] = useState('')
  const [user, setUser] = useState('postgres')
  const [password, setPassword] = useState('')
  const [ssl, setSsl] = useState(false)
  const [ssh, setSsh] = useState(false)
  const [showDatabasePassword, setShowDatabasePassword] = useState(false)
  const [environment, setEnvironment] = useState<ConnectionEnvironment | undefined>(undefined)
  const [showCustomEnv, setShowCustomEnv] = useState(false)
  const [customEnvLabel, setCustomEnvLabel] = useState('')
  const [customEnvColor, setCustomEnvColor] = useState(CUSTOM_COLOR_PALETTE[0])

  const handleDatabasePasswordToggle = () => {
    setShowDatabasePassword(!showDatabasePassword)
  }

  const [sshConfig, setSshConfig] = useState<SSHConfig>({
    host: '',
    port: 22,
    user: '',
    authMethod: 'Password',
    password: '',
    privateKeyPath: '',
    passphrase: ''
  })

  const [sslOptions, setSslOptions] = useState<SSLConnectionOptions>({
    rejectUnauthorized: false
  })

  const [mssqlOptions, setMssqlOptions] = useState<
    import('@shared/index').MSSQLConnectionOptions | undefined
  >(undefined)
  const [mssqlAdvancedOpen, setMssqlAdvancedOpen] = useState(false)

  const [isTesting, setIsTesting] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [testResult, setTestResult] = useState<'success' | 'error' | null>(null)
  const [testError, setTestError] = useState<string | null>(null)
  const testResultRef = useRef<HTMLDivElement>(null)
  // Bumped on every close, so a Test Connection still in flight from a dismissed
  // dialog cannot write its result into the next one.
  const dialogSessionRef = useRef(0)

  // Populate form when editing
  useEffect(() => {
    if (editConnection && open) {
      setDbType(editConnection.dbType || 'postgresql')
      setName(editConnection.name)
      setHost(editConnection.host)
      setPort(String(editConnection.port))
      setDatabase(editConnection.database)
      setSchema(editConnection.schema || '')
      setUser(editConnection.user || '')
      setPassword(editConnection.password || '')
      setSsl(editConnection.ssl || false)
      setSslOptions(editConnection.sslOptions || { rejectUnauthorized: false })
      setSsh(editConnection.ssh || false)
      setMssqlOptions(editConnection.mssqlOptions)

      if (editConnection.ssh && editConnection.sshConfig) {
        setSshConfig({
          host: editConnection.sshConfig.host || '',
          port: editConnection.sshConfig.port || 22,
          user: editConnection.sshConfig.user || '',
          authMethod:
            editConnection.sshConfig.authMethod ||
            (editConnection.sshConfig.privateKeyPath ? 'Public Key' : 'Password'),
          password: editConnection.sshConfig.password || '',
          privateKeyPath: editConnection.sshConfig.privateKeyPath || '',
          passphrase: editConnection.sshConfig.passphrase || ''
        })
      } else {
        setSshConfig({
          host: '',
          port: 22,
          user: '',
          authMethod: 'Password',
          password: '',
          privateKeyPath: '',
          passphrase: ''
        })
      }

      setInputMode('manual')
      setConnectionString('')
      setParseError(null)
      setTestResult(null)
      setTestError(null)

      setEnvironment(editConnection.environment)
      if (editConnection.environment?.preset === 'custom') {
        setShowCustomEnv(true)
        setCustomEnvLabel(editConnection.environment.customLabel)
        setCustomEnvColor(editConnection.environment.customColor)
      } else {
        setShowCustomEnv(false)
        setCustomEnvLabel('')
        setCustomEnvColor(CUSTOM_COLOR_PALETTE[0])
      }
    }
  }, [editConnection, open])

  const handleDbTypeChange = (newType: DatabaseType) => {
    setDbType(newType)
    const defaults = DB_DEFAULTS[newType]
    setPort(defaults.port)
    // Only set default user if not MSSQL with ActiveDirectoryIntegrated
    if (newType === 'mssql' && mssqlOptions?.authentication === 'ActiveDirectoryIntegrated') {
      setUser('')
    } else {
      setUser(defaults.user)
    }
    setDatabase(defaults.database)
    // Clear MSSQL options when switching away from MSSQL
    if (newType !== 'mssql') {
      setMssqlOptions(undefined)
    }
    // Default schema is a PostgreSQL-only concept
    if (newType !== 'postgresql') {
      setSchema('')
    }
    // SQLite doesn't support SSH/SSL, and doesn't use connection strings
    if (newType === 'sqlite') {
      setSsh(false)
      setSsl(false)
      setInputMode('manual')
      setHost('')
    }
    // Clear connection string when switching types
    setConnectionString('')
    setParseError(null)
    setTestResult(null)
    setTestError(null)
  }

  const handleConnectionStringChange = (value: string) => {
    setConnectionString(value)
    setParseError(null)

    if (!value.trim()) {
      return
    }

    const parsed = parseConnectionString(value, dbType)
    if (parsed) {
      setHost(parsed.host)
      setPort(parsed.port)
      setDatabase(parsed.database)
      setSchema(parsed.schema || '')
      setUser(parsed.user)
      setPassword(parsed.password)
      setSsl(parsed.ssl)
      if (parsed.mssqlOptions) {
        setMssqlOptions(parsed.mssqlOptions)
      } else {
        setMssqlOptions(undefined)
      }
    } else {
      let expectedFormat: string
      if (dbType === 'mysql') {
        expectedFormat = 'mysql://user:password@host:3306/database'
      } else if (dbType === 'clickhouse') {
        expectedFormat = 'clickhouse://user:password@host:8123/database'
      } else if (dbType === 'mssql') {
        expectedFormat =
          'sqlserver://host:1433;database=name;authentication=...;encrypt=True;trustServerCertificate=true'
      } else {
        expectedFormat = 'postgresql://user:password@host:5432/database'
      }
      setParseError(`Invalid connection string format. Expected: ${expectedFormat}`)
    }
  }

  const resetForm = () => {
    setDbType('postgresql')
    setInputMode('manual')
    setConnectionString('')
    setParseError(null)
    setName('')
    setHost('localhost')
    setPort('5432')
    setDatabase(DB_DEFAULTS.postgresql.database)
    setSchema('')
    setUser('postgres')
    setPassword('')
    setSsl(false)
    // Matches the initial state and the edit-mode fallback: strict verification is
    // opt-in, because most managed Postgres serves a private-CA cert that fails it.
    setSslOptions({ rejectUnauthorized: false })
    setSsh(false)
    setSshConfig({
      host: '',
      port: 22,
      user: '',
      authMethod: 'Password',
      password: '',
      privateKeyPath: '',
      passphrase: ''
    })
    setMssqlOptions(undefined)
    setTestResult(null)
    setTestError(null)
    setEnvironment(undefined)
    setShowCustomEnv(false)
    setCustomEnvLabel('')
    setCustomEnvColor(CUSTOM_COLOR_PALETTE[0])
  }

  const handleClose = () => {
    dialogSessionRef.current += 1
    setIsTesting(false)
    resetForm()
    onOpenChange(false)
  }

  const getConnectionConfig = () => {
    // For ActiveDirectoryIntegrated, user/password are not needed
    const isActiveDirectoryIntegrated =
      dbType === 'mssql' && mssqlOptions?.authentication === 'ActiveDirectoryIntegrated'

    const sshConfigForConnection = ssh
      ? {
          host: sshConfig.host,
          port: sshConfig.port,
          user: sshConfig.user,
          authMethod: sshConfig.authMethod,
          password: sshConfig.password,
          privateKeyPath: sshConfig.privateKeyPath,
          passphrase: sshConfig.passphrase
        }
      : undefined

    return {
      id: editConnection?.id || draftIdRef.current,
      name: name || (dbType === 'sqlite' ? database : `${host}/${database}`),
      host,
      port: parseInt(port, 10) || 0,
      database,
      ...(dbType === 'postgresql' && schema.trim() && { schema: schema.trim() }),
      user: isActiveDirectoryIntegrated ? undefined : user,
      password: isActiveDirectoryIntegrated ? undefined : password || undefined,
      ssl,
      dbType,
      ssh,
      dstPort: parseInt(port, 10) || 0,
      sshConfig: sshConfigForConnection,
      ...(ssl && { sslOptions }),
      ...(dbType === 'mssql' && mssqlOptions && { mssqlOptions }),
      ...(environment && { environment })
    }
  }

  const handleEnvironmentSelect = (preset: EnvironmentPreset) => {
    if (environment?.preset === preset) {
      setEnvironment(undefined)
    } else {
      setEnvironment({ preset })
      setShowCustomEnv(false)
    }
  }

  const handleCustomEnvironment = () => {
    if (showCustomEnv && environment?.preset === 'custom') {
      setShowCustomEnv(false)
      setEnvironment(undefined)
    } else {
      setShowCustomEnv(true)
      setEnvironment({
        preset: 'custom',
        customLabel: customEnvLabel || 'CUSTOM',
        customColor: customEnvColor
      })
    }
  }

  const handleCustomLabelChange = (value: string) => {
    const label = value.slice(0, 10).toUpperCase()
    setCustomEnvLabel(label)
    setEnvironment({
      preset: 'custom',
      customLabel: label || 'CUSTOM',
      customColor: customEnvColor
    })
  }

  const handleCustomColorChange = (color: string) => {
    setCustomEnvColor(color)
    setEnvironment({
      preset: 'custom',
      customLabel: customEnvLabel || 'CUSTOM',
      customColor: color
    })
  }

  const handleTestConnection = async () => {
    const session = dialogSessionRef.current
    setIsTesting(true)
    setTestResult(null)
    setTestError(null)

    try {
      const config = getConnectionConfig()
      const result = await window.api.db.connect(config)
      if (session !== dialogSessionRef.current) return

      if (result.success) {
        setTestResult('success')
      } else {
        setTestResult('error')
        setTestError(result.error || 'Connection failed')
      }
      setTimeout(() => {
        testResultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 100)
    } catch (error) {
      if (session !== dialogSessionRef.current) return
      setTestResult('error')
      setTestError(error instanceof Error ? error.message : 'Unknown error')

      setTimeout(() => {
        testResultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 100)
    } finally {
      if (session === dialogSessionRef.current) setIsTesting(false)
    }
  }

  const handleSave = async () => {
    setIsSaving(true)

    try {
      const config = getConnectionConfig()

      if (isEditMode) {
        // Update existing connection
        await updateConnection(config.id, config)
        handleClose()
      } else {
        // Save new connection to persistent storage
        const result = await window.api.connections.add(config)

        if (result.success && result.data) {
          // Add to local store
          addConnection(result.data)

          // Auto-switch to the new connection
          selectConnection(result.data.id)

          handleClose()
        } else {
          setTestResult('error')
          setTestError(result.error || 'Failed to save connection')
        }
      }
    } catch (error) {
      setTestResult('error')
      setTestError(error instanceof Error ? error.message : 'Unknown error')

      setTimeout(() => {
        testResultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 100)
    } finally {
      setIsSaving(false)
    }
  }

  // Check if user is required based on database type and authentication
  const isUserRequired =
    dbType !== 'mssql' || mssqlOptions?.authentication !== 'ActiveDirectoryIntegrated'

  const isSSHValid = () => {
    if (!ssh) return true

    const hasBasicSSH = sshConfig.host && sshConfig.port && sshConfig.user
    if (!hasBasicSSH) return false

    if (sshConfig.authMethod === 'Password') {
      return !!sshConfig.password
    } else {
      return !!sshConfig.privateKeyPath
    }
  }

  const isSqliteValid = () => {
    // Local SQLite only needs the database path
    return !!database
  }

  const isValid =
    dbType === 'sqlite'
      ? isSqliteValid()
      : inputMode === 'connection-string'
        ? connectionString &&
          !parseError &&
          host &&
          port &&
          database &&
          (isUserRequired ? user : true) &&
          isSSHValid()
        : host && port && database && (isUserRequired ? user : true) && isSSHValid()

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true)
        else if (!isSaving) handleClose()
      }}
    >
      <DialogContent
        data-testid="connection-dialog"
        className="flex h-[min(680px,88vh)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
      >
        <DialogHeader className="border-b px-5 py-4 text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <DatabaseIcon className="size-4" />
            {isEditMode ? 'Edit Connection' : 'Add Connection'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isEditMode
              ? credentialsEncrypted === false
                ? 'Update your database connection settings. Secure storage is unavailable on this device, so your credentials are stored unencrypted.'
                : 'Update your database connection settings.'
              : credentialsEncrypted === false
                ? 'Add a new database connection. Secure storage is unavailable on this device, so your credentials will be stored unencrypted.'
                : 'Add a new database connection. Your credentials are stored securely on your device.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 grid-cols-[176px_1fr]">
          <nav
            aria-label="Database type"
            className="flex flex-col gap-0.5 border-r bg-muted/50 p-2"
          >
            {DB_TYPE_OPTIONS.map(({ type, Icon, beta }) => (
              <button
                key={type}
                type="button"
                aria-pressed={dbType === type}
                onClick={() => handleDbTypeChange(type)}
                className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.98] ${
                  dbType === type
                    ? 'bg-background font-medium text-foreground shadow-sm ring-1 ring-border'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="size-4 shrink-0" />
                {DB_TYPE_LABELS[type]}
                {beta && (
                  <span className="ml-auto rounded border px-1 font-mono text-2xs uppercase tracking-wide text-muted-foreground">
                    Beta
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4">
            {/* Input Mode Toggle - hidden for SQLite */}
            {dbType !== 'sqlite' && (
              <div className="flex rounded-lg border bg-muted p-1">
                <button
                  type="button"
                  onClick={() => setInputMode('manual')}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    inputMode === 'manual'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <SlidersIcon className="size-4" />
                  Manual
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('connection-string')}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    inputMode === 'connection-string'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <LinkIcon className="size-4" />
                  Connection String
                </button>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <label htmlFor="name" className="text-sm font-medium">
                Connection Name
              </label>
              <Input
                id="name"
                placeholder="My Database"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <p className="font-sans text-xs text-muted-foreground">
                Optional. Defaults to host/database if empty.
              </p>
            </div>

            {/* Environment Tag */}
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">Environment</span>
              <p className="font-sans text-xs text-muted-foreground">
                Optional. Adds a visual indicator to help identify this connection.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(ENVIRONMENT_PRESETS) as EnvironmentPreset[]).map((preset) => {
                  const { label, color } = ENVIRONMENT_PRESETS[preset]
                  const isSelected = environment?.preset === preset
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleEnvironmentSelect(preset)}
                      className="rounded px-2.5 py-1 text-xs font-semibold uppercase tracking-wide font-mono transition-colors border"
                      style={
                        isSelected
                          ? {
                              backgroundColor: `color-mix(in oklch, ${color} 15%, transparent)`,
                              borderColor: `color-mix(in oklch, ${color} 30%, transparent)`,
                              color: color
                            }
                          : {
                              backgroundColor: 'transparent',
                              borderColor: 'var(--border)',
                              color: 'var(--muted-foreground)'
                            }
                      }
                    >
                      {label}
                    </button>
                  )
                })}
                <button
                  type="button"
                  onClick={handleCustomEnvironment}
                  className="rounded px-2.5 py-1 text-xs font-semibold uppercase tracking-wide font-mono transition-colors border"
                  style={
                    showCustomEnv
                      ? {
                          backgroundColor: `color-mix(in oklch, ${customEnvColor} 15%, transparent)`,
                          borderColor: `color-mix(in oklch, ${customEnvColor} 30%, transparent)`,
                          color: customEnvColor
                        }
                      : {
                          backgroundColor: 'transparent',
                          borderColor: 'var(--border)',
                          color: 'var(--muted-foreground)'
                        }
                  }
                >
                  Custom
                </button>
              </div>

              {showCustomEnv && (
                <div className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="custom-env-label" className="text-xs font-medium">
                      Label
                    </label>
                    <Input
                      id="custom-env-label"
                      value={customEnvLabel}
                      onChange={(e) => handleCustomLabelChange(e.target.value)}
                      placeholder="CUSTOM"
                      maxLength={10}
                      className="font-mono text-xs uppercase h-8"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium">Color</span>
                    <div className="flex gap-1.5">
                      {CUSTOM_COLOR_PALETTE.map((color) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => handleCustomColorChange(color)}
                          className="size-6 rounded-full border-2 transition-transform hover:scale-110"
                          style={{
                            backgroundColor: color,
                            borderColor:
                              customEnvColor === color ? 'var(--foreground)' : 'transparent'
                          }}
                          title={color}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* SQLite-specific form */}
            {dbType === 'sqlite' ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <label htmlFor="database" className="text-sm font-medium">
                    Database File Path
                  </label>
                  <div className="flex gap-2">
                    <Input
                      id="database"
                      placeholder="/path/to/database.db or :memory:"
                      value={database}
                      onChange={(e) => setDatabase(e.target.value)}
                      className="font-mono text-sm flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={async () => {
                        const filePath = await window.api.files.openFilePicker()
                        if (filePath) {
                          setDatabase(filePath)
                        }
                      }}
                      title="Browse for SQLite database file"
                    >
                      <FolderOpenIcon className="size-4" />
                    </Button>
                  </div>
                  <p className="font-sans text-xs text-muted-foreground">
                    Enter the path to your SQLite database file, or use :memory: for an in-memory
                    database.
                  </p>
                </div>
                <div className="rounded-md bg-muted/50 border border-border/50 px-3 py-2">
                  <p className="font-sans text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      Turso / libSQL support coming soon.
                    </span>{' '}
                    We&apos;re working on resolving some native module issues.
                  </p>
                </div>
              </div>
            ) : inputMode === 'connection-string' ? (
              <div className="flex flex-col gap-2">
                <label htmlFor="connection-string" className="text-sm font-medium">
                  Connection String
                </label>
                <Input
                  id="connection-string"
                  placeholder={
                    dbType === 'mysql'
                      ? 'mysql://user:password@host:3306/database'
                      : dbType === 'mssql'
                        ? 'mssql://user:password@host:1433/database'
                        : dbType === 'clickhouse'
                          ? 'clickhouse://user:password@host:8123/database'
                          : 'postgresql://user:password@host:5432/database'
                  }
                  value={connectionString}
                  onChange={(e) => handleConnectionStringChange(e.target.value)}
                  className="font-mono text-sm"
                />
                <p className="font-sans text-xs text-muted-foreground">
                  Format:{' '}
                  {dbType === 'mysql'
                    ? 'mysql://user:password@host:port/database'
                    : dbType === 'mssql'
                      ? 'sqlserver://host:port;database=name;encrypt=false;trustServerCertificate=true'
                      : dbType === 'clickhouse'
                        ? 'clickhouse://user:password@host:port/database (clickhouses:// or ?secure=1 for HTTPS)'
                        : 'postgresql://user:password@host:port/database'}
                </p>
                {parseError && <p className="text-xs text-destructive">{parseError}</p>}
                {connectionString && !parseError && (
                  <div className="rounded-md bg-muted p-3 text-xs">
                    <p className="font-medium mb-1">Parsed values:</p>
                    <div className="grid grid-cols-2 gap-1 text-muted-foreground">
                      <span>Host:</span>
                      <span className="font-mono">{host}</span>
                      <span>Port:</span>
                      <span className="font-mono">{port}</span>
                      <span>Database:</span>
                      <span className="font-mono">{database}</span>
                      {dbType === 'postgresql' && schema && (
                        <>
                          <span>Default schema:</span>
                          <span className="font-mono">{schema}</span>
                        </>
                      )}
                      <span>User:</span>
                      <span className="font-mono">{user}</span>
                      <span>Password:</span>
                      <span className="font-mono">{password ? '••••••••' : '(none)'}</span>
                      <span>SSL:</span>
                      <span className="font-mono">{ssl ? 'Yes' : 'No'}</span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-[1fr_7rem] gap-3">
                  <div className="flex flex-col gap-2">
                    <label htmlFor="host" className="text-sm font-medium">
                      Host
                    </label>
                    <Input
                      id="host"
                      placeholder="localhost"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <label htmlFor="port" className="text-sm font-medium">
                      Port
                    </label>
                    <Input
                      id="port"
                      type="number"
                      placeholder="5432"
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <label htmlFor="database" className="text-sm font-medium">
                    Database
                  </label>
                  <Input
                    id="database"
                    placeholder="postgres"
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                  />
                </div>

                {dbType === 'postgresql' && (
                  <div className="flex flex-col gap-2">
                    <label htmlFor="schema" className="text-sm font-medium">
                      Default Schema
                      <span className="text-xs text-muted-foreground font-normal ml-1">
                        (optional)
                      </span>
                    </label>
                    <Input
                      id="schema"
                      placeholder="public"
                      value={schema}
                      onChange={(e) => setSchema(e.target.value)}
                    />
                    <p className="font-sans text-xs text-muted-foreground">
                      Sets <code className="font-mono">search_path</code> so unqualified table names
                      resolve here, and focuses the sidebar on this schema. Comma-separate for a
                      fallback chain (e.g. <code className="font-mono">bbl, public</code>). Leave
                      empty to use the server default.
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-2">
                    <label htmlFor="user" className="text-sm font-medium">
                      Username
                      {dbType === 'mssql' &&
                        mssqlOptions?.authentication === 'ActiveDirectoryIntegrated' && (
                          <span className="text-xs text-muted-foreground font-normal ml-1">
                            (optional for Active Directory Integrated)
                          </span>
                        )}
                    </label>
                    <Input
                      id="user"
                      placeholder={
                        dbType === 'mssql' &&
                        mssqlOptions?.authentication === 'ActiveDirectoryIntegrated'
                          ? 'Not required for Active Directory Integrated'
                          : dbType === 'mssql'
                            ? 'sa'
                            : 'postgres'
                      }
                      value={user}
                      onChange={(e) => setUser(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <label htmlFor="password" className="text-sm font-medium">
                      Password
                    </label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="password"
                        type={showDatabasePassword ? 'text' : 'password'}
                        placeholder="••••••••"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleDatabasePasswordToggle}
                        className="px-3"
                        title={showDatabasePassword ? 'Hide password' : 'Show password'}
                      >
                        {showDatabasePassword ? <EyeSlashIcon /> : <EyeIcon />}
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3">
                  <div className="flex space-x-4">
                    <div className="flex items-center gap-2">
                      <input
                        id="ssl"
                        type="checkbox"
                        checked={ssl}
                        onChange={(e) => setSsl(e.target.checked)}
                        className="size-4 rounded border-input"
                      />
                      <label htmlFor="ssl" className="text-sm font-medium">
                        {dbType === 'clickhouse' ? 'Use HTTPS' : 'Use SSL'}
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        id="ssh"
                        type="checkbox"
                        checked={ssh}
                        onChange={() => setSsh(!ssh)}
                        className="size-4 rounded border-input"
                      />
                      <label htmlFor="ssh" className="text-sm font-medium">
                        Use SSH
                      </label>
                    </div>
                  </div>

                  {ssl && dbType !== 'mssql' && (
                    <div className="ml-6 flex flex-col gap-3 rounded-md border bg-muted/30 p-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <input
                            id="sslRejectUnauthorized"
                            type="checkbox"
                            checked={sslOptions.rejectUnauthorized === true}
                            onChange={(e) =>
                              setSslOptions((prev) => ({
                                ...prev,
                                rejectUnauthorized: e.target.checked
                              }))
                            }
                            className="size-4 rounded border-input"
                          />
                          <label htmlFor="sslRejectUnauthorized" className="text-sm font-medium">
                            Verify server certificate (strict)
                          </label>
                        </div>
                        <p className="mt-1 font-sans text-xs text-muted-foreground">
                          Off by default — most cloud DBs (AWS RDS, Supabase, Neon, DigitalOcean)
                          use self-signed or private-CA certs that fail strict verification. Enable
                          only if you have the CA certificate below or a public CA cert.
                        </p>
                      </div>

                      <div>
                        <label htmlFor="sslCaPath" className="text-sm font-medium">
                          CA Certificate Path (optional)
                        </label>
                        <Input
                          id="sslCaPath"
                          type="text"
                          value={sslOptions.ca || ''}
                          onChange={(e) =>
                            setSslOptions((prev) => ({
                              ...prev,
                              ca: e.target.value || undefined
                            }))
                          }
                          placeholder="/path/to/ca-certificate.pem"
                          className="mt-1"
                        />
                        <p className="mt-1 font-sans text-xs text-muted-foreground">
                          Path to a CA certificate file for servers with private CA certificates.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* MSSQL Advanced Options */}
                {dbType === 'mssql' && (
                  <Collapsible open={mssqlAdvancedOpen} onOpenChange={setMssqlAdvancedOpen}>
                    <CollapsibleTrigger asChild>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between rounded-md border bg-muted/50 px-3 py-2 text-sm font-medium hover:bg-muted transition-colors"
                      >
                        <span>Advanced Options</span>
                        <CaretDownIcon
                          className={`size-4 transition-transform ${mssqlAdvancedOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pt-3 space-y-4">
                      <div className="flex items-center gap-2">
                        <input
                          id="encrypt"
                          type="checkbox"
                          checked={mssqlOptions?.encrypt ?? false}
                          onChange={(e) =>
                            setMssqlOptions((prev) => ({
                              ...prev,
                              encrypt: e.target.checked
                            }))
                          }
                          className="size-4 rounded border-input"
                        />
                        <label htmlFor="encrypt" className="text-sm font-medium">
                          Encrypt Connection
                        </label>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          id="trustServerCertificate"
                          type="checkbox"
                          checked={mssqlOptions?.trustServerCertificate ?? true}
                          onChange={(e) =>
                            setMssqlOptions((prev) => ({
                              ...prev,
                              trustServerCertificate: e.target.checked
                            }))
                          }
                          className="size-4 rounded border-input"
                        />
                        <label htmlFor="trustServerCertificate" className="text-sm font-medium">
                          Trust Server Certificate
                        </label>
                      </div>

                      <p className="font-sans text-xs text-muted-foreground">
                        Query timeout can be configured in Settings → General → Editor.
                      </p>
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </>
            )}

            {ssh && dbType !== 'sqlite' && (
              <SSHConfigSection config={sshConfig} onConfigChange={setSshConfig} />
            )}
          </div>
        </div>

        {testResult && (
          <div
            ref={testResultRef}
            data-testid="connection-dialog-test-result"
            // A failure is worth interrupting a screen reader for; a success is not.
            role={testResult === 'success' ? 'status' : 'alert'}
            className={`mx-5 mb-3 flex max-h-32 shrink-0 items-start gap-2 overflow-y-auto rounded-md p-3 text-sm ${
              testResult === 'success'
                ? 'bg-success/10 text-success'
                : 'bg-destructive/10 text-destructive'
            }`}
          >
            {testResult === 'success' ? (
              <>
                <SuccessIcon className="mt-0.5 size-4 shrink-0" />
                Connection successful!
              </>
            ) : (
              <>
                <ErrorIcon className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 break-words">{testError}</span>
              </>
            )}
          </div>
        )}

        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3">
          <Button
            data-testid="connection-dialog-test"
            variant="outline"
            onClick={handleTestConnection}
            disabled={!isValid || isTesting}
            className="mr-auto"
          >
            {isTesting ? (
              <>
                <SpinnerIcon className="size-4 animate-spin" />
                Testing...
              </>
            ) : (
              'Test Connection'
            )}
          </Button>
          <Button variant="ghost" onClick={handleClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button
            data-testid="connection-dialog-save"
            onClick={handleSave}
            disabled={!isValid || isSaving}
          >
            {isSaving ? (
              <>
                <SpinnerIcon className="size-4 animate-spin" />
                {isEditMode ? 'Updating...' : 'Saving...'}
              </>
            ) : isEditMode ? (
              'Update Connection'
            ) : (
              'Save Connection'
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
