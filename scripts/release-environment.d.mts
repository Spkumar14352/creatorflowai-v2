export type ReleaseIdentity = {
  environment: 'staging' | 'production'
  projectRef: string
  origin: string
}
export function releaseEnvironment(env: Record<string, string | undefined>, stagingOnly?: boolean): ReleaseIdentity | null
export function assertReleaseIdentity(expected: ReleaseIdentity | null, observed: unknown): void
