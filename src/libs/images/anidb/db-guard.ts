export const isLocalDatabaseUrl = (url: string | undefined): boolean =>
  !!url && /@(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url)

/** `host:port` of a database URL (credentials never included), or `unknown`. */
export const databaseTarget = (url: string | undefined): string => {
  try {
    const parsed = new URL(url ?? '')
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname
  } catch {
    return 'unknown'
  }
}

/**
 * Write guard: local databases always pass; remote ones only with the explicit
 * `--allow-remote` opt-in. Returns the remote `host:port` to announce, or
 * `null` when the target is local. Throws otherwise (message has no secrets).
 */
export const assertWritableTarget = (
  url: string | undefined,
  allowRemote: boolean
): string | null => {
  if (isLocalDatabaseUrl(url)) return null
  if (!allowRemote)
    throw new Error(
      'DATABASE_URL is not local: refusing to write (pass --allow-remote to opt in)'
    )
  if (!url) throw new Error('DATABASE_URL is not set')
  return databaseTarget(url)
}
