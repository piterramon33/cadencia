export type Network = 'instagram' | 'facebook' | 'x'
export type Format = 'feed' | 'reel' | 'story'
export type TargetStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'review'
export type PostStatus = 'idea' | 'draft' | 'scheduled'

export const NETWORKS: Record<Network, { name: string; short: string }> = {
  instagram: { name: 'Instagram', short: 'IG' },
  facebook: { name: 'Facebook', short: 'FB' },
  x: { name: 'X', short: 'X' },
}

export interface Pillar { id: number; name: string; color: string }
export interface Slot { weekday: number; time: string; pillarId: number | null }
export interface Account {
  id: number; network: Network; name: string; handle: string; status: 'ok' | 'reconnect' | 'disconnected'
}
export interface Media { id: number; url: string; mime: string; bytes: number; width: number; height: number }
export interface Target {
  id: number; accountId: number; format: Format; body: string | null; status: TargetStatus
  permalink: string | null; error: string | null; publishedAt: string | null; nextTryAt: string | null
}
export interface Post {
  id: number; title: string; body: string; pillarId: number | null; status: PostStatus
  scheduledAt: string | null; media: Media[]; targets: Target[]
}
export interface PostInput {
  title: string; body: string; pillarId: number | null; status: PostStatus; scheduledAt: string | null
  mediaIds: number[]; targets: { accountId: number; format: Format; body: string | null }[]
}
export interface Workspace { id: number; name: string; timezone: string; brief: string }
export interface State {
  workspace: Workspace; pillars: Pillar[]; slots: Slot[]; accounts: Account[]; posts: Post[]
}
export interface Boot {
  user: { name: string; email: string } | null
  demo: boolean
  needsSetup: boolean
  ai: boolean
  uploads: boolean
  configured: { meta: boolean; x: boolean }
}
