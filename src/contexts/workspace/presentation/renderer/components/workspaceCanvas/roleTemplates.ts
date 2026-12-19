/** Starter roles offered when a project has none; their text lives in `roleTemplates.<id>`. */
export const ROLE_TEMPLATE_IDS = ['reviewer', 'tester', 'explainer'] as const

export type RoleTemplateId = (typeof ROLE_TEMPLATE_IDS)[number]

export interface RoleTemplateText {
  name: string
  description: string
  promptTemplate: string
  inputHint: string
}

export function resolveRoleTemplateText(
  id: RoleTemplateId,
  t: (key: string) => string,
): RoleTemplateText {
  return {
    name: t(`roleTemplates.${id}.name`),
    description: t(`roleTemplates.${id}.description`),
    promptTemplate: t(`roleTemplates.${id}.prompt`),
    inputHint: t(`roleTemplates.${id}.inputHint`),
  }
}
