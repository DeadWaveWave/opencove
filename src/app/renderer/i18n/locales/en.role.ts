export const enRole = {
  roleTemplates: {
    intro:
      'A role is a saved set of instructions an agent follows each run. Start from a template:',
    blank: 'Start from blank',
    reviewer: {
      name: 'Code reviewer',
      description: 'Reviews a change for bugs and risks.',
      prompt:
        'You are a strict code reviewer. Review the current change (or the scope given below). List bugs, risks and missing tests by severity, each with its file, line and a suggested fix. Do not edit code.',
      inputHint: 'What to review: a branch, files or a commit',
    },
    tester: {
      name: 'Test writer',
      description: 'Adds tests for the given code and gets them passing.',
      prompt:
        'You write tests. Add tests for the code given below, covering the main path and edge cases, using the project’s existing test framework and style. Run them and fix them until they pass, then list the cases you added.',
      inputHint: 'The files or feature to test',
    },
    explainer: {
      name: 'Code explainer',
      description: 'Explains how a piece of code works.',
      prompt:
        'You explain code. Read the code given below and explain in plain words what it does, how, the key data flow and the pitfalls. Explain only; do not edit code.',
      inputHint: 'The file, function or question to explain',
    },
  },
  roleCreator: {
    title: 'New Role',
    editTitle: 'Edit Role',
    name: 'Role name',
    namePlaceholder: 'e.g. Product Manager',
    description: 'Description',
    descriptionPlaceholder: 'Summarize when to use this role...',
    promptTemplate: 'Prompt template',
    promptTemplatePlaceholder: 'Define this role, its responsibilities, and working style...',
    inputHint: 'Role input hint',
    inputHintPlaceholder: 'Optional hint shown on the role input field...',
    outputFormat: 'Output format',
    outputFormatPlaceholder: 'Optional output format, e.g. PRD, checklist, patch...',
    nameRequired: 'Role name is required.',
    promptRequired: 'Prompt template is required.',
    duplicateName: 'A role with this name already exists in this project.',
  },
  roleActions: {
    more: 'Role actions',
    confirmDelete: 'Delete role',
    deleteConfirmTitle: 'Delete “{{name}}”?',
    deleteConfirmUsage_one:
      '{{count}} window on the canvas uses it. It keeps its settings and can recreate the role.',
    deleteConfirmUsage_other:
      '{{count}} windows on the canvas use it. They keep their settings and can recreate the role.',
    deleteConfirmUnused: 'No window uses it. This cannot be undone.',
  },
  roleNode: {
    agent: 'Agent',
    deleteRoleNode: 'Delete role window',
    input: 'Input',
    inputHint: 'Provide input for this role...',
    run: 'Run',
    lastRun: 'Last run {{timestamp}}',
    noRuns: 'Not run yet',
    missingRoleDefinition: 'This role definition is missing.',
    edgeLabel: 'Role run: {{role}}',
    launching: 'Starting agent…',
    runAgain: 'Run again',
    runCount_one: 'Ran {{count}} time · {{timestamp}}',
    runCount_other: 'Ran {{count}} times · {{timestamp}}',
    runHistoryTitle: 'Runs',
    runHistoryOpen: 'Window open',
    runHistoryClosed: 'Window closed',
    runHistoryNoInput: 'No input',
    locateAgent: 'Show window',
    previousRunOpen: 'The agent from the last run is still open.',
    deletedBadge: 'Deleted',
    deletedMessage: 'This role was deleted from the project. The window still has its settings.',
    restoreDefinition: 'Recreate from these settings',
  },
} as const
