import type { SupabaseClient } from '@supabase/supabase-js'

export const formats = {
  short_video: 'Short-form video',
  long_video: 'Long-form video',
  documentary: 'Documentary',
  image: 'Image',
  thumbnail: 'Thumbnail',
  carousel: 'Carousel',
  audio: 'Audio',
}

export const languages = { en: 'English', te: 'Telugu', hi: 'Hindi', ta: 'Tamil', other: 'Other' }
export type Brief = { description: string; language: keyof typeof languages }
export type Project = {
  id: string
  name: string
  content_type: string
  brief: Partial<Brief> | null
  status: string
  created_at: string
  folder_id: string | null
  archived_at: string | null
}
export type Brand = { id: string; name: string; workspace_id: string }
export type Workspace = { id: string; name: string }
export type ProjectInput = { name: string; format: string; description: string; language: keyof typeof languages }

export async function loadTenants(client: SupabaseClient) {
  const [workspaces, brands] = await Promise.all([
    client.from('workspaces').select('id,name').order('name'),
    client.from('brands').select('id,name,workspace_id').is('archived_at', null).order('name'),
  ])
  if (workspaces.error || brands.error) throw new Error('Could not load your workspace. Please retry.')
  return { workspaces: workspaces.data as Workspace[], brands: brands.data as Brand[] }
}

export type Folder = { id: string; name: string }
export type ProjectLibrary = { projects: Project[]; folders: Folder[]; favorites: Set<string> }
export type OrganizationChange =
  | { action: 'create_folder'; name: string }
  | { action: 'move'; id: string; folderId: string | null }
  | { action: 'favorite' | 'unfavorite'; id: string }

export async function loadProjects(client: SupabaseClient, brandId: string): Promise<ProjectLibrary> {
  const [projects, folders, favorites] = await Promise.all([
    client.from('projects').select('id,name,content_type,brief,status,created_at,archived_at,folder_id')
      .eq('brand_id', brandId).order('created_at', { ascending: false }),
    client.from('project_folders').select('id,name').eq('brand_id', brandId).order('name'),
    client.from('project_favorites').select('project_id').eq('brand_id', brandId),
  ])
  if (projects.error || folders.error || favorites.error) throw new Error('Could not load projects. Please retry.')
  return {
    projects: projects.data as Project[],
    folders: folders.data as Folder[],
    favorites: new Set(favorites.data.map((row) => row.project_id as string)),
  }
}

export async function organizeProject(client: SupabaseClient, brandId: string, change: OrganizationChange) {
  const { error } = await client.rpc('cfa_organize_project', {
    p_brand_id: brandId,
    p_action: change.action,
    p_project_id: 'id' in change ? change.id : null,
    p_folder_id: change.action === 'move' ? change.folderId : null,
    p_folder_name: change.action === 'create_folder' ? change.name : null,
  })
  if (error) throw new Error(error.code === '42501'
    ? 'Your brand role does not allow this change.'
    : 'Could not organize the project. Please retry.')
}

export async function writeProject(client: SupabaseClient, brandId: string,
  action: 'create' | 'update' | 'archive' | 'restore', id: string | null, input?: ProjectInput) {
  const { data, error } = await client.rpc('cfa_write_project', {
    p_brand_id: brandId,
    p_action: action,
    p_project_id: id,
    ...(input && {
      p_name: input.name, p_content_type: input.format,
      p_brief: { description: input.description, language: input.language },
    }),
  })
  if (error) throw new Error(error.code === '42501'
    ? 'Your brand role does not allow this change.'
    : 'The project could not be saved. Check your inputs and try again.')
  return data as string
}
