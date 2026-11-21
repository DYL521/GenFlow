import type {Project} from './api'

export const PROJECT_FILTERS = ['all', 'idle', 'running', 'awaiting_review', 'completed', 'failed', 'partial', 'stale'] as const
export type ProjectFilter = typeof PROJECT_FILTERS[number]

export function projectStatus(project: Project): Project['display_status'] {
    return project.display_status !== 'running' && project.awaiting_annotation_review
        ? 'awaiting_review' : project.display_status
}

export function projectDestination(project: Project): string {
    const id = encodeURIComponent(project.id)
    switch (projectStatus(project)) {
        case 'idle':
            return `/new?project=${id}`
        case 'completed':
            return `/projects/${id}/result`
        case 'awaiting_review':
            return `/projects/${id}/annotation`
        default:
            return `/projects/${id}/progress`
    }
}

export function selectProjects(projects: Project[], filter: ProjectFilter, query: string, sort: 'updated' | 'name') {
    const search = query.trim().toLocaleLowerCase()
    return projects.filter(project =>
        (filter === 'all' || projectStatus(project) === filter) &&
        `${project.name} ${project.description ?? ''} ${project.id}`.toLocaleLowerCase().includes(search)
    ).sort((a, b) => sort === 'name'
        ? a.name.localeCompare(b.name)
        : (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0))
}
